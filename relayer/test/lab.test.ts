/**
 * The Attack Lab, offline: a fake qorechain-diana (preview* renders with the
 * TypeScript renderer), a fake bait chain, and real ML-DSA-87 signatures from a
 * throwaway demo key.
 */
import { generatePqcRecoveryCode, unifiedAccountFromSeed } from "@qorechain/sdk";
import { DIANA, encodeRelay, isLookalike, render, seeSignWalletAbi, verifySentence, type Envelope, type Intent } from "@seesign/kit";
import { bytesToHex, decodeFunctionData, getAddress, hexToBytes, stringToBytes, type Address, type Hex } from "viem";
import { generatePrivateKey } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";
import { RelayerError, type Sent } from "../src/chain.ts";
import { configFromEnv } from "../src/config.ts";
import { BAIT_GAS, Lab, lookalikeOf, type BaitChain, type LabConfig, type LabReader } from "../src/lab.ts";
import { Relayer, type ChainLike, type RelayResult } from "../src/relay.ts";

const cfg = configFromEnv({});
const DEMO = unifiedAccountFromSeed(hexToBytes(generatePrivateKey()), { recoveryCode: generatePqcRecoveryCode() });
const BAIT_KEY = generatePrivateKey();
const FUSD = DIANA.tokens.fUSD;
const LAB: LabConfig = {
  demo: {
    owner: getAddress(DEMO.evm),
    wallet: getAddress("0x1111111111111111111111111111111111111111"),
    alice: getAddress("0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed"),
    bob: getAddress("0xfb6916095ca1df60bb79ce92ce3ea74c37c5d359"),
  },
  bait: { owner: getAddress("0x2222222222222222222222222222222222222222"), wallet: getAddress("0x3333333333333333333333333333333333333333") },
  attacker: getAddress("0xa77ac0000000000000000000000000000000beef"),
  token: getAddress(FUSD.address),
  amount: 5_000_000n,
  tampered: 500_000_000n,
};
const HEAD = 10_000n;
const NOW = 1_800_000_000n;

interface World {
  nonce: bigint;
  payees: [Address, string][];
  pending: [Address, string, bigint][];
  balance: bigint;
  left: bigint;
  paused: boolean;
  baitPaused: boolean;
  logs: { transactionHash: Hex; blockNumber: bigint }[];
  txs: Record<string, { to: Address; input: Hex }>;
}

function world(over: Partial<World> = {}): World {
  return {
    nonce: 3n,
    payees: [
      [LAB.demo.alice, "alice"],
      [LAB.demo.bob, "bob"],
    ],
    pending: [],
    balance: 1_000_000_000n,
    left: 1_000_000_000n,
    paused: false,
    baitPaused: false,
    logs: [],
    txs: {},
    ...over,
  };
}

function fakeReader(w: World): LabReader {
  const hex = (s: string) => bytesToHex(stringToBytes(s));
  const env = (wallet: Address, args: readonly unknown[]): Envelope => ({ evmChainId: 9800, wallet, nonce: args.at(-2) as bigint, expiry: args.at(-1) as bigint });
  const label = (a: unknown) => w.payees.find(([x]) => x === getAddress(a as Address))?.[1] ?? "";
  const token = (a: unknown) => Object.values(DIANA.tokens).find((t) => getAddress(t.address) === getAddress(a as Address))!;
  const readContract = async ({ address, functionName, args = [] }: { address: Address; functionName: string; args?: readonly unknown[] }) => {
    const a = getAddress(address);
    if (a === getAddress(FUSD.address)) {
      if (functionName === "symbol") return FUSD.symbol;
      if (functionName === "decimals") return FUSD.decimals;
      if (functionName === "balanceOf") return w.balance;
    }
    if (a === LAB.bait.wallet) {
      if (functionName === "paused") return w.baitPaused;
      if (functionName === "nonce") return 0n;
    }
    switch (functionName) {
      case "nonce":
        return w.nonce;
      case "paused":
        return w.paused;
      case "payees":
        return [w.payees.map((p) => p[0]), w.payees.map((p) => p[1])];
      case "pendingPayees":
        return [w.pending.map((p) => p[0]), w.pending.map((p) => p[1]), w.pending.map((p) => p[2])];
      case "labelOf":
        return label(args[0]);
      case "remainingToday":
        return w.left;
      case "dailyLimit":
        return 1_000_000_000n;
      case "timelock":
        return 300n;
      case "previewTransfer":
        return hex(render(env(a, args), { action: "TRANSFER", token: { ...token(args[0]) }, payee: { address: args[1] as Address, label: label(args[1]) }, amount: args[2] as bigint }));
      case "previewAddPayee":
        return hex(render(env(a, args), { action: "ADD_PAYEE", payee: { address: args[0] as Address, label: args[1] as string } }));
      case "previewCancelAdd": {
        const p = w.pending.find(([x]) => x === getAddress(args[0] as Address))!;
        return hex(render(env(a, args), { action: "CANCEL_ADD", payee: { address: p[0], label: p[1] } }));
      }
      case "previewRemovePayee":
        return hex(render(env(a, args), { action: "REMOVE_PAYEE", payee: { address: args[0] as Address, label: label(args[0]) } }));
    }
    throw new Error(`the fake chain has no ${functionName}`);
  };
  return {
    readContract,
    getBlockNumber: async () => HEAD,
    getBalance: async () => 2_000_000_000_000_000_000n,
    getLogs: async () => w.logs,
    getTransaction: async ({ hash }: { hash: Hex }) => w.txs[hash]!,
    getBlock: async () => ({ timestamp: NOW }),
  } as unknown as LabReader;
}

