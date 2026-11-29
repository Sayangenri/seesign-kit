/** Parsing what a person types: amounts, tokens, addresses, signatures and the shape of a sentence. */
import { DIANA, ML_DSA_87_PUBLIC_KEY_BYTES, ML_DSA_87_SIGNATURE_BYTES, qorToEvm } from "@seesign/kit";
import { bytesToHex, getAddress, isAddress, type Address, type Hex } from "viem";

/** A mistake in how the command was called (exit code 2, with the usage text). */
export class UsageError extends Error {
  override name = "UsageError";
}

/** A 0x or qor1 account address, as a checksummed 0x address. */
export function accountAddress(text: string): Address {
  const t = text.trim();
  if (t.toLowerCase().startsWith("qor1")) return qorToEvm(t.toLowerCase());
  return address(t, "the address");
}

/**
 * An ML-DSA-87 signature, as 0x hex or as base64 (what QoreX's signArbitrary
 * returns in pq.signature). It must be exactly 4,627 bytes.
 */
export function parseSignature(text: string): Hex {
  const t = text.trim();
  let bytes: Uint8Array;
  if (/^0x[0-9a-fA-F]*$/.test(t) && t.length % 2 === 0) bytes = Buffer.from(t.slice(2), "hex");
  else if (/^[A-Za-z0-9+/]+={0,2}$/.test(t) && t.length % 4 === 0) bytes = Buffer.from(t, "base64");
  else throw new Error("the signature must be 0x hex or base64");
  if (bytes.length !== ML_DSA_87_SIGNATURE_BYTES) {
    throw new Error(`an ML-DSA-87 signature is ${ML_DSA_87_SIGNATURE_BYTES.toLocaleString("en-US")} bytes; this one is ${bytes.length.toLocaleString("en-US")}`);
  }
  return bytesToHex(bytes);
}

/** An ML-DSA-87 public key in 0x hex (2,592 bytes). */
export function parsePublicKey(text: string): Hex {
  const t = text.trim();
  if (!/^0x[0-9a-fA-F]*$/.test(t) || (t.length - 2) / 2 !== ML_DSA_87_PUBLIC_KEY_BYTES) {
    throw new Error(`an ML-DSA-87 public key is 0x followed by ${ML_DSA_87_PUBLIC_KEY_BYTES.toLocaleString("en-US")} bytes of hex`);
  }
  return t.toLowerCase() as Hex;
}

/** "5", "0.025", "1000.50" to base units. No separators, no more decimals than the token has. */
export function parseAmount(text: string, decimals: number): bigint {
  const t = text.trim();
  if (!/^\d+(\.\d+)?$/.test(t)) throw new Error(`"${text}" is not an amount (digits and at most one ".", no separators)`);
  const [int, frac = ""] = t.split(".");
  if (frac.length > decimals) throw new Error(`"${text}" has more than ${decimals} decimals`);
  return BigInt(int! + frac.padEnd(decimals, "0"));
}

/** A fest token by symbol (QOR, fUSD, fETH, fBTC) or any 0x token address. */
export function tokenAddress(symbolOrAddress: string): Address {
  const s = symbolOrAddress.trim();
  const known = Object.values(DIANA.tokens).find((t) => t.symbol.toLowerCase() === s.toLowerCase());
  if (known) return known.address as Address;
  if (isAddress(s)) return getAddress(s);
  throw new Error(`"${symbolOrAddress}" is neither QOR, fUSD, fETH, fBTC nor a 0x token address`);
}

export function address(text: string | undefined, what: string): Address {
  if (!text || !isAddress(text.trim())) throw new Error(`${what} must be a 0x address`);
  return getAddress(text.trim());
}

/**
 * The CLI signs SeeSign sentences for qorechain-diana and nothing else: printable
 * ASCII and LF, the QCS-1 header, the wallet lines, the nonce line, at most 512 bytes.
 */
export function assertQcs1Sentence(sentence: string): void {
  const fail = (why: string) => {
    throw new Error(`not a SeeSign QCS-1 sentence (${why}); the CLI only signs those`);
  };
  if (!/^[\x20-\x7e\n]+$/.test(sentence)) fail("only printable ASCII and line feeds are allowed");
  if (new TextEncoder().encode(sentence).length > 512) fail("longer than 512 bytes");
  const lines = sentence.split("\n");
  if (lines[0] !== "SeeSign v1 | qorechain-diana") fail('the first line must be "SeeSign v1 | qorechain-diana"');
  if (lines[1] !== "wallet" || !/^0x[0-9a-fA-F]{40}$/.test(lines[2] ?? "")) fail("the wallet lines are missing");
  if (lines.length < 6 || !/^nonce \d+ \| expires block \d+$/.test(lines.at(-1)!)) fail("the last line must be the nonce and expiry");
}
