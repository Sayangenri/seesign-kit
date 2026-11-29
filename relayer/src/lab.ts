/**
 * The Attack Lab: drills that put real, refused transactions on qorechain-diana.
 *
 * Two testnet accounts let anyone run the drills with one click and no setup:
 *
 *  - DEMO owns the public demo wallet. Its ML-DSA-87 key is held here, and it
 *    signs only these fixed sentences, never one a visitor writes:
 *      drill 1   TRANSFER <amount> <token> to @alice (the sentence the screen shows)
 *      drill 3   ADD_PAYEE of a fresh lookalike of @alice (the wallet refuses lookalikes)
 *      expired   a TRANSFER whose expiry block has already passed
 *      replay    (fallback only) a TRANSFER for a nonce that is already used
 *      timelock  ADD_PAYEE of a fresh random address that no one holds a key for,
 *                then CANCEL_ADD of it; and the clean-up of such leftovers
 *    Visitors submit the drill calls through the relayer's /relay like any call.
 *
 *  - BAIT owns the bait wallet. Its secp256k1 key is published on purpose; its
 *    ML-DSA-87 key stays here. Its EVM window, scoped to the bait wallet alone,
 *    is kept open here, so whoever holds the published key can really try to
 *    take the bait wallet's funds (drill 2), from this page or their own tools.
 */
