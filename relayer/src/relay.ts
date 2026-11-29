/**
 * What the relayer does with a request. It pays gas, never holds user funds, and
 * submits only calls that the wallet authorises itself: signed actions (checked
 * by the wallet against the owner's ML-DSA-87 key) and finalizeAdd.
 */
import { encodeCreateWallet, encodeRelay, readKeyStatus, seeSignFactoryAbi, seeSignWalletAbi, txUrl } from "@seesign/kit";
import { getAddress, isAddress, isHex, toFunctionSelector, type Abi, type AbiFunction, type Address, type Hex } from "viem";
import { RelayerError, type Chain } from "./chain.ts";
import type { RelayerConfig } from "./config.ts";

/** The wallet functions the factory will relay (they do not depend on msg.sender). */
export const RELAYABLE_FUNCTIONS = ["transfer", "addPayee", "setLimit", "upgrade", "removePayeeSigned", "cancelAddSigned", "finalizeAdd"] as const;

const RELAYABLE = new Map<string, string>(
  RELAYABLE_FUNCTIONS.map((name) => {
    const item = (seeSignWalletAbi as readonly { type: string; name?: string }[]).find((x) => x.type === "function" && x.name === name);
    return [toFunctionSelector(item as AbiFunction), name];
  }),
);

/**
 * Reverts the Attack Lab may put on chain on purpose (a drill shows a real
 * refused transaction). Anything else that would revert is refused before any gas
 * is spent.
 */
export const DRILL_ERRORS = new Set([
  "BadPqcSignature",
  "Lookalike",
  "BadNonce",
  "Expired",
  "Timelocked",
  "PayeeNotAllowed",
  "LimitRaiseNeedsPq",
  "WalletPaused",
  "OverDailyLimit",
  "AlreadyPayee",
  "AlreadyPending",
  "LabelTaken",
  "BadLabel",
  "LabelTooLong",
  "BadUpgradeTarget",
  "NotPayee",
  "NotPending",
  "KeyNotRegistered",
  "KeyNotProven",
]);

/** The subset of Chain the relayer needs (a fake implements it in tests). */
export type ChainLike = Pick<
  Chain,
  "cfg" | "address" | "account" | "client" | "read" | "blockNumber" | "balanceUqor" | "simulate" | "estimate" | "windowCost" | "ensureWindow" | "window" | "send" | "exclusive"
>;

export interface RelayResult {
  /** "pending": sent, but not mined within the relayer's wait; poll the receipt by hash. */
  status: "success" | "reverted" | "pending";
  hash: Hex;
  explorer: string;
  gasUsed: string;
  block: string;
  function: string;
  drill: boolean;
  /** The wallet's custom error, for a reverted call. */
  error?: string;
}

const MAX_CALLDATA_BYTES = 12_000;

export class Relayer {
  private readonly known = new Set<string>();

  constructor(
    readonly chain: ChainLike,
    readonly cfg: RelayerConfig,
  ) {}

  /** Validates a /relay body: a factory wallet, a relayable call, a sane size. */
  parse(body: unknown): { wallet: Address; data: Hex; drill: boolean; fn: string } {
    const b = (body ?? {}) as { wallet?: unknown; data?: unknown; drill?: unknown };
    if (typeof b.wallet !== "string" || !isAddress(b.wallet)) throw new RelayerError(400, "BAD_WALLET", "wallet must be a 0x address");
    if (typeof b.data !== "string" || !isHex(b.data) || b.data.length < 10 || b.data.length % 2 !== 0) {
      throw new RelayerError(400, "BAD_DATA", "data must be 0x-prefixed calldata");
    }
    if ((b.data.length - 2) / 2 > MAX_CALLDATA_BYTES) throw new RelayerError(413, "TOO_LARGE", `calldata over ${MAX_CALLDATA_BYTES} bytes`);
    const fn = RELAYABLE.get(b.data.slice(0, 10).toLowerCase());
    if (!fn) throw new RelayerError(422, "NOT_RELAYABLE", "only signed wallet actions and finalizeAdd are relayed");
    if (b.drill !== undefined && typeof b.drill !== "boolean") throw new RelayerError(400, "BAD_DRILL", "drill must be true or false");
    return { wallet: getAddress(b.wallet), data: b.data as Hex, drill: b.drill === true, fn };
  }

  async isWallet(wallet: Address): Promise<boolean> {
    if (this.known.has(wallet)) return true;
    const yes = await this.chain.read<boolean>(this.cfg.factory, seeSignFactoryAbi as Abi, "isWallet", [wallet]);
    if (yes) this.known.add(wallet);
    return yes;
  }

