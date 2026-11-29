/**
 * Accounts the backend controls, from environment variables only (testnet only).
 * Each is an eth-native (coin 60) secp256k1 key plus an ML-DSA-87 key derived
 * from a separate QRC1 recovery code:
 *   RELAYER_PRIVATE_KEY + RELAYER_PQC_RECOVERY_CODE   the relayer
 *   BAIT_PRIVATE_KEY    + BAIT_PQC_RECOVERY_CODE      the Attack Lab bait (its secp256k1 key is published)
 */
import { isValidRecoveryCode, unifiedAccountFromSeed, type UnifiedAccount } from "@qorechain/sdk";
import { hexToBytes, type Hex } from "viem";

export type AccountName = "RELAYER" | "BAIT";

export function hasAccount(name: AccountName): boolean {
  return Boolean(process.env[`${name}_PRIVATE_KEY`]?.trim() && process.env[`${name}_PQC_RECOVERY_CODE`]?.trim());
}

export function accountFromEnv(name: AccountName): UnifiedAccount {
  const key = process.env[`${name}_PRIVATE_KEY`]?.trim();
  const code = process.env[`${name}_PQC_RECOVERY_CODE`]?.trim();
  if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error(`${name}_PRIVATE_KEY must be set to 0x + 64 hex characters`);
  if (!code || !isValidRecoveryCode(code)) throw new Error(`${name}_PQC_RECOVERY_CODE must be a valid QRC1 recovery code`);
  return unifiedAccountFromSeed(hexToBytes(key as Hex), { recoveryCode: code });
}

export function privateKeyFromEnv(name: AccountName): Hex {
  return process.env[`${name}_PRIVATE_KEY`]!.trim() as Hex;
}
