/**
 * The CLI, offline: a fake terminal, a fake qorechain-diana and a fake relayer.
 * Signatures are real ML-DSA-87 (FIPS 204) signatures from throwaway keys.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deriveUnifiedAccount, generateMnemonic, generatePqcRecoveryCode, unifiedAccountFromSeed } from "@qorechain/sdk";
import { DIANA, NATIVE_TOKEN, render, seeSignWalletAbi, verifySentence, type Envelope } from "@seesign/kit";
import { bytesToHex, decodeFunctionData, getAddress, hexToBytes, parseEther, stringToBytes, type Address, type Hex } from "viem";
import { generatePrivateKey } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { run } from "../src/cli.ts";
import { accountAddress, assertQcs1Sentence, parseAmount, parseSignature, tokenAddress } from "../src/input.ts";
import type { ChainClient, Io } from "../src/io.ts";
import { gitWouldCommit, initKeyFile, loadKey, type Env } from "../src/key.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const VECTORS = JSON.parse(readFileSync(join(ROOT, "test-vectors", "qcs1.json"), "utf8")) as {
  vectors: { id: string; expect: { ok: boolean; sentence?: string } }[];
};
const SENTENCES = VECTORS.vectors.filter((v) => v.expect.ok).map((v) => v.expect.sentence!);
const S1 = JSON.parse(readFileSync(join(ROOT, "contracts", "test-ffi", "fixtures", "qorex-s1.json"), "utf8")) as {
  text: string;
  pubkey: Hex;
  signature: Hex;
  signer: Address;
  signerQor: string;
};

const KEY = generatePrivateKey();
const CODE = generatePqcRecoveryCode();
const ACC = unifiedAccountFromSeed(hexToBytes(KEY), { recoveryCode: CODE });
const ENV: Env = { SEESIGN_PRIVATE_KEY: KEY, SEESIGN_PQC_RECOVERY_CODE: CODE };
const OTHER = unifiedAccountFromSeed(hexToBytes(generatePrivateKey()), { recoveryCode: generatePqcRecoveryCode() });

const WALLET = getAddress("0xd1220a0cf47c7b9be7a2e6ba89f429762e7b9adb");
const ALICE = getAddress("0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed");
const BOB = getAddress("0xfb6916095ca1df60bb79ce92ce3ea74c37c5d359");
const ALICE_TWIN = getAddress("0x5aae1234567890abcdef1234567890abcdefeaed");
const QOR = DIANA.tokens.QOR;
const HASH = `0x${"ab".repeat(32)}` as Hex;

// ------------------------------------------------------------------ fakes

function fakeIo(o: { env?: Env; confirm?: boolean; files?: Record<string, string>; stdin?: string; client?: ChainClient; fetch?: typeof fetch } = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const asked: string[] = [];
  const io: Io = {
    env: o.env ?? {},
    out: (t) => void out.push(t),
    err: (t) => void err.push(t),
    async confirm(q) {
      asked.push(q);
      if (o.confirm === undefined) throw new Error("there is no terminal to confirm on");
      return o.confirm;
    },
    stdin: async () => o.stdin ?? "",
    readFile(path) {
      const f = o.files?.[path];
      if (f === undefined) throw new Error(`ENOENT: ${path}`);
      return f;
    },
    fetch: o.fetch ?? (async () => Promise.reject(new Error("no network in tests"))),
    client() {
      if (!o.client) throw new Error("no chain in tests");
      return o.client;
    },
  };
  return { io, asked, stdout: () => out.join("\n"), stderr: () => err.join("\n") };
}

/** A SeeSign wallet on a fake qorechain-diana; preview* renders with the TypeScript renderer. */
function fakeChain(o: { chainId?: number; ownerKey?: Hex; registered?: boolean; nonce?: bigint; payees?: [Address, string][] } = {}): ChainClient {
  const payees = o.payees ?? [
    [ALICE, "alice"],
    [BOB, "bob"],
  ];
  const label = (a: unknown) => payees.find(([x]) => x === getAddress(a as Address))?.[1] ?? "";
  const token = (a: unknown) => Object.values(DIANA.tokens).find((t) => getAddress(t.address) === getAddress(a as Address))!;
  const env = (args: readonly unknown[]): Envelope => ({ evmChainId: 9800, wallet: WALLET, nonce: args.at(-2) as bigint, expiry: args.at(-1) as bigint });
  const hex = (s: string) => bytesToHex(stringToBytes(s));
  const readContract = async ({ address, functionName, args = [] }: { address: Address; functionName: string; args?: readonly unknown[] }) => {
    if (address.toLowerCase() === DIANA.precompiles.pqcKeyStatus) {
      return [o.registered ?? true, 1, o.ownerKey ?? bytesToHex(ACC.pqc.publicKey), true];
    }
    if (getAddress(address) !== WALLET) {
      if (functionName === "symbol") return token(address).symbol;
      if (functionName === "decimals") return token(address).decimals;
    }
    switch (functionName) {
      case "nonce":
        return o.nonce ?? 7n;
      case "owner":
        return getAddress(ACC.evm);
      case "labelOf":
        return label(args[0]);
      case "payees":
        return [payees.map((p) => p[0]), payees.map((p) => p[1])];
      case "pendingPayees":
        return [[], [], []];
      case "previewTransfer": {
        const t = token(args[0]);
        return hex(render(env(args), { action: "TRANSFER", token: { ...t }, payee: { address: args[1] as Address, label: label(args[1]) }, amount: args[2] as bigint }));
      }
      case "previewAddPayee":
        return hex(render(env(args), { action: "ADD_PAYEE", payee: { address: args[0] as Address, label: args[1] as string } }));
      case "previewSetLimit":
        return hex(render(env(args), { action: "SET_LIMIT", token: { ...token(args[0]) }, limit: args[1] as bigint }));
      case "previewUpgrade":
        return hex(render(env(args), { action: "UPGRADE", newWallet: args[0] as Address }));
    }
    throw new Error(`the fake chain has no ${functionName}`);
  };
  return { getChainId: async () => o.chainId ?? 9800, getBlockNumber: async () => 1_000n, getBalance: async () => 0n, readContract } as unknown as ChainClient;
}

