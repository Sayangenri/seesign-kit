/**
 * Reading what a signed action needs from the chain, and `prepare`: build the
 * intent from on-chain state, render it with the TypeScript renderer, read the
 * contract's own sentence, and refuse to go on unless the two are identical.
 */
import { bytesToHex, erc20Abi, getAddress, hexToString, stringToBytes, type Address, type Hex, type PublicClient } from "viem";
import { seeSignWalletAbi } from "./abi.ts";
import { encodeRelay, encodeSignedCall } from "./calls.ts";
import { messageForSentence } from "./message.ts";
import { NATIVE_DECIMALS, NATIVE_SYMBOL, NATIVE_TOKEN, render, type Envelope, type Intent, type Token } from "./qcs1.ts";

/** The parts of a viem PublicClient the readers use (easy to fake in tests). */
export type ChainReader = Pick<PublicClient, "readContract" | "getBlockNumber">;

/** pqcKeyStatus with the live four-output shape (the published @qorechain/evm ABI lists three). */
export const pqcKeyStatusAbi = [
  {
    type: "function",
    name: "pqcKeyStatus",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [
      { name: "registered", type: "bool" },
      { name: "algorithmId", type: "uint8" },
      { name: "pubkey", type: "bytes" },
      { name: "possessionProven", type: "bool" },
    ],
  },
] as const;

export interface KeyStatus {
  registered: boolean;
  algorithmId: number;
  pubkey: Hex;
  possessionProven: boolean;
  /** Registered, ML-DSA-87 (algorithm 1) and possession-proven: usable by SeeSign. */
  ready: boolean;
}

/** The owner's key as the wallet will see it (the background key check). */
export async function readKeyStatus(client: Pick<PublicClient, "readContract">, account: Address): Promise<KeyStatus> {
  const [registered, algorithmId, pubkey, possessionProven] = await client.readContract({
    address: "0x0000000000000000000000000000000000000a02",
    abi: pqcKeyStatusAbi,
    functionName: "pqcKeyStatus",
    args: [account],
  });
  return { registered, algorithmId, pubkey, possessionProven, ready: registered && algorithmId === 1 && possessionProven };
}

/** Symbol and decimals as ClearSign.tokenInfo reads them; native QOR for 0x0. */
export async function readToken(client: Pick<PublicClient, "readContract">, token: Address): Promise<Token> {
  if (getAddress(token) === NATIVE_TOKEN) return { address: NATIVE_TOKEN, symbol: NATIVE_SYMBOL, decimals: NATIVE_DECIMALS };
  const [symbol, decimals] = await Promise.all([
    client.readContract({ address: token, abi: erc20Abi, functionName: "symbol" }),
    client.readContract({ address: token, abi: erc20Abi, functionName: "decimals" }),
  ]);
  return { address: getAddress(token), symbol, decimals };
}

/** What the user asks for; `prepare` fills in labels, token metadata, nonce and expiry. */
export type Draft =
  | { action: "TRANSFER"; token: Address; payee: Address; amount: bigint }
  | { action: "ADD_PAYEE"; payee: Address; label: string }
  | { action: "REMOVE_PAYEE"; payee: Address }
  | { action: "CANCEL_ADD"; payee: Address }
  | { action: "SET_LIMIT"; token: Address; limit: bigint }
  | { action: "UPGRADE"; newWallet: Address };

export interface Prepared {
  wallet: Address;
  env: Envelope;
  intent: Intent;
  /** The QCS-1 sentence, identical from the TypeScript renderer and the contract. */
  sentence: string;
  /** What the ML-DSA-87 key signs: prefix + sentence. */
  message: Uint8Array;
  /** Calldata for the wallet, once signed. */
  signedCall(signature: Hex): Hex;
  /** The same call wrapped for the factory's relay entry point. */
  relayCall(signature: Hex): Hex;
}

export class SentenceMismatchError extends Error {
  constructor(
    readonly local: string,
    readonly contract: string,
  ) {
    super("The sentence from the TypeScript renderer differs from the wallet contract's own sentence. Do not sign.");
    this.name = "SentenceMismatchError";
  }
}

