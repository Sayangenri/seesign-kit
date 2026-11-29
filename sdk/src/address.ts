/**
 * QoreChain accounts have two encodings of the same 20 bytes: 0x… (EVM) and
 * qor1… (bech32). These convert between them. Browser-safe (no Buffer).
 */
import { bech32 } from "@scure/base";
import { bytesToHex, getAddress, hexToBytes, type Address } from "viem";

export function qorToEvm(qor: string): Address {
  const { prefix, words } = bech32.decode(qor as `${string}1${string}`);
  if (prefix !== "qor") throw new Error(`not a qor1 address: ${qor}`);
  const bytes = bech32.fromWords(words);
  if (bytes.length !== 20) throw new Error(`not a 20-byte account: ${qor}`);
  return getAddress(bytesToHex(Uint8Array.from(bytes)));
}

export function evmToQor(evm: string): string {
  return bech32.encode("qor", bech32.toWords(hexToBytes(getAddress(evm))));
}

/** The same account, whichever encoding each side uses. */
export function sameAccount(a: string, b: string): boolean {
  const evm = (x: string) => (x.startsWith("qor1") ? qorToEvm(x) : getAddress(x));
  return evm(a) === evm(b);
}
