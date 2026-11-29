/**
 * The wallet: connect QoreX (or look up any wallet), create a SeeSign wallet
 * through the factory, see balances, limits and the Payee Book, and sign actions
 * on the sign screen.
 */
import {
  DIANA,
  NATIVE_TOKEN,
  QorexError,
  encodeFinalizeAdd,
  evmToQor,
  findQorex,
  formatAmount,
  isLookalike,
  qorToEvm,
  readKeyStatus,
  readToken,
  seeSignFactoryAbi,
  seeSignWalletAbi,
  type Draft,
  type KeyStatus,
  type Token,
} from "@seesign/kit";
import { useCallback, useEffect, useState } from "react";
import { erc20Abi, getAddress, isAddress, parseUnits, type Address } from "viem";
import { ApiError, api, relayOutcome } from "../api.ts";
import { addressLink, client, settle, short } from "../chain.ts";
import { Copy } from "../components/Copy.tsx";
import { SignScreen, errorText } from "../components/SignScreen.tsx";
import { TxLine, type Step } from "../components/TxLine.tsx";

type Owner = { evm: Address; qor: string; via: "qorex" | "lookup" };

const read = <T,>(wallet: Address, functionName: string, args: unknown[] = []) =>
  client.readContract({ address: wallet, abi: seeSignWalletAbi, functionName, args } as never) as Promise<T>;

