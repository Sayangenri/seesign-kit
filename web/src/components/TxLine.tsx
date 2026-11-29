/** One step of a drill or an action: what it tried, and what the chain said. */
import type { Hex } from "viem";
import { short, txLink } from "../chain.ts";

export type Step =
  | { status: "idle" }
  | { status: "running"; note?: string }
  | { status: "ok"; hash?: Hex; note?: string }
  | { status: "refused"; error: string; hash?: Hex; note?: string; expected?: string }
  | { status: "pending"; hash: Hex; note?: string }
  | { status: "failed"; message: string };

export function TxLine({ label, step }: { label: string; step: Step }) {
  const icon = { idle: "○", running: "…", ok: "✅", refused: "❌", pending: "⏳", failed: "⚠️" }[step.status];
  return (
    <li className={`step ${step.status}`}>
      <span className="icon" aria-hidden="true">
        {icon}
      </span>
      <div>
        <div className="step-label">{label}</div>
        {step.status === "running" && <div className="muted">{step.note ?? "Working…"}</div>}
        {step.status === "ok" && <div className="ok-text">Accepted on chain{step.note ? `: ${step.note}` : ""}</div>}
        {step.status === "refused" && (
          <div className="refused-text">
            Refused by the wallet: <code>{step.error}</code>
            {step.expected && (step.expected === step.error ? <span className="badge good">the attack failed, as it should</span> : <span className="badge warn">expected {step.expected}</span>)}
            {step.note && <div className="muted">{step.note}</div>}
          </div>
        )}
        {step.status === "pending" && <div className="muted">Sent, waiting for the block…</div>}
        {step.status === "failed" && <div className="error-text">{step.message}</div>}
        {"hash" in step && step.hash && (
          <a className="tx" href={txLink(step.hash)} target="_blank" rel="noreferrer">
            {step.status === "refused" ? "refused transaction" : "transaction"} {short(step.hash)} ↗
          </a>
        )}
        {step.status === "refused" && !step.hash && <div className="muted">Refused before sending: nothing went on chain.</div>}
      </div>
    </li>
  );
}