function fakeBait(predicted: string | null) {
  const sent: { to: Address; data: Hex; gas: bigint }[] = [];
  const bait: BaitChain = {
    address: LAB.bait.owner,
    account: {} as BaitChain["account"],
    simulate: async () => predicted,
    ensureWindow: async () => ({}) as never,
    windowCost: async () => 1n,
    window: async () => ({ found: true, live: true, openedHeight: 1n, remainingBlocks: 9_000n, remainingTxs: 150n, remainingValue: 1_500_000n, allowedTargets: [LAB.bait.wallet] }),
    send: async (tx): Promise<Sent> => {
      sent.push(tx);
      return { hash: `0x${"ee".repeat(32)}`, status: "reverted", gasUsed: 90_000n, block: HEAD + 1n };
    },
    exclusive: (fn) => fn(),
  };
  return { bait, sent };
}

function makeLab(w = world(), predicted: string | null = "BadPqcSignature") {
  const relayed: { wallet: Address; data: Hex; drill?: boolean }[] = [];
  const { bait, sent } = fakeBait(predicted);
  const relay = async (b: { wallet: Address; data: Hex; drill?: boolean }): Promise<RelayResult> => {
    relayed.push(b);
    return { status: "success", hash: `0x${"ab".repeat(32)}`, explorer: "x", gasUsed: "1", block: "1", function: "f", drill: false };
  };
  return { lab: new Lab(LAB, fakeReader(w), DEMO, bait, BAIT_KEY, relay), relayed, sent };
}

const decode = (data: Hex) => decodeFunctionData({ abi: seeSignWalletAbi, data });
const env = (nonce: bigint, expiry: bigint): Envelope => ({ evmChainId: 9800, wallet: LAB.demo.wallet, nonce, expiry });
const transfer = (amount: bigint, to: Address, label: string): Intent => ({ action: "TRANSFER", token: { ...FUSD }, payee: { address: to, label }, amount });

