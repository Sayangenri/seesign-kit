/**
 * QCS-1: the SeeSign clear-signing sentence, version 1. Reference renderer.
 *
 * This is the TypeScript half of the standard written down in SPEC.md. The
 * Solidity half (contracts/src/ClearSign.sol) must produce byte-identical
 * output for the same inputs; the shared vectors in test-vectors/qcs1.json and
 * a differential fuzz test hold both to that.
 *
 * Everything here is pure: no network, no clock, no randomness.
 */
import { getAddress } from "viem";

// ---- constants (SPEC.md §3) --------------------------------------------------

export const VERSION_TAG = "SeeSign v1";
export const MAX_SENTENCE_BYTES = 512;
export const MAX_LABEL_BYTES = 32;
export const MAX_SYMBOL_BYTES = 11;
export const MAX_DECIMALS = 36;
export const NATIVE_TOKEN = "0x0000000000000000000000000000000000000000";
export const NATIVE_SYMBOL = "QOR";
export const NATIVE_DECIMALS = 18;
export const MAX_UINT64 = (1n << 64n) - 1n;
export const MAX_UINT256 = (1n << 256n) - 1n;

/** EVM chain id to the chain name QCS-1 prints, the same name QoreX puts in its prefix. */
export const CHAIN_NAMES: Readonly<Record<number, string>> = Object.freeze({ 9800: "qorechain-diana" });

/** The domain QoreX `signArbitrary` (QoreSign message-signing-v1) puts before the data. */
export const signingPrefix = (chain: string) => `qorechain-msg-v1|${chain}|`;

export const ACTIONS = ["TRANSFER", "ADD_PAYEE", "REMOVE_PAYEE", "CANCEL_ADD", "SET_LIMIT", "UPGRADE"] as const;
export type Action = (typeof ACTIONS)[number];

// ---- errors (SPEC.md §6) -----------------------------------------------------

export const ERROR_CODES = [
  "UnsupportedChain",
  "UnknownAction",
  "BadAddress",
  "ZeroAddress",
  "BadLabel",
  "LabelTooLong",
  "BadSymbol",
  "BadDecimals",
  "ValueOutOfRange",
  "SentenceTooLong",
] as const;
export type Qcs1ErrorCode = (typeof ERROR_CODES)[number];

/** A call QCS-1 cannot render. A wallet must refuse it: there is no fallback. */
export class Qcs1Error extends Error {
  readonly code: Qcs1ErrorCode;
  constructor(code: Qcs1ErrorCode, detail: string) {
    super(`${code}: ${detail}`);
    this.name = "Qcs1Error";
    this.code = code;
  }
}

// ---- inputs --------------------------------------------------------------------

/** A token as the wallet sees it. `address` 0x0 means native QOR (symbol and decimals are then fixed). */
export interface Token {
  address: string;
  symbol: string;
  decimals: number;
}

/** A payee: its address and the label the wallet stores for it. */
export interface Payee {
  address: string;
  label: string;
}

export type Intent =
  | { action: "TRANSFER"; token: Token; payee: Payee; amount: bigint }
  | { action: "ADD_PAYEE"; payee: Payee }
  | { action: "REMOVE_PAYEE"; payee: Payee }
  | { action: "CANCEL_ADD"; payee: Payee }
  | { action: "SET_LIMIT"; token: Token; limit: bigint }
  | { action: "UPGRADE"; newWallet: string };

/** Fields every sentence carries besides the action. */
export interface Envelope {
  evmChainId: number;
  wallet: string;
  nonce: bigint;
  expiry: bigint;
}

// ---- field rules (SPEC.md §4) --------------------------------------------------

const utf8 = new TextEncoder();
const byteLength = (s: string) => utf8.encode(s).length;

export function chainName(evmChainId: number): string {
  const name = CHAIN_NAMES[evmChainId];
  if (!name) throw new Qcs1Error("UnsupportedChain", `EVM chain id ${evmChainId} has no QCS-1 chain name`);
  return name;
}

