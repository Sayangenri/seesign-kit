/** The SeeSign backend: the relayer and the Attack Lab, at /api (a Vercel function, or a local server in development). */
import type { Address, Hex } from "viem";

export interface RelayResult {
  status: "success" | "reverted" | "pending";
  hash: Hex;
  explorer: string;
  gasUsed: string;
  block: string;
  function: string;
  drill: boolean;
  error?: string;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** The wallet's own error, when the relayer's simulation refused the call. */
    readonly walletError?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      cache: "no-store",
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "OFFLINE", "The SeeSign backend could not be reached. Check your connection and try again.");
  }
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new ApiError(res.status, String(json.error ?? `HTTP_${res.status}`), String(json.message ?? `HTTP ${res.status}`), json.walletError as string | undefined);
  }
  return json as T;
}

export interface Health {
  ok: boolean;
  block: string;
  relayer: { evm: Address; qor: string; balanceQor: number };
  window: { found: boolean; live: boolean; remainingBlocks: string; remainingTxs: string; remainingQor: number };
}

export interface LabState {
  chain: string;
  block: string;
  token: { address: Address; symbol: string; decimals: number };
  amounts: { shown: string; tampered: string };
  attacker: Address;
  demo: {
    owner: Address;
    wallet: Address;
    alice: Address;
    bob: Address;
    nonce: string;
    paused: boolean;
    payees: { address: Address; label: string }[];
    pending: { address: Address; label: string; readyAt: string }[];
    balance: string;
    dailyLimit: string;
    remainingToday: string;
    ready: { drill1: boolean; drill3: boolean; bonus: boolean };
  };
  bait: {
    owner: Address;
    ownerQor: string;
    privateKey: Hex;
    wallet: Address;
    paused: boolean;
    nonce: string;
    walletBalance: string;
    ownerBalance: string;
    window: { live: boolean; remainingBlocks: string; remainingTxs: string; remainingQor: number; allowedTargets: string[] } | null;
  };
}

export interface Drill1 {
  wallet: Address;
  variant: string;
  shown: string;
  sent: string;
  signature: Hex;
  nonce: string;
  expiry: string;
  tamperedCall: Hex;
  honestCall: Hex;
}

export interface Drill2 {
  step: string;
  attempt: string;
  from: Address;
  sentence: string;
  signature: { kind: string; bytes: number };
  notes: string[];
  result: { status: "success" | "reverted" | "pending"; hash: Hex; explorer: string; gasUsed: string; block: string; error?: string };
}

export const api = {
  health: () => call<Health>("GET", "/health"),
  relay: (body: { wallet: Address; data: Hex; drill?: boolean }) => call<RelayResult>("POST", "/relay", body),
  createWallet: (owner: Address) => call<{ wallet: Address; created: boolean; hash?: Hex; explorer?: string }>("POST", "/wallets", { owner }),
  wallets: (owner: Address) => call<{ owner: Address; wallets: Address[] }>("GET", `/wallets/${owner}`),
  lab: {
    state: () => call<LabState>("GET", "/lab/state"),
    drill1: (variant: "amount" | "recipient" | "both") => call<Drill1>("POST", "/lab/drill1", { variant }),
    drill2: (step: "transfer" | "add-payee") => call<Drill2>("POST", "/lab/drill2", { step }),
    drill3: () => call<{ wallet: Address; lookalike: Address; of: Address; sentence: string; signature: Hex; call: Hex }>("POST", "/lab/drill3", {}),
    replay: () => call<{ wallet: Address; original: { hash: Hex; block: string; explorer: string } | null; call: Hex; note: string | null }>("POST", "/lab/replay", {}),
    expired: () => call<{ wallet: Address; sentence: string; expiry: string; block: string; call: Hex }>("POST", "/lab/expired", {}),
    timelock: () =>
      call<{ wallet: Address; payee: Address; label: string; sentence: string; call: Hex; finalizeCall: Hex; timelockSeconds: string }>("POST", "/lab/timelock", {}),
    timelockCancel: (payee: Address) => call<{ sentence: string; result: RelayResult }>("POST", "/lab/timelock/cancel", { payee }),
  },
};

/** A relay that reports the wallet's refusal as a result instead of an error (for drills and for the sign screen). */
export async function relayOutcome(body: { wallet: Address; data: Hex; drill?: boolean }): Promise<
  { kind: "sent"; result: RelayResult } | { kind: "refused"; error: string; message: string } | { kind: "failed"; message: string }
> {
  try {
    return { kind: "sent", result: await api.relay(body) };
  } catch (err) {
    if (err instanceof ApiError && err.walletError) return { kind: "refused", error: err.walletError, message: err.message };
    return { kind: "failed", message: err instanceof Error ? err.message : String(err) };
  }
}
