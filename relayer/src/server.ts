/**
 * Runs the relayer as a Node server. Keys come only from the environment
 * (RELAYER_PRIVATE_KEY, RELAYER_PQC_RECOVERY_CODE); testnet only.
 *
 *   pnpm --filter @seesign/relayer start      (PORT, default 8788; HOST, default 127.0.0.1)
 */
import { serve } from "@hono/node-server";
import { createApp } from "./app.ts";
import { Chain } from "./chain.ts";
import { configFromEnv } from "./config.ts";
import { accountFromEnv, privateKeyFromEnv } from "./keys.ts";
import { Relayer } from "./relay.ts";

const cfg = configFromEnv();
const chain = new Chain(cfg, accountFromEnv("RELAYER"), privateKeyFromEnv("RELAYER"));
const app = createApp(new Relayer(chain, cfg), cfg);
const port = Number(process.env.PORT ?? 8788);
const hostname = process.env.HOST ?? "127.0.0.1";

serve({ fetch: app.fetch, port, hostname }, () => {
  console.log(`SeeSign relayer ${chain.address} (${chain.account.cosmos}) on http://${hostname}:${port}`);
  console.log(`factory ${cfg.factory}; window: ${cfg.window.blocks} blocks, ${cfg.window.txs} txs, scoped to the factory`);
});