import { pqcSign, type UnifiedAccount } from "@qorechain/sdk";
import {
  DIANA,
  NATIVE_DECIMALS,
  NATIVE_SYMBOL,
  NATIVE_TOKEN,
  encodeFinalizeAdd,
  encodeSignedCall,
  evmToQor,
  formatAmount,
  messageForSentence,
  prepare,
  readToken,
  render,
  seeSignFactoryAbi,
  seeSignWalletAbi,
  txUrl,
  type Envelope,
  type Intent,
} from "@seesign/kit";
import {
  bytesToHex,
  decodeFunctionData,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  type AbiEvent,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { RelayerError, type Chain, type Sent } from "./chain.ts";
import type { RelayResult } from "./relay.ts";

export interface LabConfig {
  demo: { owner: Address; wallet: Address; alice: Address; bob: Address };
  bait: { owner: Address; wallet: Address };
  /** An address no one holds a key for: where the attacks try to send funds. */
  attacker: Address;
  /** Drill 1: the screen shows `amount` of `token` to @alice; the tampered call sends `tampered`. */
  token: Address;
  amount: bigint;
  tampered: bigint;
}

export type Drill1Variant = "amount" | "recipient" | "both";
export type Drill2Step = "transfer" | "add-payee";

/** The parts of a Chain the bait needs (a fake implements it in tests). */
export type BaitChain = Pick<Chain, "address" | "account" | "simulate" | "ensureWindow" | "windowCost" | "window" | "send" | "exclusive">;

export type LabReader = Pick<PublicClient, "readContract" | "getBlockNumber" | "getBalance" | "getLogs" | "getTransaction" | "getBlock">;

/** Gas limit for the bait's attempts (they revert well before this). */
export const BAIT_GAS = 500_000n;

const TRANSFERRED = (seeSignWalletAbi as readonly { type: string; name?: string }[]).find(
  (x) => x.type === "event" && x.name === "Transferred",
) as AbiEvent;
const QOR = { address: NATIVE_TOKEN, symbol: NATIVE_SYMBOL, decimals: NATIVE_DECIMALS };

const notReady = (message: string) => new RelayerError(409, "LAB_NOT_READY", message);

export class Lab {
  private readonly baitSigner;

  constructor(
    readonly cfg: LabConfig,
    private readonly reader: LabReader,
    private readonly demo: UnifiedAccount,
    private readonly bait: BaitChain,
    /** The bait's secp256k1 key: published on purpose, testnet only. */
    readonly baitPrivateKey: Hex,
    /** The relayer's relay, for the lab's own clean-up calls. */
    private readonly relay: (body: { wallet: Address; data: Hex; drill?: boolean }) => Promise<RelayResult>,
  ) {
    this.baitSigner = privateKeyToAccount(baitPrivateKey);
  }

  // ---------------------------------------------------------------- helpers

  private read<T>(address: Address, functionName: string, args: unknown[] = []): Promise<T> {
    return this.reader.readContract({ address, abi: seeSignWalletAbi, functionName, args } as never) as Promise<T>;
  }

  private sign(message: Uint8Array): Hex {
    return bytesToHex(pqcSign(this.demo.pqc.secretKey, message));
  }

  private async balanceOf(token: Address, holder: Address): Promise<bigint> {
    if (getAddress(token) === NATIVE_TOKEN) return this.reader.getBalance({ address: holder });
    return this.reader.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [holder] });
  }

  private async book(wallet: Address) {
    const [[pa, pl], [qa, ql, qr]] = await Promise.all([
      this.read<[Address[], string[]]>(wallet, "payees"),
      this.read<[Address[], string[], bigint[]]>(wallet, "pendingPayees"),
    ]);
    return {
      payees: pa.map((address, i) => ({ address: getAddress(address), label: pl[i]! })),
      pending: qa.map((address, i) => ({ address: getAddress(address), label: ql[i]!, readyAt: qr[i]! })),
    };
  }

  private async labelOf(wallet: Address, payee: Address, name: string): Promise<string> {
    const label = await this.read<string>(wallet, "labelOf", [payee]);
    if (!label) throw notReady(`the demo wallet has no payee @${name} (${payee}) yet; the owner sets it up with lab-setup`);
    return label;
  }

  /** The demo wallet can send `amount` of the drill token today. */
  private async requireFunds(amount: bigint) {
    const { wallet } = this.cfg.demo;
    const [token, balance, left, paused] = await Promise.all([
      readToken(this.reader, this.cfg.token),
      this.balanceOf(this.cfg.token, wallet),
      this.read<bigint>(wallet, "remainingToday", [this.cfg.token]),
      this.read<boolean>(wallet, "paused"),
    ]);
    const f = (v: bigint) => `${formatAmount(v, token.decimals)} ${token.symbol}`;
    if (paused) throw notReady("the demo wallet is paused");
    if (balance < amount || left < amount) {
      throw notReady(`the demo wallet needs ${f(amount)} it can send today; it holds ${f(balance)}, with ${f(left)} left in today's limit. The owner tops it up from the faucet`);
    }
  }

  // ---------------------------------------------------------------- state

  async state() {
    const d = this.cfg.demo;
    const b = this.cfg.bait;
    const [token, head, nonce, paused, book, balance, limit, left, baitPaused, baitNonce, baitWalletQor, baitOwnerQor, window] = await Promise.all([
      readToken(this.reader, this.cfg.token),
      this.reader.getBlockNumber(),
      this.read<bigint>(d.wallet, "nonce"),
      this.read<boolean>(d.wallet, "paused"),
      this.book(d.wallet),
      this.balanceOf(this.cfg.token, d.wallet),
      this.read<bigint>(d.wallet, "dailyLimit", [this.cfg.token]),
      this.read<bigint>(d.wallet, "remainingToday", [this.cfg.token]),
      this.read<boolean>(b.wallet, "paused"),
      this.read<bigint>(b.wallet, "nonce"),
      this.reader.getBalance({ address: b.wallet }),
      this.reader.getBalance({ address: b.owner }),
      this.bait.window().catch(() => null),
    ]);
    const f = (v: bigint) => formatAmount(v, token.decimals);
    const hasPayee = (a: Address) => book.payees.some((p) => p.address === getAddress(a));
    const funded = !paused && balance >= this.cfg.tampered && left >= this.cfg.tampered;
    return {
      chain: DIANA.chainId,
      block: head.toString(),
      token,
      amounts: { shown: f(this.cfg.amount), tampered: f(this.cfg.tampered) },
      attacker: this.cfg.attacker,
      demo: {
        owner: d.owner,
        wallet: d.wallet,
        alice: d.alice,
        bob: d.bob,
        nonce: nonce.toString(),
        paused,
        payees: book.payees,
        pending: book.pending.map((p) => ({ ...p, readyAt: p.readyAt.toString() })),
        balance: f(balance),
        dailyLimit: f(limit),
        remainingToday: f(left),
        ready: { drill1: funded && hasPayee(d.alice) && hasPayee(d.bob), drill3: hasPayee(d.alice), bonus: hasPayee(d.alice) && !paused },
      },
      bait: {
        owner: b.owner,
        ownerQor: evmToQor(b.owner),
        privateKey: this.baitPrivateKey,
        wallet: b.wallet,
        paused: baitPaused,
        nonce: baitNonce.toString(),
        walletBalance: formatAmount(baitWalletQor, 18),
        ownerBalance: formatAmount(baitOwnerQor, 18),
        window: window
          ? {
              live: window.live,
              remainingBlocks: window.remainingBlocks.toString(),
              remainingTxs: window.remainingTxs.toString(),
              remainingQor: Number(window.remainingValue) / 1e6,
              allowedTargets: window.allowedTargets,
            }
          : null,
      },
    };
  }

  // ---------------------------------------------------------------- drill 1

  /**
   * The screen shows TRANSFER <amount> to @alice and the owner signs it. A hacked
   * frontend sends `tamperedCall` (more, and/or to @bob, a payee the attacker
   * controls) with that signature: the wallet rebuilds a different sentence from
   * it, so the signature fails. `honestCall` is the call that was shown.
   */
  async drill1(variant: Drill1Variant = "both") {
    const { wallet, alice, bob } = this.cfg.demo;
    const [aliceLabel, bobLabel] = await Promise.all([this.labelOf(wallet, alice, "alice"), this.labelOf(wallet, bob, "bob")]);
    await this.requireFunds(variant === "recipient" ? this.cfg.amount : this.cfg.tampered);

    const p = await prepare(this.reader, wallet, { action: "TRANSFER", token: this.cfg.token, payee: alice, amount: this.cfg.amount });
    if (p.intent.action !== "TRANSFER") throw new Error("unreachable");
    const signature = this.sign(p.message);
    const sent: Intent = {
      ...p.intent,
      amount: variant === "recipient" ? p.intent.amount : this.cfg.tampered,
      payee: variant === "amount" ? { address: alice, label: aliceLabel } : { address: bob, label: bobLabel },
    };
    return {
      wallet,
      variant,
      shown: p.sentence,
      sent: render(p.env, sent),
      signature,
      nonce: p.env.nonce.toString(),
      expiry: p.env.expiry.toString(),
      tamperedCall: encodeSignedCall(sent, p.env.nonce, p.env.expiry, signature),
      honestCall: p.signedCall(signature),
    };
  }

  // ---------------------------------------------------------------- drill 2

  /**
   * The bait's published classical key, inside a real open window, tries to take
   * the bait wallet's funds: move them all to the attacker, or add the attacker as
   * a payee. It signs with what it has, an ECDSA signature. Sent on chain from
   * the bait's own address.
   */
  async drill2(step: Drill2Step) {
    const { wallet } = this.cfg.bait;
    const attacker = this.cfg.attacker;
    return this.bait.exclusive(async () => {
      const notes: string[] = [];
      await this.bait.ensureWindow(await this.bait.windowCost(BAIT_GAS));
      if (await this.read<boolean>(wallet, "paused")) {
        // Anyone holding the published key can pause the wallet; unpausing first keeps the drill meaningful.
        const r = await this.bait.send({ to: wallet, data: encodeFunctionData({ abi: seeSignWalletAbi, functionName: "unpause" }), gas: 200_000n });
        notes.push(`The bait wallet was paused (the published key can do that: pausing cannot move funds). The same key unpaused it first: ${txUrl(r.hash)}`);
      }
      const nonce = await this.read<bigint>(wallet, "nonce");
      const env: Envelope = { evmChainId: DIANA.evmChainId, wallet, nonce, expiry: (await this.reader.getBlockNumber()) + 300n };
      let intent: Intent;
      let attempt: string;
      if (step === "transfer") {
        const all = await this.reader.getBalance({ address: wallet });
        intent = { action: "TRANSFER", token: QOR, payee: { address: attacker, label: "attacker" }, amount: all > 0n ? all : 1n };
        attempt = `move all ${formatAmount(all, 18)} QOR in the bait wallet to the attacker`;
      } else {
        intent = { action: "ADD_PAYEE", payee: { address: attacker, label: "attacker" } };
        attempt = "add the attacker's address to the bait wallet's Payee Book";
      }
      const sentence = render(env, intent);
      const signature = await this.baitSigner.signMessage({ message: { raw: messageForSentence(sentence) } });
      const data = encodeSignedCall(intent, nonce, env.expiry, signature);
      const predicted = await this.bait.simulate(wallet, data);
      if (!predicted) {
        throw new RelayerError(500, "SECURITY_FAILURE", "the stolen classical key's call would have succeeded; nothing was sent. Please report this");
      }
      const sent = await this.bait.send({ to: wallet, data, gas: BAIT_GAS });
      return {
        step,
        attempt,
        from: this.bait.address,
        sentence,
        signature: { kind: "ECDSA (secp256k1), made with the published bait key", bytes: 65 },
        notes,
        result: result(sent, predicted),
      };
    });
  }

  // ---------------------------------------------------------------- drill 3

  /** A lookalike of @alice's address (same first 4 and last 4 hex digits), signed by the owner, who was fooled. */
  async drill3() {
    const { wallet, alice } = this.cfg.demo;
    await this.labelOf(wallet, alice, "alice");
    const lookalike = lookalikeOf(alice);
    const p = await prepare(this.reader, wallet, { action: "ADD_PAYEE", payee: lookalike, label: "alice-new" });
    const signature = this.sign(p.message);
    return { wallet, lookalike, of: alice, sentence: p.sentence, signature, call: p.signedCall(signature) };
  }

  // ---------------------------------------------------------------- bonus

  /** The exact call of a recent transfer that already went through, to be sent again. */
  async replay() {
    const { wallet } = this.cfg.demo;
    const factory = DIANA.contracts.factory;
    const head = await this.reader.getBlockNumber();
    try {
      const logs = await this.reader.getLogs({ address: wallet, event: TRANSFERRED, fromBlock: head > 9_000n ? head - 9_000n : 0n, toBlock: head });
      const last = logs.at(-1);
      if (last?.transactionHash) {
        const tx = await this.reader.getTransaction({ hash: last.transactionHash });
        let call: Hex | undefined;
        if (tx.to && getAddress(tx.to) === getAddress(factory)) {
          const d = decodeFunctionData({ abi: seeSignFactoryAbi, data: tx.input });
          if (d.functionName === "relay" && getAddress(d.args[0] as Address) === wallet) call = d.args[1] as Hex;
        } else if (tx.to && getAddress(tx.to) === wallet) {
          call = tx.input;
        }
        if (call) {
          return { wallet, original: { hash: last.transactionHash, block: String(last.blockNumber), explorer: txUrl(last.transactionHash) }, call, note: null };
        }
      }
    } catch {
      // Some RPCs refuse log queries; fall back below.
    }
    const nonce = await this.read<bigint>(wallet, "nonce");
    if (nonce === 0n) throw notReady("nothing to replay yet: run drill 1 first");
    const p = await prepare(this.reader, wallet, { action: "TRANSFER", token: this.cfg.token, payee: this.cfg.demo.alice, amount: this.cfg.amount }, { nonce: nonce - 1n });
    return { wallet, original: null, call: p.signedCall(this.sign(p.message)), note: `No recent transfer was found, so this is a transfer signed for nonce ${nonce - 1n}, which is already used.` };
  }

  /** A transfer signed with an expiry block that has already passed. */
  async expired() {
    const { wallet, alice } = this.cfg.demo;
    await this.labelOf(wallet, alice, "alice");
    const p = await prepare(this.reader, wallet, { action: "TRANSFER", token: this.cfg.token, payee: alice, amount: this.cfg.amount }, { expiryBlocks: -3n });
    const signature = this.sign(p.message);
    return { wallet, sentence: p.sentence, expiry: p.env.expiry.toString(), block: (p.env.expiry + 3n).toString(), call: p.signedCall(signature) };
  }

  /** A signed ADD_PAYEE of a fresh address, plus the finalize call that is sent too early. */
  async timelockAdd() {
    const { wallet } = this.cfg.demo;
    await this.tidy();
    const payee = getAddress(bytesToHex(crypto.getRandomValues(new Uint8Array(20))));
    const label = `temp-${payee.slice(2, 8).toLowerCase()}`;
    const p = await prepare(this.reader, wallet, { action: "ADD_PAYEE", payee, label });
    const signature = this.sign(p.message);
    const timelock = await this.read<bigint>(wallet, "timelock");
    return { wallet, payee, label, sentence: p.sentence, call: p.signedCall(signature), finalizeCall: encodeFinalizeAdd(payee), timelockSeconds: timelock.toString() };
  }

  /** Cancels a temporary payee of the timelock drill (signed CANCEL_ADD, relayed here). */
  async timelockCancel(payeeText: unknown) {
    const { wallet } = this.cfg.demo;
    if (typeof payeeText !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(payeeText)) throw new RelayerError(400, "BAD_PAYEE", "payee must be a 0x address");
    const payee = getAddress(payeeText);
    const { pending } = await this.book(wallet);
    const entry = pending.find((x) => x.address === payee);
    if (!entry) throw new RelayerError(404, "NOT_PENDING", `${payee} is not a pending payee of the demo wallet`);
    if (!entry.label.startsWith("temp-")) throw new RelayerError(403, "NOT_A_DRILL_PAYEE", "only the timelock drill's temporary payees are cancelled here");
    return this.cancel(payee);
  }

  private async cancel(payee: Address) {
    const { wallet } = this.cfg.demo;
    const p = await prepare(this.reader, wallet, { action: "CANCEL_ADD", payee });
    return { sentence: p.sentence, result: await this.relay({ wallet, data: p.signedCall(this.sign(p.message)) }) };
  }

  /** Clears leftovers of abandoned timelock drills: temporary pending entries past their timelock, and temporary payees. */
  private async tidy() {
    const { wallet } = this.cfg.demo;
    const { payees, pending } = await this.book(wallet);
    const now = (await this.reader.getBlock()).timestamp;
    for (const x of pending) if (x.label.startsWith("temp-") && x.readyAt <= now) await this.cancel(x.address);
    for (const x of payees) {
      if (!x.label.startsWith("temp-")) continue;
      const p = await prepare(this.reader, wallet, { action: "REMOVE_PAYEE", payee: x.address });
      await this.relay({ wallet, data: p.signedCall(this.sign(p.message)) });
    }
  }
}

