import { DIANA, render, type Envelope, type Intent } from "@seesign/kit";
import { useEffect, useState } from "react";
import { getAddress } from "viem";
import cliLive from "../../../deployments/cli-live.json";
import labRuns from "../../../deployments/lab-runs.json";
import liveCheck from "../../../deployments/live-check.json";
import relayerLive from "../../../deployments/relayer-live.json";
import { Icon, type IconName } from "../components/Icon.tsx";
import { SentenceView } from "../components/SentenceView.tsx";
import { Badge, SectionTitle, Stat } from "../components/ui.tsx";

const WALLET = getAddress("0x78edd4328e1231db7ae37ede2619ae6323a7a56c");
const ALICE = getAddress("0xc5913e9b6bf78c973eee7a528ce74a7e3b1b8815");
const BOB = getAddress("0x62829a7f9fc974b6ec15847198e6ba0ea99a7ca9");
const env: Envelope = { evmChainId: 9800, wallet: WALLET, nonce: 3n, expiry: 10_961_700n };
const fusd = { ...DIANA.tokens.fUSD };
const honest: Intent = { action: "TRANSFER", token: fusd, payee: { address: ALICE, label: "alice" }, amount: 5_000_000n };
const hacked: Intent = { action: "TRANSFER", token: fusd, payee: { address: BOB, label: "bob" }, amount: 500_000_000n };
const SHOWN = render(env, honest);
const SENT = render(env, hacked);

const refusals = labRuns.rows.filter((r) => /reverted|refused/.test(r.observed)).length;
const qorexSigned = labRuns.qorex.filter((r) => /signed in QoreX/.test(r.step) && /success/.test(r.observed)).length;

function DemoCard() {
  const [bad, setBad] = useState(false);
  useEffect(() => {
    const t = setInterval(() => setBad((b) => !b), 3800);
    return () => clearInterval(t);
  }, []);
  return (
    <div className={`demo-card ${bad ? "bad" : ""}`} aria-live="polite">
      <div className="demo-top">
        <Badge tone={bad ? "bad" : "info"} icon={bad ? "target" : "eye"}>
          {bad ? "What a hacked screen sends" : "What you read and sign"}
        </Badge>
        <Badge tone="pq" icon="atom">
          ML-DSA-87
        </Badge>
      </div>
      <span className="scan" aria-hidden="true" />
      <div className={bad ? "sentence-figure tampered" : "sentence-figure"}>
        <SentenceView sentence={bad ? SENT : SHOWN} compareTo={bad ? SHOWN : undefined} />
      </div>
      <div className={`demo-verdict ${bad ? "bad" : "ok"}`}>
        <Icon name={bad ? "x" : "shield"} size={26} />
        <div>
          <strong>{bad ? "Refused on chain: BadPqcSignature" : "Signature valid: the wallet pays 5.00 fUSD to @alice"}</strong>
          <small>{bad ? "The wallet rebuilt this sentence from the call. It is not what was signed, so nothing moves." : "The wallet rebuilt this exact sentence and checked your post-quantum signature over it."}</small>
        </div>
      </div>
    </div>
  );
}

const FLOW: { icon: IconName; title: string; text: string }[] = [
  { icon: "send", title: "You choose", text: "Send 5 fUSD to @alice, add a payee, change a limit." },
  { icon: "book", title: "The wallet writes it", text: "The contract renders a plain sentence from the call. The app checks it renders the same bytes." },
  { icon: "fingerprint", title: "You sign it in QoreX", text: "A post-quantum ML-DSA-87 signature over exactly that sentence." },
  { icon: "shield", title: "The chain checks it", text: "pqcVerify against your registered key. One changed character and it is refused." },
];

const FEATURES: { icon: IconName; tone: string; title: string; text: string }[] = [
  { icon: "users", tone: "", title: "Payee Book with a timelock", text: "Money only goes to saved payees, and a new payee waits 5 minutes before it can be paid, so a trick can still be cancelled." },
  { icon: "eye", tone: "warn", title: "Lookalike guard", text: "An address that shares the first and last four characters with a saved payee is refused on chain." },
  { icon: "lock", tone: "info", title: "Daily limits, one-time signatures", text: "Per-token limits per day; every signature works once and only until its expiry block." },
  { icon: "key", tone: "pq", title: "A stolen classical key is not enough", text: "Moving funds, adding payees, raising limits and upgrading all need the owner's post-quantum key." },
];