describe("drill 1: a hacked screen", () => {
  it("signs only the shown sentence; the tampered call carries that signature and cannot match", async () => {
    const { lab } = makeLab();
    const d = await lab.drill1("both");
    const shown = render(env(3n, HEAD + 300n), transfer(LAB.amount, LAB.demo.alice, "alice"));
    expect(d.shown).toBe(shown);
    expect(d.shown).toContain("TRANSFER 5.00 fUSD");
    expect(d.sent).toBe(render(env(3n, HEAD + 300n), transfer(LAB.tampered, LAB.demo.bob, "bob")));
    expect(d.sent).toContain("TRANSFER 500.00 fUSD");
    expect(verifySentence(DEMO.pqc.publicKey, d.shown, d.signature)).toBe(true);
    expect(verifySentence(DEMO.pqc.publicKey, d.sent, d.signature)).toBe(false);

    const tampered = decode(d.tamperedCall);
    expect(tampered.functionName).toBe("transfer");
    expect(tampered.args).toEqual([getAddress(FUSD.address), LAB.demo.bob, LAB.tampered, 3n, HEAD + 300n, d.signature]);
    const honest = decode(d.honestCall);
    expect(honest.args).toEqual([getAddress(FUSD.address), LAB.demo.alice, LAB.amount, 3n, HEAD + 300n, d.signature]);
  });

  it("can tamper only the amount or only the recipient", async () => {
    const { lab } = makeLab();
    expect(decode((await lab.drill1("amount")).tamperedCall).args.slice(1, 3)).toEqual([LAB.demo.alice, LAB.tampered]);
    expect(decode((await lab.drill1("recipient")).tamperedCall).args.slice(1, 3)).toEqual([LAB.demo.bob, LAB.amount]);
  });

  it("says what is missing instead of running a drill that would fail for another reason", async () => {
    const code = async (p: Promise<unknown>) => ((await p.catch((e: unknown) => e)) as RelayerError).code;
    expect(await code(makeLab(world({ balance: 100_000_000n })).lab.drill1("both"))).toBe("LAB_NOT_READY");
    expect(await code(makeLab(world({ left: 0n })).lab.drill1("amount"))).toBe("LAB_NOT_READY");
    expect(await code(makeLab(world({ payees: [[LAB.demo.alice, "alice"]] })).lab.drill1("both"))).toBe("LAB_NOT_READY");
    // Tampering only the recipient needs just the shown amount.
    await expect(makeLab(world({ balance: 5_000_000n, left: 5_000_000n })).lab.drill1("recipient")).resolves.toBeDefined();
  });
});

describe("drill 2: a stolen classical key", () => {
  it("sends the attempt from the bait's own address, signed with ECDSA, and reports the wallet's refusal", async () => {
    const { lab, sent } = makeLab(world(), "BadPqcSignature");
    const r = await lab.drill2("add-payee");
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe(LAB.bait.wallet);
    expect(sent[0]!.gas).toBe(BAIT_GAS);
    const call = decode(sent[0]!.data);
    expect(call.functionName).toBe("addPayee");
    expect(call.args[0]).toBe(LAB.attacker);
    expect(hexToBytes(call.args.at(-1) as Hex)).toHaveLength(65);
    expect(r.result).toMatchObject({ status: "reverted", error: "BadPqcSignature" });
    expect(r.from).toBe(LAB.bait.owner);
  });

  it("tries to move every QOR in the bait wallet to the attacker", async () => {
    const { lab, sent } = makeLab(world(), "PayeeNotAllowed");
    const r = await lab.drill2("transfer");
    const call = decode(sent[0]!.data);
    expect(call.functionName).toBe("transfer");
    expect(call.args.slice(0, 3)).toEqual(["0x0000000000000000000000000000000000000000", LAB.attacker, 2_000_000_000_000_000_000n]);
    expect(r.result.error).toBe("PayeeNotAllowed");
  });

  it("unpauses a paused bait wallet first (the published key can pause, not steal)", async () => {
    const { lab, sent } = makeLab(world({ baitPaused: true }), "BadPqcSignature");
    const r = await lab.drill2("add-payee");
    expect(sent.map((t) => decode(t.data).functionName)).toEqual(["unpause", "addPayee"]);
    expect(r.notes.join(" ")).toMatch(/paused/);
  });

  it("sends nothing if the stolen key's call would ever succeed", async () => {
    const { lab, sent } = makeLab(world(), null);
    await expect(lab.drill2("transfer")).rejects.toMatchObject({ code: "SECURITY_FAILURE" });
    expect(sent).toHaveLength(0);
  });
});