function fakeRelayer(reply: (body: Record<string, unknown>, path: string) => { status?: number; json: unknown }) {
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(url)).pathname;
    const body = JSON.parse(String(init?.body ?? "null")) as Record<string, unknown>;
    calls.push({ path, body });
    const r = reply(body, path);
    return new Response(JSON.stringify(r.json), { status: r.status ?? 200, headers: { "content-type": "application/json" } });
  }) as typeof globalThis.fetch;
  return { fetch: fakeFetch, calls };
}

const onChain = (status: "success" | "reverted", error?: string) => ({
  json: { status, hash: HASH, explorer: `${DIANA.explorer}/tx/${HASH}`, gasUsed: "250000", block: "1001", function: "transfer", drill: false, ...(error ? { error } : {}) },
});

const transferSentence = (amount: bigint, to: Address, label: string, nonce = 7n) =>
  render({ evmChainId: 9800, wallet: WALLET, nonce, expiry: 1_300n }, { action: "TRANSFER", token: { ...QOR }, payee: { address: to, label }, amount });

// ------------------------------------------------------------------ input

describe("input", () => {
  it("parses amounts by the token's decimals, refusing separators and extra decimals", () => {
    expect(parseAmount("5", 18)).toBe(5n * 10n ** 18n);
    expect(parseAmount("0.025", 6)).toBe(25_000n);
    expect(parseAmount("1000.50", 2)).toBe(100_050n);
    expect(parseAmount("0", 8)).toBe(0n);
    for (const bad of ["1,000", "1.", ".5", "-1", "1e3", "", "0x10", "1 000"]) expect(() => parseAmount(bad, 6)).toThrow();
    expect(() => parseAmount("0.1234567", 6)).toThrow(/more than 6 decimals/);
  });

  it("knows the fest tokens by symbol and accepts any checksummed token address", () => {
    expect(tokenAddress("fusd")).toBe(DIANA.tokens.fUSD.address);
    expect(tokenAddress("QOR")).toBe(NATIVE_TOKEN);
    expect(tokenAddress(DIANA.tokens.fBTC.address.toLowerCase())).toBe(DIANA.tokens.fBTC.address);
    expect(() => tokenAddress("USDC")).toThrow();
  });

  it("accepts every valid QCS-1 test vector and nothing else", () => {
    expect(SENTENCES.length).toBeGreaterThan(20);
    for (const s of SENTENCES) expect(() => assertQcs1Sentence(s)).not.toThrow();
    const s = SENTENCES[0]!;
    const bad = [
      "hello",
      s.replace("qorechain-diana", "qorechain-vladi"),
      s.replaceAll("\n", "\r\n"),
      s.replace("TRANSFER", "TRANSFÉR"),
      s.split("\n").slice(0, -1).join("\n"),
      `${s}\n`,
      s.replace(/^wallet$/m, "wallet:"),
      `${s.slice(0, s.lastIndexOf("\n"))}\n${"x".repeat(500)}\n${s.slice(s.lastIndexOf("\n") + 1)}`,
    ];
    for (const b of bad) expect(() => assertQcs1Sentence(b)).toThrow(/not a SeeSign QCS-1 sentence/);
  });

  it("reads signatures as hex or base64, exactly 4,627 bytes", () => {
    expect(parseSignature(S1.signature)).toBe(S1.signature.toLowerCase());
    expect(parseSignature(Buffer.from(S1.signature.slice(2), "hex").toString("base64"))).toBe(S1.signature.toLowerCase());
    expect(() => parseSignature(S1.signature.slice(0, -2))).toThrow(/4,627 bytes/);
    expect(() => parseSignature("not a signature")).toThrow();
  });

  it("reads accounts as 0x or qor1", () => {
    expect(accountAddress(S1.signerQor)).toBe(S1.signer);
    expect(accountAddress(S1.signer.toLowerCase())).toBe(S1.signer);
    expect(() => accountAddress("qor1nope")).toThrow();
  });
});

