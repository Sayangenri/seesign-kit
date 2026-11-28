/**
 * S1 check: what QoreX's signArbitrary returned, verified off chain.
 *
 * 1. The text is printable ASCII plus LF only (the QCS-1 alphabet).
 * 2. The ML-DSA-87 part decodes to 4,627 bytes, algorithm id 1.
 * 3. @qorechain/qoresign verifyMessageWithChain checks both layers against the
 *    key registered on chain for the signer.
 * 4. A local FIPS 204 verify (@noble/post-quantum) under the key read from the
 *    pqcKeyStatus precompile: true over prefix || text, false over the bare text.
 */
import { ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { verifyMessageWithChain } from "@qorechain/qoresign/network";
import { hexToBytes } from "viem";
import { CHAIN_ID, MSG_PREFIX, REST, loadResult, ownerEvm, ownerQor, readKeyStatus, saveResult } from "./lib.js";

type S1 = {
  outcome: string;
  text: string;
  signature?: { signatureType?: string; pq?: { algorithmId?: number; signature?: string }; classical?: { keyType?: string } };
  key?: { bech32Address?: string };
  capabilities?: unknown;
  walletVerify?: unknown;
  error?: unknown;
};

const s1 = loadResult<S1>("s1-signarbitrary");
if (s1.outcome !== "signed") {
  console.log(`S1 outcome: ${s1.outcome} ${JSON.stringify(s1.error ?? "")}`);
  saveResult("s1-check", { pass: false, outcome: s1.outcome, error: s1.error ?? null });
  process.exit(0);
}

const text = s1.text;
const asciiOk = /^[\x20-\x7e\n]+$/.test(text);
const lines = text.split("\n").length;
const pqSig = Uint8Array.from(Buffer.from(s1.signature?.pq?.signature ?? "", "base64"));
const signer = s1.key?.bech32Address ?? "";

let chainVerify: string;
try {
  await verifyMessageWithChain({ rest: REST, chainId: CHAIN_ID, signer, data: text, signature: s1.signature as never });
  chainVerify = "verified (both layers)";
} catch (err) {
  const e = err as { code?: string; message?: string };
  chainVerify = `FAILED ${e.code ?? ""} ${e.message ?? String(err)}`;
}

const ks = await readKeyStatus(ownerEvm());
const pubkey = hexToBytes(ks.decoded!.pubkey);
const enc = new TextEncoder();
// @noble/post-quantum 0.7: verify(signature, message, publicKey); default context is empty.
const localPrefixed = ml_dsa87.verify(pqSig, enc.encode(MSG_PREFIX + text), pubkey);
const localBare = ml_dsa87.verify(pqSig, enc.encode(text), pubkey);

const result = {
  signer,
  signerIsOwner: signer === ownerQor(),
  capabilities: s1.capabilities,
  signatureType: s1.signature?.signatureType,
  classicalKeyType: s1.signature?.classical?.keyType,
  pqAlgorithmId: s1.signature?.pq?.algorithmId,
  pqSignatureBytes: pqSig.length,
  textBytes: text.length,
  textLines: lines,
  textIsPrintableAsciiPlusLf: asciiOk,
  walletVerifyArbitrary: s1.walletVerify,
  verifyMessageWithChain: chainVerify,
  localVerifyPrefixed: localPrefixed,
  localVerifyBare: localBare,
};
result["pass" as keyof typeof result] = (pqSig.length === 4627 && localPrefixed && !localBare && chainVerify.startsWith("verified")) as never;
console.log(result);
console.log(`saved ${saveResult("s1-check", result)}`);
