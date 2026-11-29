/** Reading qorechain-diana from the browser (its public RPC allows any origin). */
import { DIANA, dianaChain } from "@seesign/kit";
import { createPublicClient, http, type Address, type Hex } from "viem";

export const client = createPublicClient({
  chain: dianaChain,
  transport: http(DIANA.endpoints.evmRpc, { timeout: 20_000, retryCount: 3, retryDelay: 800 }),
});

export const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
export const txLink = (hash: string) => `${DIANA.explorer}/tx/${hash}`;
export const addressLink = (a: Address | string) => `${DIANA.explorer}/address/${a}`;

/** Waits for a receipt the relayer reported as "pending". */
export async function settle(hash: Hex): Promise<"success" | "reverted"> {
  const r = await client.waitForTransactionReceipt({ hash, timeout: 120_000, pollingInterval: 1_500 });
  return r.status;
}
