/**
 * The SeeSign CLI commands. Each takes its arguments, its flags and an Io, so the
 * tests run them with no terminal, key file or network.
 */
import { pqcSign } from "@qorechain/sdk";
import {
  DIANA,
  NATIVE_TOKEN,
  Qcs1Error,
  SentenceMismatchError,
  addressUrl,
  encodeFinalizeAdd,
  encodeSignedCall,
  evmToQor,
  formatAmount,
  isLookalike,
  messageForSentence,
  prepare,
  readKeyStatus,
  readToken,
  seeSignFactoryAbi,
  seeSignWalletAbi,
  verifySentence,
  type Draft,
  type Intent,
  type Prepared,
} from "@seesign/kit";
import { BaseError, ContractFunctionRevertedError, bytesToHex, erc20Abi, getAddress, isAddress, type Address, type Hex } from "viem";
import { UsageError, accountAddress, address, assertQcs1Sentence, parseAmount, parsePublicKey, parseSignature, tokenAddress } from "./input.ts";
import type { ChainClient, Io } from "./io.ts";
import { WARNING, initKeyFile, loadKey, type LoadedKey } from "./key.ts";
import { registerKey } from "./register.ts";

export interface Flags {
  yes?: boolean;
  json?: boolean;
  file?: string;
  pubkey?: string;
  wallet?: string;
  to?: string;
  owner?: string;
  "tamper-amount"?: string;
  "tamper-to"?: string;
  drill?: boolean;
  nonce?: string;
  "expiry-blocks"?: string;
}

export type Command = (args: string[], f: Flags, io: Io) => Promise<number>;

const DEFAULT_RELAYER = "http://127.0.0.1:8788";
const rpcUrl = (io: Io) => io.env.SEESIGN_EVM_RPC?.trim() || DIANA.endpoints.evmRpc;
const relayerUrl = (io: Io) => (io.env.SEESIGN_RELAYER?.trim() || DEFAULT_RELAYER).replace(/\/+$/, "");
const n = (x: bigint | number) => x.toLocaleString("en-US");

// ------------------------------------------------------------------ helpers

/** A client for qorechain-diana, refusing any RPC on another chain (testnet only). */
async function diana(io: Io): Promise<ChainClient> {
  const client = io.client(rpcUrl(io));
  const id = await client.getChainId();
  if (id !== DIANA.evmChainId) {
    throw new Error(`${rpcUrl(io)} is EVM chain ${id}, not qorechain-diana (${DIANA.evmChainId}); the SeeSign CLI only runs on the testnet`);
  }
  return client;
}

async function useKey(io: Io): Promise<LoadedKey> {
  io.err(WARNING);
  const k = await loadKey(io.env);
  for (const note of k.notes) io.err(`note: ${note}`);
  return k;
}

function readWallet<T>(client: ChainClient, wallet: Address, functionName: string, args: unknown[] = []): Promise<T> {
  return client.readContract({ address: wallet, abi: seeSignWalletAbi, functionName, args } as never) as Promise<T>;
}

/** The sentence from the argument, from --file, or from stdin ("-"). A file's final line feed is dropped. */
async function readSentence(arg: string | undefined, f: Flags, io: Io): Promise<string> {
  let text: string;
  if (f.file !== undefined) text = io.readFile(f.file);
  else if (arg === "-") text = await io.stdin();
  else if (arg !== undefined) return arg;
  else throw new UsageError("give the sentence in quotes, --file <path>, or - to read it from stdin");
  return text.endsWith("\n") ? text.slice(0, -1) : text;
}

function showSentence(io: Io, sentence: string, heading: string) {
  io.err(heading);
  io.err("");
  for (const line of sentence.split("\n")) io.err(`    ${line}`);
  io.err("");
}

/** A payee from the wallet's book (or its pending list), by @label, label or 0x address. */
async function bookEntry(client: ChainClient, wallet: Address, text: string, list: "payees" | "pendingPayees"): Promise<Address> {
  if (isAddress(text)) return getAddress(text);
  const label = text.replace(/^@/, "");
  const [addrs, labels] = await readWallet<readonly [readonly Address[], readonly string[]]>(client, wallet, list);
  const i = labels.indexOf(label);
  if (i >= 0) return getAddress(addrs[i]!);
  const what = list === "payees" ? "a payee" : "a pending payee";
  const known = labels.length ? ` (${list === "payees" ? "payees" : "pending"}: ${labels.map((l) => `@${l}`).join(", ")})` : "";
  throw new Error(`@${label} is not ${what} of ${wallet}${known}`);
}

