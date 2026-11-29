/**
 * The bytes SeeSign works with: the QCS-1 sentence the contract rebuilds, and the
 * message the owner's ML-DSA-87 key signs (QoreSign message-signing-v1, exactly
 * what QoreX signArbitrary signs).
 */
import { bytesToHex, stringToBytes, type Hex } from "viem";
import { chainName, render, signingPrefix, type Envelope, type Intent } from "./qcs1.ts";

/** The exact QCS-1 sentence bytes for an intent: byte-identical to ClearSign.sol. */
export function renderIntent(env: Envelope, intent: Intent): Uint8Array {
  return stringToBytes(render(env, intent));
}

/** "qorechain-msg-v1|qorechain-diana|" + sentence: the bytes the ML-DSA-87 key signs. */
export function messageToSign(env: Envelope, intent: Intent): Uint8Array {
  return stringToBytes(signingPrefix(chainName(env.evmChainId)) + render(env, intent));
}

/** The same, for a sentence you already have (for example the contract's preview). */
export function messageForSentence(sentence: string | Uint8Array, chain = "qorechain-diana"): Uint8Array {
  const body = typeof sentence === "string" ? stringToBytes(sentence) : sentence;
  return new Uint8Array([...stringToBytes(signingPrefix(chain)), ...body]);
}

export const toHex = (bytes: Uint8Array): Hex => bytesToHex(bytes);
