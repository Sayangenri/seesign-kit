/**
 * The CLI's testnet key. Loaded, in this order, from:
 *   1. SEESIGN_MNEMONIC: a THROWAWAY TESTNET phrase. Derives the same account and
 *      ML-DSA-87 key as QoreX's Ethereum (coin 60) account at SEESIGN_ACCOUNT_INDEX
 *      (default 0), so the CLI can sign for that QoreX test account.
 *   2. SEESIGN_PRIVATE_KEY + SEESIGN_PQC_RECOVERY_CODE.
 *   3. A key file: SEESIGN_KEY_FILE, default ~/.config/seesign/key.json (mode 600),
 *      written by `seesign key init`. The CLI refuses a key file that git would
 *      commit.
 * Testnet only, always: WARNING is printed whenever a key is used.
 */
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { deriveUnifiedAccount, generatePqcRecoveryCode, isValidRecoveryCode, unifiedAccountFromSeed, type UnifiedAccount } from "@qorechain/sdk";
import { hexToBytes, type Hex } from "viem";
import { generatePrivateKey } from "viem/accounts";

export const WARNING = [
  "",
  "  +----------------------------------------------------------------------+",
  "  |  TESTNET ONLY (qorechain-diana).                                     |",
  "  |  NEVER use a real mnemonic (recovery phrase) with this tool, or any  |",
  "  |  key that has ever held real funds. Testnet keys are kept in plain   |",
  "  |  text on this computer.                                              |",
  "  +----------------------------------------------------------------------+",
  "",
].join("\n");

export type Env = Record<string, string | undefined>;

export const keyFilePath = (env: Env) => resolve(env.SEESIGN_KEY_FILE?.trim() || join(homedir(), ".config", "seesign", "key.json"));

export interface LoadedKey {
  account: UnifiedAccount;
  source: string;
  /** Things the user should know about how the key is stored. */
  notes: string[];
}

export async function loadKey(env: Env): Promise<LoadedKey> {
  const phrase = env.SEESIGN_MNEMONIC?.trim();
  if (phrase) {
    const index = Number(env.SEESIGN_ACCOUNT_INDEX?.trim() || "0");
    if (!Number.isInteger(index) || index < 0) throw new Error("SEESIGN_ACCOUNT_INDEX must be a whole number");
    return {
      account: await deriveUnifiedAccount(phrase, index),
      source: `SEESIGN_MNEMONIC (coin 60, index ${index})`,
      notes: ["the key comes from a recovery phrase in your environment: it must be a throwaway testnet phrase"],
    };
  }
  const key = env.SEESIGN_PRIVATE_KEY?.trim();
  const code = env.SEESIGN_PQC_RECOVERY_CODE?.trim();
  if (key || code) return { account: fromParts(key, code), source: "SEESIGN_PRIVATE_KEY + SEESIGN_PQC_RECOVERY_CODE", notes: [] };

  const file = keyFilePath(env);
  if (!existsSync(file)) {
    throw new Error(`no testnet key: run \`seesign key init\` (it writes ${file}), or set SEESIGN_PRIVATE_KEY and SEESIGN_PQC_RECOVERY_CODE`);
  }
  if (gitWouldCommit(file)) {
    throw new Error(`${file} is inside a git repository and not ignored, so it could be committed. Move it, or add it to .gitignore`);
  }
  const notes: string[] = [];
  if ((statSync(file).mode & 0o077) !== 0) notes.push(`${file} can be read by other users: run chmod 600 on it`);
  let j: { privateKey?: string; recoveryCode?: string };
  try {
    j = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw new Error(`${file} is not a SeeSign key file (not JSON)`);
  }
  return { account: fromParts(j.privateKey, j.recoveryCode), source: file, notes };
}

function fromParts(key: string | undefined, code: string | undefined): UnifiedAccount {
  if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error("the private key must be 0x followed by 64 hex characters");
  if (!code || !isValidRecoveryCode(code)) throw new Error("the PQC recovery code must be a valid QRC1 code");
  return unifiedAccountFromSeed(hexToBytes(key as Hex), { recoveryCode: code });
}

/** Creates a new testnet key file (mode 600) and keeps an existing one. Refuses a path git would commit. */
export function initKeyFile(env: Env): { path: string; created: boolean } {
  const path = keyFilePath(env);
  if (existsSync(path)) return { path, created: false };
  if (gitWouldCommit(path)) {
    throw new Error(`refusing to write a key to ${path}: it is inside a git repository and not ignored. Pick a path outside the repository, or one .gitignore covers`);
  }
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const body = {
    warning: "TESTNET ONLY. Never put a real mnemonic (recovery phrase) or a key that holds real funds here.",
    network: "qorechain-diana",
    privateKey: generatePrivateKey(),
    recoveryCode: generatePqcRecoveryCode(),
    createdAt: new Date().toISOString(),
  };
  writeFileSync(path, JSON.stringify(body, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  chmodSync(path, 0o600);
  return { path, created: true };
}

/** True when `path` is in a git work tree and neither ignored nor outside it. No git installed: false. */
export function gitWouldCommit(path: string): boolean {
  let dir = dirname(resolve(path));
  while (!existsSync(dir)) dir = dirname(dir);
  const git = (args: string[]) => execFileSync("git", ["-C", dir, ...args], { stdio: "ignore" });
  try {
    git(["rev-parse", "--is-inside-work-tree"]);
  } catch {
    return false;
  }
  try {
    git(["check-ignore", "-q", resolve(path)]);
    return false;
  } catch {
    return true;
  }
}
