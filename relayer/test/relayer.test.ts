import { describe, expect, it } from "vitest";
import { encodeFinalizeAdd, encodeRemovePayee, encodeSignedCall } from "@seesign/kit";
import { getAddress, type Address, type Hex } from "viem";
import { createApp } from "../src/app.ts";
import { RelayerError, type Sent } from "../src/chain.ts";
import { configFromEnv } from "../src/config.ts";
import { RateLimiter } from "../src/ratelimit.ts";
import { Relayer, type ChainLike } from "../src/relay.ts";
import { decideWindow, type WindowState } from "../src/window.ts";

const cfg = configFromEnv({});
const FACTORY = cfg.factory;
const WALLET: Address = "0xC958A93fbe841bA1Dbc9927BCB6370E2CF55f571";
const ALICE: Address = "0x7Cee8c9b8d704898F9DFdB74e37692f4C6B86a83";
const OWNER: Address = "0xbEf70088bFB30C3bc6c89d2eb5aE49080C6F24DC";
const SIG = `0x${"ab".repeat(4627)}` as Hex;
const transferCall = encodeSignedCall(
  { action: "TRANSFER", token: { address: "0x0000000000000000000000000000000000000000", symbol: "QOR", decimals: 18 }, payee: { address: ALICE, label: "alice" }, amount: 1n },
  5n,
  11_000_000n,
  SIG,
);

const liveWindow = (over: Partial<WindowState> = {}): WindowState => ({
  found: true,
  live: true,
  openedHeight: 1_000n,
  remainingBlocks: 500n,
  remainingTxs: 15n,
  remainingValue: 6_000_000n,
  allowedTargets: [FACTORY],
  ...over,
});

// ---- the window decision ----------------------------------------------------------------

describe("decideWindow", () => {
  it("uses a healthy window scoped to the factory", () => {
    expect(decideWindow(liveWindow(), cfg, 1_100n, 100_000n)).toEqual({ kind: "use" });
  });
  it("renews when there is no live window or the scope is wrong", () => {
    expect(decideWindow(liveWindow({ found: false }), cfg, 1_100n, 1n).kind).toBe("renew");
    expect(decideWindow(liveWindow({ live: false }), cfg, 1_100n, 1n).kind).toBe("renew");
    expect(decideWindow(liveWindow({ allowedTargets: [] }), cfg, 1_100n, 1n).kind).toBe("renew");
    expect(decideWindow(liveWindow({ allowedTargets: [FACTORY, ALICE] }), cfg, 1_100n, 1n).kind).toBe("renew");
  });
  it("renews a low window once the cooldown has passed", () => {
    expect(decideWindow(liveWindow({ remainingTxs: 1n }), cfg, 1_000n + cfg.window.cooldownBlocks, 1n).kind).toBe("renew");
  });
  it("keeps using a low window during the cooldown while it can still carry the transaction", () => {
    expect(decideWindow(liveWindow({ remainingTxs: 1n }), cfg, 1_010n, 1n)).toEqual({ kind: "use" });
  });
  it("refuses during the cooldown when the window is used up: a global brake on spending", () => {
    const d = decideWindow(liveWindow({ remainingTxs: 0n }), cfg, 1_010n, 1n);
    expect(d.kind).toBe("cooldown");
    if (d.kind === "cooldown") expect(d.readyInBlocks).toBe(cfg.window.cooldownBlocks - 10n);
  });
});

describe("RateLimiter", () => {
  it("allows the capacity, then refuses, then refills over time", () => {
    let t = 0;
    const r = new RateLimiter(3, 60_000, () => t);
    expect([r.take("a"), r.take("a"), r.take("a"), r.take("a")]).toEqual([true, true, true, false]);
    expect(r.take("b")).toBe(true);
    expect(r.retryAfter("a")).toBe(20);
    t += 20_000;
    expect(r.take("a")).toBe(true);
  });
});

// ---- the relay rules with a fake chain ----------------------------------------------------