// ------------------------------------------------------------------ keys

describe("the testnet key", () => {
  it("loads a private key and QRC1 code from the environment", async () => {
    const k = await loadKey(ENV);
    expect(k.account.evm).toBe(ACC.evm);
    expect(bytesToHex(k.account.pqc.publicKey)).toBe(bytesToHex(ACC.pqc.publicKey));
    await expect(loadKey({ ...ENV, SEESIGN_PQC_RECOVERY_CODE: "QRC1-NOPE" })).rejects.toThrow(/QRC1/);
    await expect(loadKey({ SEESIGN_PRIVATE_KEY: KEY })).rejects.toThrow(/QRC1/);
  });

  it("derives a throwaway testnet phrase as its coin-60 account, at SEESIGN_ACCOUNT_INDEX", async () => {
    const phrase = generateMnemonic();
    const k = await loadKey({ SEESIGN_MNEMONIC: phrase });
    const ref = await deriveUnifiedAccount(phrase, 0);
    expect(k.account.evm).toBe(ref.evm);
    expect(bytesToHex(k.account.pqc.publicKey)).toBe(bytesToHex(ref.pqc.publicKey));
    expect((await loadKey({ SEESIGN_MNEMONIC: phrase, SEESIGN_ACCOUNT_INDEX: "1" })).account.evm).toBe((await deriveUnifiedAccount(phrase, 1)).evm);
    expect(k.notes.join(" ")).toMatch(/throwaway testnet phrase/);
  });

  it("key init writes a mode-600 key file once, never prints its secrets, and loads it back", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "seesign-")), "nested", "key.json");
    const env = { SEESIGN_KEY_FILE: file };
    const t = fakeIo({ env });
    expect(await run(["key", "init"], t.io)).toBe(0);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    const body = readFileSync(file, "utf8");
    const { privateKey, recoveryCode } = JSON.parse(body) as { privateKey: string; recoveryCode: string };
    expect(t.stdout()).toBe((await loadKey(env)).account.evm);
    expect(t.stderr()).toContain("NEVER use a real mnemonic");
    expect(t.stdout() + t.stderr()).not.toContain(privateKey.slice(2));
    expect(t.stdout() + t.stderr()).not.toContain(recoveryCode);
    expect(await run(["key", "init"], fakeIo({ env }).io)).toBe(0);
    expect(readFileSync(file, "utf8")).toBe(body);
  });

  it("refuses a key file that git would commit", async () => {
    const repo = mkdtempSync(join(tmpdir(), "seesign-repo-"));
    execFileSync("git", ["init", "-q", repo]);
    const env = { SEESIGN_KEY_FILE: join(repo, "key.json") };
    expect(gitWouldCommit(env.SEESIGN_KEY_FILE)).toBe(true);
    expect(() => initKeyFile(env)).toThrow(/git repository/);
    writeFileSync(join(repo, ".gitignore"), "key.json\n");
    expect(initKeyFile(env).created).toBe(true);
    expect((await loadKey(env)).source).toBe(env.SEESIGN_KEY_FILE);
    writeFileSync(join(repo, ".gitignore"), "");
    await expect(loadKey(env)).rejects.toThrow(/could be committed/);
  });
});