export class NotInBookError extends Error {
  constructor(readonly payee: Address, which: "payee" | "pending payee") {
    super(`${payee} is not a ${which} of this wallet`);
    this.name = "NotInBookError";
  }
}

/**
 * Builds the intent from on-chain state, renders it locally, reads the wallet's own
 * sentence (`preview*`) and throws SentenceMismatchError unless they are byte-identical.
 * `expiryBlocks` defaults to 300 (about 6 to 7 minutes on diana).
 */
export async function prepare(
  client: ChainReader,
  wallet: Address,
  draft: Draft,
  opts: { expiryBlocks?: bigint; nonce?: bigint; evmChainId?: number } = {},
): Promise<Prepared> {
  const w = getAddress(wallet);
  const read = <T>(functionName: string, args: unknown[] = []) =>
    client.readContract({ address: w, abi: seeSignWalletAbi, functionName, args } as never) as Promise<T>;

  const nonce = opts.nonce ?? (await read<bigint>("nonce"));
  const expiry = (await client.getBlockNumber()) + (opts.expiryBlocks ?? 300n);
  const env: Envelope = { evmChainId: opts.evmChainId ?? 9800, wallet: w, nonce, expiry };

  let intent: Intent;
  let preview: { fn: string; args: unknown[] };
  switch (draft.action) {
    case "TRANSFER": {
      const label = await read<string>("labelOf", [draft.payee]);
      if (!label) throw new NotInBookError(draft.payee, "payee");
      intent = { action: "TRANSFER", token: await readToken(client, draft.token), payee: { address: draft.payee, label }, amount: draft.amount };
      preview = { fn: "previewTransfer", args: [draft.token, draft.payee, draft.amount] };
      break;
    }
    case "ADD_PAYEE":
      intent = { action: "ADD_PAYEE", payee: { address: draft.payee, label: draft.label } };
      preview = { fn: "previewAddPayee", args: [draft.payee, draft.label] };
      break;
    case "REMOVE_PAYEE": {
      const label = await read<string>("labelOf", [draft.payee]);
      if (!label) throw new NotInBookError(draft.payee, "payee");
      intent = { action: "REMOVE_PAYEE", payee: { address: draft.payee, label } };
      preview = { fn: "previewRemovePayee", args: [draft.payee] };
      break;
    }
    case "CANCEL_ADD": {
      const [addrs, labels] = await read<[Address[], string[], bigint[]]>("pendingPayees");
      const i = addrs.findIndex((x) => getAddress(x) === getAddress(draft.payee));
      if (i < 0) throw new NotInBookError(draft.payee, "pending payee");
      intent = { action: "CANCEL_ADD", payee: { address: draft.payee, label: labels[i]! } };
      preview = { fn: "previewCancelAdd", args: [draft.payee] };
      break;
    }
    case "SET_LIMIT":
      intent = { action: "SET_LIMIT", token: await readToken(client, draft.token), limit: draft.limit };
      preview = { fn: "previewSetLimit", args: [draft.token, draft.limit] };
      break;
    case "UPGRADE":
      intent = { action: "UPGRADE", newWallet: draft.newWallet };
      preview = { fn: "previewUpgrade", args: [draft.newWallet] };
      break;
  }

  const sentence = render(env, intent);
  const contractHex = await read<Hex>(preview.fn, [...preview.args, nonce, expiry]);
  if (bytesToHex(stringToBytes(sentence)) !== contractHex.toLowerCase()) {
    throw new SentenceMismatchError(sentence, hexToString(contractHex));
  }

  return {
    wallet: w,
    env,
    intent,
    sentence,
    message: messageForSentence(sentence),
    signedCall: (signature) => encodeSignedCall(intent, nonce, expiry, signature),
    relayCall: (signature) => encodeRelay(w, encodeSignedCall(intent, nonce, expiry, signature)),
  };
}
