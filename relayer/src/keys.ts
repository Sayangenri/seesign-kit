/**
 * Accounts the backend controls, from environment variables only (testnet only).
 * Each is an eth-native (coin 60) secp256k1 key plus an ML-DSA-87 key derived
 * from a separate QRC1 recovery code:
 *   RELAYER_PRIVATE_KEY + RELAYER_PQC_RECOVERY_CODE   the relayer
 *   DEMO_PRIVATE_KEY    + DEMO_PQC_RECOVERY_CODE      owner of the Attack Lab's public demo wallet
 *   BAIT_PRIVATE_KEY    + BAIT_PQC_RECOVERY_CODE      the Attack Lab bait (its secp256k1 key is published)
 */
import { isValidRecoveryCode, unifiedAccountFromSeed, type UnifiedAccount } from "@qorechain/sdk";
import { hexToBytes, type Hex } from "viem";

export type AccountName = "RELAYER" | "DEMO" | "BAIT";
export const ACCOUNT_NAMES: readonly AccountName[] = ["RELAYER", "DEMO", "BAIT"];

type Env = Record<string, string | undefined>;

export function hasAccount(name: AccountName, env: Env = process.env): boolean {
  return Boolean(env[`${name}_PRIVATE_KEY`]?.trim() && env[`${name}_PQC_RECOVERY_CODE`]?.trim());
}

export function accountFromEnv(name: AccountName, env: Env = process.env): UnifiedAccount {
  const key = env[`${name}_PRIVATE_KEY`]?.trim();
  const code = env[`${name}_PQC_RECOVERY_CODE`]?.trim();
  if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error(`${name}_PRIVATE_KEY must be set to 0x + 64 hex characters`);
  if (!code || !isValidRecoveryCode(code)) throw new Error(`${name}_PQC_RECOVERY_CODE must be a valid QRC1 recovery code`);
  return unifiedAccountFromSeed(hexToBytes(key as Hex), { recoveryCode: code });
}

export function privateKeyFromEnv(name: AccountName, env: Env = process.env): Hex {
  const key = env[`${name}_PRIVATE_KEY`]?.trim();
  if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error(`${name}_PRIVATE_KEY must be set to 0x + 64 hex characters`);
  return key as Hex;
}
