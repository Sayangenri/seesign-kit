/**
 * The shape of test-vectors/qcs1.json, and the decoder from a vector's flat
 * input to an (envelope, intent) pair.
 *
 * Inputs are flat and every key is present in every vector (unused ones hold
 * neutral values), with keys in alphabetical order, so the Solidity
 * conformance test can read them with plain JSON paths.
 */
import type { Envelope, Intent } from "./qcs1.ts";

export interface VectorInput {
  /** One of the QCS-1 actions, or anything else to test refusal. */
  action: string;
  /** Base units: the TRANSFER amount, or the SET_LIMIT daily limit. Decimal string. */
  amount: string;
  evmChainId: number;
  /** Expiry block, decimal string. */
  expiry: string;
  /** UPGRADE target. */
  newWallet: string;
  /** Wallet nonce, decimal string. */
  nonce: string;
  payeeAddress: string;
  payeeLabel: string;
  /** 0x0 for native QOR. */
  tokenAddress: string;
  tokenDecimals: number;
  tokenSymbol: string;
  wallet: string;
}

export type VectorExpect =
  | { ok: true; sentence: string; sentenceHex: string; bytes: number; signedHex: string; live?: boolean }
  | { ok: false; error: string };

export interface Vector {
  id: string;
  description: string;
  /** "ts" and/or "sol": TS-only vectors test string inputs a typed Solidity call cannot carry. */
  appliesTo: Array<"ts" | "sol">;
  input: VectorInput;
  /** Present when the vector also tests the expiry rule. */
  context?: { currentBlock: string };
  expect: VectorExpect;
}

export interface LookalikeVector {
  id: string;
  description: string;
  a: string;
  b: string;
  lookalike: boolean;
}

export interface VectorFile {
  name: string;
  spec: string;
  specVersion: string;
  generatedBy: string;
  chain: { name: string; evmChainId: number };
  prefix: string;
  vectors: Vector[];
  lookalike: LookalikeVector[];
}

export function decodeVectorInput(v: VectorInput): { env: Envelope; intent: Intent } {
  const env: Envelope = { evmChainId: v.evmChainId, wallet: v.wallet, nonce: BigInt(v.nonce), expiry: BigInt(v.expiry) };
  const token = { address: v.tokenAddress, symbol: v.tokenSymbol, decimals: v.tokenDecimals };
  const payee = { address: v.payeeAddress, label: v.payeeLabel };
  switch (v.action) {
    case "TRANSFER":
      return { env, intent: { action: "TRANSFER", token, payee, amount: BigInt(v.amount) } };
    case "ADD_PAYEE":
    case "REMOVE_PAYEE":
    case "CANCEL_ADD":
      return { env, intent: { action: v.action, payee } };
    case "SET_LIMIT":
      return { env, intent: { action: "SET_LIMIT", token, limit: BigInt(v.amount) } };
    case "UPGRADE":
      return { env, intent: { action: "UPGRADE", newWallet: v.newWallet } };
    default:
      return { env, intent: { action: v.action } as unknown as Intent };
  }
}
