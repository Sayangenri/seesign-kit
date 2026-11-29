/**
 * The relayer's link to qorechain-diana: reads with retries, transactions
 * signed locally (so a retried broadcast can never send twice), one transaction
 * at a time, and its scoped EVM window.
 */
import { StargateClient } from "@cosmjs/stargate";
import { EthNativeSigner, fetchEvmWindow, openEvmWindowMsg, type UnifiedAccount } from "@qorechain/sdk";
import { dianaChain, myEscrowAbi, seeSignFactoryAbi, seeSignWalletAbi } from "@seesign/kit";
import {
  BaseError,
  createPublicClient,
  createWalletClient,
  decodeErrorResult,
  http,
  keccak256,
  type Abi,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import type { RelayerConfig } from "./config.ts";
import { decideWindow, type WindowState } from "./window.ts";

const TRANSIENT = /time(d)? ?out|took too long|fetch failed|ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket|network|429|502|503|504|rate limit|too many requests/i;
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ERROR_ABIS: Abi[] = [seeSignWalletAbi as Abi, seeSignFactoryAbi as Abi, myEscrowAbi as Abi];

export async function retry<T>(fn: () => Promise<T>, attempts = 6): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (err) {
      const text = err instanceof BaseError ? `${err.shortMessage} ${err.details ?? ""}` : String((err as Error)?.message ?? err);
      if (i >= attempts || !TRANSIENT.test(text)) throw err;
      await sleep(1_000 * i);
    }
  }
}

export class RelayerError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** The wallet's custom error, when the refusal comes from a simulation. */
    readonly walletError?: string,
  ) {
    super(message);
    this.name = "RelayerError";
  }
}

export interface Sent {
  hash: Hex;
  /** "pending": broadcast, but not mined within the wait (the caller can poll the receipt). */
  status: "success" | "reverted" | "pending";
  gasUsed: bigint;
  block: bigint;
}

export interface ChainOptions {
  /** The one contract this account's EVM window admits (default: the factory). */
  windowTarget?: Address;
  /** How long `send` waits for a receipt before answering "pending" (default 120 s). */
  receiptWaitMs?: number;
}

/** Broadcast errors that mean "this nonce is taken": by our own earlier broadcast, or by another process. */
const NONCE_TAKEN = /nonce too low|invalid nonce|invalid sequence|replacement transaction underpriced|nonce has already been used/i;

export class Chain {
  readonly client: PublicClient;
  readonly address: Address;
  private readonly wallet;
  private lock: Promise<unknown> = Promise.resolve();

  readonly windowTarget: Address;
  private readonly receiptWaitMs: number;

  constructor(
    readonly cfg: RelayerConfig,
    readonly account: UnifiedAccount,
    privateKey: Hex,
    opts: ChainOptions = {},
  ) {
    const transport = http(cfg.evmRpc, { timeout: 30_000, retryCount: 4, retryDelay: 1_000 });
    this.client = createPublicClient({ chain: dianaChain, transport }) as PublicClient;
    this.wallet = createWalletClient({ account: privateKeyToAccount(privateKey), chain: dianaChain, transport });
    this.address = this.wallet.account.address;
    this.windowTarget = opts.windowTarget ?? cfg.factory;
    this.receiptWaitMs = opts.receiptWaitMs ?? 120_000;
  }

