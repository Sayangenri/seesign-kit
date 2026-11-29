import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { base64 } from "@scure/base";
import { describe, expect, it } from "vitest";
import { bytesToHex, decodeFunctionData, encodeFunctionData, getAddress, stringToBytes, stringToHex, type Address, type Hex } from "viem";
import {
  DIANA,
  NotInBookError,
  QorexError,
  SentenceMismatchError,
  encodeCancelAdd,
  encodeCreateWallet,
  encodeFinalizeAdd,
  encodePause,
  encodeRelay,
  encodeRemovePayee,
  encodeSetLimitClassical,
  encodeSignedCall,
  encodeUnpause,
  evmToQor,
  messageForSentence,
  messageToSign,
  pqcKeyStatusAbi,
  prepare,
  qorToEvm,
  qorexCanSign,
  readKeyStatus,
  render,
  renderIntent,
  sameAccount,
  seeSignFactoryAbi,
  seeSignWalletAbi,
  signWithQoreX,
  verifyMlDsa87,
  verifySentence,
  type ChainReader,
  type Envelope,
  type Intent,
  type QorexNative,
} from "../src/index.ts";
import { decodeVectorInput, type VectorFile } from "../src/vectors.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const vectors = JSON.parse(readFileSync(join(ROOT, "test-vectors", "qcs1.json"), "utf8")) as VectorFile;

// The owner's two QoreX accounts and account B (public addresses).
const OWNER = { evm: "0xbEf70088bFB30C3bc6c89d2eb5aE49080C6F24DC", qor: "qor1hmmspz9lkvxrh3kgn5htttjfpqxx7fxuzm2yl2" };
const ACCOUNT1 = { evm: "0x7Cee8c9b8d704898F9DFdB74e37692f4C6B86a83", qor: "qor10nhgexudwpyf37wlmd6wxa5j7nrts65rqvyzf5" };
const B = { evm: "0x7B4Be2cD435815335A29598c420A695203fd045c", qor: "qor10d979n2rtq2nxk3ftxxyyznf2gpl6pzuzkmrnm" };
const WALLET: Address = "0xC958A93fbe841bA1Dbc9927BCB6370E2CF55f571";
const ALICE: Address = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";

describe("renderIntent and messageToSign", () => {
  for (const v of vectors.vectors.filter((x) => x.expect.ok && x.appliesTo.includes("ts"))) {
    it(`match vector ${v.id}`, () => {
      if (!v.expect.ok) return;
      const { env, intent } = decodeVectorInput(v.input);
      expect(bytesToHex(renderIntent(env, intent))).toBe(v.expect.sentenceHex);
      expect(bytesToHex(messageToSign(env, intent))).toBe(v.expect.signedHex);
      expect(bytesToHex(messageForSentence(v.expect.sentence))).toBe(v.expect.signedHex);
    });
  }
});

describe("addresses", () => {
  it("converts both ways for the owner's accounts and account B", () => {
    for (const acc of [OWNER, ACCOUNT1, B]) {
      expect(qorToEvm(acc.qor)).toBe(acc.evm);
      expect(evmToQor(acc.evm)).toBe(acc.qor);
      expect(sameAccount(acc.qor, acc.evm.toLowerCase())).toBe(true);
    }
    expect(sameAccount(OWNER.qor, B.evm)).toBe(false);
    expect(() => qorToEvm("cosmos1hmmspz9lkvxrh3kgn5htttjfpqxx7fxu8zv3vr")).toThrow();
  });
});