const USAGE_ACTIONS = "transfer, add-payee, remove-payee, cancel-add, set-limit or upgrade";

/** What the person asked for, as a Draft for `prepare`. */
async function draftFor(client: ChainClient, wallet: Address, args: string[], f: Flags): Promise<Draft> {
  const [action, ...rest] = args;
  const need = (count: number, usage: string) => {
    if (rest.length !== count) throw new UsageError(`usage: ${usage}`);
  };
  switch (action) {
    case "transfer": {
      need(2, "transfer <amount> <token> --to <payee>");
      if (f.to === undefined) throw new UsageError("transfer needs --to <payee>: a label from the wallet's book (like @alice) or a 0x address");
      const token = await readToken(client, tokenAddress(rest[1]!));
      const payee = await bookEntry(client, wallet, f.to, "payees");
      return { action: "TRANSFER", token: token.address as Address, payee, amount: parseAmount(rest[0]!, token.decimals) };
    }
    case "add-payee":
      need(2, "add-payee <label> <address>");
      return { action: "ADD_PAYEE", label: rest[0]!.replace(/^@/, ""), payee: address(rest[1], "the payee") };
    case "remove-payee":
      need(1, "remove-payee <payee>");
      return { action: "REMOVE_PAYEE", payee: await bookEntry(client, wallet, rest[0]!, "payees") };
    case "cancel-add":
      need(1, "cancel-add <pending payee>");
      return { action: "CANCEL_ADD", payee: await bookEntry(client, wallet, rest[0]!, "pendingPayees") };
    case "set-limit": {
      need(2, "set-limit <amount per day> <token>");
      const token = await readToken(client, tokenAddress(rest[1]!));
      return { action: "SET_LIMIT", token: token.address as Address, limit: parseAmount(rest[0]!, token.decimals) };
    }
    case "upgrade":
      need(1, "upgrade <new wallet>");
      return { action: "UPGRADE", newWallet: address(rest[0], "the new wallet") };
    default:
      throw new UsageError(action ? `unknown action "${action}": use ${USAGE_ACTIONS}` : `name an action: ${USAGE_ACTIONS}`);
  }
}

function wholeNumber(text: string | undefined, what: string, min: bigint, max: bigint): bigint | undefined {
  if (text === undefined) return undefined;
  const t = text.trim();
  if (!/^\d+$/.test(t) || BigInt(t) < min || BigInt(t) > max) throw new UsageError(`${what} must be a whole number from ${n(min)} to ${n(max)}`);
  return BigInt(t);
}

async function prepareAction(client: ChainClient, wallet: Address, args: string[], f: Flags): Promise<Prepared> {
  const draft = await draftFor(client, wallet, args, f);
  return prepare(client, wallet, draft, {
    // A signed sentence stays usable until its expiry block: at most about a day.
    expiryBlocks: wholeNumber(f["expiry-blocks"], "--expiry-blocks", 1n, 17_280n),
    nonce: wholeNumber(f.nonce, "--nonce", 0n, (1n << 64n) - 1n),
  });
}

/**
 * Attack Lab drill 1: the person signs the sentence they see, and a compromised
 * app sends a different call with that signature. Returns the call actually sent.
 */
