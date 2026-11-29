/**
 * When the relayer's EVM window must be renewed. Pure, so it can be tested
 * without a chain.
 */
import { getAddress, type Address } from "viem";
import type { RelayerConfig } from "./config.ts";

/** The fields of the SDK's EvmWindow this decision reads. */
export interface WindowState {
  found: boolean;
  live: boolean;
  openedHeight: bigint;
  remainingBlocks: bigint;
  remainingTxs: bigint;
  remainingValue: bigint;
  allowedTargets: string[];
}

export type WindowDecision =
  | { kind: "use" }
  | { kind: "renew"; reason: string }
  | { kind: "cooldown"; readyInBlocks: bigint; reason: string };

/**
 * `need` is what the next transaction will take from the window, in uqor
 * (gas limit × fee cap). The window must be scoped to exactly `target` (the
 * factory for the relayer; the bait's own wallet for the Attack Lab bait).
 */
export function decideWindow(w: WindowState, cfg: RelayerConfig, height: bigint, need: bigint, target: Address = cfg.factory): WindowDecision {
  const scoped = w.allowedTargets.length === 1 && getAddress(w.allowedTargets[0] as Address) === getAddress(target);
  if (!w.found || !w.live) return { kind: "renew", reason: "no live window" };
  if (!scoped) return { kind: "renew", reason: `window is not scoped to ${target} alone` };

  const enough = w.remainingTxs >= 1n && w.remainingValue >= need && w.remainingBlocks >= 5n;
  const low =
    w.remainingBlocks < cfg.window.renewBelowBlocks ||
    w.remainingTxs < cfg.window.renewBelowTxs ||
    w.remainingValue < cfg.window.renewBelowUqor;
  if (!low) return { kind: "use" };

  const age = height - w.openedHeight;
  if (age >= cfg.window.cooldownBlocks) return { kind: "renew", reason: "window is running low" };
  if (enough) return { kind: "use" };
  return {
    kind: "cooldown",
    readyInBlocks: cfg.window.cooldownBlocks - age,
    reason: "the current window is used up and the next one may only open after a cooldown",
  };
}