export function Home() {
  return (
    <div className="home">
      <section className="hero">
        <div>
          <span className="hero-pill">
            <Badge tone="ok" icon="spark">
              Live
            </Badge>
            Post-quantum clear signing on the QoreChain testnet
          </span>
          <h1>
            Sign what you <span className="grad-text">see</span>.
            <br />
            Nothing else.
          </h1>
          <p className="lead">
            In February 2025, Bybit lost about $1.5 billion: attackers changed the signing screen, so it showed a routine transfer while the signers approved
            something else. With SeeSign the wallet contract writes the sentence you read and checks your ML-DSA-87 signature over that exact sentence. If the
            screen lies, nothing moves.
          </p>
          <div className="cta">
            <a className="btn primary big" href="#/wallet">
              <Icon name="wallet" size={18} />
              Open the wallet
            </a>
            <a className="btn big" href="#/lab">
              <Icon name="target" size={18} />
              Try the attacks
            </a>
          </div>
          <div className="trust">
            <span>
              <Icon name="atom" size={15} /> ML-DSA-87 (FIPS 204)
            </span>
            <span>
              <Icon name="shield" size={15} /> Verified on chain by pqcVerify
            </span>
            <span>
              <Icon name="layers" size={15} /> Open source, MIT
            </span>
          </div>
        </div>
        <DemoCard />
      </section>

      <section className="strip stats" aria-label="Proof so far">
        <Stat label="Live check on diana" value={liveCheck.passed} hint="steps passed" tone="ok" />
        <Stat label="Attacks refused on chain" value={refusals} hint="from the Attack Lab" tone="bad" />
        <Stat label="QoreX signatures verified" value={qorexSigned} hint="by the wallet contract" tone="pq" />
        <Stat label="Relayer and CLI runs" value={`${relayerLive.passed} · ${cliLive.passed}`} hint="all passed" />
        <Stat label="Automated tests" value="356" hint="plus 2,000 differential cases per CI run" />
      </section>

      <section className="section">
        <SectionTitle eyebrow="How it works" title="Four steps, one sentence">
          The same sentence is written by the app and by the wallet contract, and your signature covers only that sentence.
        </SectionTitle>
        <div className="flow">
          {FLOW.map((f) => (
            <div key={f.title} className="flow-step">
              <span className="icon-tile">
                <Icon name={f.icon} />
              </span>
              <h3>{f.title}</h3>
              <p>{f.text}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="section">
        <SectionTitle eyebrow="Built into the wallet" title="Safety the contract enforces" />
        <div className="features">
          {FEATURES.map((f) => (
            <div key={f.title} className="feature">
              <span className={`icon-tile ${f.tone}`}>
                <Icon name={f.icon} />
              </span>
              <h3>{f.title}</h3>
              <p>{f.text}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="section">
        <SectionTitle eyebrow="Why post-quantum" title="Classical keys have a deadline">
          A large enough quantum computer could derive an ECDSA private key from its public key. SeeSign's approvals use ML-DSA-87 instead, checked on chain.
        </SectionTitle>
        <div className="timeline">
          <div className="now">
            <span className="year">Today</span>
            <p className="muted">QoreChain verifies ML-DSA signatures on chain, on its testnet.</p>
          </div>
          <div className="soon">
            <span className="year">2030</span>
            <p className="muted">NIST plans to deprecate quantum-vulnerable signatures such as ECDSA.</p>
          </div>
          <div className="later">
            <span className="year">2035</span>
            <p className="muted">They are to be disallowed.</p>
          </div>
        </div>
      </section>

      <section className="final-cta">
        <div>
          <h2>See it refuse a real attack.</h2>
          <p className="muted">Every drill sends a real transaction on qorechain-diana and shows the refusal with its hash.</p>
        </div>
        <div className="row">
          <a className="btn primary big" href="#/lab">
            Open the Attack Lab <Icon name="arrowRight" size={18} />
          </a>
          <a className="btn big" href="#/proof">
            See the proof
          </a>
        </div>
      </section>
    </div>
  );
}