describe("call encoders", () => {
  const sig = `0x${"ab".repeat(4627)}` as Hex;
  const token = { address: DIANA.tokens.fUSD.address, symbol: "fUSD", decimals: 6 };
  const cases: Array<[Intent, string]> = [
    [{ action: "TRANSFER", token, payee: { address: ALICE, label: "alice" }, amount: 5_000_000n }, "transfer"],
    [{ action: "ADD_PAYEE", payee: { address: ALICE, label: "alice" } }, "addPayee"],
    [{ action: "REMOVE_PAYEE", payee: { address: ALICE, label: "alice" } }, "removePayeeSigned"],
    [{ action: "CANCEL_ADD", payee: { address: ALICE, label: "alice" } }, "cancelAddSigned"],
    [{ action: "SET_LIMIT", token, limit: 100_000_000n }, "setLimit"],
    [{ action: "UPGRADE", newWallet: WALLET }, "upgrade"],
  ];
  for (const [intent, fn] of cases) {
    it(`${intent.action} calls ${fn} with the nonce, expiry and signature last`, () => {
      const data = encodeSignedCall(intent, 7n, 10_930_000n, sig);
      const decoded = decodeFunctionData({ abi: seeSignWalletAbi, data });
      expect(decoded.functionName).toBe(fn);
      const args = decoded.args as readonly unknown[];
      expect(args.slice(-3)).toEqual([7n, 10_930_000n, sig]);
    });
  }

  it("wraps a call for the factory relay", () => {
    const inner = encodeFinalizeAdd(ALICE);
    const decoded = decodeFunctionData({ abi: seeSignFactoryAbi, data: encodeRelay(WALLET, inner) });
    expect(decoded.functionName).toBe("relay");
    expect(decoded.args).toEqual([getAddress(WALLET), inner]);
    expect(decodeFunctionData({ abi: seeSignFactoryAbi, data: encodeCreateWallet(OWNER.evm) }).args).toEqual([OWNER.evm]);
  });

  it("encodes the classical safety calls", () => {
    const names = [encodeRemovePayee(ALICE), encodeCancelAdd(ALICE), encodeSetLimitClassical(ALICE, 1n), encodePause(), encodeUnpause()].map(
      (d) => decodeFunctionData({ abi: seeSignWalletAbi, data: d }).functionName,
    );
    expect(names).toEqual(["removePayee", "cancelAdd", "setLimitClassical", "pause", "unpause"]);
  });
});

describe("local ML-DSA-87 verification", () => {
  const fixture = JSON.parse(readFileSync(join(ROOT, "contracts", "test-ffi", "fixtures", "qorex-s1.json"), "utf8")) as {
    pubkey: Hex;
    signature: Hex;
    text: string;
  };

  it("accepts the real QoreX 0.4.5 signature from the spike, over prefix + text", () => {
    expect(verifySentence(fixture.pubkey, fixture.text, fixture.signature)).toBe(true);
  });

  it("rejects it for a changed text, the bare text, or another chain", () => {
    expect(verifySentence(fixture.pubkey, fixture.text.replace("5.00", "6.00"), fixture.signature)).toBe(false);
    expect(verifyMlDsa87(fixture.pubkey, stringToBytes(fixture.text), fixture.signature)).toBe(false);
    expect(verifySentence(fixture.pubkey, fixture.text, fixture.signature, "qorechain-vladi")).toBe(false);
  });

  it("returns false (does not throw) for wrong sizes", () => {
    expect(verifySentence(fixture.pubkey, fixture.text, "0x1234")).toBe(false);
    expect(verifySentence("0x00", fixture.text, fixture.signature)).toBe(false);
  });
});

// ---- QoreX ------------------------------------------------------------------------

/** A stand-in for window.qorex.native that signs as QoreX does: ML-DSA-87 over prefix + data. */
function fakeQorex(opts: { account?: string; capabilities?: readonly string[] | undefined; reject?: boolean; truncate?: boolean } = {}) {
  const keys = ml_dsa87.keygen(new Uint8Array(32).fill(7));
  const provider: QorexNative = {
    capabilities: "capabilities" in opts ? opts.capabilities : ["signAndBroadcast", "signArbitrary"],
    async enable(chainId) {
      if (chainId !== "qorechain-diana") throw new Error("QoreX: switch the network in QoreX itself");
    },
    async getKey() {
      return { bech32Address: opts.account ?? OWNER.qor, algo: "ethsecp256k1" };
    },
    async signArbitrary(chainId, _signer, data) {
      if (opts.reject) throw new Error("Request rejected by the user");
      const sig = ml_dsa87.sign(stringToBytes(`qorechain-msg-v1|${chainId}|${String(data)}`), keys.secretKey);
      return { signatureType: "ml-dsa-87-hybrid", pq: { algorithmId: 1, signature: base64.encode(opts.truncate ? sig.slice(1) : sig) } };
    },
  };
  return { provider, publicKey: keys.publicKey };
}

const env: Envelope = { evmChainId: 9800, wallet: WALLET, nonce: 3n, expiry: 11_000_000n };
const intent: Intent = { action: "ADD_PAYEE", payee: { address: ALICE, label: "alice" } };