/**
 * A 20-byte address as EIP-55 text. Accepts lower, upper or correctly
 * checksummed mixed case; a mixed-case input with a wrong checksum is refused
 * (it is most likely a typo).
 */
export function canonicalAddress(input: string, what = "address"): string {
  if (typeof input !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(input)) {
    throw new Qcs1Error("BadAddress", `${what} is not a 0x-prefixed 20-byte hex address`);
  }
  const checksummed = getAddress(input.toLowerCase());
  const body = input.slice(2);
  if (/[a-f]/.test(body) && /[A-F]/.test(body) && checksummed !== input) {
    throw new Qcs1Error("BadAddress", `${what} has an invalid EIP-55 checksum`);
  }
  return checksummed;
}

function nonZeroAddress(input: string, what: string): string {
  const a = canonicalAddress(input, what);
  if (a === NATIVE_TOKEN) throw new Qcs1Error("ZeroAddress", `${what} is the zero address`);
  return a;
}

/** Labels: 1 to 32 bytes of [a-z0-9._-], starting with [a-z0-9], not starting with "0x". */
export function checkLabel(label: string): string {
  if (typeof label !== "string") throw new Qcs1Error("BadLabel", "label is not a string");
  const n = byteLength(label);
  if (n === 0) throw new Qcs1Error("BadLabel", "label is empty");
  if (n > MAX_LABEL_BYTES) throw new Qcs1Error("LabelTooLong", `label is ${n} bytes, the limit is ${MAX_LABEL_BYTES}`);
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(label)) {
    throw new Qcs1Error("BadLabel", "label may only use a-z, 0-9, '.', '_' and '-', and must start with a letter or digit");
  }
  if (label.startsWith("0x")) throw new Qcs1Error("BadLabel", "label may not start with 0x (it would read like an address)");
  return label;
}

/** Token symbols: 1 to 11 bytes of [A-Za-z0-9]. */
export function checkSymbol(symbol: string): string {
  if (typeof symbol !== "string" || !/^[A-Za-z0-9]{1,11}$/.test(symbol)) {
    throw new Qcs1Error("BadSymbol", "symbol must be 1 to 11 characters of A-Z, a-z, 0-9");
  }
  return symbol;
}

export function checkDecimals(decimals: number): number {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > MAX_DECIMALS) {
    throw new Qcs1Error("BadDecimals", `decimals must be an integer from 0 to ${MAX_DECIMALS}`);
  }
  return decimals;
}

function checkUint(value: bigint, max: bigint, what: string): bigint {
  if (typeof value !== "bigint" || value < 0n || value > max) {
    throw new Qcs1Error("ValueOutOfRange", `${what} is outside 0 to ${max}`);
  }
  return value;
}

/**
 * A token amount in base units as QCS-1 text (SPEC.md §4.4): integer part with
 * "," every three digits, then "." and the fraction with trailing zeros removed
 * but at least min(2, decimals) digits; no fraction when decimals is 0.
 */
export function formatAmount(value: bigint, decimals: number): string {
  checkDecimals(decimals);
  checkUint(value, MAX_UINT256, "amount");
  let int = value.toString();
  let frac = "";
  if (decimals > 0) {
    const digits = int.padStart(decimals + 1, "0");
    int = digits.slice(0, digits.length - decimals);
    frac = digits.slice(digits.length - decimals).replace(/0+$/, "").padEnd(Math.min(2, decimals), "0");
  }
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return frac ? `${grouped}.${frac}` : grouped;
}

/** The token lines of a sentence, plus the symbol and decimals its amount uses. */
function tokenBlock(token: Token): { lines: string[]; symbol: string; decimals: number } {
  const address = canonicalAddress(token.address, "token");
  if (address === NATIVE_TOKEN) {
    return { lines: [`token ${NATIVE_SYMBOL} (native)`], symbol: NATIVE_SYMBOL, decimals: NATIVE_DECIMALS };
  }
  const decimals = checkDecimals(token.decimals);
  const symbol = checkSymbol(token.symbol);
  return { lines: ["token", address], symbol, decimals };
}

