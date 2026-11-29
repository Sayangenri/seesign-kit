/**
 * The relayer's HTTP API (Hono). The same app runs as a Node server
 * (src/server.ts) and as a Vercel function next to the web app.
 *
 *   GET  /health               relayer account, balance and EVM window (remaining blocks and transactions)
 *   POST /relay                { wallet, data, drill? }  submit a signed wallet call through the factory
 *   POST /wallets              { owner }                 the owner's wallet, created if there is none
 *   GET  /wallets/:owner       the owner's wallets
 *
 * With a Lab (the DEMO and BAIT accounts configured), the Attack Lab too:
 *   GET  /lab/state                                      the demo and bait wallets, and the published bait key
 *   POST /lab/drill1           { variant? }              signed shown sentence + the tampered and honest calls
 *   POST /lab/drill2           { step }                  the bait's stolen classical key tries; sent on chain
 *   POST /lab/drill3                                     a signed lookalike ADD_PAYEE call
 *   POST /lab/replay                                     the exact call of a transfer that already went through
 *   POST /lab/expired                                    a transfer signed with an expiry that has passed
 *   POST /lab/timelock                                   a signed ADD_PAYEE of a fresh address + its early finalize
 *   POST /lab/timelock/cancel  { payee }                 cleans up that payee (signed CANCEL_ADD, relayed)
 */
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { getAddress, isAddress } from "viem";
import { RelayerError } from "./chain.ts";
import type { RelayerConfig } from "./config.ts";
import { RateLimiter } from "./ratelimit.ts";
import type { Drill1Variant, Drill2Step, Lab } from "./lab.ts";
import type { Relayer } from "./relay.ts";

export function clientIp(c: Context): string {
  const fwd = c.req.header("x-forwarded-for");
  if (fwd) return fwd.split(",")[0]!.trim();
  const real = c.req.header("x-real-ip");
  if (real) return real.trim();
  const incoming = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming;
  return incoming?.socket?.remoteAddress ?? "unknown";
}

export function createApp(relayer: Relayer, cfg: RelayerConfig, opts: { now?: () => number; basePath?: string; lab?: Lab } = {}) {
  const relays = new RateLimiter(cfg.limits.relayPerMinute, 60_000, opts.now);
  const drills = new RateLimiter(cfg.limits.drillsPerHour, 3_600_000, opts.now);
  const creates = new RateLimiter(cfg.limits.walletsPerHour, 3_600_000, opts.now);

  const app = new Hono().basePath(opts.basePath ?? "/");
  app.use("*", cors({ origin: cfg.corsOrigins === "*" ? "*" : cfg.corsOrigins, allowMethods: ["GET", "POST", "OPTIONS"], allowHeaders: ["content-type"] }));
  app.use("*", bodyLimit({ maxSize: 64 * 1024, onError: (c) => c.json({ error: "TOO_LARGE", message: "request body over 64 KB" }, 413) }));
  // Chain state changes every block: no browser or CDN may serve an old answer.
  app.use("*", async (c, next) => {
    await next();
    c.header("cache-control", "no-store");
  });

  const limited = (c: Context, limiter: RateLimiter, what: string) => {
    const ip = clientIp(c);
    if (limiter.take(ip)) return null;
    c.header("retry-after", String(limiter.retryAfter(ip)));
    return c.json({ error: "RATE_LIMITED", message: `too many ${what}; try again in ${limiter.retryAfter(ip)} s` }, 429);
  };

  const body = async (c: Context) => {
    try {
      return await c.req.json();
    } catch {
      throw new RelayerError(400, "BAD_JSON", "the body must be JSON");
    }
  };

  app.get("/health", async (c) => c.json(await relayer.health()));

  app.post("/relay", async (c) => {
    const tooMany = limited(c, relays, "requests");
    if (tooMany) return tooMany;
    const b = await body(c);
    if ((b as { drill?: unknown })?.drill === true) {
      const tooManyDrills = limited(c, drills, "drills");
      if (tooManyDrills) return tooManyDrills;
    }
    return c.json(await relayer.relay(b));
  });

  app.post("/wallets", async (c) => {
    const tooMany = limited(c, creates, "wallet requests");
    if (tooMany) return tooMany;
    return c.json(await relayer.createWallet(await body(c)));
  });

  app.get("/wallets/:owner", async (c) => {
    const owner = c.req.param("owner");
    if (!isAddress(owner)) throw new RelayerError(400, "BAD_OWNER", "owner must be a 0x address");
    return c.json({ owner: getAddress(owner), wallets: await relayer.wallets(getAddress(owner)) });
  });

  const lab = opts.lab;
  if (lab) {
    const drill = async <T>(c: Context, run: (b: Record<string, unknown>) => Promise<T>) => {
      const tooMany = limited(c, drills, "drills");
      if (tooMany) return tooMany;
      const text = await c.req.text();
      let b: Record<string, unknown> = {};
      if (text.trim()) {
        try {
          b = (JSON.parse(text) ?? {}) as Record<string, unknown>;
        } catch {
          throw new RelayerError(400, "BAD_JSON", "the body must be JSON");
        }
      }
      return c.json(await run(b));
    };
    app.get("/lab/state", async (c) => c.json(await lab.state()));
    app.post("/lab/drill1", (c) =>
      drill(c, (b) => {
        const v = b.variant ?? "both";
        if (v !== "amount" && v !== "recipient" && v !== "both") throw new RelayerError(400, "BAD_VARIANT", "variant must be amount, recipient or both");
        return lab.drill1(v as Drill1Variant);
      }),
    );
    app.post("/lab/drill2", (c) =>
      drill(c, (b) => {
        if (b.step !== "transfer" && b.step !== "add-payee") throw new RelayerError(400, "BAD_STEP", "step must be transfer or add-payee");
        return lab.drill2(b.step as Drill2Step);
      }),
    );
    app.post("/lab/drill3", (c) => drill(c, () => lab.drill3()));
    app.post("/lab/replay", (c) => drill(c, () => lab.replay()));
    app.post("/lab/expired", (c) => drill(c, () => lab.expired()));
    app.post("/lab/timelock", (c) => drill(c, () => lab.timelockAdd()));
    app.post("/lab/timelock/cancel", (c) => drill(c, (b) => lab.timelockCancel(b.payee)));
  }

  app.onError((err, c) => {
    if (err instanceof RelayerError) {
      return c.json({ error: err.code, message: err.message, ...(err.walletError ? { walletError: err.walletError } : {}) }, err.status as 400);
    }
    console.error("relayer error:", err);
    return c.json({ error: "INTERNAL", message: "the relayer hit an unexpected error" }, 500);
  });

  return app;
}
