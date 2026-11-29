/**
 * Local ML-DSA-87 (FIPS 204) verification, for a relayer's pre-check or a CLI.
 * The chain's pqcVerify precompile is what counts; this gives the same answer
 * off chain.
 */
import { ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { hexToBytes, type Hex } from "viem";
import { messageForSentence } from "./message.ts";

export const ML_DSA_87_PUBLIC_KEY_BYTES = 2592;
export const ML_DSA_87_SIGNATURE_BYTES = 4627;

const bytes = (x: Uint8Array | Hex) => (typeof x === "string" ? hexToBytes(x) : x);

/** Plain ML-DSA-87 verification over `message` (empty context), as pqcVerify does it. */
export function verifyMlDsa87(publicKey: Uint8Array | Hex, message: Uint8Array, signature: Uint8Array | Hex): boolean {
  const pk = bytes(publicKey);
  const sig = bytes(signature);
  if (pk.length !== ML_DSA_87_PUBLIC_KEY_BYTES || sig.length !== ML_DSA_87_SIGNATURE_BYTES) return false;
  try {
    return ml_dsa87.verify(sig, message, pk);
  } catch {
    return false;
  }
}

/** Verifies a signature over "qorechain-msg-v1|<chain>|" + sentence, as the wallet does. */
export function verifySentence(
  publicKey: Uint8Array | Hex,
  sentence: string | Uint8Array,
  signature: Uint8Array | Hex,
  chain = "qorechain-diana",
): boolean {
  return verifyMlDsa87(publicKey, messageForSentence(sentence, chain), signature);
}
