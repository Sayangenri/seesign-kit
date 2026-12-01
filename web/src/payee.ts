import { qorToEvm } from "@seesign/kit";
import { getAddress, isAddress, type Address } from "viem";

/**
 * A payee typed as 0x… or as its qor1… spelling (QoreX shows qor1…), as a
 * checksummed 0x address. Both spell the same 20 bytes; QCS-1 sentences print
 * the 0x form. Undefined when the input is neither.
 */
export function payeeAddress(input: string): Address | undefined {
  const t = input.trim();
  if (/^qor1/i.test(t)) {
    try {
      return qorToEvm(t.toLowerCase());
    } catch {
      return undefined;
    }
  }
  return isAddress(t) ? getAddress(t) : undefined;
}
