/**
 * S7: open and read EVM authorisation windows for spike account B from code.
 *
 *   pnpm window status
 *   pnpm window open --blocks 300 --txs 2 --max-uqor 800000            unscoped (deploys)
 *   pnpm window open --blocks 600 --txs 6 --max-uqor 2000000 --target 0x…   scoped
 *   pnpm window close
 *
 * Opening and closing are native-lane messages signed hybrid (secp256k1 +
 * ML-DSA-87), so a classical key alone can never open a window.
 */
import { closeEvmWindowMsg, fetchEvmWindow, openEvmWindowMsg } from "@qorechain/sdk";
import { REST, accountB, broadcastNative, restJson, saveResult, txLink } from "./lib.js";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

async function status(): Promise<void> {
  const acc = accountB();
  const w = await fetchEvmWindow({ rest: REST, address: acc.cosmos });
  const raw = await restJson(`/qorechain/pqc/v1/evm_window/${acc.cosmos}`);
  console.log(JSON.stringify({ sdk: w, rest: raw }, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2));
}

async function waitForWindow(acc: ReturnType<typeof accountB>, openedAfter: number) {
  for (let i = 0; i < 30; i++) {
    const w = await fetchEvmWindow({ rest: REST, address: acc.cosmos });
    if (w.found && w.live && Number(w.openedHeight ?? 0) >= openedAfter) return w;
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error("window did not show up as live within 60 s");
}

async function open(): Promise<void> {
  const acc = accountB();
  const blocks = BigInt(arg("blocks") ?? "300");
  const maxTxs = BigInt(arg("txs") ?? "2");
  const maxValue = BigInt(arg("max-uqor") ?? "800000");
  const target = arg("target");
  const msg = openEvmWindowMsg({
    sender: acc.cosmos,
    blocks,
    maxTxs,
    maxValue,
    ...(target ? { allowedTargets: [target] } : {}),
  });
  const res = await broadcastNative(acc, "hybrid", [msg]);
  console.log(`opened (${target ? `scoped to ${target}` : "unscoped"}): ${res.hash} at height ${res.height}, gas ${res.gasUsed}`);
  console.log(`  ${txLink(res.hash)}`);
  const w = await waitForWindow(acc, res.height);
  console.log(`  live: ${w.remainingBlocks} blocks, ${w.remainingTxs} txs, ${w.remainingValue} uqor, targets ${JSON.stringify(w.allowedTargets ?? [])}`);
  const name = target ? "s7-window-scoped" : "s7-window-unscoped";
  saveResult(name, { request: { blocks, maxTxs, maxValue, target: target ?? null }, tx: res, window: w });
}

async function close(): Promise<void> {
  const acc = accountB();
  const res = await broadcastNative(acc, "hybrid", [closeEvmWindowMsg(acc.cosmos)]);
  console.log(`closed: ${res.hash}  ${txLink(res.hash)}`);
}

const commands: Record<string, () => Promise<void>> = { status, open, close };
const run = commands[process.argv[2] ?? "status"];
if (!run) {
  console.error("Use: status | open [--blocks N --txs N --max-uqor N --target 0x…] | close");
  process.exit(1);
}
run().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