  async relay(body: unknown): Promise<RelayResult> {
    const { wallet, data, drill, fn } = this.parse(body);
    if (!(await this.isWallet(wallet))) throw new RelayerError(404, "UNKNOWN_WALLET", `${wallet} is not a SeeSign wallet of this factory`);

    const outer = encodeRelay(wallet, data);
    const predicted = await this.chain.simulate(this.cfg.factory, outer);
    if (predicted && !drill) {
      throw new RelayerError(422, "WOULD_REVERT", `the wallet would refuse this call (${predicted}); nothing was sent`, predicted);
    }
    if (predicted && !DRILL_ERRORS.has(predicted)) {
      throw new RelayerError(422, "NOT_A_DRILL", `this call would fail with ${predicted}, which is not an Attack Lab drill; nothing was sent`, predicted);
    }
    const gas = predicted ? this.cfg.gas.drillGas : await this.chain.estimate(this.cfg.factory, outer);

    return this.chain.exclusive(async () => {
      await this.guardBalance();
      await this.chain.ensureWindow(await this.chain.windowCost(gas));
      const sent = await this.chain.send({ to: this.cfg.factory, data: outer, gas });
      let error: string | undefined;
      if (sent.status === "reverted") error = predicted ?? (await this.chain.simulate(this.cfg.factory, outer)) ?? "Reverted";
      return {
        status: sent.status,
        hash: sent.hash,
        explorer: txUrl(sent.hash),
        gasUsed: sent.gasUsed.toString(),
        block: sent.block.toString(),
        function: fn,
        drill,
        ...(error ? { error } : {}),
      };
    });
  }

  /** Returns the owner's existing wallet, or creates one (the owner needs a ready ML-DSA-87 key). */
  async createWallet(body: unknown): Promise<{ wallet: Address; created: boolean; hash?: Hex; explorer?: string }> {
    const owner = (body as { owner?: unknown })?.owner;
    if (typeof owner !== "string" || !isAddress(owner)) throw new RelayerError(400, "BAD_OWNER", "owner must be a 0x address");
    const o = getAddress(owner);
    const existing = await this.wallets(o);
    if (existing.length > 0) return { wallet: existing[existing.length - 1]!, created: false };

    const key = await readKeyStatus(this.chain.client, o);
    if (!key.ready) {
      throw new RelayerError(
        422,
        "OWNER_KEY_NOT_READY",
        "the owner has no registered, possession-proven ML-DSA-87 key yet: send any transaction from QoreX on Testnet first",
      );
    }
    const data = encodeCreateWallet(o);
    const gas = await this.chain.estimate(this.cfg.factory, data);
    return this.chain.exclusive(async () => {
      await this.guardBalance();
      await this.chain.ensureWindow(await this.chain.windowCost(gas));
      const sent = await this.chain.send({ to: this.cfg.factory, data, gas });
      if (sent.status === "pending") throw new RelayerError(504, "CREATE_PENDING", `wallet creation sent but not mined yet: ${sent.hash}; ask again shortly`);
      if (sent.status !== "success") throw new RelayerError(502, "CREATE_FAILED", `wallet creation reverted: ${sent.hash}`);
      const after = await this.wallets(o);
      return { wallet: after[after.length - 1]!, created: true, hash: sent.hash, explorer: txUrl(sent.hash) };
    });
  }

  wallets(owner: Address): Promise<Address[]> {
    return this.chain.read<Address[]>(this.cfg.factory, seeSignFactoryAbi as Abi, "walletsOf", [owner]);
  }

  async health() {
    const [w, block, balance] = await Promise.all([this.chain.window(), this.chain.blockNumber(), this.chain.balanceUqor()]);
    return {
      ok: balance >= this.cfg.minBalanceUqor,
      chain: this.cfg.chainId,
      block: block.toString(),
      factory: this.cfg.factory,
      relayer: { evm: this.chain.address, qor: this.chain.account.cosmos, balanceQor: Number(balance) / 1e6 },
      window: {
        found: w.found,
        live: w.live,
        remainingBlocks: w.remainingBlocks.toString(),
        remainingTxs: w.remainingTxs.toString(),
        remainingQor: Number(w.remainingValue) / 1e6,
        allowedTargets: w.allowedTargets,
      },
      relayable: RELAYABLE_FUNCTIONS,
    };
  }

  private async guardBalance() {
    if ((await this.chain.balanceUqor()) < this.cfg.minBalanceUqor) {
      throw new RelayerError(503, "LOW_BALANCE", "the relayer is low on test QOR; try again later");
    }
  }
}