function fakeChain(opts: { wallets?: Address[]; predicted?: string | null; balance?: bigint; keyReady?: boolean; existing?: Address[] } = {}) {
  const sent: Array<{ to: Address; data: Hex; gas: bigint }> = [];
  let walletsOfCalls = 0;
  const chain: ChainLike = {
    cfg,
    address: "0xcDa3F1Eef1b724aF1D9f7bb2eF23dA2d0D15BD8C",
    account: { cosmos: "qor1ek3lrmh3kuj278vl0wew7g7695x3t0vv2sn38u" } as ChainLike["account"],
    client: {
      readContract: async () => [opts.keyReady ?? true, 1, `0x${"11".repeat(2592)}`, opts.keyReady ?? true],
    } as unknown as ChainLike["client"],
    read: (async (_address: Address, _abi: unknown, fn: string, args: unknown[]) => {
      if (fn === "isWallet") return (opts.wallets ?? [WALLET]).map(getAddress).includes(getAddress(args[0] as Address));
      if (fn === "walletsOf") return walletsOfCalls++ === 0 ? (opts.existing ?? []) : [...(opts.existing ?? []), WALLET];
      throw new Error(`unexpected read ${fn}`);
    }) as ChainLike["read"],
    blockNumber: async () => 1_100n,
    balanceUqor: async () => opts.balance ?? 50_000_000n,
    simulate: async () => (opts.predicted === undefined ? null : opts.predicted),
    estimate: async () => 300_000n,
    windowCost: async (gas: bigint) => gas / 5_000n,
    ensureWindow: async () => liveWindow(),
    window: async () => liveWindow(),
    send: async (tx): Promise<Sent> => {
      sent.push(tx);
      return { hash: `0x${"cd".repeat(32)}`, status: opts.predicted ? "reverted" : "success", gasUsed: 210_000n, block: 1_101n };
    },
    exclusive: (fn) => fn(),
  };
  return { chain, sent };
}

const code = async (p: Promise<unknown>) => {
  const err = await p.then(() => null, (e: unknown) => e);
  expect(err).toBeInstanceOf(RelayerError);
  return (err as RelayerError).code;
};

describe("Relayer.relay", () => {
  it("relays a signed transfer through the factory with an estimated gas limit", async () => {
    const { chain, sent } = fakeChain();
    const r = await new Relayer(chain, cfg).relay({ wallet: WALLET, data: transferCall });
    expect(r).toMatchObject({ status: "success", function: "transfer", drill: false });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe(FACTORY);
    expect(sent[0]!.gas).toBe(300_000n);
  });

  it("relays finalizeAdd (anyone may end a signed timelock)", async () => {
    const { chain } = fakeChain();
    expect((await new Relayer(chain, cfg).relay({ wallet: WALLET, data: encodeFinalizeAdd(ALICE) })).function).toBe("finalizeAdd");
  });

  it("validates the request before touching the chain", async () => {
    const r = new Relayer(fakeChain().chain, cfg);
    expect(await code(r.relay({ wallet: "nope", data: transferCall }))).toBe("BAD_WALLET");
    expect(await code(r.relay({ wallet: WALLET, data: "0x12" }))).toBe("BAD_DATA");
    expect(await code(r.relay({ wallet: WALLET, data: `0x${"00".repeat(13_000)}` }))).toBe("TOO_LARGE");
    expect(await code(r.relay({ wallet: WALLET, data: encodeRemovePayee(ALICE) }))).toBe("NOT_RELAYABLE"); // owner-only
    expect(await code(r.relay({ wallet: WALLET, data: transferCall, drill: "yes" }))).toBe("BAD_DRILL");
  });

  it("refuses a wallet the factory did not create", async () => {
    expect(await code(new Relayer(fakeChain({ wallets: [] }).chain, cfg).relay({ wallet: WALLET, data: transferCall }))).toBe("UNKNOWN_WALLET");
  });

  it("refuses, without sending, a call the wallet would reject", async () => {
    const { chain, sent } = fakeChain({ predicted: "BadPqcSignature" });
    expect(await code(new Relayer(chain, cfg).relay({ wallet: WALLET, data: transferCall }))).toBe("WOULD_REVERT");
    expect(sent).toHaveLength(0);
  });

  it("puts an Attack Lab drill on chain on purpose, with the drill gas limit", async () => {
    const { chain, sent } = fakeChain({ predicted: "BadPqcSignature" });
    const r = await new Relayer(chain, cfg).relay({ wallet: WALLET, data: transferCall, drill: true });
    expect(r).toMatchObject({ status: "reverted", error: "BadPqcSignature", drill: true });
    expect(sent[0]!.gas).toBe(cfg.gas.drillGas);
  });

  it("does not send a 'drill' that would fail for a reason that is not a drill", async () => {
    const { chain, sent } = fakeChain({ predicted: "InsufficientBalance" });
    expect(await code(new Relayer(chain, cfg).relay({ wallet: WALLET, data: transferCall, drill: true }))).toBe("NOT_A_DRILL");
    expect(sent).toHaveLength(0);
  });

  it("stops relaying when its own balance is low", async () => {
    expect(await code(new Relayer(fakeChain({ balance: 1n }).chain, cfg).relay({ wallet: WALLET, data: transferCall }))).toBe("LOW_BALANCE");
  });
});

