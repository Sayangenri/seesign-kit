/** Proof: contracts, accounts and every recorded demo transaction, generated from deployments/*.json. */
import cliLive from "../../../deployments/cli-live.json";
import diana from "../../../deployments/diana.json";
import labRuns from "../../../deployments/lab-runs.json";
import lab from "../../../deployments/lab.json";
import liveCheck from "../../../deployments/live-check.json";
import nativeTxs from "../../../deployments/native-txs.json";
import relayerLive from "../../../deployments/relayer-live.json";
import testers from "../../../deployments/testers.json";
import { addressLink, short, txLink } from "../chain.ts";

type Row = { step: string; expect: string; observed?: string; got?: string; tx?: string; pass?: boolean };

function Tx({ hash }: { hash?: string }) {
  if (!hash) return <span className="muted">–</span>;
  return (
    <a href={txLink(hash)} target="_blank" rel="noreferrer">
      <code>{short(hash)}</code> ↗
    </a>
  );
}

function Addr({ a }: { a: string }) {
  return (
    <a href={addressLink(a)} target="_blank" rel="noreferrer">
      <code>{a}</code> ↗
    </a>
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
              <td>{r.expect}</td>
              <td>{r.observed ?? r.got}</td>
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

export function Proof() {
  const c = diana.contracts;
  return (
    <div className="page proof">
      <h1>Proof</h1>
      <p className="lead">
        Everything below happened on the public QoreChain testnet, qorechain-diana (EVM chain id 9800). It is generated from the repository's{" "}
        <code>deployments/</code> files; <code>EVIDENCE.md</code> has the full story.
      </p>

      <section className="panel">
        <h2>Contracts</h2>
        <div className="kv">
          <span>SeeSignFactory</span>
          <span>
            <Addr a={c.SeeSignFactory.address} /> deployed in <Tx hash={c.SeeSignFactory.tx} />, payee timelock {c.SeeSignFactory.timelockSeconds} s
          </span>
          <span>MyEscrow (example)</span>
          <span>
            <Addr a={c.MyEscrow.address} /> deployed in <Tx hash={c.MyEscrow.tx} />
          </span>
          <span>Deployer</span>
          <span>
            <code>{diana.deployer.evm}</code> (commit {diana.commit})
          </span>
        </div>
      </section>

      <section className="panel">
        <h2>Attack Lab accounts</h2>
        <div className="kv">
          <span>Demo wallet</span>
          <span>
            <Addr a={lab.demo.wallet} />
          </span>
          <span>Bait wallet</span>
          <span>
            <Addr a={lab.bait.wallet} />
          </span>
          <span>Attacker address</span>
          <span>
            <code>{lab.attacker}</code> (no one holds its key)
          </span>
        </div>
      </section>

      <section className="panel">
        <h2>Signed with QoreX in the web app</h2>
        <p className="muted">The owner's own QoreX 0.4.5 wallet, on the Wallet page: each signed action is a real QoreX ML-DSA-87 signature the wallet contract verified on chain.</p>
        <Steps rows={labRuns.qorex as Row[]} />
      </section>

      <section className="panel">
        <h2>Attack Lab runs</h2>
        <p className="muted">{labRuns.note}</p>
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
      </section>

      <section className="panel">
        <h2>Live check: {liveCheck.passed} steps passed</h2>
        <p className="muted">
          {liveCheck.startedAt} to {liveCheck.finishedAt}. The happy path and every drill as real transactions; {liveCheck.sentencesMatchedTypeScript} sentences the
          contract wrote on chain matched the TypeScript renderer.
        </p>
        <Steps rows={liveCheck.rows as Row[]} />
      </section>

      <section className="panel">
        <h2>Relayer over HTTP: {relayerLive.passed}</h2>
        <Steps rows={relayerLive.rows as Row[]} />
      </section>

      <section className="panel">
        <h2>The SeeSign CLI: {cliLive.passed}</h2>
        <Steps rows={cliLive.rows as Row[]} />
      </section>

      <section className="panel">
        <h2>Hybrid-signed native transactions (secp256k1 + ML-DSA-87)</h2>
        <div className="table-wrap">
          <table className="table">
            <tbody>
              {nativeTxs.rows.map((r) => (
                <tr key={r.hash}>
                  <td>
                    <Tx hash={r.hash} />
                  </td>
                  <td>{r.from}</td>
                  <td>{r.what}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel">
        <h2>External testers</h2>
        {(testers.testers as { qor: string; note: string }[]).length === 0 ? (
          <p className="muted">None recorded yet.</p>
        ) : (
          <ul>
            {(testers.testers as { qor: string; note: string }[]).map((t) => (
              <li key={t.qor}>
                <code>{t.qor}</code> {t.note}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
