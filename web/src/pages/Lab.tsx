/**
 * The Attack Lab. Every drill sends real transactions on qorechain-diana and
 * shows what the wallet did, with the transaction hash.
 */
import { DIANA } from "@seesign/kit";
import { useEffect, useState, type ReactNode } from "react";
import type { Address, Hex } from "viem";
import { ApiError, api, relayOutcome, type LabState } from "../api.ts";
import { addressLink, settle, short } from "../chain.ts";
import { Copy } from "../components/Copy.tsx";
import { SentenceView } from "../components/SentenceView.tsx";
import { errorText } from "../components/SignScreen.tsx";
import { TxLine, type Step } from "../components/TxLine.tsx";

/** Sends a wallet call through the relayer and turns the outcome into a step. */
async function relayStep(body: { wallet: Address; data: Hex; drill?: boolean }, expected?: string): Promise<Step> {
  const out = await relayOutcome(body);
  if (out.kind === "failed") return { status: "failed", message: out.message };
  if (out.kind === "refused") return { status: "refused", error: out.error, expected, note: "The relayer's simulation showed the refusal, so nothing was sent." };
  let status = out.result.status;
  if (status === "pending") status = await settle(out.result.hash);
  if (status === "success") return { status: "ok", hash: out.result.hash };
  return { status: "refused", error: out.result.error ?? "reverted", hash: out.result.hash, expected };
}

const failed = (err: unknown): Step => ({ status: "failed", message: err instanceof ApiError ? err.message : errorText(err) });

function useSteps(n: number) {
  const [steps, setSteps] = useState<Step[]>(() => Array.from({ length: n }, () => ({ status: "idle" })));
  const set = (i: number, s: Step) => setSteps((all) => all.map((x, j) => (j === i ? s : x)));
  const reset = () => setSteps(Array.from({ length: n }, () => ({ status: "idle" })));
  const running = steps.some((s) => s.status === "running");
  return { steps, set, reset, running };
}

export function LabPage() {
  const [state, setState] = useState<LabState | null>(null);
  const [err, setErr] = useState<string>();
  const load = () =>
    api.lab
      .state()
      .then((s) => (setState(s), setErr(undefined)))
      .catch((e: unknown) => setErr(e instanceof ApiError && e.status === 404 ? "The Attack Lab is not configured on this server." : errorText(e)));
  useEffect(() => {
    void load();
  }, []);

  return (
    <div className="page lab">
      <h1>Attack Lab</h1>
      <p className="lead">
        Every button sends <strong>real transactions</strong> on the QoreChain testnet (qorechain-diana) and shows what the wallet contract did, with the
        transaction hash. A refusal (❌) is the attack failing.
      </p>
      <div className="alert info">
        So that anyone can run these drills without setting anything up, the <strong>demo wallet's</strong> owner key is held by the SeeSign server, which
        signs only the drills' fixed sentences. In real use only you hold your ML-DSA-87 key, in QoreX. The <strong>bait</strong> account's classical key is
        published below on purpose.
      </div>
      {err && <div className="alert error">{err}</div>}
      {state && <Summary s={state} />}
      {state && (
        <>
          <Drill1 s={state} onDone={load} />
          <Drill2 s={state} onDone={load} />
          <Drill3 s={state} onDone={load} />
          <Bonus s={state} onDone={load} />
        </>
      )}
    </div>
  );
}

function Summary({ s }: { s: LabState }) {
  return (
    <section className="panel">
      <h2>The demo wallet</h2>
      <div className="kv">
        <span>Wallet</span>
        <span>
          <a href={addressLink(s.demo.wallet)} target="_blank" rel="noreferrer">
            <code>{s.demo.wallet}</code> ↗
          </a>
        </span>
        <span>Balance</span>
        <span>
          {s.demo.balance} {s.token.symbol} · daily limit {s.demo.dailyLimit} · left today {s.demo.remainingToday}
        </span>
        <span>Payees</span>
        <span>
          {s.demo.payees.map((p) => (
            <span key={p.address} className="chip">
              <strong>@{p.label}</strong> {short(p.address)}
            </span>
          ))}
        </span>
        <span>The attacker</span>
        <span>
          <code>{s.attacker}</code> (no one holds its key; in this wallet it is the payee <strong>@bob</strong>)
        </span>
      </div>
    </section>
  );
}

