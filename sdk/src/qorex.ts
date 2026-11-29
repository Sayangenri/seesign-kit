/**
 * Signing a QCS-1 sentence with QoreX (`window.qorex.native.signArbitrary`).
 *
 * QoreX signs "qorechain-msg-v1|<chain>|" + data with the account's ML-DSA-87 key
 * (QoreSign message-signing-v1) and shows the user the whole text first. The
 * ML-DSA-87 part (`pq.signature`, 4,627 bytes) is what the wallet contract checks.
 *
 * The published @qorechain/qorex-types 0.1.0 types `signArbitrary` as
 * `Promise<never>` ("refused in current builds"), which is out of date (QoreX
 * extension 0.4.5 signs), so this module defines its own minimal types.
 * It never asks for, and never handles, a recovery phrase or a key.
 */
import { base64 } from "@scure/base";
import { bytesToHex, type Address, type Hex } from "viem";
import { qorToEvm, sameAccount } from "./address.ts";
import { render, type Envelope, type Intent } from "./qcs1.ts";

export interface QorexKey {
  bech32Address: string;
  algo?: string;
  name?: string;
}

export interface QorexArbitrarySignature {
  signatureType: string;
  classical?: { keyType: string; publicKey: string; signature: string };
  pq?: { algorithmId: number; signature: string };
  pub_key?: { type: string; value: string };
  signature?: string;
}

/** The subset of `window.qorex.native` used here. */
export interface QorexNative {
  capabilities?: readonly string[] | (() => Promise<readonly string[]>);
  enable(chainId: string): Promise<unknown>;
  getKey(chainId: string): Promise<QorexKey>;
  signArbitrary?(chainId: string, signer: string, data: string | Uint8Array): Promise<QorexArbitrarySignature>;
}

export type QorexErrorCode =
  | "QOREX_NOT_FOUND"
  | "SIGN_ARBITRARY_UNAVAILABLE"
  | "WRONG_NETWORK"
  | "WRONG_ACCOUNT"
  | "REJECTED"
  | "BAD_SIGNATURE";

export class QorexError extends Error {
  constructor(
    readonly code: QorexErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "QorexError";
  }
}

export const CLI_HINT =
  'sign from a terminal with the SeeSign CLI instead: pnpm seesign sign "<sentence>" in the SeeSign Kit repository (testnet keys only, never a real recovery phrase)';

/** The QoreX native provider on this page, if there is one. */
export function findQorex(): QorexNative | undefined {
  return (globalThis as { qorex?: { native?: QorexNative } }).qorex?.native;
}

/** Whether this QoreX build can sign messages with ML-DSA-87. */
export async function qorexCanSign(provider: QorexNative): Promise<boolean> {
  const caps = typeof provider.capabilities === "function" ? await provider.capabilities() : provider.capabilities;
  // QoreX app 1.2.0 has the method but declares no capabilities; fall back to the method itself.
  if (Array.isArray(caps)) return caps.includes("signArbitrary");
  return typeof provider.signArbitrary === "function";
}

export interface QorexSigned {
  sentence: string;
  /** The ML-DSA-87 signature (4,627 bytes) the wallet contract verifies. */
  signature: Hex;
  signer: { qor: string; evm: Address };
  /** Everything QoreX returned, including the ADR-36 classical half. */
  raw: QorexArbitrarySignature;
}

/**
 * Asks QoreX to sign a QCS-1 sentence. Pass a sentence you already checked (for
 * example `prepare(...).sentence`), or an envelope and intent to render here.
 * With `expectedSigner` (the wallet's owner, 0x… or qor1…), refuses to sign with
 * any other account.
 */
export async function signWithQoreX(
  input: { sentence: string } | { env: Envelope; intent: Intent },
  opts: { provider?: QorexNative; expectedSigner?: string; chainId?: string } = {},
): Promise<QorexSigned> {
  const chainId = opts.chainId ?? "qorechain-diana";
  const provider = opts.provider ?? findQorex();
  if (!provider) {
    throw new QorexError("QOREX_NOT_FOUND", `QoreX was not found on this page. Install it or enable it for this site, or ${CLI_HINT}.`);
  }
  if (!(await qorexCanSign(provider)) || typeof provider.signArbitrary !== "function") {
    throw new QorexError(
      "SIGN_ARBITRARY_UNAVAILABLE",
      `This QoreX cannot sign SeeSign sentences (signArbitrary is not available). Update QoreX (extension 0.4.0 or later, app 1.2.1 or later), or ${CLI_HINT}.`,
    );
  }
  const sentence = "sentence" in input ? input.sentence : render(input.env, input.intent);

  let key: QorexKey;
  try {
    await provider.enable(chainId);
    key = await provider.getKey(chainId);
  } catch (err) {
    throw new QorexError("WRONG_NETWORK", `QoreX did not open ${chainId}: switch QoreX to Testnet and try again (${errorText(err)}).`);
  }
  if (opts.expectedSigner && !sameAccount(key.bech32Address, opts.expectedSigner)) {
    throw new QorexError(
      "WRONG_ACCOUNT",
      `QoreX has ${key.bech32Address} selected, but this wallet belongs to ${opts.expectedSigner}. Select that account in QoreX.`,
    );
  }

  let raw: QorexArbitrarySignature;
  try {
    raw = await provider.signArbitrary(chainId, key.bech32Address, sentence);
  } catch (err) {
    throw new QorexError("REJECTED", `QoreX did not sign: ${errorText(err)}`);
  }

  const pq = raw?.pq;
  let sig: Uint8Array | undefined;
  try {
    sig = pq?.signature ? base64.decode(pq.signature) : undefined;
  } catch {
    sig = undefined;
  }
  if (raw?.signatureType !== "ml-dsa-87-hybrid" || pq?.algorithmId !== 1 || sig?.length !== 4627) {
    throw new QorexError("BAD_SIGNATURE", "QoreX returned a signature that is not a 4,627-byte ML-DSA-87 signature.");
  }
  return { sentence, signature: bytesToHex(sig), signer: { qor: key.bech32Address, evm: qorToEvm(key.bech32Address) }, raw };
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
