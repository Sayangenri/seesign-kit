/** Proof: contracts, accounts and every recorded demo transaction, generated from deployments/*.json. */
import type { ReactNode } from "react";
import cliLive from "../../../deployments/cli-live.json";
import diana from "../../../deployments/diana.json";
import labRuns from "../../../deployments/lab-runs.json";
import lab from "../../../deployments/lab.json";
import liveCheck from "../../../deployments/live-check.json";
import nativeTxs from "../../../deployments/native-txs.json";
import relayerLive from "../../../deployments/relayer-live.json";
import dryRun from "../../../deployments/tester-dryrun.json";
import testers from "../../../deployments/testers.json";
import { addressLink, short, txLink } from "../chain.ts";
import { Copy } from "../components/Copy.tsx";
import { Icon, type IconName } from "../components/Icon.tsx";
import { Badge, Empty, Stat } from "../components/ui.tsx";

type Row = { step: string; expect: string; observed?: string; got?: string; tx?: string; pass?: boolean | string };

function Tx({ hash }: { hash?: string }) {
  if (!hash) return <span className="faint">–</span>;
  return (
    <a href={txLink(hash)} target="_blank" rel="noreferrer" className="mono">
      {short(hash)} <Icon name="external" size={12} />
    </a>
  );
}

function Outcome({ text }: { text: string }) {
  const refused = /reverted|refused|WOULD_REVERT|INVALID|UNKNOWN_WALLET/.test(text);
  return (
    <Badge tone={refused ? "bad" : "ok"} icon={refused ? "x" : "check"}>
      {text}
    </Badge>
  );
}

function Steps({ rows }: { rows: Row[] }) {
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>Step</th>
            <th>Expected</th>
            <th>Result</th>
            <th>Transaction</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              <td>{r.step}</td>
              <td className="muted">{r.expect}</td>
              <td>
                <Outcome text={String(r.observed ?? r.got ?? "")} />
              </td>
              <td>
                <Tx hash={r.tx} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Section({ icon, tone, title, hint, children }: { icon: IconName; tone?: string; title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="card" style={{ marginTop: "1rem" }}>
      <div className="card-head">
        <span className={`icon-tile ${tone ?? ""}`}>
          <Icon name={icon} />
        </span>
        <div>
          <h2>{title}</h2>
          {hint && <span className="faint small-text">{hint}</span>}
        </div>
      </div>
      {children}
    </section>
  );
}

function ContractCard({ name, address, tx, note }: { name: string; address: string; tx?: string; note?: string }) {
  return (
    <div className="card contract" style={{ marginTop: 0 }}>
      <span className="icon-tile pq">
        <Icon name="layers" />
      </span>
      <div style={{ minWidth: 0 }}>
        <strong>{name}</strong>
        <div className="row" style={{ alignItems: "center" }}>
          <a href={addressLink(address)} target="_blank" rel="noreferrer" className="mono small-text">
            {address}
          </a>
          <Copy text={address} />
        </div>
        {(tx || note) && (
          <span className="faint small-text">
            {note} {tx && <Tx hash={tx} />}
          </span>
        )}
      </div>
    </div>
  );
}

export function Proof() {
  const c = diana.contracts;
  const tester = testers.testers as { qor: string; note: string }[];
  return (
    <div className="proof">
      <div className="page-head">
        <div>
          <span className="eyebrow">
            <Icon name="shield" size={14} /> Proof
          </span>
          <h1>Everything happened on chain</h1>
          <p className="lead">
            On the public QoreChain testnet, qorechain-diana (EVM chain id 9800). Generated from the repository's <code>deployments/</code> files; EVIDENCE.md tells
            the whole story.
          </p>
        </div>
      </div>

      <div className="stats">
        <Stat label="Live check" value={liveCheck.passed} hint={`${liveCheck.sentencesMatchedTypeScript} on-chain sentences matched`} tone="ok" />
        <Stat label="Relayer over HTTP" value={relayerLive.passed} tone="ok" />
        <Stat label="SeeSign CLI" value={cliLive.passed} tone="ok" />
        <Stat label="Attack Lab refusals" value={labRuns.rows.filter((r) => /reverted|refused/.test(r.observed)).length} tone="bad" />
        <Stat label="Signed in QoreX" value={labRuns.qorex.filter((r) => /signed in QoreX/.test(r.step)).length} hint="verified by the wallet contract" tone="pq" />
      </div>

      <div className="contracts" style={{ marginTop: "1rem" }}>
        <ContractCard name="SeeSignFactory" address={c.SeeSignFactory.address} tx={c.SeeSignFactory.tx} note={`payee timelock ${c.SeeSignFactory.timelockSeconds} s · deployed in`} />
        <ContractCard name="MyEscrow (example)" address={c.MyEscrow.address} tx={c.MyEscrow.tx} note="deployed in" />
        <ContractCard name="Demo wallet (Attack Lab)" address={lab.demo.wallet} />
        <ContractCard name="Bait wallet (Attack Lab)" address={lab.bait.wallet} />
      </div>

      <Section icon="fingerprint" tone="pq" title="Signed with QoreX in the web app" hint="real QoreX ML-DSA-87 signatures the wallet contract verified on chain">
        <Steps rows={labRuns.qorex as Row[]} />
      </Section>

      <Section icon="target" tone="bad" title="Attack Lab runs" hint={labRuns.note}>
        <Steps rows={labRuns.rows as Row[]} />
        <details>
          <summary>How the lab was set up ({labRuns.setup.length} transactions)</summary>
          <div className="table-wrap">
            <table className="table">
              <tbody>
                {labRuns.setup.map((r) => (
                  <tr key={r.tx}>
                    <td>{r.step}</td>
                    <td>
                      <Tx hash={r.tx} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </Section>

      <Section icon="check" title={`Live check: ${liveCheck.passed} steps passed`} hint={`${liveCheck.startedAt} to ${liveCheck.finishedAt}`}>
        <Steps rows={liveCheck.rows as Row[]} />
      </Section>

      <Section icon="globe" tone="info" title={`Relayer over HTTP: ${relayerLive.passed}`}>
        <Steps rows={relayerLive.rows as Row[]} />
      </Section>

      <Section icon="terminal" title={`The SeeSign CLI: ${cliLive.passed}`}>
        <Steps rows={cliLive.rows as Row[]} />
      </Section>

      <Section icon="atom" tone="pq" title="Hybrid-signed native transactions" hint="secp256k1 + ML-DSA-87, checked by the chain">
        <div className="table-wrap">
          <table className="table">
            <tbody>
              {nativeTxs.rows.map((r) => (
                <tr key={r.hash}>
                  <td>
                    <Tx hash={r.hash} />
                  </td>
                  <td className="muted">{r.from}</td>
                  <td>{r.what}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section icon="terminal" title="TESTERS.md dry run (internal)" hint="a brand-new account through the guide's terminal path: a check of the guide, not an external tester">
        <Steps rows={dryRun.rows as Row[]} />
      </Section>

      <Section icon="users" title="External testers">
        {tester.length === 0 ? (
          <Empty icon="users" title="None recorded yet">
            Testers follow TESTERS.md in the repository. Each report is checked on chain before it is listed here.
          </Empty>
        ) : (
          <ul>
            {tester.map((t) => (
              <li key={t.qor}>
                <code>{t.qor}</code> {t.note}
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}
