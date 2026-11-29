/**
 * Runs the relayer (and the Attack Lab, when DEMO_* and BAIT_* are set and
 * deployments/lab.json exists) as a Node server. Keys come only from the
 * environment; testnet only.
 *
 *   pnpm --filter @seesign/relayer start      (PORT, default 8788; HOST, default 127.0.0.1)
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { appFromEnv, type LabJson } from "./env.ts";

const labFile = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "deployments", "lab.json");
const labJson = existsSync(labFile) ? (JSON.parse(readFileSync(labFile, "utf8")) as LabJson) : null;
const { app, chain, cfg, lab } = appFromEnv(process.env, { lab: labJson });
const port = Number(process.env.PORT ?? 8788);
const hostname = process.env.HOST ?? "127.0.0.1";

serve({ fetch: app.fetch, port, hostname }, () => {
  console.log(`SeeSign relayer ${chain.address} (${chain.account.cosmos}) on http://${hostname}:${port}`);
  console.log(`factory ${cfg.factory}; window: ${cfg.window.blocks} blocks, ${cfg.window.txs} txs, scoped to the factory`);
  console.log(lab ? `Attack Lab on: demo wallet ${lab.cfg.demo.wallet}, bait wallet ${lab.cfg.bait.wallet}` : "Attack Lab off (no DEMO/BAIT keys or no deployments/lab.json)");
});
