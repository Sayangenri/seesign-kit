/** Small presentational pieces shared by the pages. */
import type { ReactNode } from "react";
import { Icon, type IconName } from "./Icon.tsx";

/** A deterministic gradient avatar from an address (no network, no images). */
export function Avatar({ address, size = 36 }: { address: string; size?: number }) {
  const h = address.toLowerCase().replace(/^0x/, "");
  const n = (i: number) => parseInt(h.slice(i, i + 4) || "0", 16);
  const a = n(0) % 360;
  const b = (a + 90 + (n(4) % 140)) % 360;
  const c = n(8) % 100;
  return (
    <span
      className="avatar"
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        background: `radial-gradient(circle at ${20 + (c % 60)}% ${15 + (n(12) % 50)}%, hsl(${a} 85% 68%), transparent 60%), linear-gradient(135deg, hsl(${a} 70% 52%), hsl(${b} 72% 46%))`,
      }}
    />
  );
}

const TOKEN_STYLE: Record<string, { bg: string; glyph: string }> = {
  QOR: { bg: "linear-gradient(135deg,#2ee6a6,#8b5cf6)", glyph: "Q" },
  fUSD: { bg: "linear-gradient(135deg,#10b981,#065f46)", glyph: "$" },
  fETH: { bg: "linear-gradient(135deg,#818cf8,#3730a3)", glyph: "Ξ" },
  fBTC: { bg: "linear-gradient(135deg,#fbbf24,#c2410c)", glyph: "₿" },
};

export function TokenIcon({ symbol, size = 34 }: { symbol: string; size?: number }) {
  const s = TOKEN_STYLE[symbol] ?? { bg: "linear-gradient(135deg,#64748b,#334155)", glyph: symbol.slice(0, 1) };
  return (
    <span className="token-icon" aria-hidden="true" style={{ width: size, height: size, background: s.bg, fontSize: size * 0.42 }}>
      {s.glyph}
    </span>
  );
}

export function Badge({ tone = "neutral", icon, children }: { tone?: "ok" | "bad" | "warn" | "info" | "pq" | "neutral"; icon?: IconName; children: ReactNode }) {
  return (
    <span className={`badge ${tone}`}>
      {icon && <Icon name={icon} size={13} strokeWidth={2.2} />}
      {children}
    </span>
  );
}

export function Stat({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: "ok" | "bad" | "pq" }) {
  return (
    <div className={`stat ${tone ?? ""}`}>
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
      {hint && <span className="stat-hint">{hint}</span>}
    </div>
  );
}

export function SectionTitle({ eyebrow, title, children }: { eyebrow?: string; title: ReactNode; children?: ReactNode }) {
  return (
    <div className="section-title">
      {eyebrow && <span className="eyebrow">{eyebrow}</span>}
      <h2>{title}</h2>
      {children && <p className="lead">{children}</p>}
    </div>
  );
}

/** A spent / limit bar. */
export function Meter({ value, max, tone = "ok" }: { value: bigint; max: bigint; tone?: "ok" | "warn" }) {
  const pct = max === 0n ? 0 : Number((value * 1000n) / max) / 10;
  return (
    <span className={`meter ${tone}`} role="img" aria-label={`${pct.toFixed(0)} percent used`}>
      <span style={{ width: `${Math.min(100, pct)}%` }} />
    </span>
  );
}

/** A small ring that empties as a countdown runs. */
export function Ring({ left, total, size = 34 }: { left: number; total: number; size?: number }) {
  const r = 15;
  const c = 2 * Math.PI * r;
  const f = total > 0 ? Math.max(0, Math.min(1, left / total)) : 0;
  return (
    <svg className="ring" width={size} height={size} viewBox="0 0 36 36" aria-hidden="true">
      <circle cx="18" cy="18" r={r} className="ring-track" />
      <circle cx="18" cy="18" r={r} className="ring-fill" strokeDasharray={c} strokeDashoffset={c * (1 - f)} />
    </svg>
  );
}

export function Empty({ icon, title, children }: { icon: IconName; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <span className="empty-icon">
        <Icon name={icon} size={22} />
      </span>
      <strong>{title}</strong>
      {children && <p className="muted">{children}</p>}
    </div>
  );
}