function Card({ title, children, intro }: { title: string; intro: ReactNode; children: ReactNode }) {
  return (
    <section className="panel drill">
      <h2>{title}</h2>
      <div className="intro">{intro}</div>
      {children}
    </section>
  );
}

function Drill1({ s, onDone }: { s: LabState; onDone: () => void }) {
  const { steps, set, reset, running } = useSteps(3);
  const [variant, setVariant] = useState<"amount" | "recipient" | "both">("both");
  const [shown, setShown] = useState<{ shown: string; sent: string } | null>(null);

  async function run() {
    reset();
    setShown(null);
    set(0, { status: "running", note: "The owner signs the sentence on the screen…" });
    try {
      const d = await api.lab.drill1(variant);
      setShown({ shown: d.shown, sent: d.sent });
      set(0, { status: "ok", note: "signed: a 4,627-byte ML-DSA-87 signature over exactly this sentence (no transaction yet)" });
      set(1, { status: "running", note: "The hacked screen sends its own call with that signature…" });
      set(1, await relayStep({ wallet: d.wallet, data: d.tamperedCall, drill: true }, "BadPqcSignature"));
      set(2, { status: "running", note: "Now the call that was really shown, with the same signature…" });
      set(2, await relayStep({ wallet: d.wallet, data: d.honestCall }));
    } catch (e) {
      set(0, failed(e));
    }
    onDone();
  }

  return (
    <Card
      title="Drill 1: a hacked screen"
      intro={
        <p>
          The screen shows <strong>TRANSFER {s.amounts.shown} {s.token.symbol} to @alice</strong>, and the owner signs it. A compromised frontend then submits{" "}
          {variant === "recipient" ? `${s.amounts.shown} ${s.token.symbol}` : `${s.amounts.tampered} ${s.token.symbol}`} to{" "}
          {variant === "amount" ? "@alice" : "@bob, the attacker"} with the same signature. The wallet rebuilds the sentence from the call it receives, so the
          signature cannot match.
        </p>
      }
    >
      <div className="lang" role="group" aria-label="What the hacked screen changes">
        {(["both", "amount", "recipient"] as const).map((v) => (
          <button key={v} type="button" className={v === variant ? "small on" : "small"} aria-pressed={v === variant} onClick={() => setVariant(v)} disabled={running}>
            {v === "both" ? "amount and recipient" : v === "amount" ? "amount only" : "recipient only"}
          </button>
        ))}
      </div>
      {!s.demo.ready.drill1 && <div className="alert warn">The demo wallet is not ready for this drill (it needs {s.amounts.tampered} {s.token.symbol} it can send today).</div>}
      <div className="actions">
        <button type="button" className="primary" onClick={run} disabled={running}>
          {running ? "Running…" : "Run drill 1"}
        </button>
      </div>
      {shown && (
        <div className="two">
          <SentenceView sentence={shown.shown} caption="What the screen showed, and the owner signed" />
          <SentenceView sentence={shown.sent} compareTo={shown.shown} caption="What the wallet rebuilds from the hacked call" />
        </div>
      )}
      <ul className="steps" aria-live="polite">
        <TxLine label="The owner signs the sentence on the screen" step={steps[0]!} />
        <TxLine label="The hacked frontend submits its own call with that signature" step={steps[1]!} />
        <TxLine label="The call that was shown, with the same signature" step={steps[2]!} />
      </ul>
    </Card>
  );
}

