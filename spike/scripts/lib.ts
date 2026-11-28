/**
 * Shared helpers for the Phase 0 spike. Throwaway code: kept so every result in
 * RESULTS.md can be reproduced, not meant for reuse.
 *
 * Testnet only (qorechain-diana, EVM chain id 9800). Secrets come from ../.env
 * (gitignored) and are never printed.
 */
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { StargateClient } from "@cosmjs/stargate";
import {
  EthNativeSigner,
  getNetwork,
  isValidRecoveryCode,
  unifiedAccountFromSeed,
  evmToQor,
  type UnifiedAccount,
} from "@qorechain/sdk";
import {
  createPublicClient,
  defineChain,
  http,
  type Address,
  type Hex,
  encodeFunctionData,
  decodeAbiParameters,
  bytesToHex,
} from "viem";

export const HERE = dirname(fileURLToPath(import.meta.url));
export const SPIKE_DIR = join(HERE, "..");
export const RESULTS_DIR = join(SPIKE_DIR, "results");
export const ENV_FILE = join(SPIKE_DIR, "..", ".env");

const net = getNetwork("testnet");
export const CHAIN_ID = "qorechain-diana";
if (net.chainId !== CHAIN_ID) throw new Error(`SDK testnet preset is ${net.chainId}, expected ${CHAIN_ID}`);
export const EVM_CHAIN_ID = 9800;
export const EVM_RPC = process.env.EVM_RPC?.trim() || "https://evm-testnet.qore.host";
export const REST = process.env.QORE_REST?.trim() || net.endpoints.rest;
export const RPC = process.env.QORE_RPC?.trim() || net.endpoints.rpc;
export const EXPLORER = "https://explore.qore.network";

/** Precompiles, written in lowercase (the compiler rejects the mixed-case spelling). */
export const PQC_VERIFY: Address = "0x0000000000000000000000000000000000000a01";
export const PQC_KEY_STATUS: Address = "0x0000000000000000000000000000000000000a02";
export const AI_RISK_SCORE: Address = "0x0000000000000000000000000000000000000b01"; // inactive on diana

/** What QoreX signArbitrary signs (QoreSign message-signing-v1): prefix || data. */
export const MSG_PREFIX = `qorechain-msg-v1|${CHAIN_ID}|`;

/**
 * Our own ABI for the precompiles. pqcKeyStatus has FOUR outputs since chain
 * v3.2.4; the published @qorechain/evm 0.14.0 ABI still lists three.
 */
export const PQC_ABI = [
  {
    type: "function",
    name: "pqcVerify",
    stateMutability: "view",
    inputs: [
      { name: "pubkey", type: "bytes" },
      { name: "signature", type: "bytes" },
      { name: "message", type: "bytes" },
    ],
    outputs: [{ name: "valid", type: "bool" }],
  },
  {
    type: "function",
    name: "pqcKeyStatus",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [
      { name: "registered", type: "bool" },
      { name: "algorithmId", type: "uint8" },
      { name: "pubkey", type: "bytes" },
      { name: "possessionProven", type: "bool" },
    ],
  },
] as const;

/**
 * Defined here rather than imported from @qorechain/evm: its chain object is typed
 * against an older viem and does not type-check with the viem this spike uses.
 */
export const diana = defineChain({
  id: EVM_CHAIN_ID,
  name: "QoreChain Testnet (qorechain-diana)",
  nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 },
  rpcUrls: { default: { http: [EVM_RPC] } },
  blockExplorers: { default: { name: "QoreChain Explorer", url: EXPLORER } },
  testnet: true,
});

export const publicClient = createPublicClient({ chain: diana, transport: http(EVM_RPC) });

export function requireEnv(name: string): string {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`${name} is not set in .env`);
  return v;
}

export function ownerEvm(): Address {
  return requireEnv("OWNER_EVM") as Address;
}

export function ownerQor(): string {
  const qor = requireEnv("OWNER_QOR");
  if (evmToQor(ownerEvm()) !== qor) throw new Error("OWNER_EVM and OWNER_QOR are not the same account");
  return qor;
}

