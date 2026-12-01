/**
 * The wallet: connect QoreX (or look up any wallet), create a SeeSign wallet
 * through the factory, see balances, limits and the Payee Book, and sign actions
 * on the sign screen.
 */
import {
  DIANA,
  NATIVE_TOKEN,
  encodeFinalizeAdd,
  evmToQor,
  formatAmount,
  isLookalike,
  readKeyStatus,
  readToken,
  seeSignFactoryAbi,
  seeSignWalletAbi,
  type Draft,
  type KeyStatus,
  type Token,
} from "@seesign/kit";
import { useCallback, useEffect, useState } from "react";
import { erc20Abi, getAddress, parseUnits, type Address } from "viem";
import { ApiError, api, relayOutcome } from "../api.ts";
import { addressLink, client, settle, short } from "../chain.ts";
import { Copy } from "../components/Copy.tsx";
import { Icon } from "../components/Icon.tsx";
import { SignScreen } from "../components/SignScreen.tsx";
import { TxLine, type Step } from "../components/TxLine.tsx";
import { Avatar, Badge, Empty, Meter, Ring, TokenIcon } from "../components/ui.tsx";
import { errorText } from "../errors.ts";
import { payeeAddress } from "../payee.ts";
import { useSession, type Owner } from "../state.tsx";

const read = <T,>(wallet: Address, functionName: string, args: unknown[] = []) =>
  client.readContract({ address: wallet, abi: seeSignWalletAbi, functionName, args } as never) as Promise<T>;

export function WalletPage() {
  const s = useSession();
  return (
    <div>
      <div className="page-head">
        <div>
          <span className="eyebrow">
            <Icon name="wallet" size={14} /> Wallet
          </span>
          <h1>Your SeeSign wallet</h1>
        </div>
      </div>
      {s.error && (
        <div className="alert error">
          <Icon name="alert" />
          <div>{s.error}</div>
        </div>
      )}
      {s.owner ? <OwnerView owner={s.owner} /> : <ConnectCard />}
    </div>
  );
}

function ConnectCard() {
  const s = useSession();
  const [lookup, setLookup] = useState("");
  return (
    <section className="card connect-card">
      <span className="icon-tile">
        <Icon name="wallet" size={26} />
      </span>
      <h2>Open your wallet</h2>
      <p className="muted">Connect QoreX on Testnet to use your own SeeSign wallet. Your post-quantum key never leaves QoreX.</p>
      <div className="actions" style={{ justifyContent: "center" }}>
        <button type="button" className="primary big block" onClick={() => void s.connect()} disabled={s.busy}>
          <Icon name="wallet" />
          {s.busy ? "Connecting…" : "Connect QoreX"}
        </button>
      </div>
      <div className="or">or view any wallet</div>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          void s.lookup(lookup);
        }}
      >
        <label htmlFor="lookup" className="sr-only">
          Owner or wallet address
        </label>
        <input id="lookup" style={{ flex: 1 }} value={lookup} onChange={(e) => setLookup(e.target.value)} placeholder="0x… or qor1… address" spellCheck={false} />
        <button type="submit">Look up</button>
      </form>
      <p className="tiny" style={{ marginTop: "0.9rem" }}>
        A looked-up wallet can still be used: you sign in a terminal with the SeeSign CLI and paste the signature.
      </p>
    </section>
  );
}