function Drill2({ s, onDone }: { s: LabState; onDone: () => void }) {
  const { steps, set, reset, running } = useSteps(2);
  const [notes, setNotes] = useState<string[]>([]);
  const w = s.bait.window;

  async function run() {
    reset();
    setNotes([]);
    for (const [i, step] of (["transfer", "add-payee"] as const).entries()) {
      set(i, { status: "running", note: "Signing with the stolen key and sending from the bait's own address…" });
      try {
        const r = await api.lab.drill2(step);
        setNotes((n) => [...n, ...r.notes]);
        const status = r.result.status === "pending" ? await settle(r.result.hash) : r.result.status;
        set(i, status === "success" ? { status: "ok", hash: r.result.hash } : { status: "refused", error: r.result.error ?? "reverted", hash: r.result.hash, expected: step === "transfer" ? "PayeeNotAllowed" : "BadPqcSignature" });
      } catch (e) {
        set(i, failed(e));
      }
    }
    onDone();
  }

  const expiry = BigInt(s.block) + 300n;
  return (
    <Card
      title="Drill 2: a stolen classical key"
      intro={
        <p>
          The bait account's <strong>secp256k1 key is published below</strong>, as if it had leaked, and its EVM window is open, so the key can really send
          transactions to its wallet. Its post-quantum ML-DSA-87 key is not published. The stolen key tries to move the bait wallet's {s.bait.walletBalance} QOR
          to the attacker, and to add the attacker as a payee.
        </p>
      }
    >
      <div className="kv">
        <span>Bait owner</span>
        <span>
          <code>{s.bait.owner}</code>
        </span>
        <span>Published key</span>
        <span>
          <code className="secret">{s.bait.privateKey}</code> <Copy text={s.bait.privateKey} />
          <span className="badge warn">testnet bait, published on purpose</span>
        </span>
        <span>Bait wallet</span>
        <span>
          <a href={addressLink(s.bait.wallet)} target="_blank" rel="noreferrer">
            <code>{s.bait.wallet}</code> ↗
          </a>{" "}
          · {s.bait.walletBalance} QOR
        </span>
        <span>Bait's window</span>
        <span>{w ? (w.live ? `open: ${w.remainingBlocks} blocks, ${w.remainingTxs} transactions left, only to the bait wallet` : "closed (it reopens when the drill runs)") : "unknown"}</span>
      </div>
      <div className="actions">
        <button type="button" className="primary" onClick={run} disabled={running}>
          {running ? "Running…" : "Run drill 2"}
        </button>
      </div>
      <ul className="steps" aria-live="polite">
        <TxLine label="Move all the bait wallet's QOR to the attacker, signed with the stolen key" step={steps[0]!} />
        <TxLine label="Add the attacker as a payee, signed with the stolen key" step={steps[1]!} />
      </ul>
      {notes.map((n) => (
        <p key={n} className="muted small-text">
          {n}
        </p>
      ))}
      <details>
        <summary>Try it yourself with Foundry's cast</summary>
        <p className="small-text">
          Any signature that is not the owner's ML-DSA-87 signature over the wallet's own sentence fails. Nonce and expiry below are current as of this page
          load.
        </p>
        <pre className="small-pre">{`cast send ${s.bait.wallet} \\
  "addPayee(address,string,uint64,uint64,bytes)" \\
  ${s.attacker} attacker ${s.bait.nonce} ${expiry} 0x00 \\
  --private-key ${s.bait.privateKey} \\
  --rpc-url ${DIANA.endpoints.evmRpc} --gas-limit 500000`}</pre>
      </details>
    </Card>
  );
}

function Drill3({ s, onDone }: { s: LabState; onDone: () => void }) {
  const { steps, set, reset, running } = useSteps(1);
  const [d, setD] = useState<{ sentence: string; lookalike: Address; of: Address } | null>(null);

  async function run() {
    reset();
    setD(null);
    set(0, { status: "running", note: "The owner is fooled and signs the lookalike…" });
    try {
      const r = await api.lab.drill3();
      setD(r);
      set(0, await relayStep({ wallet: r.wallet, data: r.call, drill: true }, "Lookalike"));
    } catch (e) {
      set(0, failed(e));
    }
    onDone();
  }

  return (
    <Card
      title="Drill 3: a lookalike address"
      intro={
        <p>
          An attacker sends "Alice's new address", which shares the first 4 and last 4 hex characters of @alice's real one, the part people check. Even if the
          owner signs it, the wallet compares it with every address in the book and refuses.
        </p>
      }
    >
      <div className="actions">
        <button type="button" className="primary" onClick={run} disabled={running}>
          {running ? "Running…" : "Run drill 3"}
        </button>
      </div>
      {d && (
        <>
          <p className="small-text">
            @alice: <Lookalike a={d.of} /> <br />
            lookalike: <Lookalike a={d.lookalike} />
          </p>
          <SentenceView sentence={d.sentence} caption="What the fooled owner signed" />
        </>
      )}
      <ul className="steps" aria-live="polite">
        <TxLine label="ADD_PAYEE @alice-new with the lookalike address, signed by the owner" step={steps[0]!} />
      </ul>
    </Card>
  );
}