  /** Runs `fn` alone: one window change or transaction at a time (a single nonce stream). */
  exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.lock.then(fn, fn);
    this.lock = run.catch(() => undefined);
    return run;
  }

  read<T>(address: Address, abi: Abi, functionName: string, args: unknown[] = []): Promise<T> {
    return retry(() => this.client.readContract({ address, abi, functionName, args } as never) as Promise<T>);
  }

  blockNumber() {
    return retry(() => this.client.getBlockNumber());
  }

  async balanceUqor(): Promise<bigint> {
    return (await retry(() => this.client.getBalance({ address: this.address }))) / 1_000_000_000_000n;
  }

  async fees() {
    const block = await retry(() => this.client.getBlock());
    const base = block.baseFeePerGas ?? 100_000_000_000n;
    const price = await retry(() => this.client.getGasPrice());
    return { maxFeePerGas: base * 2n, maxPriorityFeePerGas: price > base ? price - base : 1_000_000_000n };
  }

  /** The custom error a call would revert with (by name), or null if it would succeed. */
  async simulate(to: Address, data: Hex): Promise<string | null> {
    try {
      await retry(() => this.client.call({ account: this.address, to, data }));
      return null;
    } catch (err) {
      const raw = revertData(err);
      if (!raw) return "UnknownRevert";
      for (const abi of ERROR_ABIS) {
        try {
          return decodeErrorResult({ abi, data: raw }).errorName;
        } catch {}
      }
      return `Undecoded(${raw.slice(0, 10)})`;
    }
  }

  async estimate(to: Address, data: Hex): Promise<bigint> {
    const g = await retry(() => this.client.estimateGas({ account: this.address, to, data }));
    const limit = (g * this.cfg.gas.marginPercent) / 100n;
    if (limit > this.cfg.gas.maxGas) throw new RelayerError(422, "TOO_MUCH_GAS", `the call needs ${limit} gas`);
    return limit;
  }

  async window(): Promise<WindowState> {
    return retry(() => fetchEvmWindow({ rest: this.cfg.rest, address: this.account.cosmos }));
  }

  /** Makes sure the window can carry a transaction that takes `need` uqor; renews it if needed. */
  async ensureWindow(need: bigint): Promise<WindowState> {
    const w = await this.window();
    const d = decideWindow(w, this.cfg, await this.blockNumber(), need, this.windowTarget);
    if (d.kind === "use") return w;
    if (d.kind === "cooldown") {
      throw new RelayerError(503, "WINDOW_COOLDOWN", `${d.reason}; try again in about ${d.readyInBlocks} blocks`);
    }
    await this.openWindow();
    return this.window();
  }

  /** Opens (or replaces) this account's window, scoped to `windowTarget` alone. Signed hybrid. */
  async openWindow(): Promise<{ hash: string; height: number }> {
    const { accountNumber, sequence } = await retry(() => this.accountSequence());
    const signer = new EthNativeSigner(this.account, { signMode: "hybrid", rest: this.cfg.rest });
    const transport = await retry(() => StargateClient.connect(this.cfg.rpc));
    try {
      const msg = openEvmWindowMsg({
        sender: this.account.cosmos,
        blocks: BigInt(this.cfg.window.blocks),
        maxTxs: BigInt(this.cfg.window.txs),
        maxValue: this.cfg.window.maxUqor,
        allowedTargets: [this.windowTarget],
      });
      const res = (await signer.signAndBroadcast(transport, {
        chainId: this.cfg.chainId,
        accountNumber,
        sequence,
        fee: { amount: [{ denom: "uqor", amount: "100000" }], gas: "800000" },
        messages: [msg],
      })) as unknown as { transactionHash: string; code: number; height: number; rawLog?: string };
      if (res.code !== 0) throw new RelayerError(503, "WINDOW_FAILED", `opening the window failed (code ${res.code})`);
      for (let i = 0; i < 40; i++) {
        try {
          const w = await fetchEvmWindow({ rest: this.cfg.rest, address: this.account.cosmos });
          if (w.found && w.live && w.openedHeight >= BigInt(res.height)) return { hash: res.transactionHash, height: res.height };
        } catch {}
        await sleep(1_500);
      }
      throw new RelayerError(503, "WINDOW_FAILED", "the new window did not become live");
    } finally {
      transport.disconnect();
    }
  }

  private async accountSequence() {
    const res = await fetch(`${this.cfg.rest}/cosmos/auth/v1beta1/accounts/${this.account.cosmos}`);
    if (!res.ok) throw new Error(`account query failed: HTTP ${res.status}`);
    const body = (await res.json()) as { account?: Record<string, unknown> };
    const acc = (body.account?.base_account ?? body.account ?? {}) as Record<string, string>;
    return { accountNumber: BigInt(acc.account_number ?? "0"), sequence: BigInt(acc.sequence ?? "0") };
  }

  /**
   * Signs locally, broadcasts and waits for the receipt. Call inside `exclusive`.
   * A retried broadcast of the same signed transaction is harmless (same hash).
   * When another process (another serverless instance) has taken the nonce, it
   * signs again with the next one. Past `receiptWaitMs` it answers "pending".
   */
  async send(tx: { to: Address; data: Hex; gas: bigint; value?: bigint }): Promise<Sent> {
    for (let attempt = 1; ; attempt++) {
      const f = await this.fees();
      const nonce = await retry(() => this.client.getTransactionCount({ address: this.address, blockTag: "pending" }));
      const serialized = await this.wallet.signTransaction({
        account: this.wallet.account,
        chain: dianaChain,
        type: "eip1559",
        to: tx.to,
        data: tx.data,
        value: tx.value ?? 0n,
        gas: tx.gas,
        nonce,
        ...f,
      });
      const hash = keccak256(serialized);
      if ((await this.broadcast(serialized, hash)) === "sent") return this.receipt(hash);
      if (attempt >= 4) throw new RelayerError(503, "NONCE_BUSY", "other transactions keep taking this account's nonce; try again shortly");
      await sleep(700 * attempt);
    }
  }

  private async broadcast(serialized: Hex, hash: Hex): Promise<"sent" | "nonce-taken"> {
    let outcome: "sent" | "nonce-taken" = "sent";
    await retry(async () => {
      try {
        await this.client.sendRawTransaction({ serializedTransaction: serialized });
      } catch (err) {
        const text = err instanceof BaseError ? `${err.shortMessage} ${err.details ?? ""}` : String(err);
        if (/already known|already in mempool/i.test(text)) return;
        if (NONCE_TAKEN.test(text)) {
          // Our own earlier attempt may have landed (then the hash is known); otherwise someone else took the nonce.
          outcome = (await this.known(hash)) ? "sent" : "nonce-taken";
          return;
        }
        if (/does not admit this transaction|window/i.test(text)) {
          throw new RelayerError(503, "WINDOW_REFUSED", `the EVM window refused the transaction: ${text.slice(0, 200)}`);
        }
        throw err;
      }
    });
    return outcome;
  }

  private async known(hash: Hex): Promise<boolean> {
    try {
      await this.client.getTransaction({ hash });
      return true;
    } catch {
      return false;
    }
  }

  private async receipt(hash: Hex): Promise<Sent> {
    const deadline = Date.now() + this.receiptWaitMs;
    for (;;) {
      try {
        const r = await this.client.getTransactionReceipt({ hash });
        return { hash, status: r.status, gasUsed: r.gasUsed, block: r.blockNumber };
      } catch {}
      if (Date.now() > deadline) return { hash, status: "pending", gasUsed: 0n, block: 0n };
      await sleep(1_200);
    }
  }

  /** What a transaction with this gas limit takes from the window at the current fee cap, in uqor. */
  async windowCost(gas: bigint): Promise<bigint> {
    const { maxFeePerGas } = await this.fees();
    return (gas * maxFeePerGas + 999_999_999_999n) / 1_000_000_000_000n;
  }
}

function revertData(err: unknown): Hex | undefined {
  let e: unknown = err;
  for (let i = 0; i < 8 && e; i++) {
    const d = (e as { data?: unknown }).data;
    if (typeof d === "string" && d.startsWith("0x")) return d as Hex;
    if (d && typeof d === "object" && typeof (d as { data?: unknown }).data === "string") return (d as { data: Hex }).data;
    e = (e as { cause?: unknown }).cause;
  }
  return undefined;
}