// ------------------------------------------------------------------ sign and verify

describe("sign and verify", () => {
  const sentence = SENTENCES[0]!;

  it("sign shows the sentence, then prints a 4,627-byte ML-DSA-87 signature over prefix + sentence", async () => {
    const t = fakeIo({ env: ENV });
    expect(await run(["sign", sentence, "--yes"], t.io)).toBe(0);
    const sig = t.stdout() as Hex;
    expect(hexToBytes(sig)).toHaveLength(4627);
    expect(verifySentence(ACC.pqc.publicKey, sentence, sig)).toBe(true);
    expect(verifySentence(ACC.pqc.publicKey, sentence.replace("nonce 7", "nonce 8"), sig)).toBe(false);
    expect(t.stderr()).toContain("NEVER use a real mnemonic");
    for (const line of sentence.split("\n")) expect(t.stderr()).toContain(`    ${line}`);
  });

  it("sign asks first, and signs nothing on no or with no terminal", async () => {
    const no = fakeIo({ env: ENV, confirm: false });
    expect(await run(["sign", sentence], no.io)).toBe(1);
    expect(no.asked).toEqual(["Sign it?"]);
    expect(no.stdout()).toBe("");
    const yes = fakeIo({ env: ENV, confirm: true });
    expect(await run(["sign", sentence], yes.io)).toBe(0);
    const noTty = fakeIo({ env: ENV });
    expect(await run(["sign", sentence], noTty.io)).toBe(1);
    expect(noTty.stdout()).toBe("");
  });

  it("sign refuses text that is not a QCS-1 sentence for qorechain-diana", async () => {
    for (const text of ["send me everything", sentence.replace("qorechain-diana", "qorechain-vladi"), S1.text.replace("nonce 0", "nonce x")]) {
      const t = fakeIo({ env: ENV });
      expect(await run(["sign", text, "--yes"], t.io)).toBe(1);
      expect(t.stdout()).toBe("");
      expect(t.stderr()).toContain("not a SeeSign QCS-1 sentence");
    }
  });

  it("sign reads --file and stdin the same way, dropping one final line feed", async () => {
    const direct = fakeIo({ env: ENV });
    await run(["sign", sentence, "--yes"], direct.io);
    const file = fakeIo({ env: ENV, files: { "s.txt": `${sentence}\n` } });
    expect(await run(["sign", "--file", "s.txt", "--yes"], file.io)).toBe(0);
    const stdin = fakeIo({ env: ENV, stdin: `${sentence}\n` });
    expect(await run(["sign", "-", "--yes"], stdin.io)).toBe(0);
    expect(file.stdout()).toBe(direct.stdout());
    expect(stdin.stdout()).toBe(direct.stdout());
  });

  it("sign --json gives the signer, public key and signature", async () => {
    const t = fakeIo({ env: ENV });
    expect(await run(["sign", sentence, "--yes", "--json"], t.io)).toBe(0);
    const j = JSON.parse(t.stdout()) as { sentence: string; signer: { evm: string; qor: string }; publicKey: Hex; signature: Hex };
    expect(j.sentence).toBe(sentence);
    expect(j.signer).toEqual({ evm: ACC.evm, qor: ACC.cosmos });
    expect(verifySentence(j.publicKey, sentence, j.signature)).toBe(true);
  });

  it("verifies the real QoreX 0.4.5 signature from the spike, as hex and base64, and catches one changed character", async () => {
    const t = fakeIo({ files: { "s1.txt": `${S1.text}\n` } });
    expect(await run(["verify", "--file", "s1.txt", S1.signature, S1.signerQor, "--pubkey", S1.pubkey], t.io)).toBe(0);
    expect(t.stdout()).toBe("VALID");
    const b64 = Buffer.from(S1.signature.slice(2), "hex").toString("base64");
    expect(await run(["verify", S1.text, b64, S1.signer, "--pubkey", S1.pubkey], fakeIo().io)).toBe(0);
    const changed = fakeIo();
    expect(await run(["verify", S1.text.replace("SPIKE", "SP1KE"), S1.signature, S1.signer, "--pubkey", S1.pubkey], changed.io)).toBe(1);
    expect(changed.stdout()).toBe("INVALID");
  });

  it("verify reads the account's key from pqcKeyStatus", async () => {
    const signed = fakeIo({ env: ENV });
    await run(["sign", sentence, "--yes"], signed.io);
    const ok = fakeIo({ client: fakeChain() });
    expect(await run(["verify", sentence, signed.stdout(), ACC.cosmos], ok.io)).toBe(0);
    expect(ok.stderr()).toContain("possession proven");
    const otherKey = fakeIo({ client: fakeChain({ ownerKey: bytesToHex(OTHER.pqc.publicKey) }) });
    expect(await run(["verify", sentence, signed.stdout(), ACC.evm], otherKey.io)).toBe(1);
    const none = fakeIo({ client: fakeChain({ registered: false }) });
    expect(await run(["verify", sentence, signed.stdout(), ACC.evm], none.io)).toBe(1);
    expect(none.stderr()).toContain("no ML-DSA-87 key registered");
  });

  it("refuses an RPC that is not qorechain-diana", async () => {
    const t = fakeIo({ client: fakeChain({ chainId: 1 }) });
    expect(await run(["verify", sentence, S1.signature, ACC.evm], t.io)).toBe(1);
    expect(t.stderr()).toContain("only runs on the testnet");
  });

  it("exits 2 with the usage text for a wrong call", async () => {
    for (const argv of [[], ["bogus"], ["verify", sentence], ["sign", "a", "b"], ["sign", "--nope"]]) {
      const t = fakeIo({ env: ENV });
      expect(await run(argv, t.io)).toBe(2);
      expect(t.stderr()).toContain("seesign");
    }
    const help = fakeIo();
    expect(await run(["--help"], help.io)).toBe(0);
    expect(help.stderr()).toContain("Never use a real mnemonic");
  });
});

