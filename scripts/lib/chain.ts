/**
 * Chain helpers for deployment and the live check. Testnet only:
 * qorechain-diana, EVM chain id 9800. Secrets come from ../.env and are never printed.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { StargateClient } from "@cosmjs/stargate";
import {
  EthNativeSigner,
  fetchEvmWindow,
  fetchPqcStatus,
  isValidRecoveryCode,
  openEvmWindowMsg,
  pqcSign,
  unifiedAccountFromSeed,
  type UnifiedAccount,
} from "@qorechain/sdk";
import {
  BaseError,
  createPublicClient,
  createWalletClient,
  decodeErrorResult,
  defineChain,
  encodeFunctionData,
  http,
  keccak256,
  stringToBytes,
  type Abi,
  type Address,
  type Hex,
  type TransactionReceipt,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const CHAIN_ID = "qorechain-diana";
export const EVM_CHAIN_ID = 9800;
export const EVM_RPC = process.env.EVM_RPC?.trim() || "https://evm-testnet.qore.host";
export const REST = process.env.QORE_REST?.trim() || "https://api-testnet.qore.host";
export const RPC = process.env.QORE_RPC?.trim() || "https://rpc-testnet.qore.host";
export const EXPLORER = "https://explore.qore.network";
export const PREFIX = `qorechain-msg-v1|${CHAIN_ID}|`;
export const txLink = (hash: string) => `${EXPLORER}/tx/${hash}`;

export const diana = defineChain({
  id: EVM_CHAIN_ID,
  name: "QoreChain Testnet (qorechain-diana)",
  nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 },
  rpcUrls: { default: { http: [EVM_RPC] } },
  blockExplorers: { default: { name: "QoreChain Explorer", url: EXPLORER } },
  testnet: true,
});

/** The public endpoints are rate limited and sometimes slow: long timeouts, more retries. */
const transport = () => http(EVM_RPC, { timeout: 30_000, retryCount: 5, retryDelay: 1_000 });

export const publicClient = createPublicClient({ chain: diana, transport: transport() });

const TRANSIENT = /time(d)? ?out|took too long|fetch failed|ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket|network|429|502|503|504|rate limit|too many requests/i;

/** Retries `fn` on transient network errors only; anything else (a revert, a refusal) is thrown at once. */
export async function retry<T>(fn: () => Promise<T>, attempts = 6): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (err) {
      const text = err instanceof BaseError ? `${err.shortMessage} ${err.details ?? ""}` : String((err as Error)?.message ?? err);
      if (i >= attempts || !TRANSIENT.test(text)) throw err;
      await sleep(1_500 * i);
    }
  }
}

function env(name: string): string {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`${name} is not set in .env`);
  return v;
}

/** Account B: eth-native key and the ML-DSA-87 key from its QRC1 recovery code. */
export function accountB(): UnifiedAccount {
  const key = env("SPIKE_PRIVATE_KEY");
  const code = env("SPIKE_PQC_RECOVERY_CODE");
  if (!isValidRecoveryCode(code)) throw new Error("SPIKE_PQC_RECOVERY_CODE is not a valid QRC1 code");
  return unifiedAccountFromSeed(Uint8Array.from(Buffer.from(key.slice(2), "hex")), { recoveryCode: code });
}

export function walletClientFor() {
  return createWalletClient({
    account: privateKeyToAccount(env("SPIKE_PRIVATE_KEY") as Hex),
    chain: diana,
    transport: transport(),
  });
}

/** ML-DSA-87 over prefix + sentence: what QoreX signArbitrary would sign. */
export function signSentence(acc: UnifiedAccount, sentence: Hex | Uint8Array): Hex {
  const bytes = typeof sentence === "string" ? Uint8Array.from(Buffer.from(sentence.slice(2), "hex")) : sentence;
  const message = new Uint8Array([...stringToBytes(PREFIX), ...bytes]);
  return `0x${Buffer.from(pqcSign(acc.pqc.secretKey, message)).toString("hex")}`;
}

// ---- artifacts --------------------------------------------------------------------

export function artifact(name: string, file = `${name}.sol`): { abi: Abi; bytecode: Hex } {
  const p = join(ROOT, "contracts", "out", file, `${name}.json`);
  if (!existsSync(p)) throw new Error(`missing ${p}: run forge build in contracts/`);
  const j = JSON.parse(readFileSync(p, "utf8")) as { abi: Abi; bytecode: { object: Hex } };
  return { abi: j.abi, bytecode: j.bytecode.object };
}

// ---- native lane: windows -----------------------------------------------------------

const NATIVE_FEE = { amount: [{ denom: "uqor", amount: "100000" }], gas: "800000" };

async function accountSequence(address: string) {
  const res = await fetch(`${REST}/cosmos/auth/v1beta1/accounts/${address}`);
  if (!res.ok) throw new Error(`account query failed: HTTP ${res.status}`);
  const body = (await res.json()) as { account?: Record<string, unknown> };
  const acc = (body.account?.base_account ?? body.account ?? {}) as Record<string, string>;
  return { accountNumber: BigInt(acc.account_number ?? "0"), sequence: BigInt(acc.sequence ?? "0") };
}

/** Opens (or replaces) the account's EVM window; signed hybrid. Waits until it is live.
 * Retried as a whole on a transient error: a second window simply replaces the first. */
export async function openWindow(
  acc: UnifiedAccount,
  opts: { blocks: number; txs: number; maxUqor: bigint; targets?: string[] },
): Promise<{ hash: string; height: number }> {
  return retry(() => openWindowOnce(acc, opts), 3);
}