describe("Relayer.createWallet", () => {
  it("returns the owner's existing wallet instead of making another", async () => {
    const { chain, sent } = fakeChain({ existing: [WALLET] });
    expect(await new Relayer(chain, cfg).createWallet({ owner: OWNER })).toEqual({ wallet: WALLET, created: false });
    expect(sent).toHaveLength(0);
  });
  it("creates one when the owner's key is ready", async () => {
    const { chain, sent } = fakeChain();
    const r = await new Relayer(chain, cfg).createWallet({ owner: OWNER });
    expect(r).toMatchObject({ wallet: WALLET, created: true });
    expect(sent[0]!.to).toBe(FACTORY);
  });
  it("refuses an owner without a ready ML-DSA-87 key", async () => {
    expect(await code(new Relayer(fakeChain({ keyReady: false }).chain, cfg).createWallet({ owner: OWNER }))).toBe("OWNER_KEY_NOT_READY");
    expect(await code(new Relayer(fakeChain().chain, cfg).createWallet({ owner: "0x123" }))).toBe("BAD_OWNER");
  });
});

// ---- HTTP ---------------------------------------------------------------------------------

describe("HTTP API", () => {
  const app = (opts: Parameters<typeof fakeChain>[0] = {}, limits = cfg.limits) =>
    createApp(new Relayer(fakeChain(opts).chain, { ...cfg, limits }), { ...cfg, limits });
  const post = (a: ReturnType<typeof app>, path: string, body: unknown) =>
    a.request(path, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.7" }, body: typeof body === "string" ? body : JSON.stringify(body) });

  it("GET /health shows the account, balance and window", async () => {
    const res = await app().request("/health");
    expect(res.status).toBe(200);
    const h = (await res.json()) as { ok: boolean; window: { remainingTxs: string; remainingBlocks: string }; relayable: string[] };
    expect(h.ok).toBe(true);
    expect(h.window).toMatchObject({ remainingTxs: "15", remainingBlocks: "500" });
    expect(h.relayable).toContain("transfer");
  });

  it("POST /relay answers 200 with the transaction, and maps refusals to status codes", async () => {
    expect((await post(app(), "/relay", { wallet: WALLET, data: transferCall })).status).toBe(200);
    const refused = await post(app({ predicted: "Lookalike" }), "/relay", { wallet: WALLET, data: transferCall });
    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({ error: "WOULD_REVERT", walletError: "Lookalike" });
    expect((await post(app(), "/relay", "{not json")).status).toBe(400);
  });

  it("rate limits per client", async () => {
    const a = app({}, { ...cfg.limits, relayPerMinute: 2 });
    const statuses = [];
    for (let i = 0; i < 3; i++) statuses.push((await post(a, "/relay", { wallet: WALLET, data: transferCall })).status);
    expect(statuses).toEqual([200, 200, 429]);
  });

  it("sends CORS headers for the web app", async () => {
    const res = await app().request("/health", { headers: { origin: "https://seesign.example" } });
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
  });
});