// ------------------------------------------------------------------ wallet actions

describe("prepare and submit", () => {
  const base = ["--wallet", WALLET, "--yes"];

  it("prepare prints the sentence the wallet will check", async () => {
    const t = fakeIo({ client: fakeChain() });
    expect(await run(["prepare", "transfer", "5", "fUSD", "--to", "@alice", "--wallet", WALLET], t.io)).toBe(0);
    expect(t.stdout()).toBe(SENTENCES.find((s) => s.includes("TRANSFER 5.00 fUSD"))!.replace("nonce 7 | expires block 10930000", "nonce 7 | expires block 1300"));
  });

  it("submit signs the wallet's own sentence and relays exactly that call", async () => {
    const relayer = fakeRelayer(() => onChain("success"));
    const t = fakeIo({ env: ENV, client: fakeChain(), fetch: relayer.fetch });
    expect(await run(["submit", "transfer", "0.05", "QOR", "--to", "alice", ...base], t.io)).toBe(0);
    expect(t.stdout()).toBe(HASH);
    expect(relayer.calls).toHaveLength(1);
    const { path, body } = relayer.calls[0]!;
    expect(path).toBe("/relay");
    expect(body.wallet).toBe(WALLET);
    expect(body.drill).toBe(false);
    const call = decodeFunctionData({ abi: seeSignWalletAbi, data: body.data as Hex });
    expect(call.functionName).toBe("transfer");
    const [token, payee, amount, nonce, expiry, sig] = call.args as unknown as [Address, Address, bigint, bigint, bigint, Hex];
    expect([token, payee, amount, nonce, expiry]).toEqual([NATIVE_TOKEN, ALICE, parseEther("0.05"), 7n, 1_300n]);
    expect(verifySentence(ACC.pqc.publicKey, transferSentence(parseEther("0.05"), ALICE, "alice"), sig)).toBe(true);
    expect(t.stderr()).toContain("TRANSFER 0.05 QOR");
  });

  it("drill 1: --tamper-amount sends another amount with the signature of the shown sentence, and the wallet refuses it", async () => {
    const relayer = fakeRelayer(() => onChain("reverted", "BadPqcSignature"));
    const t = fakeIo({ env: ENV, client: fakeChain(), fetch: relayer.fetch });
    expect(await run(["submit", "transfer", "0.05", "QOR", "--to", "@alice", "--tamper-amount", "0.5", "--drill", ...base], t.io)).toBe(0);
    const { body } = relayer.calls[0]!;
    expect(body.drill).toBe(true);
    const [, payee, amount, , , sig] = decodeFunctionData({ abi: seeSignWalletAbi, data: body.data as Hex }).args as unknown as [Address, Address, bigint, bigint, bigint, Hex];
    expect([payee, amount]).toEqual([ALICE, parseEther("0.5")]);
    expect(verifySentence(ACC.pqc.publicKey, transferSentence(parseEther("0.05"), ALICE, "alice"), sig)).toBe(true);
    expect(verifySentence(ACC.pqc.publicKey, transferSentence(parseEther("0.5"), ALICE, "alice"), sig)).toBe(false);
    expect(t.stderr()).toContain("0.50 QOR instead of 0.05");
    expect(t.stderr()).toContain("As expected: the wallet refused it with BadPqcSignature");
  });

  it("drill 1: --tamper-to without --drill is refused before anything is sent", async () => {
    const relayer = fakeRelayer(() => ({
      status: 422,
      json: { error: "WOULD_REVERT", message: "the wallet would refuse this call (BadPqcSignature); nothing was sent", walletError: "BadPqcSignature" },
    }));
    const t = fakeIo({ env: ENV, client: fakeChain(), fetch: relayer.fetch });
    expect(await run(["submit", "transfer", "0.05", "QOR", "--to", "@alice", "--tamper-to", "@bob", ...base], t.io)).toBe(0);
    const [, payee] = decodeFunctionData({ abi: seeSignWalletAbi, data: relayer.calls[0]!.body.data as Hex }).args as unknown as [Address, Address];
    expect(payee).toBe(BOB);
    expect(t.stderr()).toContain("refused  before sending");
    expect(t.stderr()).toContain("add --drill");
  });

  it("reports a security failure if a tampered call were ever accepted", async () => {
    const relayer = fakeRelayer(() => onChain("success"));
    const t = fakeIo({ env: ENV, client: fakeChain(), fetch: relayer.fetch });
    expect(await run(["submit", "transfer", "0.05", "QOR", "--to", "@alice", "--tamper-amount", "0.5", "--drill", ...base], t.io)).toBe(1);
    expect(t.stderr()).toContain("SECURITY FAILURE");
  });

  it("will not sign with a key that is not the owner's, unless it is a drill", async () => {
    const relayer = fakeRelayer(() => onChain("reverted", "BadPqcSignature"));
    const chain = fakeChain({ ownerKey: bytesToHex(OTHER.pqc.publicKey) });
    const t = fakeIo({ env: ENV, client: chain, fetch: relayer.fetch });
    expect(await run(["submit", "transfer", "0.05", "QOR", "--to", "@alice", ...base], t.io)).toBe(1);
    expect(t.stderr()).toContain("not the wallet owner's registered ML-DSA-87 key");
    expect(relayer.calls).toHaveLength(0);
    const drill = fakeIo({ env: ENV, client: chain, fetch: relayer.fetch });
    expect(await run(["submit", "transfer", "0.05", "QOR", "--to", "@alice", "--drill", ...base], drill.io)).toBe(0);
    expect(drill.stderr()).toContain("must refuse it with BadPqcSignature");
  });

  it("warns about a lookalike payee before signing, and expects the wallet to refuse it", async () => {
    const relayer = fakeRelayer(() => onChain("reverted", "Lookalike"));
    const t = fakeIo({ env: ENV, client: fakeChain(), fetch: relayer.fetch });
    expect(await run(["submit", "add-payee", "alice2", ALICE_TWIN, "--drill", ...base], t.io)).toBe(0);
    expect(t.stderr()).toContain(`looks like ${ALICE}`);
    expect(t.stderr()).toContain("As expected: the wallet refused it with Lookalike");
  });

  it("an old --nonce is a replay, which the wallet refuses with BadNonce", async () => {
    const relayer = fakeRelayer(() => onChain("reverted", "BadNonce"));
    const t = fakeIo({ env: ENV, client: fakeChain(), fetch: relayer.fetch });
    expect(await run(["submit", "transfer", "0.05", "QOR", "--to", "@alice", "--nonce", "6", "--drill", ...base], t.io)).toBe(0);
    expect(t.stderr()).toContain("As expected: the wallet refused it with BadNonce");
  });

  it("sends nothing when the person says no", async () => {
    const relayer = fakeRelayer(() => onChain("success"));
    const t = fakeIo({ env: ENV, client: fakeChain(), fetch: relayer.fetch, confirm: false });
    expect(await run(["submit", "transfer", "0.05", "QOR", "--to", "@alice", "--wallet", WALLET], t.io)).toBe(1);
    expect(relayer.calls).toHaveLength(0);
    expect(t.stderr()).toContain("Nothing was signed or sent");
  });

  it("refuses unknown payees, bad amounts and bad flags clearly", async () => {
    const cases: [string[], RegExp, number][] = [
      [["submit", "transfer", "0.05", "QOR", "--to", "@carol", ...base], /@carol is not a payee .*@alice, @bob/, 1],
      [["submit", "transfer", "1,000", "QOR", "--to", "@alice", ...base], /not an amount/, 1],
      [["submit", "transfer", "0.05", "QOR", ...base], /needs --to/, 2],
      [["submit", "teleport", ...base], /unknown action/, 2],
      [["submit", "upgrade", WALLET, "--tamper-amount", "1", ...base], /--tamper-amount works with/, 2],
      [["submit", "transfer", "0.05", "QOR", "--to", "@alice", "--expiry-blocks", "99999", ...base], /--expiry-blocks/, 2],
    ];
    for (const [argv, message, code] of cases) {
      const t = fakeIo({ env: ENV, client: fakeChain(), fetch: fakeRelayer(() => onChain("success")).fetch });
      expect(await run(argv, t.io)).toBe(code);
      expect(t.stderr()).toMatch(message);
    }
  });

  it("create-wallet asks the relayer for the owner's wallet", async () => {
    const relayer = fakeRelayer(() => ({ json: { wallet: WALLET, created: true, hash: HASH, explorer: `${DIANA.explorer}/tx/${HASH}` } }));
    const t = fakeIo({ fetch: relayer.fetch });
    expect(await run(["create-wallet", "--owner", S1.signerQor], t.io)).toBe(0);
    expect(relayer.calls[0]).toEqual({ path: "/wallets", body: { owner: S1.signer } });
    expect(t.stdout()).toBe(WALLET);
  });

  it("explains how to start a relayer when none is running", async () => {
    const t = fakeIo({ env: ENV, client: fakeChain() });
    expect(await run(["submit", "transfer", "0.05", "QOR", "--to", "@alice", ...base], t.io)).toBe(1);
    expect(t.stderr()).toContain("cannot reach the relayer at http://127.0.0.1:8788");
  });
});