describe("signWithQoreX", () => {
  it("returns the 4,627-byte ML-DSA-87 signature over prefix + sentence", async () => {
    const { provider, publicKey } = fakeQorex();
    const signed = await signWithQoreX({ env, intent }, { provider, expectedSigner: OWNER.evm });
    expect(signed.sentence).toBe(render(env, intent));
    expect((signed.signature.length - 2) / 2).toBe(4627);
    expect(signed.signer).toEqual({ qor: OWNER.qor, evm: OWNER.evm });
    expect(verifySentence(publicKey, signed.sentence, signed.signature)).toBe(true);
  });

  it("works with a QoreX build that declares no capabilities but has the method (app 1.2.0)", async () => {
    const { provider } = fakeQorex({ capabilities: undefined });
    expect(await qorexCanSign(provider)).toBe(true);
    await expect(signWithQoreX({ sentence: "SeeSign v1 | qorechain-diana" }, { provider })).resolves.toBeTruthy();
  });

  const fails = async (p: Promise<unknown>, code: string, text?: RegExp) => {
    const err = await p.then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(QorexError);
    expect((err as QorexError).code).toBe(code);
    if (text) expect((err as Error).message).toMatch(text);
  };

  it("points to the CLI signer when signArbitrary is not available", async () => {
    const { provider } = fakeQorex({ capabilities: ["signAndBroadcast"] });
    await fails(signWithQoreX({ env, intent }, { provider }), "SIGN_ARBITRARY_UNAVAILABLE", /pnpm seesign sign/);
  });

  it("says QoreX is missing when there is no provider", async () => {
    await fails(signWithQoreX({ env, intent }), "QOREX_NOT_FOUND", /pnpm seesign sign/);
  });

  it("refuses an account other than the wallet's owner", async () => {
    const { provider } = fakeQorex({ account: ACCOUNT1.qor });
    await fails(signWithQoreX({ env, intent }, { provider, expectedSigner: OWNER.evm }), "WRONG_ACCOUNT", /Select that account/);
  });

  it("explains a network QoreX is not on", async () => {
    const { provider } = fakeQorex();
    await fails(signWithQoreX({ env, intent }, { provider, chainId: "qorechain-vladi" }), "WRONG_NETWORK", /Testnet/);
  });

  it("reports a rejection and a malformed signature", async () => {
    await fails(signWithQoreX({ env, intent }, { provider: fakeQorex({ reject: true }).provider }), "REJECTED");
    await fails(signWithQoreX({ env, intent }, { provider: fakeQorex({ truncate: true }).provider }), "BAD_SIGNATURE");
  });
});

// ---- prepare ------------------------------------------------------------------------

/** A fake chain where the wallet's preview* answers with `contractRender` (honest by default). */
function fakeChain(opts: { labels?: Record<string, string>; pending?: Array<[Address, string]>; tamper?: boolean } = {}): ChainReader {
  const labels = opts.labels ?? { [getAddress(ALICE)]: "alice" };
  return {
    getBlockNumber: async () => 10_000_000n,
    readContract: (async (req: { address: Address; functionName: string; args?: readonly unknown[] }) => {
      const args = (req.args ?? []) as unknown[];
      const e = (nonce: bigint, expiry: bigint): Envelope => ({ evmChainId: 9800, wallet: getAddress(req.address), nonce, expiry });
      const answer = (s: string) => stringToHex(opts.tamper ? s.replace("5.00", "500.00") : s);
      switch (req.functionName) {
        case "nonce":
          return 4n;
        case "labelOf":
          return labels[getAddress(args[0] as Address)] ?? "";
        case "pendingPayees":
          return [(opts.pending ?? []).map((p) => p[0]), (opts.pending ?? []).map((p) => p[1]), (opts.pending ?? []).map(() => 0n)];
        case "symbol":
          return "fUSD";
        case "decimals":
          return 6;
        case "previewTransfer": {
          const [token, payee, amount, nonce, expiry] = args as [Address, Address, bigint, bigint, bigint];
          return answer(render(e(nonce, expiry), { action: "TRANSFER", token: { address: token, symbol: "fUSD", decimals: 6 }, payee: { address: payee, label: labels[getAddress(payee)]! }, amount }));
        }
        case "previewAddPayee": {
          const [payee, label, nonce, expiry] = args as [Address, string, bigint, bigint];
          return answer(render(e(nonce, expiry), { action: "ADD_PAYEE", payee: { address: payee, label } }));
        }
        case "previewCancelAdd": {
          const [payee, nonce, expiry] = args as [Address, bigint, bigint];
          const label = (opts.pending ?? []).find((p) => getAddress(p[0]) === getAddress(payee))![1];
          return answer(render(e(nonce, expiry), { action: "CANCEL_ADD", payee: { address: payee, label } }));
        }
        default:
          throw new Error(`fake chain: ${req.functionName} not handled`);
      }
    }) as unknown as ChainReader["readContract"],
  };
}