async function tamperFor(client: ChainClient, wallet: Address, p: Prepared, f: Flags): Promise<{ intent: Intent; what: string } | null> {
  const amountText = f["tamper-amount"];
  const toText = f["tamper-to"];
  if (amountText === undefined && toText === undefined) return null;
  const i = p.intent;
  if (i.action === "TRANSFER") {
    const amount = amountText === undefined ? i.amount : parseAmount(amountText, i.token.decimals);
    const to = toText === undefined ? i.payee.address : await bookEntry(client, wallet, toText, "payees");
    const what = [
      amountText !== undefined ? `${formatAmount(amount, i.token.decimals)} ${i.token.symbol} instead of ${formatAmount(i.amount, i.token.decimals)}` : "",
      toText !== undefined ? `to ${to} instead of @${i.payee.label}` : "",
    ].filter(Boolean).join(", ");
    return { intent: { ...i, amount, payee: { address: to, label: i.payee.label } }, what };
  }
  if (i.action === "SET_LIMIT" && toText === undefined) {
    const limit = parseAmount(amountText!, i.token.decimals);
    return { intent: { ...i, limit }, what: `a limit of ${formatAmount(limit, i.token.decimals)} ${i.token.symbol} instead of ${formatAmount(i.limit, i.token.decimals)}` };
  }
  if (i.action === "ADD_PAYEE" && amountText === undefined) {
    const to = address(toText, "--tamper-to");
    return { intent: { ...i, payee: { ...i.payee, address: to } }, what: `@${i.payee.label} as ${to} instead of ${i.payee.address}` };
  }
  if (i.action === "UPGRADE" && amountText === undefined) {
    const to = address(toText, "--tamper-to");
    return { intent: { ...i, newWallet: to }, what: `funds to ${to} instead of ${i.newWallet}` };
  }
  throw new UsageError("--tamper-amount works with transfer and set-limit; --tamper-to works with transfer, add-payee and upgrade");
}

interface RelayResult {
  status: "success" | "reverted" | "pending";
  hash: Hex;
  explorer: string;
  gasUsed: string;
  block: string;
  function: string;
  error?: string;
}