async function openWindowOnce(
  acc: UnifiedAccount,
  opts: { blocks: number; txs: number; maxUqor: bigint; targets?: string[] },
): Promise<{ hash: string; height: number }> {
  const { accountNumber, sequence } = await accountSequence(acc.cosmos);
  const signer = new EthNativeSigner(acc, { signMode: "hybrid", rest: REST });
  const transport = await StargateClient.connect(RPC);
  try {
    const msg = openEvmWindowMsg({
      sender: acc.cosmos,
      blocks: BigInt(opts.blocks),
      maxTxs: BigInt(opts.txs),
      maxValue: opts.maxUqor,
      ...(opts.targets ? { allowedTargets: opts.targets } : {}),
    });
    const res = (await signer.signAndBroadcast(transport, {
      chainId: CHAIN_ID,
      accountNumber,
      sequence,
      fee: NATIVE_FEE,
      messages: [msg],
    })) as unknown as { transactionHash: string; code: number; height: number; rawLog?: string };
    if (res.code !== 0) throw new Error(`window tx failed with code ${res.code}: ${res.rawLog ?? ""}`);
    for (let i = 0; i < 40; i++) {
      try {
        const w = await fetchEvmWindow({ rest: REST, address: acc.cosmos });
        if (w.found && w.live && Number(w.openedHeight ?? 0) >= res.height) return { hash: res.transactionHash, height: res.height };
      } catch {
        // a slow REST answer: ask again
      }
      await sleep(1500);
    }
    throw new Error("window did not become live");
  } finally {
    transport.disconnect();
  }
}

export async function keyReady(acc: UnifiedAccount): Promise<boolean> {
  const s = await fetchPqcStatus({ rest: REST, address: acc.cosmos });
  return Boolean(s.registered);
}

// ---- EVM lane: sending with explicit fees ----------------------------------------------

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Fee cap used everywhere: 2 x base fee. A window must budget gas limit x this cap. */
export async function fees() {
  const block = await retry(() => publicClient.getBlock());
  const base = block.baseFeePerGas ?? 100_000_000_000n;
  const price = await retry(() => publicClient.getGasPrice());
  return { maxFeePerGas: base * 2n, maxPriorityFeePerGas: price > base ? price - base : 1_000_000_000n };
}

export type Sent = { hash: Hex; status: "success" | "reverted"; gasUsed: bigint; block: bigint; contractAddress?: Address | null };

/** Sends a transaction with an explicit gas limit (no estimation, so a call that is
 * expected to revert still lands on chain with a hash) and waits for the receipt.
 * The transaction is signed locally first, so its hash is known before broadcast:
 * a broadcast retried after a timeout can never send it twice. */
export async function send(tx: { to?: Address; data: Hex; value?: bigint; gas: bigint }): Promise<Sent> {
  const w = walletClientFor();
  const account = w.account;
  const f = await fees();
  const nonce = await retry(() => publicClient.getTransactionCount({ address: account.address, blockTag: "pending" }));
  const serialized = await w.signTransaction({
    account,
    chain: diana,
    type: "eip1559",
    to: tx.to ?? null,
    data: tx.data,
    value: tx.value ?? 0n,
    gas: tx.gas,
    nonce,
    ...f,
  });
  const hash = keccak256(serialized);
  await retry(async () => {
    try {
      await publicClient.sendRawTransaction({ serializedTransaction: serialized });
    } catch (err) {
      const text = err instanceof BaseError ? `${err.shortMessage} ${err.details ?? ""}` : String(err);
      if (/already known|already in mempool|nonce too low/i.test(text)) return; // an earlier attempt got through
      throw err;
    }
  });
  const r = await waitForReceipt(hash);
  return { hash, status: r.status, gasUsed: r.gasUsed, block: r.blockNumber, contractAddress: r.contractAddress };
}

async function waitForReceipt(hash: Hex, timeoutMs = 180_000): Promise<TransactionReceipt> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      return await publicClient.getTransactionReceipt({ hash });
    } catch {
      // not mined yet, or a slow answer
    }
    if (Date.now() > deadline) throw new Error(`no receipt for ${hash} after ${timeoutMs / 1000} s`);
    await sleep(1_500);
  }
}

/** eth_call: the custom error a call would revert with, decoded against `abis`, or null. */
export async function simulate(from: Address, to: Address, data: Hex, abis: Abi[], value?: bigint): Promise<string | null> {
  try {
    await retry(() => publicClient.call({ account: from, to, data, value }));
    return null;
  } catch (err) {
    const raw = findRevertData(err);
    if (!raw) return `unknown revert (${err instanceof BaseError ? err.shortMessage : String(err)})`;
    for (const abi of abis) {
      try {
        return decodeErrorResult({ abi, data: raw }).errorName;
      } catch {}
    }
    return `undecoded ${raw.slice(0, 10)}`;
  }
}

function findRevertData(err: unknown): Hex | undefined {
  let e: unknown = err;
  for (let i = 0; i < 8 && e; i++) {
    const d = (e as { data?: unknown }).data;
    if (typeof d === "string" && d.startsWith("0x")) return d as Hex;
    if (d && typeof d === "object" && typeof (d as { data?: unknown }).data === "string") return (d as { data: Hex }).data;
    e = (e as { cause?: unknown }).cause;
  }
  return undefined;
}

export async function estimate(from: Address, to: Address | undefined, data: Hex, value?: bigint): Promise<bigint> {
  const g = await retry(() => publicClient.estimateGas({ account: from, to, data, value }));
  return (g * 13n) / 10n;
}

export const encode = encodeFunctionData;

// ---- files -------------------------------------------------------------------------------

export function writeJson(path: string, value: unknown) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n");
}

export function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, "utf8")) as T;
}
