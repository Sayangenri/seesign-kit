/** Relayer settings, from the environment, with testnet defaults. */
import { DIANA } from "@seesign/kit";
import { getAddress, type Address } from "viem";

export interface RelayerConfig {
  factory: Address;
  chainId: string;
  evmRpc: string;
  rest: string;
  rpc: string;
  window: {
    /** A new window: this many blocks (about 13 minutes on diana) … */
    blocks: number;
    /** … this many transactions … */
    txs: number;
    /** … and this much QOR, in uqor: value plus the maximum fee of every transaction. */
    maxUqor: bigint;
    /** Renew when fewer blocks, transactions or uqor than this are left. */
    renewBelowBlocks: bigint;
    renewBelowTxs: bigint;
    renewBelowUqor: bigint;
    /** Never open windows more often than this (blocks): a global brake on spending. */
    cooldownBlocks: bigint;
  };
  gas: {
    /** Gas limit = estimate × margin (in hundredths). */
    marginPercent: bigint;
    /** Gas limit for an Attack Lab call that is expected to revert. */
    drillGas: bigint;
    maxGas: bigint;
  };
  /** Stop relaying below this balance (uqor), so the relayer can still renew a window. */
  minBalanceUqor: bigint;
  limits: { relayPerMinute: number; drillsPerHour: number; walletsPerHour: number };
  corsOrigins: string[] | "*";
}

const num = (v: string | undefined, d: number) => (v ? Number(v) : d);
const big = (v: string | undefined, d: bigint) => (v ? BigInt(v) : d);

export function configFromEnv(env: Record<string, string | undefined> = process.env): RelayerConfig {
  const origins = env.RELAYER_CORS_ORIGINS?.trim();
  return {
    factory: getAddress(env.RELAYER_FACTORY?.trim() || DIANA.contracts.factory),
    chainId: DIANA.chainId,
    evmRpc: env.EVM_RPC?.trim() || DIANA.endpoints.evmRpc,
    rest: env.QORE_REST?.trim() || DIANA.endpoints.rest,
    rpc: env.QORE_RPC?.trim() || DIANA.endpoints.rpc,
    window: {
      blocks: num(env.RELAYER_WINDOW_BLOCKS, 600),
      txs: num(env.RELAYER_WINDOW_TXS, 20),
      maxUqor: big(env.RELAYER_WINDOW_MAX_UQOR, 8_000_000n),
      renewBelowBlocks: 40n,
      renewBelowTxs: 2n,
      renewBelowUqor: 1_300_000n, // room for a wallet creation (about 5.9M gas at 200 gwei)
      cooldownBlocks: big(env.RELAYER_WINDOW_COOLDOWN_BLOCKS, 120n),
    },
    gas: { marginPercent: 130n, drillGas: 900_000n, maxGas: 8_000_000n },
    minBalanceUqor: big(env.RELAYER_MIN_BALANCE_UQOR, 2_000_000n),
    limits: {
      relayPerMinute: num(env.RELAYER_RELAYS_PER_MINUTE, 20),
      drillsPerHour: num(env.RELAYER_DRILLS_PER_HOUR, 30),
      walletsPerHour: num(env.RELAYER_WALLETS_PER_HOUR, 5),
    },
    corsOrigins: !origins || origins === "*" ? "*" : origins.split(",").map((o) => o.trim()),
  };
}
