import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { getAddress, stringToHex } from "viem";
import {
  ACTIONS,
  MAX_SENTENCE_BYTES,
  MAX_UINT64,
  MAX_UINT256,
  NATIVE_TOKEN,
  Qcs1Error,
  isLive,
  isLookalike,
  render,
  signedMessage,
  type Envelope,
  type Intent,
} from "../src/qcs1.ts";
import { decodeVectorInput, type VectorFile } from "../src/vectors.ts";
import { buildVectors, serialise } from "../scripts/gen-vectors.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const raw = readFileSync(join(ROOT, "test-vectors", "qcs1.json"), "utf8");
const file = JSON.parse(raw) as VectorFile;
const spec = readFileSync(join(ROOT, "SPEC.md"), "utf8");

/** Structural rules every rendered sentence must meet (SPEC.md §2). */
function assertWellFormed(sentence: string) {
  expect(sentence).toMatch(/^[\x20-\x7e\n]+$/);
  expect(new TextEncoder().encode(sentence).length).toBeLessThanOrEqual(MAX_SENTENCE_BYTES);
  const lines = sentence.split("\n");
  for (const line of lines) {
    expect(line.length).toBeGreaterThan(0);
    expect(line).toBe(line.trim());
    expect(line).not.toMatch(/ {2}/);
  }
  expect(lines[0]).toBe("SeeSign v1 | qorechain-diana");
  expect(lines[1]).toBe("wallet");
  expect(lines.at(-1)).toMatch(/^nonce \d+ \| expires block \d+$/);
  // Every line that looks like an address is exactly one EIP-55 address.
  for (const line of lines.filter((l) => l.startsWith("0x"))) {
    expect(line).toMatch(/^0x[0-9a-fA-F]{40}$/);
    expect(getAddress(line.toLowerCase())).toBe(line);
  }
}

describe("test-vectors/qcs1.json", () => {
  it("is up to date with the reference renderer", () => {
    expect(raw).toBe(serialise(buildVectors()));
  });

  it("has at least 30 vectors and an example for every action", () => {
    expect(file.vectors.length).toBeGreaterThanOrEqual(30);
    for (const action of ACTIONS) {
      expect(file.vectors.some((v) => v.input.action === action && v.expect.ok)).toBe(true);
    }
  });

  for (const v of file.vectors.filter((x) => x.appliesTo.includes("ts"))) {
    it(`${v.id}: ${v.description}`, () => {
      const { env, intent } = decodeVectorInput(v.input);
      if (v.expect.ok) {
        const sentence = render(env, intent);
        expect(sentence).toBe(v.expect.sentence);
        expect(stringToHex(sentence)).toBe(v.expect.sentenceHex);
        expect(new TextEncoder().encode(sentence).length).toBe(v.expect.bytes);
        expect(stringToHex(signedMessage(env, intent))).toBe(v.expect.signedHex);
        expect(v.expect.signedHex.startsWith(stringToHex(file.prefix))).toBe(true);
        assertWellFormed(sentence);
        if (v.context) expect(isLive(env.expiry, BigInt(v.context.currentBlock))).toBe(v.expect.live);
      } else {
        let code: string | undefined;
        try {
          render(env, intent);
        } catch (err) {
          expect(err).toBeInstanceOf(Qcs1Error);
          code = (err as Qcs1Error).code;
        }
        expect(code).toBe(v.expect.error);
      }
    });
  }

  for (const l of file.lookalike) {
    it(`lookalike ${l.id}`, () => {
      expect(isLookalike(l.a, l.b)).toBe(l.lookalike);
      expect(isLookalike(l.b, l.a)).toBe(l.lookalike);
    });
  }
});

describe("SPEC.md worked examples match the vectors", () => {
  const blocks = [...spec.matchAll(/<!-- qcs1-(text|hex) ([a-z0-9-]+) -->\s*```text\n([\s\S]*?)```/g)];
  it("has a text and a hex block for every action's worked example", () => {
    for (const id of ["transfer-fusd", "add-payee", "remove-payee", "cancel-add", "set-limit-fusd", "upgrade"]) {
      expect(blocks.some((b) => b[1] === "text" && b[2] === id)).toBe(true);
      expect(blocks.some((b) => b[1] === "hex" && b[2] === id)).toBe(true);
    }
  });
  for (const [, kind, id, body] of blocks) {
    it(`${kind} block ${id}`, () => {
      const v = file.vectors.find((x) => x.id === id);
      expect(v?.expect.ok).toBe(true);
      if (!v?.expect.ok) return;
      if (kind === "text") expect(body!.replace(/\n$/, "")).toBe(v.expect.sentence);
      else expect(`0x${body!.replace(/\s+/g, "")}`).toBe(v.expect.sentenceHex);
    });
  }
});

// ---- seeded fuzz ----------------------------------------------------------------