describe("prepare", () => {
  it("builds the intent from chain state and checks it against the contract's sentence", async () => {
    const p = await prepare(fakeChain(), WALLET, { action: "TRANSFER", token: DIANA.tokens.fUSD.address, payee: ALICE, amount: 5_000_000n });
    expect(p.env).toEqual({ evmChainId: 9800, wallet: WALLET, nonce: 4n, expiry: 10_000_300n });
    expect(p.sentence).toContain("TRANSFER 5.00 fUSD\ntoken\n0x97143B771D34ddb9130b807b135Ae675A5a963CA\nto @alice");
    expect(bytesToHex(p.message)).toBe(bytesToHex(messageForSentence(p.sentence)));
    const sig = `0x${"cd".repeat(4627)}` as Hex;
    expect(decodeFunctionData({ abi: seeSignWalletAbi, data: p.signedCall(sig) }).functionName).toBe("transfer");
    expect(decodeFunctionData({ abi: seeSignFactoryAbi, data: p.relayCall(sig) }).args?.[1]).toBe(p.signedCall(sig));
  });

  it("refuses to go on when the contract's sentence differs", async () => {
    const err = await prepare(fakeChain({ tamper: true }), WALLET, { action: "TRANSFER", token: DIANA.tokens.fUSD.address, payee: ALICE, amount: 5_000_000n }).catch((e) => e);
    expect(err).toBeInstanceOf(SentenceMismatchError);
    expect((err as SentenceMismatchError).contract).toContain("500.00");
  });

  it("refuses a payee that is not in the book", async () => {
    const err = await prepare(fakeChain({ labels: {} }), WALLET, { action: "TRANSFER", token: DIANA.tokens.fUSD.address, payee: ALICE, amount: 1n }).catch((e) => e);
    expect(err).toBeInstanceOf(NotInBookError);
  });

  it("reads a pending payee's label for CANCEL_ADD", async () => {
    const p = await prepare(fakeChain({ pending: [[ALICE, "alice"]] }), WALLET, { action: "CANCEL_ADD", payee: ALICE });
    expect(p.sentence).toContain("CANCEL_ADD @alice");
  });
});

describe("readKeyStatus", () => {
  it("decodes the four-output shape and says whether the key is ready", async () => {
    const pubkey = bytesToHex(new Uint8Array(2592).fill(1));
    const client = { readContract: async () => [true, 1, pubkey, true] } as unknown as ChainReader;
    expect(await readKeyStatus(client, OWNER.evm as Address)).toEqual({ registered: true, algorithmId: 1, pubkey, possessionProven: true, ready: true });
    const unproven = { readContract: async () => [true, 1, pubkey, false] } as unknown as ChainReader;
    expect((await readKeyStatus(unproven, OWNER.evm as Address)).ready).toBe(false);
    // The ABI used is our own four-output one.
    expect(pqcKeyStatusAbi[0].outputs).toHaveLength(4);
    expect(encodeFunctionData({ abi: pqcKeyStatusAbi, functionName: "pqcKeyStatus", args: [OWNER.evm as Address] })).toMatch(/^0x/);
  });
});

describe("network constants", () => {
  it("match deployments/diana.json", () => {
    const dep = JSON.parse(readFileSync(join(ROOT, "deployments", "diana.json"), "utf8")) as {
      evmChainId: number;
      contracts: { SeeSignFactory: { address: string; timelockSeconds: number }; MyEscrow: { address: string } };
    };
    expect(DIANA.evmChainId).toBe(dep.evmChainId);
    expect(DIANA.contracts.factory).toBe(dep.contracts.SeeSignFactory.address);
    expect(DIANA.contracts.escrow).toBe(dep.contracts.MyEscrow.address);
    expect(DIANA.timelockSeconds).toBe(dep.contracts.SeeSignFactory.timelockSeconds);
  });

  it("use checksummed token addresses", () => {
    for (const t of Object.values(DIANA.tokens)) expect(getAddress(t.address)).toBe(t.address);
  });
});