/** Spike account B: eth-native (coin 60) key from .env, ML-DSA-87 key from its QRC1 recovery code. */
export function accountB(): UnifiedAccount {
  const key = requireEnv("SPIKE_PRIVATE_KEY");
  if (!/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error("SPIKE_PRIVATE_KEY must be 0x + 64 hex characters");
  const recoveryCode = requireEnv("SPIKE_PQC_RECOVERY_CODE");
  if (!isValidRecoveryCode(recoveryCode)) throw new Error("SPIKE_PQC_RECOVERY_CODE is not a valid QRC1 code");
  return unifiedAccountFromSeed(Uint8Array.from(Buffer.from(key.slice(2), "hex")), { recoveryCode });
}

/** Raw pqcKeyStatus eth_call, decoded with the 4-output shape, plus the raw layout. */
export async function readKeyStatus(account: Address) {
  const data = encodeFunctionData({ abi: PQC_ABI, functionName: "pqcKeyStatus", args: [account] });
  const res = await publicClient.call({ to: PQC_KEY_STATUS, data });
  const raw = (res.data ?? "0x") as Hex;
  const rawBytes = (raw.length - 2) / 2;
  if (rawBytes === 0) return { raw, rawBytes, decoded: null };
  const [registered, algorithmId, pubkey, possessionProven] = decodeAbiParameters(
    PQC_ABI[1].outputs,
    raw,
  );
  const words = Array.from({ length: Math.min(5, rawBytes / 32) }, (_, i) => `0x${raw.slice(2 + i * 64, 2 + (i + 1) * 64)}`);
  return {
    raw,
    rawBytes,
    headWords: words,
    decoded: { registered, algorithmId, pubkey, pubkeyBytes: (pubkey.length - 2) / 2, possessionProven },
  };
}

/** Direct pqcVerify eth_call. Returns the raw return data or the RPC error text. */
export async function callPqcVerify(pubkey: Uint8Array | Hex, signature: Uint8Array | Hex, message: Uint8Array | Hex) {
  const h = (x: Uint8Array | Hex): Hex => (typeof x === "string" ? x : bytesToHex(x));
  const data = encodeFunctionData({ abi: PQC_ABI, functionName: "pqcVerify", args: [h(pubkey), h(signature), h(message)] });
  const inputBytes = (data.length - 2) / 2;
  try {
    const res = await publicClient.call({ to: PQC_VERIFY, data });
    const raw = (res.data ?? "0x") as Hex;
    const valid = raw.length === 66 ? BigInt(raw) === 1n : null;
    return { ok: true as const, inputBytes, raw, valid };
  } catch (err) {
    return { ok: false as const, inputBytes, error: shortError(err) };
  }
}

export function shortError(err: unknown): string {
  const e = err as { shortMessage?: string; details?: string; message?: string };
  return [e.shortMessage, e.details].filter(Boolean).join(" | ") || String(e.message ?? err);
}

export async function restJson(path: string): Promise<unknown> {
  const res = await fetch(`${REST}${path}`);
  const text = await res.text();
  try {
    return { status: res.status, body: JSON.parse(text) };
  } catch {
    return { status: res.status, body: text.slice(0, 500) };
  }
}

/** Native-lane account number and sequence over REST. */
export async function accountSequence(address: string): Promise<{ accountNumber: bigint; sequence: bigint }> {
  const res = await fetch(`${REST}/cosmos/auth/v1beta1/accounts/${address}`);
  if (res.status === 404) throw new Error(`${address} does not exist on chain yet: fund it first`);
  if (!res.ok) throw new Error(`account query failed: HTTP ${res.status}`);
  const body = (await res.json()) as { account?: Record<string, unknown> };
  const acc = (body.account?.base_account ?? body.account ?? {}) as Record<string, string>;
  return { accountNumber: BigInt(acc.account_number ?? "0"), sequence: BigInt(acc.sequence ?? "0") };
}

export async function balanceUqor(address: string): Promise<bigint> {
  const res = await fetch(`${REST}/cosmos/bank/v1beta1/balances/${address}/by_denom?denom=uqor`);
  if (!res.ok) return 0n;
  const body = (await res.json()) as { balance?: { amount?: string } };
  return BigInt(body.balance?.amount ?? "0");
}

/** Hybrid fees are large; this is generous for a register or window message. */
export const NATIVE_FEE = { amount: [{ denom: "uqor", amount: "100000" }], gas: "800000" };

/** Sign and broadcast native-lane messages from account B. */
export async function broadcastNative(
  acc: UnifiedAccount,
  signMode: "hybrid" | "classical",
  messages: Parameters<EthNativeSigner["sign"]>[0]["messages"],
): Promise<{ hash: string; code: number; gasUsed: string; height: number }> {
  const { accountNumber, sequence } = await accountSequence(acc.cosmos);
  const signer = new EthNativeSigner(acc, { signMode, rest: REST });
  const transport = await StargateClient.connect(RPC);
  try {
    const res = (await signer.signAndBroadcast(transport, {
      chainId: CHAIN_ID,
      accountNumber,
      sequence,
      fee: NATIVE_FEE,
      messages,
    })) as unknown as { transactionHash: string; code: number; gasUsed: bigint | number; height: number; rawLog?: string };
    if (res.code !== 0) throw new Error(`tx ${res.transactionHash} failed with code ${res.code}: ${res.rawLog ?? ""}`);
    return { hash: res.transactionHash, code: res.code, gasUsed: String(res.gasUsed), height: res.height };
  } finally {
    transport.disconnect();
  }
}

/** Write a JSON result file under spike/results/ (BigInt and bytes safe). */
export function saveResult(name: string, value: unknown): string {
  mkdirSync(RESULTS_DIR, { recursive: true });
  const file = join(RESULTS_DIR, `${name}.json`);
  const json = JSON.stringify(
    value,
    (_k, v) => (typeof v === "bigint" ? v.toString() : v instanceof Uint8Array ? bytesToHex(v) : v),
    2,
  );
  writeFileSync(file, json + "\n");
  return file;
}

export function loadResult<T = unknown>(name: string): T {
  const file = join(RESULTS_DIR, `${name}.json`);
  if (!existsSync(file)) throw new Error(`missing ${file}`);
  return JSON.parse(readFileSync(file, "utf8")) as T;
}

export const txLink = (hash: string) => `${EXPLORER}/tx/${hash}`;