function OwnerView({ owner }: { owner: Owner }) {
  const s = useSession();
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
        if (!s.wallet && w.length) s.setWallet(w[w.length - 1]!);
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
      s.setWallet(r.wallet);
    } catch (err) {
      setCreate({ status: "failed", message: err instanceof ApiError ? err.message : errorText(err) });
    }
  }

  return (
    <>
      <section className="card account-bar">
        <Avatar address={owner.evm} size={46} />
        <div className="who">
          <code>{owner.evm}</code>
          <code className="faint">{owner.qor}</code>
        </div>
        <Copy text={owner.evm} />
        <div className="row" style={{ marginLeft: "auto", alignItems: "center" }}>
          {key === null ? (
            <Badge>reading key…</Badge>
          ) : key.ready ? (
            <Badge tone="pq" icon="atom">
              ML-DSA-87 key registered
            </Badge>
          ) : (
            <Badge tone="warn" icon="alert">
              no post-quantum key yet
            </Badge>
          )}
          <Badge tone={owner.via === "qorex" ? "ok" : "neutral"} icon={owner.via === "qorex" ? "check" : "terminal"}>
            {owner.via === "qorex" ? "QoreX connected" : "viewing: sign in a terminal"}
          </Badge>
          <button type="button" className="small ghost" onClick={s.disconnect}>
            Disconnect
          </button>
        </div>
      </section>
      {key && !key.ready && (
        <div className="alert warn">
          <Icon name="alert" />
          <div>This account has no registered, possession-proven ML-DSA-87 key. Send any transaction from QoreX on Testnet first, so QoreX registers it.</div>
        </div>
      )}

      {wallets !== null && wallets.length === 0 && !s.wallet && (
        <section className="card" style={{ marginTop: "1rem" }}>
          <Empty icon="plus" title="No SeeSign wallet yet">
            The relayer creates one for you through the factory and pays the gas. It will accept only your ML-DSA-87 signatures.
          </Empty>
          <div className="actions" style={{ justifyContent: "center" }}>
            <button type="button" className="primary big" onClick={createWallet} disabled={!key?.ready || create.status === "running"}>
              <Icon name="plus" />
              Create my SeeSign wallet
            </button>
          </div>
          <ul className="steps">{create.status !== "idle" && <TxLine label="Create the wallet" step={create} />}</ul>
        </section>
      )}
      {s.wallet && <Dashboard wallet={s.wallet} owner={owner} />}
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

function parseAmount(text: string, decimals: number): bigint {
  const t = text.trim();
  if (!/^\d+(\.\d+)?$/.test(t)) throw new Error("Enter an amount like 5 or 0.25 (no separators).");
  if ((t.split(".")[1] ?? "").length > decimals) throw new Error(`At most ${decimals} decimals.`);
  return parseUnits(t, decimals);
}

function Dashboard({ wallet, owner }: { wallet: Address; owner: Owner }) {
  const [data, setData] = useState<WalletData | null>(null);
  const [err, setErr] = useState<string>();
  const [signing, setSigning] = useState<{ draft: Draft; title: string } | null>(null);
  const [finalize, setFinalize] = useState<Record<string, Step>>({});
  const [sendTo, setSendTo] = useState<Address | "">("");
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
  const sign = (draft: Draft, title: string) => setSigning({ draft, title });
  const qor = data?.tokens.find((t) => t.token.address === NATIVE_TOKEN);

  return (
    <>
      {err && (
        <div className="alert error">
          <Icon name="alert" />
          <div>{err}</div>
        </div>
      )}
      <div className="dash">
        <div>
          <section className="card">
            <div className="card-head">
              <span className="icon-tile">
                <Icon name="layers" />
              </span>
              <div>
                <h2>Balances and daily limits</h2>
                <span className="faint small-text">refreshes every 10 seconds</span>
              </div>
              {data?.paused && (
                <span className="spacer">
                  <Badge tone="warn" icon="lock">
                    paused
                  </Badge>
                </span>
              )}
            </div>
            {!data ? (
              <div className="skeleton" style={{ height: 160 }} />
            ) : (
              <>
                <div className="total">
                  {qor ? formatAmount(qor.balance, 18) : "0.00"} <span className="faint" style={{ fontSize: "1.1rem" }}>QOR</span>
                </div>
                <div className="assets">
                  {data.tokens.map((r) => (
                    <div key={r.token.address} className="asset">
                      <TokenIcon symbol={r.token.symbol} />
                      <div className="name">
                        <strong>{r.token.symbol}</strong>
                        <span className="limit-line">
                          {r.limit === 0n ? (
                            <span className="faint">no daily limit set: nothing can be sent</span>
                          ) : (
                            <>
                              <Meter value={r.spent} max={r.limit} tone={r.left === 0n ? "warn" : "ok"} />
                              {formatAmount(r.left, r.token.decimals)} of {formatAmount(r.limit, r.token.decimals)} left today
                            </>
                          )}
                        </span>
                      </div>
                      <div>
                        <div className="amount">{formatAmount(r.balance, r.token.decimals)}</div>
                        <LimitButton row={r} onSign={sign} />
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </section>

          <section className="card">
            <div className="card-head">
              <span className="icon-tile">
                <Icon name="users" />
              </span>
              <div>
                <h2>Payee Book</h2>
                <span className="faint small-text">money can only go to these addresses</span>
              </div>
            </div>
            {data && data.payees.length === 0 && data.pending.length === 0 && (
              <Empty icon="users" title="No payees yet">
                Add one below. It becomes usable after the {data.timelock.toString()}-second timelock.
              </Empty>
            )}
            <div className="contacts">
              {data?.payees.map((p) => (
                <div key={p.address} className="contact">
                  <Avatar address={p.address} />
                  <div className="who">
                    <strong>@{p.label}</strong>
                    <code>{p.address}</code>
                  </div>
                  <div className="row-actions">
                    <button type="button" className="small primary" onClick={() => setSendTo(p.address)}>
                      <Icon name="send" size={14} /> Send
                    </button>
                    <button type="button" className="small ghost" onClick={() => sign({ action: "REMOVE_PAYEE", payee: p.address }, `Remove @${p.label}`)}>
                      Remove
                    </button>
                  </div>
                </div>
              ))}
              {data?.pending.map((p) => {
                const left = Number(p.readyAt) - now;
                return (
                  <div key={p.address} className="contact pending">
                    <Avatar address={p.address} />
                    <div className="who">
                      <strong>
                        @{p.label} <Badge tone="warn">pending</Badge>
                      </strong>
                      <code>{p.address}</code>
                      {finalize[p.address] && (
                        <ul className="steps">
                          <TxLine label={`Finalize @${p.label}`} step={finalize[p.address]!} />
                        </ul>
                      )}
                    </div>
                    <div className="row-actions">
                      {left > 0 ? (
                        <span className="countdown">
                          <Ring left={left} total={Number(data.timelock)} size={28} />
                          {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}
                        </span>
                      ) : (
                        <button type="button" className="small primary" onClick={() => doFinalize(p.address)} disabled={finalize[p.address]?.status === "running"}>
                          Finalize
                        </button>
                      )}
                      <button type="button" className="small ghost" onClick={() => sign({ action: "CANCEL_ADD", payee: p.address }, `Cancel @${p.label}`)}>
                        Cancel
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
            <AddPayee book={book} onSign={sign} />
          </section>
        </div>

        <div>
          {data && <SendCard data={data} to={sendTo} setTo={setSendTo} onSign={sign} />}

          <section className="card">
            <div className="card-head">
              <span className="icon-tile info">
                <Icon name="plus" />
              </span>
              <h2>Deposit</h2>
            </div>
            <p className="small-text muted">
              <strong style={{ color: "var(--text)" }}>QOR:</strong> a normal QoreX send to this address works.
            </p>
            <div className="copy-line">
              <code>{evmToQor(wallet)}</code>
              <Copy text={evmToQor(wallet)} />
            </div>
            <div className="alert warn" style={{ marginTop: "0.8rem" }}>
              <Icon name="alert" />
              <div className="small-text">
                <strong>Fest tokens (fUSD, fETH, fBTC):</strong> the faucet pays them as bank coins (<code>erc20:0x…</code>). This wallet is a contract that can only use their
                ERC-20 form and cannot convert coins itself, so do not send fest tokens here with a normal send, and do not paste this wallet into the faucet.
                Convert them into it with <code>MsgConvertCoin</code> (receiver: the 0x address below), or send ERC-20 tokens.
              </div>
            </div>
          </section>

          <section className="card">
            <div className="card-head">
              <span className="icon-tile pq">
                <Icon name="shield" />
              </span>
              <h2>Wallet details</h2>
            </div>
            <div className="kv">
              <span>Address</span>
              <span>
                <code>{short(wallet)}</code> <Copy text={wallet} />{" "}
                <a href={addressLink(wallet)} target="_blank" rel="noreferrer">
                  explorer <Icon name="external" size={12} />
                </a>
              </span>
              <span>Owner</span>
              <span>
                <code>{short(owner.evm)}</code>
              </span>
              {data && (
                <>
                  <span>Nonce</span>
                  <span>{data.nonce.toString()} signed actions so far</span>
                  <span>Paused</span>
                  <span>{data.paused ? "yes: transfers and new payees are frozen" : "no"}</span>
                  <span>Payee timelock</span>
                  <span>{data.timelock.toString()} seconds</span>
                </>
              )}
            </div>
          </section>
        </div>
      </div>

      {signing && (
        <SignScreen wallet={wallet} owner={owner.evm} draft={signing.draft} book={book} title={signing.title} onClose={() => setSigning(null)} onDone={refresh} />
      )}
    </>
  );
}

function SendCard({ data, to, setTo, onSign }: { data: WalletData; to: Address | ""; setTo: (a: Address | "") => void; onSign: (d: Draft, title: string) => void }) {
  const [token, setToken] = useState<string>(data.tokens[0]?.token.address ?? NATIVE_TOKEN);
  const [amount, setAmount] = useState("");
  const [err, setErr] = useState<string>();
  const row = data.tokens.find((t) => t.token.address === token);
  const payee = data.payees.find((p) => p.address === to);
  return (
    <section className="card send-card">
      <div className="card-head">
        <span className="icon-tile">
          <Icon name="send" />
        </span>
        <h2>Send</h2>
        {row && (
          <span className="spacer faint small-text">
            balance {formatAmount(row.balance, row.token.decimals)} {row.token.symbol}
          </span>
        )}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setErr(undefined);
          try {
            if (!payee) throw new Error("Choose a payee from your Payee Book.");
            const value = parseAmount(amount, row?.token.decimals ?? 18);
            if (value === 0n) throw new Error("Enter an amount above 0.");
            onSign({ action: "TRANSFER", token: token as Address, payee: payee.address, amount: value }, `Send to @${payee.label}`);
          } catch (e2) {
            setErr(errorText(e2));
          }
        }}
      >
        <div className="field-group">
          <span>Amount</span>
          <div className="amount-row">
            <input aria-label="Amount" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" inputMode="decimal" />
            <select aria-label="Token" value={token} onChange={(e) => setToken(e.target.value)}>
              {data.tokens.map((t) => (
                <option key={t.token.address} value={t.token.address}>
                  {t.token.symbol}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="field-group">
          <span>To</span>
          <select className="payee" aria-label="Payee" value={to} onChange={(e) => setTo(e.target.value as Address | "")}>
            <option value="">{data.payees.length ? "Choose a payee" : "No payees yet"}</option>
            {data.payees.map((p) => (
              <option key={p.address} value={p.address}>
                @{p.label} · {short(p.address)}
              </option>
            ))}
          </select>
        </div>
        {err && <div className="error-text small-text" style={{ marginTop: "0.5rem" }}>{err}</div>}
        <div className="actions">
          <button type="submit" className="primary big block" disabled={data.payees.length === 0}>
            Review the sentence <Icon name="arrowRight" size={17} />
          </button>
        </div>
      </form>
    </section>
  );
}

function LimitButton({ row, onSign }: { row: TokenRow; onSign: (d: Draft, title: string) => void }) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [err, setErr] = useState<string>();
  if (!open)
    return (
      <button type="button" className="small ghost" onClick={() => setOpen(true)} style={{ marginTop: "0.25rem" }}>
        Set limit
      </button>
    );
  return (
    <form
      className="inline-form"
      style={{ marginTop: "0.35rem", justifyContent: "flex-end" }}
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
      <input aria-label={`New daily limit in ${row.token.symbol}`} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="per day" inputMode="decimal" />
      <button type="submit" className="small primary">
        Review
      </button>
      {err && <span className="error-text small-text">{err}</span>}
    </form>
  );
}

function AddPayee({ book, onSign }: { book: Address[]; onSign: (d: Draft, title: string) => void }) {
  const [label, setLabel] = useState("");
  const [address, setAddress] = useState("");
  const [err, setErr] = useState<string>();
  const payee = payeeAddress(address);
  const twin = payee ? book.find((a) => isLookalike(a, payee)) : undefined;
  return (
    <form
      style={{ marginTop: "1rem" }}
      onSubmit={(e) => {
        e.preventDefault();
        setErr(undefined);
        const l = label.trim().replace(/^@/, "");
        if (!/^[a-z0-9][a-z0-9._-]{0,31}$/.test(l) || l.startsWith("0x")) return setErr("Labels are 1 to 32 lower-case letters, digits, '.', '_' or '-', not starting with 0x.");
        if (!payee) return setErr("Enter a 0x… address (checksummed or all lower-case) or a qor1… address.");
        onSign({ action: "ADD_PAYEE", payee, label: l }, `Add payee @${l}`);
      }}
    >
      <h3 style={{ marginBottom: "0.6rem" }}>Add a payee</h3>
      <div className="row">
        <input aria-label="Label" style={{ flex: "1 1 8rem" }} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="label, like alice" spellCheck={false} />
        <input aria-label="Address" style={{ flex: "3 1 16rem" }} value={address} onChange={(e) => setAddress(e.target.value)} placeholder="0x… or qor1… address" spellCheck={false} />
        <button type="submit">
          <Icon name="plus" size={16} /> Review
        </button>
      </div>
      {payee && /^qor1/i.test(address.trim()) && (
        <p className="tiny" style={{ marginTop: "0.4rem" }}>
          The same account in 0x form: <code>{payee}</code>. The sentence you sign shows this form.
        </p>
      )}
      {twin && (
        <div className="alert error">
          <Icon name="alert" />
          <div>This address looks like {short(twin)} in your book (same first 4 and last 4 characters). The wallet will refuse it.</div>
        </div>
      )}
      {err && <div className="error-text small-text" style={{ marginTop: "0.4rem" }}>{err}</div>}
      <p className="tiny" style={{ marginTop: "0.5rem" }}>
        A new payee becomes usable only after the timelock, so a mistake or a trick can still be cancelled.
      </p>
    </form>
  );
}
