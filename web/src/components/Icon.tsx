/** A small inline icon set (24 × 24, stroked with currentColor), drawn for SeeSign. */
import type { SVGProps } from "react";

const P: Record<string, string[]> = {
  check: ["M5 12.5l4.2 4.2L19 7"],
  x: ["M6 6l12 12", "M18 6L6 18"],
  arrowRight: ["M5 12h14", "M13 6l6 6-6 6"],
  chevron: ["M9 6l6 6-6 6"],
  external: ["M14 4h6v6", "M20 4l-9 9", "M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"],
  copy: ["M9 9h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1z", "M16 9V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"],
  shield: ["M12 3l8 3v6c0 4.6-3.4 8.3-8 9-4.6-.7-8-4.4-8-9V6l8-3z", "M8.6 12.1l2.4 2.4 4.4-4.6"],
  eye: ["M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z", "M12 9.2a2.8 2.8 0 1 1 0 5.6 2.8 2.8 0 0 1 0-5.6z"],
  key: ["M7.5 12.2a3.6 3.6 0 1 1 0 7.2 3.6 3.6 0 0 1 0-7.2z", "M10.2 13.3L19 4.5", "M15.5 8l2.3 2.3", "M13.2 10.3l1.8 1.8"],
  lock: ["M6 11h12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1z", "M8 11V8a4 4 0 0 1 8 0v3", "M12 15v2"],
  bolt: ["M13 2.5L4.5 14H11l-1 7.5L18.5 10H12l1-7.5z"],
  wallet: ["M5 6h13a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z", "M3 10h17", "M15.5 14.5h2"],
  users: ["M9 4.6a3.4 3.4 0 1 1 0 6.8 3.4 3.4 0 0 1 0-6.8z", "M3 20c.4-3.3 2.8-5.6 6-5.6s5.6 2.3 6 5.6", "M16 4.8a3.4 3.4 0 0 1 0 6.4", "M18.2 14.6c1.6.8 2.6 2.6 2.8 5.4"],
  clock: ["M12 3.5a8.5 8.5 0 1 1 0 17 8.5 8.5 0 0 1 0-17z", "M12 7.5V12l3 2"],
  terminal: ["M4 4.5h16a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-13a1 1 0 0 1 1-1z", "M7 9.5l3 2.5-3 2.5", "M12.5 15h4.5"],
  alert: ["M12 3.5l9.5 16.5h-19L12 3.5z", "M12 10v4", "M12 17v.4"],
  globe: ["M12 3.5a8.5 8.5 0 1 1 0 17 8.5 8.5 0 0 1 0-17z", "M3.5 12h17", "M12 3.5c2.4 2.4 3.6 5.2 3.6 8.5s-1.2 6.1-3.6 8.5c-2.4-2.4-3.6-5.2-3.6-8.5s1.2-6.1 3.6-8.5z"],
  spark: ["M12 3v4", "M12 17v4", "M3 12h4", "M17 12h4", "M6.3 6.3l2.5 2.5", "M15.2 15.2l2.5 2.5", "M6.3 17.7l2.5-2.5", "M15.2 8.8l2.5-2.5"],
  refresh: ["M20 11a8 8 0 1 0-2.4 5.7", "M20 4.5V11h-6.5"],
  send: ["M3.5 11.5L20.5 4l-7.5 17-2.7-6.8-6.8-2.7z", "M10.3 14.2L20.5 4"],
  plus: ["M12 5v14", "M5 12h14"],
  layers: ["M12 3.5l8.5 4.7-8.5 4.7-8.5-4.7 8.5-4.7z", "M3.5 12.6l8.5 4.7 8.5-4.7", "M3.5 16.6l8.5 4.7 8.5-4.7"],
  book: ["M5 4h10.5A2.5 2.5 0 0 1 18 6.5V20H7.5A2.5 2.5 0 0 1 5 17.5V4z", "M5 17.5A2.5 2.5 0 0 1 7.5 15H18"],
  target: ["M12 4a8 8 0 1 1 0 16 8 8 0 0 1 0-16z", "M12 8.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7z", "M12 1.5V5", "M12 19v3.5", "M1.5 12H5", "M19 12h3.5"],
  atom: ["M12 10.6a1.4 1.4 0 1 1 0 2.8 1.4 1.4 0 0 1 0-2.8z", "M12 3c4.6 0 8.3 4 8.3 9S16.6 21 12 21s-8.3-4-8.3-9S7.4 3 12 3z"],
  fingerprint: ["M7 18.5c1-1.6 1.5-3.6 1.5-6.5a3.5 3.5 0 0 1 7 0c0 2.3-.3 4.4-1 6.3", "M4.5 15c.3-1 .5-2 .5-3a7 7 0 0 1 12.7-4", "M19.3 10.5c.1.5.2 1 .2 1.5 0 2.7-.4 5.2-1.3 7.5", "M12 12c0 3.6-.8 6.4-2.4 8.5"],
  play: ["M7 4.5v15l12-7.5-12-7.5z"],
  menu: ["M4 7h16", "M4 12h16", "M4 17h16"],
  dot: ["M12 10.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3z"],
};

export type IconName = keyof typeof P;

export function Icon({ name, size = 18, strokeWidth = 1.8, ...rest }: { name: IconName; size?: number; strokeWidth?: number } & SVGProps<SVGSVGElement>) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...rest}>
      {P[name]!.map((d, i) => (
        <path key={i} d={d} />
      ))}
      {name === "atom" && (
        <>
          <ellipse cx="12" cy="12" rx="9" ry="3.6" transform="rotate(60 12 12)" />
          <ellipse cx="12" cy="12" rx="9" ry="3.6" transform="rotate(-60 12 12)" />
        </>
      )}
    </svg>
  );
}

/** The SeeSign mark: an eye whose pupil is a check. */
export function Logo({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <defs>
        <linearGradient id="seesign-mark" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#2ee6a6" />
          <stop offset="0.5" stopColor="#22d3ee" />
          <stop offset="1" stopColor="#8b5cf6" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="9" fill="url(#seesign-mark)" />
      <path d="M5 16s4-6.5 11-6.5S27 16 27 16s-4 6.5-11 6.5S5 16 5 16z" fill="none" stroke="#06101a" strokeWidth="2.2" strokeLinejoin="round" />
      <path d="M12.6 16.2l2.4 2.4 4.6-4.8" fill="none" stroke="#06101a" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
