/** One step of a drill or an action: what it tried, and what the chain said. */
import type { Hex } from "viem";
import { short, txLink } from "../chain.ts";
import { Icon, type IconName } from "./Icon.tsx";
import { Badge } from "./ui.tsx";

export type Step =
  | { status: "idle" }
  | { status: "running"; note?: string }
  | { status: "ok"; hash?: Hex; note?: string }
  | { status: "refused"; error: string; hash?: Hex; note?: string; expected?: string }
  | { status: "pending"; hash: Hex; note?: string }
  | { status: "failed"; message: string };

const ICON: Record<Step["status"], { name: IconName; sr: string }> = {
  idle: { name: "dot", sr: "not run yet" },
  running: { name: "refresh", sr: "running" },
  ok: { name: "check", sr: "✅ accepted" },
  refused: { name: "x", sr: "❌ refused" },
  pending: { name: "clock", sr: "pending" },
  failed: { name: "alert", sr: "failed" },
};

export function TxLine({ label, step }: { label: string; step: Step }) {
  const i = ICON[step.status];
  return (
    <li className={`step ${step.status}`}>
      <span className="icon">
        <Icon name={i.name} size={17} strokeWidth={2.2} />
        <span className="sr-only">{i.sr}</span>
      </span>
      <div>
        <div className="step-label">{label}</div>
        {step.status === "running" && <div className="muted small-text">{step.note ?? "Working…"}</div>}
        {step.status === "ok" && <div className="ok-text small-text">Accepted{step.hash ? " on chain" : ""}{step.note ? `: ${step.note}` : ""}</div>}
        {step.status === "refused" && (
          <div className="refused-text small-text">
            Refused by the wallet: <code>{step.error}</code>{" "}
            {step.expected &&
              (step.expected === step.error ? (
                <Badge tone="ok" icon="shield">
                  the attack failed, as it should
                </Badge>
              ) : (
                <Badge tone="warn">expected {step.expected}</Badge>
              ))}
            {step.note && <div className="muted">{step.note}</div>}
          </div>
        )}
        {step.status === "pending" && <div className="muted small-text">Sent, waiting for the block…</div>}
        {step.status === "failed" && <div className="error-text small-text">{step.message}</div>}
        {"hash" in step && step.hash && (
          <a className="tx" href={txLink(step.hash)} target="_blank" rel="noreferrer">
            {step.status === "refused" ? "refused transaction" : "transaction"} {short(step.hash)} <Icon name="external" size={13} />
          </a>
        )}
        {step.status === "refused" && !step.hash && <div className="faint small-text">Refused before sending: nothing went on chain.</div>}
      </div>
    </li>
  );
}