function Lookalike({ a }: { a: string }) {
  return (
    <code>
      0x<mark>{a.slice(2, 6)}</mark>
      {a.slice(6, -4)}
      <mark>{a.slice(-4)}</mark>
    </code>
  );
}

function Bonus({ s, onDone }: { s: LabState; onDone: () => void }) {
  const replay = useSteps(1);
  const expired = useSteps(1);
  const timelock = useSteps(3);
  const [replayNote, setReplayNote] = useState<ReactNode>(null);

  async function runReplay() {
    replay.reset();
    setReplayNote(null);
    replay.set(0, { status: "running" });
    try {
      const r = await api.lab.replay();
      setReplayNote(
        r.original ? (
          <>
            Replaying the exact call of{" "}
            <a href={r.original.explorer} target="_blank" rel="noreferrer">
              a transfer that already went through ↗
            </a>
            .
          </>
        ) : (
          r.note
        ),
      );
      replay.set(0, await relayStep({ wallet: r.wallet, data: r.call, drill: true }, "BadNonce"));
    } catch (e) {
      replay.set(0, failed(e));
    }
    onDone();
  }

  async function runExpired() {
    expired.reset();
    expired.set(0, { status: "running" });
    try {
      const r = await api.lab.expired();
      expired.set(0, await relayStep({ wallet: r.wallet, data: r.call, drill: true }, "Expired"));
    } catch (e) {
      expired.set(0, failed(e));
    }
    onDone();
  }

  async function runTimelock() {
    timelock.reset();
    timelock.set(0, { status: "running", note: "The owner signs ADD_PAYEE for a fresh address…" });
    try {
      const r = await api.lab.timelock();
      const add = await relayStep({ wallet: r.wallet, data: r.call });
      timelock.set(0, add.status === "ok" ? { ...add, note: `@${r.label} is pending for ${r.timelockSeconds} seconds` } : add);
      if (add.status !== "ok") return;
      timelock.set(1, { status: "running" });
      timelock.set(1, await relayStep({ wallet: r.wallet, data: r.finalizeCall, drill: true }, "Timelocked"));
      timelock.set(2, { status: "running", note: "Cleaning up: the owner cancels the temporary payee…" });
      const c = await api.lab.timelockCancel(r.payee);
      timelock.set(2, c.result.status === "success" ? { status: "ok", hash: c.result.hash, note: "cancelled" } : { status: "refused", error: c.result.error ?? c.result.status, hash: c.result.hash });
    } catch (e) {
      timelock.set(0, failed(e));
    }
    onDone();
  }

  return (
    <Card title="Bonus drills" intro={<p>Three more refusals: a replay, an expired intent, and a payee used before its timelock ends.</p>}>
      <div className="bonus">
        <div>
          <h3>Replayed nonce</h3>
          <button type="button" onClick={runReplay} disabled={replay.running || !s.demo.ready.bonus}>
            Run
          </button>
          {replayNote && <p className="small-text">{replayNote}</p>}
          <ul className="steps">
            <TxLine label="Send the same signed call a second time" step={replay.steps[0]!} />
          </ul>
        </div>
        <div>
          <h3>Expired intent</h3>
          <button type="button" onClick={runExpired} disabled={expired.running || !s.demo.ready.bonus}>
            Run
          </button>
          <ul className="steps">
            <TxLine label="A transfer signed with an expiry block that has passed" step={expired.steps[0]!} />
          </ul>
        </div>
        <div>
          <h3>Before the timelock</h3>
          <button type="button" onClick={runTimelock} disabled={timelock.running || !s.demo.ready.bonus}>
            Run
          </button>
          <ul className="steps">
            <TxLine label="Add a payee (signed): it becomes pending" step={timelock.steps[0]!} />
            <TxLine label="Use it at once: finalize before the timelock ends" step={timelock.steps[1]!} />
            <TxLine label="Clean up: cancel the pending payee (signed)" step={timelock.steps[2]!} />
          </ul>
        </div>
      </div>
    </Card>
  );
}
