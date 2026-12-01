/**
 * The web app's logic, in Node: the explanations in all three languages, the
 * sentence view (it must not change the text), signature parsing, and the proof
 * data the Proof page is built from.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DIANA, render, type Envelope, type Intent } from "@seesign/kit";
import { renderToStaticMarkup } from "react-dom/server";
import { getAddress, type Address } from "viem";
import { describe, expect, it } from "vitest";
import { parseSignature } from "../src/components/SignScreen.tsx";
import { SentenceView } from "../src/components/SentenceView.tsx";
import { LANGS, TEMPLATES, explain } from "../src/i18n.ts";
import { payeeAddress } from "../src/payee.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const ALICE = getAddress("0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed");
const WALLET = getAddress("0xd1220a0cf47c7b9be7a2e6ba89f429762e7b9adb");
const env: Envelope = { evmChainId: 9800, wallet: WALLET, nonce: 7n, expiry: 10_930_000n };
const fusd = { ...DIANA.tokens.fUSD };
const intents: Intent[] = [
  { action: "TRANSFER", token: fusd, payee: { address: ALICE, label: "alice" }, amount: 5_000_000n },
  { action: "ADD_PAYEE", payee: { address: ALICE, label: "alice" } },
  { action: "REMOVE_PAYEE", payee: { address: ALICE, label: "alice" } },
  { action: "CANCEL_ADD", payee: { address: ALICE, label: "alice" } },
  { action: "SET_LIMIT", token: fusd, limit: 1_000_000_000n },
  { action: "UPGRADE", newWallet: ALICE },
];
const placeholders = (s: string) => new Set(s.match(/\{\w+\}/g) ?? []);

describe("explanations", () => {
  it("cover every action in English, Hindi and Bengali, with the same placeholders", () => {
    expect(LANGS.map((l) => l.id)).toEqual(["en", "hi", "bn"]);
    for (const key of Object.keys(TEMPLATES.en) as (keyof typeof TEMPLATES.en)[]) {
      for (const lang of ["hi", "bn"] as const) {
        expect(TEMPLATES[lang][key], `${lang}.${key}`).toBeTruthy();
        expect(placeholders(TEMPLATES[lang][key]), `${lang}.${key}`).toEqual(placeholders(TEMPLATES.en[key]));
      }
    }
  });

  it("insert the sentence's own amount, label and address, and leave nothing unfilled", () => {
    for (const intent of intents) {
      for (const { id } of LANGS) {
        const e = explain(env, intent, id);
        const text = `${e.what} ${e.when}`;
        expect(text).not.toMatch(/\{\w+\}/);
        expect(text).toContain("10930000");
        if (intent.action === "TRANSFER") expect(text).toContain("5.00 fUSD");
        if (intent.action === "SET_LIMIT") expect(text).toContain("1,000.00 fUSD");
        if (intent.action !== "SET_LIMIT") expect(text).toContain(ALICE);
        if ("payee" in intent) expect(text).toContain("@alice");
      }
    }
  });
});

describe("the sentence view", () => {
  it("adds only styling: the text is exactly the sentence, labels bold, addresses marked", () => {
    for (const intent of intents) {
      const sentence = render(env, intent);
      const html = renderToStaticMarkup(<SentenceView sentence={sentence} />);
      const text = html
        .replace(/<[^>]+>/g, "")
        .replaceAll("&amp;", "&")
        .replaceAll("&lt;", "<")
        .replaceAll("&gt;", ">")
        .replaceAll("&quot;", '"')
        .replaceAll("&#x27;", "'");
      expect(text).toBe(sentence);
      if ("payee" in intent) expect(html).toContain("<strong>@alice</strong>");
      expect(html).toContain(`<span class="line address">${WALLET}`);
      if (intent.action !== "SET_LIMIT") expect(html).toContain(`<span class="line address">${ALICE}`);
    }
  });

  it("marks the lines that differ from another sentence", () => {
    const shown = render(env, intents[0]!);
    const sent = render(env, { ...(intents[0] as Extract<Intent, { action: "TRANSFER" }>), amount: 500_000_000n });
    const html = renderToStaticMarkup(<SentenceView sentence={sent} compareTo={shown} />);
    expect(html.match(/changed/g)).toHaveLength(1);
    expect(html).toMatch(/class="line changed">TRANSFER 500.00 fUSD/);
  });
});

describe("signature parsing", () => {
  const fixture = JSON.parse(readFileSync(join(ROOT, "contracts", "test-ffi", "fixtures", "qorex-s1.json"), "utf8")) as { signature: `0x${string}` };
  it("takes 0x hex or base64 (as QoreX returns it), exactly 4,627 bytes", () => {
    expect(parseSignature(fixture.signature)).toBe(fixture.signature.toLowerCase());
    expect(parseSignature(Buffer.from(fixture.signature.slice(2), "hex").toString("base64"))).toBe(fixture.signature.toLowerCase());
    expect(() => parseSignature(fixture.signature.slice(0, -2))).toThrow(/4,627 bytes/);
    expect(() => parseSignature("hello there")).toThrow();
  });
});

describe("proof data", () => {
  const read = (name: string) => JSON.parse(readFileSync(join(ROOT, "deployments", name), "utf8"));
  it("has the deployment, the lab accounts and every evidence run", () => {
    const diana = read("diana.json");
    expect(getAddress(diana.contracts.SeeSignFactory.address)).toBe(DIANA.contracts.factory);
    const lab = read("lab.json");
    for (const a of [lab.demo.owner, lab.demo.wallet, lab.demo.alice, lab.demo.bob, lab.bait.owner, lab.bait.wallet, lab.attacker] as Address[]) {
      expect(getAddress(a)).toBe(a);
    }
    expect(lab.demo.bob).toBe(lab.attacker);
    expect(read("live-check.json").passed).toBe("24/24");
    expect(read("relayer-live.json").passed).toBe("8/8");
    expect(read("cli-live.json").passed).toBe("12/12");
    expect(Array.isArray(read("testers.json").testers)).toBe(true);
  });
});

describe("payee field", () => {
  it("takes the 0x or the qor1 spelling of the same account (QoreX shows qor1)", () => {
    const evm = getAddress("0x7cee8c9b8d704898f9dfdb74e37692f4c6b86a83");
    expect(payeeAddress("qor10nhgexudwpyf37wlmd6wxa5j7nrts65rqvyzf5")).toBe(evm);
    expect(payeeAddress("  QOR10NHGEXUDWPYF37WLMD6WXA5J7NRTS65RQVYZF5 ")).toBe(evm);
    expect(payeeAddress(evm)).toBe(evm);
    expect(payeeAddress(evm.toLowerCase())).toBe(evm);
    expect(payeeAddress("qor10nhgexudwpyf37wlmd6wxa5j7nrts65rqvyzf6")).toBeUndefined(); // bech32 checksum
    expect(payeeAddress(evm.slice(0, -1))).toBeUndefined();
    expect(payeeAddress("@bob")).toBeUndefined();
  });
});