function result(sent: Sent, error: string | null) {
  return {
    status: sent.status,
    hash: sent.hash,
    explorer: txUrl(sent.hash),
    gasUsed: sent.gasUsed.toString(),
    block: sent.block.toString(),
    ...(sent.status === "reverted" && error ? { error } : {}),
  };
}

/** Same first 4 and last 4 hex digits as `a`, random in between. No one holds its key. */
export function lookalikeOf(a: Address): Address {
  const middle = bytesToHex(crypto.getRandomValues(new Uint8Array(16))).slice(2);
  return getAddress(`0x${a.slice(2, 6)}${middle}${a.slice(-4)}`.toLowerCase());
}

/** The Lab settings from deployments/lab.json. */
export function labConfigFromJson(j: {
  demo: { owner: string; wallet: string; alice: string; bob: string };
  bait: { owner: string; wallet: string };
  attacker: string;
  token: string;
  amount: string;
  tampered: string;
}): LabConfig {
  return {
    demo: { owner: getAddress(j.demo.owner), wallet: getAddress(j.demo.wallet), alice: getAddress(j.demo.alice), bob: getAddress(j.demo.bob) },
    bait: { owner: getAddress(j.bait.owner), wallet: getAddress(j.bait.wallet) },
    attacker: getAddress(j.attacker),
    token: getAddress(j.token),
    amount: BigInt(j.amount),
    tampered: BigInt(j.tampered),
  };
}
