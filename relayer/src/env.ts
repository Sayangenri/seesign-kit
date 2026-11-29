/**
 * Builds the relayer (and, when its accounts are configured, the Attack Lab)
 * from environment variables. Used by the Node server and the Vercel function.
 * Keys come only from the environment; testnet only.
 */
import { createApp } from "./app.ts";
import { Chain } from "./chain.ts";
import { configFromEnv, type RelayerConfig } from "./config.ts";
import { accountFromEnv, hasAccount, privateKeyFromEnv } from "./keys.ts";
import { Lab, labConfigFromJson } from "./lab.ts";
import { Relayer } from "./relay.ts";

type Env = Record<string, string | undefined>;
export type LabJson = Parameters<typeof labConfigFromJson>[0];

const num = (v: string | undefined, d: number) => (v ? Number(v) : d);
const big = (v: string | undefined, d: bigint) => (v ? BigInt(v) : d);

/** The bait's own window: scoped to the bait wallet, long-lived, small budget, renewed with a cooldown. */
export function baitConfig(cfg: RelayerConfig, env: Env = process.env): RelayerConfig {
  return {
    ...cfg,
    window: {
      blocks: num(env.BAIT_WINDOW_BLOCKS, 17_280),
      txs: num(env.BAIT_WINDOW_TXS, 200),
      maxUqor: big(env.BAIT_WINDOW_MAX_UQOR, 2_000_000n),
      renewBelowBlocks: 300n,
      renewBelowTxs: 3n,
      renewBelowUqor: 250_000n,
      cooldownBlocks: big(env.BAIT_WINDOW_COOLDOWN_BLOCKS, 300n),
    },
  };
}

export function appFromEnv(env: Env = process.env, opts: { basePath?: string; lab?: LabJson | null } = {}) {
  const cfg = configFromEnv(env);
  const receiptWaitMs = num(env.RELAYER_RECEIPT_WAIT_MS, 120_000);
  const chain = new Chain(cfg, accountFromEnv("RELAYER", env), privateKeyFromEnv("RELAYER", env), { receiptWaitMs });
  const relayer = new Relayer(chain, cfg);

  let lab: Lab | undefined;
  if (opts.lab && hasAccount("DEMO", env) && hasAccount("BAIT", env)) {
    const labCfg = labConfigFromJson(opts.lab);
    const bait = new Chain(baitConfig(cfg, env), accountFromEnv("BAIT", env), privateKeyFromEnv("BAIT", env), {
      windowTarget: labCfg.bait.wallet,
      receiptWaitMs,
    });
    lab = new Lab(labCfg, chain.client, accountFromEnv("DEMO", env), bait, privateKeyFromEnv("BAIT", env), (b) => relayer.relay(b));
  }
  return { app: createApp(relayer, cfg, { basePath: opts.basePath, lab }), cfg, chain, relayer, lab };
}