async function postJson(io: Io, path: string, body: unknown): Promise<{ http: number; json: Record<string, unknown> }> {
  const url = `${relayerUrl(io)}${path}`;
  let res: Response;
  try {
    res = await io.fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch (err) {
    throw new Error(
      `cannot reach the relayer at ${relayerUrl(io)} (${(err as Error).message}). Start one with \`pnpm --filter @seesign/relayer start\`, or set SEESIGN_RELAYER`,
    );
  }
  let json: Record<string, unknown>;
  try {
    json = (await res.json()) as Record<string, unknown>;
  } catch {
    json = { error: "BAD_RESPONSE", message: `HTTP ${res.status} without a JSON body` };
  }
  return { http: res.status, json };
}

/**
 * Sends a wallet call through the relayer and reports what happened. `expected`
 * is the error the wallet must refuse it with (a drill), or null for an honest call.
 * Exit code 0 when the outcome is the expected one.
 */
async function relay(io: Io, body: { wallet: Address; data: Hex; drill: boolean }, expected: string | null, f: Flags): Promise<number> {
  const r = await postJson(io, "/relay", body);
  if (f.json) io.out(JSON.stringify(r.json, null, 2));
  const verdict = (got: string | undefined) => {
    if (expected && got === expected) {
      io.err(`As expected: the wallet refused it with ${expected}.`);
      return 0;
    }
    io.err(expected ? `The wallet refused it with ${got}, not the expected ${expected}.` : "The wallet refused this call.");
    return 1;
  };

  if (r.http === 200) {
    const res = r.json as unknown as RelayResult;
    if (!f.json) io.out(res.hash);
    if (res.status === "pending") {
      io.err(`sent     ${res.function}: broadcast, not mined yet`);
      io.err(`tx       ${res.explorer}`);
      io.err("The outcome is not known yet: check the transaction on the explorer.");
      return expected ? 1 : 0;
    }
    if (res.status === "success") {
      io.err(`sent     ${res.function}: success on chain (block ${res.block}, gas ${n(BigInt(res.gasUsed))})`);
      io.err(`tx       ${res.explorer}`);
      if (expected) {
        io.err(`SECURITY FAILURE: the wallet accepted a call it should have refused with ${expected}. Please report this.`);
        return 1;
      }
      return 0;
    }
    io.err(`refused  ${res.function}: reverted on chain with ${res.error ?? "an unknown error"} (block ${res.block})`);
    io.err(`tx       ${res.explorer}`);
    return verdict(res.error);
  }

  const e = r.json as { error?: string; message?: string; walletError?: string };
  if (e.walletError && (e.error === "WOULD_REVERT" || e.error === "NOT_A_DRILL")) {
    io.err(`refused  before sending: ${e.message ?? e.error}`);
    if (expected && !body.drill) io.err("         (add --drill to put the refused transaction on chain, where the explorer shows it)");
    return verdict(e.walletError);
  }
  io.err(`relayer  ${e.error ?? `HTTP ${r.http}`}: ${e.message ?? ""}`);
  return 1;
}

// ------------------------------------------------------------------ commands

/** seesign sign "<sentence>": an ML-DSA-87 signature over prefix + sentence, printed as hex. */
export const sign: Command = async (args, f, io) => {
  if (args.length > (f.file === undefined ? 1 : 0)) throw new UsageError('sign takes one sentence: put it in quotes, or use --file');
  const sentence = await readSentence(args[0], f, io);
  assertQcs1Sentence(sentence);
  const { account } = await useKey(io);
  showSentence(io, sentence, "You are about to sign this SeeSign sentence with your ML-DSA-87 key:");
  io.err(`signer   ${account.evm}  (${account.cosmos})`);
  if (!f.yes && !(await io.confirm("Sign it?"))) {
    io.err("Not signed.");
    return 1;
  }
  const signature = bytesToHex(pqcSign(account.pqc.secretKey, messageForSentence(sentence)));
  if (!verifySentence(account.pqc.publicKey, sentence, signature)) throw new Error("the new signature did not verify; not printing it");
  if (f.json) {
    io.out(JSON.stringify({ sentence, signer: { evm: account.evm, qor: account.cosmos }, publicKey: bytesToHex(account.pqc.publicKey), signature }, null, 2));
  } else {
    io.out(signature);
  }
  io.err('signed   4,627-byte ML-DSA-87 signature over "qorechain-msg-v1|qorechain-diana|" + the sentence');
  return 0;
};

/** seesign verify "<sentence>" <signature> <address>: checks it against the account's registered key. */
export const verify: Command = async (args, f, io) => {
  const fromFile = f.file !== undefined;
  const sentence = await readSentence(fromFile ? undefined : args[0], f, io);
  const [sigText, who, extra] = fromFile ? args : args.slice(1);
  if (!sigText || !who || extra !== undefined) {
    throw new UsageError('usage: seesign verify "<sentence>" <signature> <address>   (or --file <path> <signature> <address>)');
  }
  const signature = parseSignature(sigText);
  const account = accountAddress(who);

  let publicKey: Hex;
  if (f.pubkey !== undefined) {
    publicKey = parsePublicKey(f.pubkey);
    io.err("key      the public key given with --pubkey (not read from the chain)");
  } else {
    const ks = await readKeyStatus(await diana(io), account);
    if (!ks.registered || ks.algorithmId !== 1) {
      io.err(`${account} has no ML-DSA-87 key registered on qorechain-diana`);
      io.out("INVALID");
      return 1;
    }
    publicKey = ks.pubkey;
    io.err(`key      ML-DSA-87, registered on chain${ks.possessionProven ? ", possession proven" : ", possession NOT proven (SeeSign wallets refuse it)"}`);
  }

  let format = "QCS-1 sentence";
  try {
    assertQcs1Sentence(sentence);
  } catch {
    format = "free text, not a QCS-1 sentence";
  }
  const ok = verifySentence(publicKey, sentence, signature);
  io.err(`account  ${account}  (${evmToQor(account)})`);
  io.err(`signed   "qorechain-msg-v1|qorechain-diana|" + ${n(new TextEncoder().encode(sentence).length)} bytes (${format})`);
  io.out(ok ? "VALID" : "INVALID");
  io.err(ok ? "A valid ML-DSA-87 signature by this account's key over exactly this text." : "This signature does not match this text and this account's key.");
  return ok ? 0 : 1;
};

/** seesign prepare <action> ... --wallet W: the sentence the wallet will check, read from the chain. */
export const prepareCmd: Command = async (args, f, io) => {
  const client = await diana(io);
  const wallet = address(f.wallet, "--wallet");
  const p = await prepareAction(client, wallet, args, f);
  if (f.json) {
    io.out(JSON.stringify({ wallet: p.wallet, nonce: p.env.nonce.toString(), expiry: p.env.expiry.toString(), sentence: p.sentence, message: bytesToHex(p.message) }, null, 2));
  } else {
    io.out(p.sentence);
  }
  io.err("The wallet contract renders exactly this sentence for this call (checked against its preview function).");
  return 0;
};

/** seesign submit <action> ... --wallet W: prepare, show, sign, and send through the relayer. */
export const submit: Command = async (args, f, io) => {
  const client = await diana(io);
  const wallet = address(f.wallet, "--wallet");
  const { account } = await useKey(io);
  const p = await prepareAction(client, wallet, args, f);
  const tamper = await tamperFor(client, wallet, p, f);
  const drill = f.drill === true;

  const owner = await readWallet<Address>(client, wallet, "owner");
  const ks = await readKeyStatus(client, owner);
  const ownersKey = ks.registered && ks.pubkey.toLowerCase() === bytesToHex(account.pqc.publicKey).toLowerCase();
  if (!ownersKey && !drill) {
    throw new Error(
      `this is not the wallet owner's registered ML-DSA-87 key (owner ${owner}), so the wallet would refuse the signature. Use the owner's testnet key, or add --drill to watch the refusal`,
    );
  }

  // The error the wallet must refuse with, in the order the wallet checks.
  let expected: string | null = null;
  const current = await readWallet<bigint>(client, wallet, "nonce");
  if (p.env.nonce !== current) expected = "BadNonce";
  else if (p.intent.action === "ADD_PAYEE") {
    const [[a], [b]] = await Promise.all([readWallet<[Address[]]>(client, wallet, "payees"), readWallet<[Address[]]>(client, wallet, "pendingPayees")]);
    const sent = tamper?.intent.action === "ADD_PAYEE" ? tamper.intent.payee.address : p.intent.payee.address;
    const twin = [...a, ...b].find((x) => isLookalike(x, sent));
    if (twin) {
      io.err(`WARNING  this address looks like ${twin} (same first 4 and last 4 hex digits); the wallet refuses lookalikes`);
      expected = "Lookalike";
    }
  }
  if (!expected && (tamper || !ownersKey)) expected = "BadPqcSignature";

  showSentence(io, p.sentence, "You are about to sign this SeeSign sentence with your ML-DSA-87 key:");
  io.err(`signer   ${account.evm}${ownersKey ? "  (the wallet owner's registered key)" : "  (NOT the wallet owner's key)"}`);
  if (tamper) io.err(`DRILL    the call sent will not match this sentence: ${tamper.what}`);
  if (expected) io.err(`expect   the wallet must refuse it with ${expected}`);
  if (!f.yes && !(await io.confirm(tamper ? "Sign this sentence, then send the tampered call?" : "Sign it and send it?"))) {
    io.err("Nothing was signed or sent.");
    return 1;
  }

  const signature = bytesToHex(pqcSign(account.pqc.secretKey, p.message));
  const data = tamper ? encodeSignedCall(tamper.intent, p.env.nonce, p.env.expiry, signature) : p.signedCall(signature);
  return relay(io, { wallet, data, drill }, expected, f);
};

/** seesign finalize <payee> --wallet W: ends a payee's timelock (anyone may send it; no key needed). */
export const finalize: Command = async (args, f, io) => {
  if (args.length !== 1) throw new UsageError("usage: seesign finalize <pending payee> --wallet <wallet>");
  const client = await diana(io);
  const wallet = address(f.wallet, "--wallet");
  const payee = await bookEntry(client, wallet, args[0]!, "pendingPayees");
  const at = await readWallet<bigint>(client, wallet, "readyAt", [payee]);
  const now = BigInt(Math.floor(Date.now() / 1000));
  if (at > now) io.err(`note     the timelock ends at ${new Date(Number(at) * 1000).toISOString()} (in about ${n(at - now)} s)`);
  return relay(io, { wallet, data: encodeFinalizeAdd(payee), drill: false }, null, f);
};

/** seesign wallet <W>: the wallet's owner, key, payees, pending payees, tokens and limits. */
export const walletInfo: Command = async (args, f, io) => {
  if (args.length !== 1) throw new UsageError("usage: seesign wallet <wallet>");
  const client = await diana(io);
  const w = address(args[0], "the wallet");
  const isWallet = await client.readContract({ address: DIANA.contracts.factory, abi: seeSignFactoryAbi, functionName: "isWallet", args: [w] });
  if (!isWallet) throw new Error(`${w} is not a SeeSign wallet of the qorechain-diana factory ${DIANA.contracts.factory}`);

  const [owner, nonce, paused, timelock, [pa, pl], [qa, ql, qr], tracked] = await Promise.all([
    readWallet<Address>(client, w, "owner"),
    readWallet<bigint>(client, w, "nonce"),
    readWallet<boolean>(client, w, "paused"),
    readWallet<bigint>(client, w, "timelock"),
    readWallet<[Address[], string[]]>(client, w, "payees"),
    readWallet<[Address[], string[], bigint[]]>(client, w, "pendingPayees"),
    readWallet<Address[]>(client, w, "tokens"),
  ]);
  const ks = await readKeyStatus(client, owner);
  const tokens = [NATIVE_TOKEN as Address, ...tracked.filter((t) => getAddress(t) !== NATIVE_TOKEN)];
  const rows = await Promise.all(
    tokens.map(async (t) => {
      const tok = await readToken(client, t);
      const [balance, limit, spent, left] = await Promise.all([
        t === NATIVE_TOKEN
          ? client.getBalance({ address: w })
          : client.readContract({ address: t, abi: erc20Abi, functionName: "balanceOf", args: [w] }),
        readWallet<bigint>(client, w, "dailyLimit", [t]),
        readWallet<bigint>(client, w, "spentToday", [t]),
        readWallet<bigint>(client, w, "remainingToday", [t]),
      ]);
      return { token: tok, balance, limit, spent, left };
    }),
  );
  const now = Math.floor(Date.now() / 1000);

  if (f.json) {
    io.out(
      JSON.stringify(
        {
          wallet: w,
          owner,
          ownerKey: { registered: ks.registered, algorithmId: ks.algorithmId, possessionProven: ks.possessionProven, ready: ks.ready },
          nonce: nonce.toString(),
          paused,
          timelockSeconds: timelock.toString(),
          payees: pa.map((a, i) => ({ label: pl[i], address: a })),
          pending: qa.map((a, i) => ({ label: ql[i], address: a, readyAt: qr[i]!.toString() })),
          tokens: rows.map((r) => ({ ...r.token, balance: r.balance.toString(), dailyLimit: r.limit.toString(), spentToday: r.spent.toString(), remainingToday: r.left.toString() })),
        },
        null,
        2,
      ),
    );
    return 0;
  }
  const amount = (v: bigint, d: number) => formatAmount(v, d);
  io.out(`wallet   ${w}`);
  io.out(`         ${addressUrl(w)}`);
  io.out(`owner    ${owner}  (${evmToQor(owner)})`);
  io.out(`key      ${ks.ready ? "ML-DSA-87, registered, possession proven" : `NOT ready (registered ${ks.registered}, algorithm ${ks.algorithmId}, possession proven ${ks.possessionProven})`}`);
  io.out(`nonce    ${nonce}    paused ${paused ? "YES" : "no"}    payee timelock ${n(timelock)} s`);
  io.out(`payees   ${pa.length ? pa.map((a, i) => `@${pl[i]} ${a}`).join("\n         ") : "(none)"}`);
  io.out(
    `pending  ${
      qa.length
        ? qa.map((a, i) => `@${ql[i]} ${a}  ${Number(qr[i]) <= now ? "ready to finalize" : `ready in ${n(Number(qr[i]) - now)} s`}`).join("\n         ")
        : "(none)"
    }`,
  );
  for (const r of rows) {
    const d = r.token.decimals;
    io.out(`${r.token.symbol.padEnd(8)} balance ${amount(r.balance, d)}    limit ${amount(r.limit, d)}/day    spent today ${amount(r.spent, d)}    left ${amount(r.left, d)}`);
  }
  return 0;
};

/** seesign create-wallet [--owner A]: the owner's SeeSign wallet, created through the relayer if needed. */
export const createWallet: Command = async (args, f, io) => {
  if (args.length) throw new UsageError("usage: seesign create-wallet [--owner <address>]");
  const owner = f.owner !== undefined ? accountAddress(f.owner) : getAddress((await useKey(io)).account.evm);
  const r = await postJson(io, "/wallets", { owner });
  if (r.http !== 200) {
    io.err(`relayer  ${String(r.json.error ?? `HTTP ${r.http}`)}: ${String(r.json.message ?? "")}`);
    return 1;
  }
  const res = r.json as { wallet: Address; created: boolean; explorer?: string };
  io.out(f.json ? JSON.stringify(res, null, 2) : res.wallet);
  io.err(res.created ? `created  a SeeSign wallet for ${owner}\ntx       ${res.explorer}` : `${owner} already has this SeeSign wallet`);
  io.err(`wallet   ${addressUrl(res.wallet)}`);
  io.err(`next     send testnet QOR to ${evmToQor(res.wallet)} (fest tokens only as ERC-20, see TESTERS.md), then: seesign submit add-payee <label> <address> --wallet ${res.wallet}`);
  return 0;
};

/** seesign key init | show | register */
export const key: Command = async (args, f, io) => {
  const sub = args[0];
  if (args.length !== 1) throw new UsageError("usage: seesign key init | show | register");
  if (sub === "init") {
    io.err(WARNING);
    const r = initKeyFile(io.env);
    const usesFile = !io.env.SEESIGN_MNEMONIC?.trim() && !io.env.SEESIGN_PRIVATE_KEY?.trim() && !io.env.SEESIGN_PQC_RECOVERY_CODE?.trim();
    io.err(r.created ? `created  ${r.path} (mode 600; the secrets are not printed)` : `kept     ${r.path} (it already exists)`);
    if (!usesFile) io.err("note     SEESIGN_* key variables are set, and they take precedence over the key file");
    const { account } = await loadKey({ ...io.env, SEESIGN_MNEMONIC: undefined, SEESIGN_PRIVATE_KEY: undefined, SEESIGN_PQC_RECOVERY_CODE: undefined });
    io.out(account.evm);
    io.err(`account  ${account.evm}  (${account.cosmos})`);
    io.err("next     1. get testnet QOR for it from the QoreChain faucet");
    io.err("         2. seesign key register     (registers its ML-DSA-87 key, with a proof of possession)");
    io.err("         3. seesign create-wallet");
    return 0;
  }
  if (sub === "show") {
    const k = await useKey(io);
    const client = await diana(io);
    const [balance, ks] = await Promise.all([client.getBalance({ address: getAddress(k.account.evm) }), readKeyStatus(client, getAddress(k.account.evm))]);
    const ours = ks.registered && ks.pubkey.toLowerCase() === bytesToHex(k.account.pqc.publicKey).toLowerCase();
    if (f.json) {
      io.out(JSON.stringify({ evm: k.account.evm, qor: k.account.cosmos, source: k.source, balanceWei: balance.toString(), key: { ...ks, pubkey: undefined, matchesThisKey: ours } }, null, 2));
      return 0;
    }
    io.out(`account  ${k.account.evm}  (${k.account.cosmos})`);
    io.out(`source   ${k.source}`);
    io.out(`balance  ${formatAmount(balance, 18)} QOR`);
    io.out(
      `ML-DSA   ${
        !ks.registered
          ? "not registered: run seesign key register"
          : `registered, algorithm ${ks.algorithmId}, possession ${ks.possessionProven ? "proven" : "NOT proven"}, ${ours ? "this key" : "A DIFFERENT KEY than this one"}`
      }`,
    );
    return 0;
  }
  if (sub === "register") {
    const k = await useKey(io);
    return registerKey(k.account, await diana(io), io);
  }
  throw new UsageError("usage: seesign key init | show | register");
};

/** A one-line description of an error for the terminal. */
export function describe(err: unknown): string {
  if (err instanceof SentenceMismatchError) {
    return `${err.message}\n--- TypeScript renderer ---\n${err.local}\n--- wallet contract ---\n${err.contract}`;
  }
  if (err instanceof Qcs1Error) return `${err.code}: ${err.message}`;
  if (err instanceof BaseError) {
    const reverted = err.walk((e) => e instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null;
    if (reverted?.data?.errorName) return `the contract refused: ${reverted.data.errorName}(${(reverted.data.args ?? []).map(String).join(", ")})`;
    return err.shortMessage;
  }
  return (err as Error)?.message ?? String(err);
}