function prng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rand = prng(0x5ee5);
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
const hex = (n: number) => Array.from({ length: n }, () => "0123456789abcdef"[Math.floor(rand() * 16)]).join("");
const bigRand = (max: bigint) => {
  const bits = 1 + Math.floor(rand() * 256);
  let x = 0n;
  for (let i = 0; i < bits; i++) x = (x << 1n) | (rand() < 0.5 ? 1n : 0n);
  return x > max ? max : x;
};
const anyAddress = () => pick([NATIVE_TOKEN, `0x${hex(40)}`, `0x${hex(40).toUpperCase()}`, getAddress(`0x${hex(40)}`)]);
const anyLabel = () =>
  pick([
    "alice",
    "a",
    "z".repeat(32),
    "z".repeat(33),
    "",
    "Bob",
    "0xab",
    "x|y",
    "x y",
    "x\ny",
    "é",
    `${pick(["a", "b", "7"])}${hex(Math.floor(rand() * 40))}`,
    `${hex(1)}.${hex(3)}_${hex(2)}-${hex(2)}`,
  ]);
const anySymbol = () => pick(["fUSD", "QOR", "A", "ABCDEFGHIJK", "ABCDEFGHIJKL", "", "f USD", "€", "x\ny", hex(1 + Math.floor(rand() * 12))]);

function randomCase(): { env: Envelope; intent: Intent } {
  const env: Envelope = {
    evmChainId: rand() < 0.95 ? 9800 : pick([9801, 1, 0]),
    wallet: anyAddress(),
    nonce: rand() < 0.9 ? bigRand(MAX_UINT64) : MAX_UINT64 + 1n,
    expiry: rand() < 0.9 ? bigRand(MAX_UINT64) : MAX_UINT64 + 1n,
  };
  const token = { address: anyAddress(), symbol: anySymbol(), decimals: pick([0, 1, 2, 6, 8, 18, 36, 37, 255]) };
  const payee = { address: anyAddress(), label: anyLabel() };
  const amount = rand() < 0.95 ? bigRand(MAX_UINT256) : MAX_UINT256 + 1n;
  const action = rand() < 0.97 ? pick(ACTIONS) : "EXECUTE";
  switch (action) {
    case "TRANSFER":
      return { env, intent: { action, token, payee, amount } };
    case "SET_LIMIT":
      return { env, intent: { action, token, limit: amount } };
    case "UPGRADE":
      return { env, intent: { action, newWallet: anyAddress() } };
    case "ADD_PAYEE":
    case "REMOVE_PAYEE":
    case "CANCEL_ADD":
      return { env, intent: { action, payee } };
    default:
      return { env, intent: { action } as unknown as Intent };
  }
}

describe("fuzz: the renderer either renders a well-formed sentence or refuses with a Qcs1Error", () => {
  it("5,000 random intents, valid and invalid", () => {
    let rendered = 0;
    const refused = new Map<string, number>();
    for (let i = 0; i < 5000; i++) {
      const { env, intent } = randomCase();
      try {
        const s = render(env, intent);
        assertWellFormed(s);
        rendered++;
      } catch (err) {
        if (!(err instanceof Qcs1Error)) throw err;
        refused.set(err.code, (refused.get(err.code) ?? 0) + 1);
      }
    }
    // Both paths must actually be exercised.
    expect(rendered).toBeGreaterThan(500);
    expect(refused.size).toBeGreaterThan(5);
  });
});

describe("every field reaches the sentence", () => {
  const v = file.vectors.find((x) => x.id === "transfer-fusd")!;
  const base = decodeVectorInput(v.input);
  const original = render(base.env, base.intent);
  const t = base.intent as Extract<Intent, { action: "TRANSFER" }>;
  const variants: Array<[string, Envelope, Intent]> = [
    ["amount + 1", base.env, { ...t, amount: t.amount + 1n }],
    ["payee address", base.env, { ...t, payee: { ...t.payee, address: "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359" } }],
    ["payee label", base.env, { ...t, payee: { ...t.payee, label: "alicf" } }],
    ["token address", base.env, { ...t, token: { ...t.token, address: "0x1111111111111111111111111111111111111111" } }],
    ["token decimals", base.env, { ...t, token: { ...t.token, decimals: 18 } }],
    ["token symbol", base.env, { ...t, token: { ...t.token, symbol: "fUSE" } }],
    ["wallet", { ...base.env, wallet: "0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB" }, t],
    ["nonce", { ...base.env, nonce: base.env.nonce + 1n }, t],
    ["expiry", { ...base.env, expiry: base.env.expiry + 1n }, t],
  ];
  for (const [what, env, intent] of variants) {
    it(`changing the ${what} changes the sentence`, () => {
      expect(render(env, intent)).not.toBe(original);
    });
  }
});