describe("drill 3 and the bonus drills", () => {
  it("a lookalike of @alice: same first 4 and last 4 hex digits, a different address", () => {
    for (let i = 0; i < 200; i++) {
      const l = lookalikeOf(LAB.demo.alice);
      expect(l).not.toBe(LAB.demo.alice);
      expect(isLookalike(l, LAB.demo.alice)).toBe(true);
    }
  });

  it("drill 3 signs ADD_PAYEE @alice-new for the lookalike", async () => {
    const { lab } = makeLab();
    const d = await lab.drill3();
    const call = decode(d.call);
    expect(call.functionName).toBe("addPayee");
    expect(call.args.slice(0, 2)).toEqual([d.lookalike, "alice-new"]);
    expect(d.sentence).toContain(d.lookalike);
    expect(verifySentence(DEMO.pqc.publicKey, d.sentence, d.signature)).toBe(true);
  });

  it("expired: signed for an expiry block that has already passed", async () => {
    const d = await makeLab().lab.expired();
    expect(BigInt(d.expiry)).toBeLessThan(HEAD);
    expect(decode(d.call).args[4]).toBe(HEAD - 3n);
  });

  it("replay: the exact wallet call of a transfer that already went through", async () => {
    const inner = makeLab().lab;
    const original = (await inner.drill1("both")).honestCall;
    const hash = `0x${"12".repeat(32)}` as Hex;
    const w = world({ logs: [{ transactionHash: hash, blockNumber: HEAD - 50n }], txs: { [hash]: { to: getAddress(DIANA.contracts.factory), input: encodeRelay(LAB.demo.wallet, original) } } });
    const r = await makeLab(w).lab.replay();
    expect(r.call).toBe(original);
    expect(r.original?.hash).toBe(hash);
  });

  it("replay without a recent transfer: a transfer for the last used nonce", async () => {
    const r = await makeLab(world({ nonce: 9n })).lab.replay();
    expect(r.original).toBeNull();
    expect(decode(r.call).args[3]).toBe(8n);
  });

  it("timelock: a fresh temporary payee, its early finalize, and a clean-up that touches only drill payees", async () => {
    const { lab } = makeLab();
    const d = await lab.timelockAdd();
    expect(d.label).toMatch(/^temp-[0-9a-f]{6}$/);
    expect(decode(d.call).args.slice(0, 2)).toEqual([d.payee, d.label]);
    expect(decode(d.finalizeCall)).toMatchObject({ functionName: "finalizeAdd", args: [d.payee] });

    const w = world({ pending: [[d.payee, d.label, NOW + 300n], [LAB.attacker, "carol", NOW + 300n]] });
    const { lab: lab2, relayed } = makeLab(w);
    const c = await lab2.timelockCancel(d.payee);
    expect(c.result.status).toBe("success");
    expect(decode(relayed[0]!.data)).toMatchObject({ functionName: "cancelAddSigned" });
    await expect(lab2.timelockCancel(LAB.attacker)).rejects.toMatchObject({ code: "NOT_A_DRILL_PAYEE" });
    await expect(lab2.timelockCancel(LAB.demo.alice)).rejects.toMatchObject({ code: "NOT_PENDING" });
  });

  it("clears leftovers of abandoned timelock drills before a new one", async () => {
    const stale = getAddress("0x4444444444444444444444444444444444444444");
    const done = getAddress("0x5555555555555555555555555555555555555555");
    const w = world({ pending: [[stale, "temp-444444", NOW - 1n]], payees: [[LAB.demo.alice, "alice"], [LAB.demo.bob, "bob"], [done, "temp-555555"]] });
    const { lab, relayed } = makeLab(w);
    await lab.timelockAdd();
    expect(relayed.map((r) => decode(r.data).functionName)).toEqual(["cancelAddSigned", "removePayeeSigned"]);
  });
});

describe("lab routes", () => {
  const relayer = new Relayer({ cfg } as unknown as ChainLike, cfg);

  it("serves the state with the published bait key, and validates requests", async () => {
    const { lab } = makeLab();
    const app = createApp(relayer, cfg, { lab });
    const s = (await (await app.request("/lab/state")).json()) as { bait: { privateKey: string }; demo: { ready: { drill1: boolean } }; amounts: { shown: string } };
    expect(s.bait.privateKey).toBe(BAIT_KEY);
    expect(s.demo.ready.drill1).toBe(true);
    expect(s.amounts.shown).toBe("5.00");
    const bad = await app.request("/lab/drill2", { method: "POST", body: JSON.stringify({ step: "steal" }), headers: { "content-type": "application/json" } });
    expect(bad.status).toBe(400);
    const notJson = await app.request("/lab/drill1", { method: "POST", body: "{", headers: { "content-type": "application/json" } });
    expect(notJson.status).toBe(400);
    const ok = await app.request("/lab/drill1", { method: "POST" });
    expect(ok.status).toBe(200);
  });

  it("has no lab routes when no lab is configured", async () => {
    const app = createApp(relayer, cfg);
    expect((await app.request("/lab/state")).status).toBe(404);
  });

  it("rate-limits the drills per client", async () => {
    const { lab } = makeLab();
    const app = createApp(relayer, { ...cfg, limits: { ...cfg.limits, drillsPerHour: 2 } }, { lab });
    const hit = () => app.request("/lab/expired", { method: "POST", headers: { "x-forwarded-for": "203.0.113.9" } });
    expect([(await hit()).status, (await hit()).status, (await hit()).status]).toEqual([200, 200, 429]);
  });
});