// ---- rendering (SPEC.md §5) ----------------------------------------------------

/**
 * The QCS-1 sentence for an intent, as a string (printable ASCII and LF only).
 * Throws Qcs1Error for anything it cannot render; never renders a fallback.
 */
export function render(env: Envelope, intent: Intent): string {
  const chain = chainName(env.evmChainId);
  const wallet = nonZeroAddress(env.wallet, "wallet");
  const lines = [`${VERSION_TAG} | ${chain}`, "wallet", wallet];

  switch (intent.action) {
    case "TRANSFER": {
      const t = tokenBlock(intent.token);
      const amount = formatAmount(intent.amount, t.decimals);
      const label = checkLabel(intent.payee.label);
      const payee = nonZeroAddress(intent.payee.address, "payee");
      lines.push(`TRANSFER ${amount} ${t.symbol}`, ...t.lines, `to @${label}`, payee);
      break;
    }
    case "ADD_PAYEE":
    case "REMOVE_PAYEE":
    case "CANCEL_ADD": {
      const label = checkLabel(intent.payee.label);
      const payee = nonZeroAddress(intent.payee.address, "payee");
      lines.push(`${intent.action} @${label}`, payee);
      break;
    }
    case "SET_LIMIT": {
      const t = tokenBlock(intent.token);
      const limit = formatAmount(intent.limit, t.decimals);
      lines.push(`SET_LIMIT ${limit} ${t.symbol} per day`, ...t.lines);
      break;
    }
    case "UPGRADE": {
      const target = nonZeroAddress(intent.newWallet, "new wallet");
      lines.push("UPGRADE move all funds to new wallet", target);
      break;
    }
    default: {
      const action = String((intent as { action?: unknown }).action);
      throw new Qcs1Error("UnknownAction", `"${action}" is not a QCS-1 action; unrenderable calls are refused`);
    }
  }

  const nonce = checkUint(env.nonce, MAX_UINT64, "nonce");
  const expiry = checkUint(env.expiry, MAX_UINT64, "expiry");
  lines.push(`nonce ${nonce} | expires block ${expiry}`);

  const sentence = lines.join("\n");
  const n = byteLength(sentence);
  if (n > MAX_SENTENCE_BYTES) throw new Qcs1Error("SentenceTooLong", `sentence is ${n} bytes, the limit is ${MAX_SENTENCE_BYTES}`);
  return sentence;
}

/** The sentence as bytes. */
export function renderBytes(env: Envelope, intent: Intent): Uint8Array {
  return utf8.encode(render(env, intent));
}

/** The exact bytes the ML-DSA-87 key signs: the QoreSign prefix, then the sentence. */
export function signedMessage(env: Envelope, intent: Intent): string {
  return signingPrefix(chainName(env.evmChainId)) + render(env, intent);
}

// ---- wallet rules shared with the contract (SPEC.md §7) -------------------------

/** An intent is live while the current block is at or before its expiry block. */
export function isLive(expiry: bigint, currentBlock: bigint): boolean {
  checkUint(expiry, MAX_UINT64, "expiry");
  checkUint(currentBlock, MAX_UINT64, "current block");
  return currentBlock <= expiry;
}

/**
 * Two different addresses whose first 4 and last 4 hex characters match,
 * ignoring case. The same address twice is not a lookalike.
 */
export function isLookalike(a: string, b: string): boolean {
  const x = canonicalAddress(a, "first address").slice(2).toLowerCase();
  const y = canonicalAddress(b, "second address").slice(2).toLowerCase();
  if (x === y) return false;
  return x.slice(0, 4) === y.slice(0, 4) && x.slice(-4) === y.slice(-4);
}