export function WalletPage() {
  const [owner, setOwner] = useState<Owner | null>(null);
  const [wallet, setWallet] = useState<Address | null>(null);
  const [error, setError] = useState<string>();
  const [lookup, setLookup] = useState("");
  const [busy, setBusy] = useState(false);

  async function connect() {
    setError(undefined);
    const q = findQorex();
    if (!q) return setError("QoreX was not found on this page. Install the QoreX extension (or enable it for this site), then reload.");
    setBusy(true);
    try {
      try {
        await q.enable(DIANA.chainId);
      } catch (err) {
        throw new QorexError("WRONG_NETWORK", `QoreX did not open the testnet (qorechain-diana). Switch QoreX to Testnet and try again. (${errorText(err)})`);
      }
      const key = await q.getKey(DIANA.chainId);
      setOwner({ evm: qorToEvm(key.bech32Address), qor: key.bech32Address, via: "qorex" });
      setWallet(null);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function find() {
    setError(undefined);
    const t = lookup.trim();
    try {
      const evm = t.toLowerCase().startsWith("qor1") ? qorToEvm(t.toLowerCase()) : isAddress(t) ? getAddress(t) : null;
      if (!evm) return setError("Enter a 0x or qor1 address.");
      const isWallet = await client.readContract({ address: DIANA.contracts.factory, abi: seeSignFactoryAbi, functionName: "isWallet", args: [evm] });
      if (isWallet) {
        const o = await read<Address>(evm, "owner");
        setOwner({ evm: o, qor: evmToQor(o), via: "lookup" });
        setWallet(evm);
      } else {
        setOwner({ evm, qor: evmToQor(evm), via: "lookup" });
        setWallet(null);
      }
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <div className="page">
      <h1>Wallet</h1>
      {!owner && (
        <section className="panel">
          <p>Connect QoreX on Testnet to use your own SeeSign wallet, or look up any wallet (you can then sign with the SeeSign CLI).</p>
          <div className="actions">
            <button type="button" className="primary" onClick={connect} disabled={busy}>
              {busy ? "Connecting…" : "Connect QoreX"}
            </button>
          </div>
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              void find();
            }}
          >
            <label htmlFor="lookup" className="sr-only">
              Owner or wallet address
            </label>
            <input id="lookup" value={lookup} onChange={(e) => setLookup(e.target.value)} placeholder="Owner or wallet address (0x… or qor1…)" spellCheck={false} />
            <button type="submit">Look up</button>
          </form>
        </section>
      )}
      {error && <div className="alert error">{error}</div>}
      {owner && <OwnerPanel owner={owner} wallet={wallet} onWallet={setWallet} onReset={() => (setOwner(null), setWallet(null))} />}
    </div>
  );
}

function OwnerPanel({ owner, wallet, onWallet, onReset }: { owner: Owner; wallet: Address | null; onWallet: (w: Address) => void; onReset: () => void }) {
  const [key, setKey] = useState<KeyStatus | null>(null);
  const [wallets, setWallets] = useState<Address[] | null>(null);
  const [create, setCreate] = useState<Step>({ status: "idle" });

  useEffect(() => {
    let live = true;
    readKeyStatus(client, owner.evm).then((k) => live && setKey(k)).catch(() => undefined);
    client
      .readContract({ address: DIANA.contracts.factory, abi: seeSignFactoryAbi, functionName: "walletsOf", args: [owner.evm] })
      .then((w) => {
        if (!live) return;
        setWallets([...w]);
        if (!wallet && w.length) onWallet(w[w.length - 1]!);
      })
      .catch(() => live && setWallets([]));
    return () => {
      live = false;
    };
  }, [owner.evm]);

  async function createWallet() {
    setCreate({ status: "running", note: "The relayer is creating your wallet through the factory…" });
    try {
      const r = await api.createWallet(owner.evm);
      setCreate({ status: "ok", hash: r.hash, note: r.created ? "wallet created" : "you already had this wallet" });
      onWallet(r.wallet);
    } catch (err) {
      setCreate({ status: "failed", message: err instanceof ApiError ? err.message : errorText(err) });
    }
  }

  return (
    <>
      <section className="panel">
        <div className="kv">
          <span>Owner</span>
          <span>
            <code>{owner.evm}</code> <Copy text={owner.evm} />
            <br />
            <code className="muted">{owner.qor}</code>
          </span>
          <span>ML-DSA-87 key</span>
          <span>
            {key === null
              ? "reading…"
              : key.ready
                ? "registered, possession proven"
                : "not ready: send any transaction from QoreX on Testnet first, so QoreX registers your post-quantum key"}
          </span>
          <span>Signing</span>
          <span>{owner.via === "qorex" ? "QoreX (or a terminal)" : "a terminal with the SeeSign CLI (this account is not connected)"}</span>
        </div>
        <div className="actions">
          <button type="button" className="small ghost" onClick={onReset}>
            Use another account
          </button>
        </div>
      </section>

      {wallets !== null && wallets.length === 0 && !wallet && (
        <section className="panel">
          <h2>No SeeSign wallet yet</h2>
          <p>The relayer creates one for you through the factory and pays the gas. Your wallet will accept only your ML-DSA-87 signatures.</p>
          <div className="actions">
            <button type="button" className="primary" onClick={createWallet} disabled={!key?.ready || create.status === "running"}>
              Create my SeeSign wallet
            </button>
          </div>
          <ul className="steps">{create.status !== "idle" && <TxLine label="Create the wallet" step={create} />}</ul>
        </section>
      )}
      {wallet && <WalletView wallet={wallet} owner={owner} />}
    </>
  );
}

interface TokenRow {
  token: Token;
  balance: bigint;
  limit: bigint;
  spent: bigint;
  left: bigint;
}

interface WalletData {
  nonce: bigint;
  paused: boolean;
  timelock: bigint;
  payees: { address: Address; label: string }[];
  pending: { address: Address; label: string; readyAt: bigint }[];
  tokens: TokenRow[];
}

async function loadWallet(w: Address): Promise<WalletData> {
  const [nonce, paused, timelock, [pa, pl], [qa, ql, qr], tracked] = await Promise.all([
    read<bigint>(w, "nonce"),
    read<boolean>(w, "paused"),
    read<bigint>(w, "timelock"),
    read<[Address[], string[]]>(w, "payees"),
    read<[Address[], string[], bigint[]]>(w, "pendingPayees"),
    read<Address[]>(w, "tokens"),
  ]);
  const all = [...new Set([...Object.values(DIANA.tokens).map((t) => getAddress(t.address)), ...tracked.map((t) => getAddress(t))])] as Address[];
  const tokens = await Promise.all(
    all.map(async (t): Promise<TokenRow> => {
      const [token, balance, limit, spent, left] = await Promise.all([
        readToken(client, t),
        t === NATIVE_TOKEN ? client.getBalance({ address: w }) : client.readContract({ address: t, abi: erc20Abi, functionName: "balanceOf", args: [w] }),
        read<bigint>(w, "dailyLimit", [t]),
        read<bigint>(w, "spentToday", [t]),
        read<bigint>(w, "remainingToday", [t]),
      ]);
      return { token, balance, limit, spent, left };
    }),
  );
  return {
    nonce,
    paused,
    timelock,
    payees: pa.map((a, i) => ({ address: getAddress(a), label: pl[i]! })),
    pending: qa.map((a, i) => ({ address: getAddress(a), label: ql[i]!, readyAt: qr[i]! })),
    tokens,
  };
}

function useNow() {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

function WalletView({ wallet, owner }: { wallet: Address; owner: Owner }) {
  const [data, setData] = useState<WalletData | null>(null);
  const [err, setErr] = useState<string>();
  const [signing, setSigning] = useState<{ draft: Draft; title: string } | null>(null);
  const [finalize, setFinalize] = useState<Record<string, Step>>({});
  const now = useNow();

  const refresh = useCallback(() => {
    loadWallet(wallet)
      .then((d) => (setData(d), setErr(undefined)))
      .catch((e: unknown) => setErr(errorText(e)));
  }, [wallet]);
  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 10_000);
    return () => clearInterval(t);
  }, [refresh]);

  async function doFinalize(payee: Address) {
    setFinalize((f) => ({ ...f, [payee]: { status: "running" } }));
    const out = await relayOutcome({ wallet, data: encodeFinalizeAdd(payee) });
    let step: Step;
    if (out.kind === "sent") {
      const status = out.result.status === "pending" ? await settle(out.result.hash) : out.result.status;
      step = status === "success" ? { status: "ok", hash: out.result.hash } : { status: "refused", error: out.result.error ?? "reverted", hash: out.result.hash };
    } else step = out.kind === "refused" ? { status: "refused", error: out.error, note: out.message } : { status: "failed", message: out.message };
    setFinalize((f) => ({ ...f, [payee]: step }));
    refresh();
  }

  const book = data ? [...data.payees.map((p) => p.address), ...data.pending.map((p) => p.address)] : [];

  return (
    <>
      <section className="panel">
        <h2>Your SeeSign wallet</h2>
        <div className="kv">
          <span>Address</span>
          <span>
            <code>{wallet}</code> <Copy text={wallet} />{" "}
            <a href={addressLink(wallet)} target="_blank" rel="noreferrer">
              explorer ↗
            </a>
          </span>
          {data && (
            <>
              <span>Nonce</span>
              <span>{data.nonce.toString()}</span>
              <span>Paused</span>
              <span>{data.paused ? "yes: transfers and new payees are frozen" : "no"}</span>
              <span>Payee timelock</span>
              <span>{data.timelock.toString()} seconds</span>
            </>
          )}
        </div>
        {err && <div className="alert error">{err}</div>}
      </section>

      <section className="panel">
        <h2>Deposit</h2>
        <p>
          <strong>QOR:</strong> a normal QoreX send to <code>{evmToQor(wallet)}</code> <Copy text={evmToQor(wallet)} /> works. The balances below refresh every 10 seconds.
        </p>
        <p>
          <strong>Fest tokens (fUSD, fETH, fBTC):</strong> the faucet pays them as bank coins (denoms like <code>erc20:0x…</code>), but this wallet is a contract
          that can only use their ERC-20 form, and it cannot convert coins itself. So do not send fest tokens here with a normal send, and do not paste this
          wallet's address into the faucet: they would arrive in a form the wallet cannot use. Convert them into the wallet with <code>MsgConvertCoin</code>{" "}
          (receiver: the 0x address above), or send ERC-20 tokens to the 0x address.
        </p>
      </section>

      {data && (
        <section className="panel">
          <h2>Balances and daily limits</h2>
          <table className="table">
            <thead>
              <tr>
                <th>Token</th>
                <th>Balance</th>
                <th>Daily limit</th>
                <th>Left today</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.tokens.map((r) => (
                <tr key={r.token.address}>
                  <td>
                    <strong>{r.token.symbol}</strong>
                  </td>
                  <td>{formatAmount(r.balance, r.token.decimals)}</td>
                  <td>{formatAmount(r.limit, r.token.decimals)}</td>
                  <td>{formatAmount(r.left, r.token.decimals)}</td>
                  <td>
                    <LimitButton row={r} onSign={(draft, title) => setSigning({ draft, title })} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small-text">A daily limit of 0 means nothing can be sent in that token. Raising a limit needs your ML-DSA-87 signature.</p>
        </section>
      )}

      {data && (
        <section className="panel">
          <h2>Payee Book</h2>
          {data.payees.length === 0 && <p className="muted">No payees yet. Money can only go to payees in this book.</p>}
          <ul className="book">
            {data.payees.map((p) => (
              <li key={p.address}>
                <strong>@{p.label}</strong>
                <code className="addr">{p.address}</code>
                <span className="row-actions">
                  <SendButton payee={p} tokens={data.tokens} onSign={(draft, title) => setSigning({ draft, title })} />
                  <button type="button" className="small ghost" onClick={() => setSigning({ draft: { action: "REMOVE_PAYEE", payee: p.address }, title: `Remove @${p.label}` })}>
                    Remove
                  </button>
                </span>
              </li>
            ))}
          </ul>
          {data.pending.length > 0 && <h3>Pending (timelock)</h3>}
          <ul className="book">
            {data.pending.map((p) => {
              const left = Number(p.readyAt) - now;
              return (
                <li key={p.address}>
                  <strong>@{p.label}</strong>
                  <code className="addr">{p.address}</code>
                  <span className="row-actions">
                    {left > 0 ? (
                      <span className="countdown">usable in {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}</span>
                    ) : (
                      <button type="button" className="small primary" onClick={() => doFinalize(p.address)} disabled={finalize[p.address]?.status === "running"}>
                        Finalize
                      </button>
                    )}
                    <button type="button" className="small ghost" onClick={() => setSigning({ draft: { action: "CANCEL_ADD", payee: p.address }, title: `Cancel @${p.label}` })}>
                      Cancel
                    </button>
                  </span>
                  {finalize[p.address] && (
                    <ul className="steps">
                      <TxLine label={`Finalize @${p.label}`} step={finalize[p.address]!} />
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
          <AddPayee book={book} onSign={(draft, title) => setSigning({ draft, title })} />
        </section>
      )}

      {signing && (
        <SignScreen
          wallet={wallet}
          owner={owner.evm}
          draft={signing.draft}
          book={book}
          title={signing.title}
          onClose={() => setSigning(null)}
          onDone={refresh}
        />
      )}
    </>
  );
}

function parseAmount(text: string, decimals: number): bigint {
  const t = text.trim();
  if (!/^\d+(\.\d+)?$/.test(t)) throw new Error("Enter an amount like 5 or 0.25 (no separators).");
  if ((t.split(".")[1] ?? "").length > decimals) throw new Error(`At most ${decimals} decimals.`);
  return parseUnits(t, decimals);
}

function SendButton({ payee, tokens, onSign }: { payee: { address: Address; label: string }; tokens: TokenRow[]; onSign: (d: Draft, title: string) => void }) {
  const [open, setOpen] = useState(false);
  const [token, setToken] = useState(tokens[0]?.token.address ?? NATIVE_TOKEN);
  const [amount, setAmount] = useState("");
  const [err, setErr] = useState<string>();
  if (!open)
    return (
      <button type="button" className="small primary" onClick={() => setOpen(true)}>
        Send
      </button>
    );
  const row = tokens.find((t) => t.token.address === token);
  return (
    <form
      className="inline-form"
      onSubmit={(e) => {
        e.preventDefault();
        try {
          const value = parseAmount(amount, row?.token.decimals ?? 18);
          if (value === 0n) throw new Error("Enter an amount above 0.");
          onSign({ action: "TRANSFER", token: token as Address, payee: payee.address, amount: value }, `Send to @${payee.label}`);
          setOpen(false);
        } catch (e2) {
          setErr(errorText(e2));
        }
      }}
    >
      <input aria-label="Amount" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="Amount" inputMode="decimal" />
      <select aria-label="Token" value={token} onChange={(e) => setToken(e.target.value as Address)}>
        {tokens.map((t) => (
          <option key={t.token.address} value={t.token.address}>
            {t.token.symbol}
          </option>
        ))}
      </select>
      <button type="submit" className="small primary">
        Review
      </button>
      <button type="button" className="small ghost" onClick={() => setOpen(false)}>
        Cancel
      </button>
      {err && <span className="error-text">{err}</span>}
    </form>
  );
}

function LimitButton({ row, onSign }: { row: TokenRow; onSign: (d: Draft, title: string) => void }) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [err, setErr] = useState<string>();
  if (!open)
    return (
      <button type="button" className="small ghost" onClick={() => setOpen(true)}>
        Change
      </button>
    );
  return (
    <form
      className="inline-form"
      onSubmit={(e) => {
        e.preventDefault();
        try {
          onSign({ action: "SET_LIMIT", token: row.token.address as Address, limit: parseAmount(amount, row.token.decimals) }, `Daily limit for ${row.token.symbol}`);
          setOpen(false);
        } catch (e2) {
          setErr(errorText(e2));
        }
      }}
    >
      <input aria-label={`New daily limit in ${row.token.symbol}`} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="Per day" inputMode="decimal" />
      <button type="submit" className="small primary">
        Review
      </button>
      {err && <span className="error-text">{err}</span>}
    </form>
  );
}

function AddPayee({ book, onSign }: { book: Address[]; onSign: (d: Draft, title: string) => void }) {
  const [label, setLabel] = useState("");
  const [address, setAddress] = useState("");
  const [err, setErr] = useState<string>();
  const twin = isAddress(address.trim()) ? book.find((a) => isLookalike(a, getAddress(address.trim()))) : undefined;
  return (
    <form
      className="add-payee"
      onSubmit={(e) => {
        e.preventDefault();
        setErr(undefined);
        const l = label.trim().replace(/^@/, "");
        if (!/^[a-z0-9][a-z0-9._-]{0,31}$/.test(l) || l.startsWith("0x")) return setErr("Labels are 1 to 32 lower-case letters, digits, '.', '_' or '-', not starting with 0x.");
        if (!isAddress(address.trim())) return setErr("Enter a checksummed 0x address.");
        onSign({ action: "ADD_PAYEE", payee: getAddress(address.trim()), label: l }, `Add payee @${l}`);
      }}
    >
      <h3>Add a payee</h3>
      <div className="row">
        <input aria-label="Label" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="label, like alice" spellCheck={false} />
        <input aria-label="Address" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="0x address" spellCheck={false} />
        <button type="submit">Review</button>
      </div>
      {twin && <div className="alert error">This address looks like {short(twin)} in your book (same first 4 and last 4 characters). The wallet will refuse it.</div>}
      {err && <div className="error-text">{err}</div>}
      <p className="muted small-text">A new payee becomes usable only after the timelock, so a mistake or a trick can still be cancelled.</p>
    </form>
  );
}
