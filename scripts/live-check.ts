/**
 * Layer C: the full happy path and every drill, live on qorechain-diana, with
 * real ML-DSA-87 signatures (account B's key, through @qorechain/sdk) checked by
 * the real pqcVerify / pqcKeyStatus precompiles. Every step is a real
 * transaction with a hash, including the ones that must revert.
 *
 * Before each signed action the contract's own sentence (preview*) is compared
 * with the TypeScript renderer's (@seesign/kit), byte for byte.
 *
 *   forge build --root contracts && pnpm --filter @seesign/scripts live-check
 *
 * Writes deployments/live-check.json and deployments/live-check.md.
 */
import { join } from "node:path";
import { render, type Intent } from "@seesign/kit";
import { qorToEvm } from "@qorechain/sdk";
import { bytesToHex, getAddress, parseEther, stringToBytes, type Abi, type Address, type Hex } from "viem";
import {
  ROOT,
  accountB,
  artifact,
  encode,
  estimate,
  openWindow,
  publicClient,
  readJson,
  retry,
  send,
  signSentence,
  simulate,
  sleep,
  txLink,
  walletClientFor,
  writeJson,
} from "./lib/chain.ts";

type Row = {
  step: string;
  expect: string;
  observed: string;
  status: string;
  tx?: Hex;
  gasUsed?: string;
  pass: boolean;
  note?: string;
};

const dep = readJson<{ contracts: { SeeSignFactory: { address: Address }; MyEscrow: { address: Address } } }>(
  join(ROOT, "deployments", "diana.json"),
);
const FACTORY = dep.contracts.SeeSignFactory.address;
const ESCROW = dep.contracts.MyEscrow.address;
const W = artifact("SeeSignWallet");
const F = artifact("SeeSignFactory");
const E = artifact("MyEscrow", "MyEscrow.sol");
const ABIS: Abi[] = [W.abi, F.abi, E.abi];

const acc = accountB();
const ME = acc.evm as Address;
const ecdsa = walletClientFor();
// Payees: the owner's own two QoreX accounts, so test transfers come back to them.
const ALICE = getAddress(qorToEvm(process.env.ACCOUNT1_QOR ?? ""));
const BOB = getAddress(process.env.OWNER_EVM ?? "");
const ALICE_LOOKALIKE = getAddress(`0x${ALICE.slice(2, 6)}${"5ee5".repeat(8)}${ALICE.slice(-4)}`);
const ATTACKER = getAddress("0x000000000000000000000000000000000000bad1");

const rows: Row[] = [];
let liveSentences = 0;
let liveSentencesMatched = 0;

// ---- helpers ----------------------------------------------------------------------------

const read = <T>(address: Address, abi: Abi, functionName: string, args: unknown[] = []) =>
  retry(() => publicClient.readContract({ address, abi, functionName, args }) as Promise<T>);

const balance = (address: Address) => retry(() => publicClient.getBalance({ address }));

async function block() {
  return retry(() => publicClient.getBlockNumber());
}

/** Compares the contract's sentence with the TypeScript renderer's. */
function crossCheck(onChain: Hex, wallet: Address, nonce: bigint, expiry: bigint, intent: Intent) {
  const ts = bytesToHex(stringToBytes(render({ evmChainId: 9800, wallet, nonce, expiry }, intent)));
  ++liveSentences;
  if (ts === onChain) ++liveSentencesMatched;
  else console.log(`  MISMATCH contract vs TypeScript sentence:\n  ${onChain}\n  ${ts}`);
}

/** One step: simulate, then send for real, then compare with the expectation. */
async function step(name: string, expect: "success" | string, to: Address, data: Hex, opts: { value?: bigint; gas?: bigint; note?: string } = {}) {
  const simulated = await simulate(ME, to, data, ABIS, opts.value);
  let gas = opts.gas;
  if (!gas) gas = simulated === null ? await estimate(ME, to, data, opts.value) : 900_000n;
  const sent = await send({ to, data, value: opts.value, gas });
  const observed = sent.status === "success" ? "success" : (simulated ?? "reverted");
  const pass = expect === "success" ? sent.status === "success" : sent.status === "reverted" && simulated === expect;
  rows.push({ step: name, expect, observed, status: sent.status, tx: sent.hash, gasUsed: sent.gasUsed.toString(), pass, note: opts.note });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name.padEnd(58)} expect ${expect.padEnd(20)} got ${observed.padEnd(20)} ${txLink(sent.hash)}`);
  return sent;
}

const relay = (wallet: Address, inner: Hex) => encode({ abi: F.abi, functionName: "relay", args: [wallet, inner] });

// ---- run ----------------------------------------------------------------------------------

console.log(`owner and submitter: account B ${ME}\nfactory ${FACTORY}\nescrow  ${ESCROW}\nalice   ${ALICE}\nbob     ${BOB}\n`);
const startedAt = new Date().toISOString();

// A. Setup: a window scoped to the factory and escrow, then a wallet for B.
const w1 = await openWindow(acc, { blocks: 600, txs: 3, maxUqor: 1_600_000n, targets: [FACTORY, ESCROW] });
console.log(`window scoped to [factory, escrow]: ${w1.hash}`);
const earlier = await read<Address[]>(FACTORY, F.abi, "walletsOf", [ME]);
await step("create a wallet (factory, scoped window)", "success", FACTORY, encode({ abi: F.abi, functionName: "createWallet", args: [ME] }), {
  note: "internal CREATE under a window scoped to the factory",
});
const wallets = await read<Address[]>(FACTORY, F.abi, "walletsOf", [ME]);
const WALLET = getAddress(wallets[wallets.length - 1]!);
console.log(`wallet ${WALLET}`);

const w2 = await openWindow(acc, { blocks: 3000, txs: 40, maxUqor: 7_500_000n, targets: [FACTORY, WALLET, ESCROW] });
console.log(`window scoped to [factory, wallet, escrow]: ${w2.hash}\n`);

const QOR = { address: "0x0000000000000000000000000000000000000000", symbol: "QOR", decimals: 18 };
const NATIVE: Address = "0x0000000000000000000000000000000000000000";

/** A signed action on `wallet`: read its sentence from the contract, check it against
 * the TypeScript renderer, sign it with ML-DSA-87, submit it through the factory. */
async function signedOn(
  wallet: Address,
  name: string,
  expect: string,
  preview: { fn: string; args: unknown[] },
  call: { fn: string; args: (nonce: bigint, expiry: bigint, sig: Hex) => unknown[] },
  intent: Intent | null,
  opts: { expiry?: bigint; note?: string } = {},
) {
  const nonce = await read<bigint>(wallet, W.abi, "nonce");
  const expiry = opts.expiry ?? (await block()) + 300n;
  const sentence = await read<Hex>(wallet, W.abi, preview.fn, [...preview.args, nonce, expiry]);
  if (intent) crossCheck(sentence, wallet, nonce, expiry, intent);
  const inner = encode({ abi: W.abi, functionName: call.fn, args: call.args(nonce, expiry, signSentence(acc, sentence)) });
  return step(name, expect, FACTORY, relay(wallet, inner), { note: opts.note });
}

const signed = (...a: Parameters<typeof signedOn> extends [Address, ...infer R] ? R : never) => signedOn(WALLET, ...a);

// UPGRADE: what an earlier run left in its wallet moves into the new one, signed and relayed.
let upgraded = false;
for (const old of earlier) {
  const left = await balance(old);
  if (left === 0n) continue;
  const before = await balance(WALLET);
  await signedOn(getAddress(old), "UPGRADE: move an earlier wallet's funds into the new one (signed, relayed)", "success",
    { fn: "previewUpgrade", args: [WALLET] },
    { fn: "upgrade", args: (n, e, s) => [WALLET, n, e, s] },
    { action: "UPGRADE", newWallet: WALLET },
    { note: `from ${getAddress(old)}` });
  const got = (await balance(WALLET)) - before;
  rows.push({ step: "the new wallet received everything the earlier one held", expect: left.toString(), observed: got.toString(), status: "check", pass: got === left });
  upgraded = true;
}
const FUNDING = parseEther("1.2");
const have = await balance(WALLET);
if (have < FUNDING) {
  await step(`fund the wallet with ${Number(FUNDING - have) / 1e18} QOR`, "success", WALLET, "0x", { value: FUNDING - have, gas: 100_000n });
}

// B. Rules, signed with ML-DSA-87 and relayed through the factory.
const ONE = parseEther("1");
await signed("SET_LIMIT 1 QOR per day (signed, relayed)", "success",
  { fn: "previewSetLimit", args: [NATIVE, ONE] },
  { fn: "setLimit", args: (n, e, s) => [NATIVE, ONE, n, e, s] },
  { action: "SET_LIMIT", token: QOR, limit: ONE });
await signed("ADD_PAYEE @alice (signed, relayed)", "success",
  { fn: "previewAddPayee", args: [ALICE, "alice"] },
  { fn: "addPayee", args: (n, e, s) => [ALICE, "alice", n, e, s] },
  { action: "ADD_PAYEE", payee: { address: ALICE, label: "alice" } });
await signed("ADD_PAYEE @bob (signed, relayed)", "success",
  { fn: "previewAddPayee", args: [BOB, "bob"] },
  { fn: "addPayee", args: (n, e, s) => [BOB, "bob", n, e, s] },
  { action: "ADD_PAYEE", payee: { address: BOB, label: "bob" } });

// C. Drills that run while the timelock runs.
await step("bonus: finalise @alice before the timelock", "Timelocked", FACTORY,
  relay(WALLET, encode({ abi: W.abi, functionName: "finalizeAdd", args: [ALICE] })));
{
  const n = await read<bigint>(WALLET, W.abi, "nonce");
  const e = (await block()) + 300n;
  const inner = encode({ abi: W.abi, functionName: "transfer", args: [NATIVE, ALICE, parseEther("0.05"), n, e, `0x${"00".repeat(4627)}`] });
  await step("bonus: pay @alice while still pending", "PayeeNotAllowed", FACTORY, relay(WALLET, inner));
}
await signed("drill 3: add a lookalike of @alice (validly signed)", "Lookalike",
  { fn: "previewAddPayee", args: [ALICE_LOOKALIKE, "alice2"] },
  { fn: "addPayee", args: (n, e, s) => [ALICE_LOOKALIKE, "alice2", n, e, s] },
  { action: "ADD_PAYEE", payee: { address: ALICE_LOOKALIKE, label: "alice2" } },
  { note: `same first 4 and last 4 hex digits as @alice: ${ALICE_LOOKALIKE}` });
{
  // Drill 2: the owner's classical key, without the ML-DSA-87 key.
  const n = await read<bigint>(WALLET, W.abi, "nonce");
  const e = (await block()) + 300n;
  const sentence = await read<Hex>(WALLET, W.abi, "previewAddPayee", [ATTACKER, "mallory", n, e]);
  const ecdsaSig = await ecdsa.signMessage({ message: { raw: sentence } });
  await step("drill 2: classical key adds an attacker payee (ECDSA signature)", "BadPqcSignature", WALLET,
    encode({ abi: W.abi, functionName: "addPayee", args: [ATTACKER, "mallory", n, e, ecdsaSig] }),
    { note: "sent by the owner's own secp256k1 address" });
  await step("drill 2: classical key raises the limit to 100 QOR", "LimitRaiseNeedsPq", WALLET,
    encode({ abi: W.abi, functionName: "setLimitClassical", args: [NATIVE, parseEther("100")] }));
  await step("drill 2: raise the limit with a forged 4,627-byte signature", "BadPqcSignature", WALLET,
    encode({ abi: W.abi, functionName: "setLimit", args: [NATIVE, parseEther("100"), n, e, `0x${"ab".repeat(4627)}`] }));
}
await signed("bonus: an expired intent (expiry one block ago)", "Expired",
  { fn: "previewAddPayee", args: ["0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB", "carol"] },
  { fn: "addPayee", args: (n, e, s) => ["0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB", "carol", n, e, s] },
  null, { expiry: (await block()) - 1n });

// Wait for the timelock (5 minutes on the demo deployment).
const ready = await read<bigint>(WALLET, W.abi, "readyAt", [BOB]);
for (;;) {
  let now: bigint;
  try {
    now = (await publicClient.getBlock()).timestamp;
  } catch {
    await sleep(5_000); // a slow answer while waiting: ask again
    continue;
  }
  if (now >= ready) break;
  console.log(`  timelock: ${ready - now} s left`);
  await sleep(Math.min(30, Number(ready - now) + 3) * 1000);
}

// D. After the timelock.
await step("finalise @alice after the timelock (relayed)", "success", FACTORY,
  relay(WALLET, encode({ abi: W.abi, functionName: "finalizeAdd", args: [ALICE] })));
await step("finalise @bob after the timelock (relayed)", "success", FACTORY,
  relay(WALLET, encode({ abi: W.abi, functionName: "finalizeAdd", args: [BOB] })));

const AMOUNT = parseEther("0.05");
const aliceBefore = await balance(ALICE);
let transferCall: Hex = "0x";
{
  const n = await read<bigint>(WALLET, W.abi, "nonce");
  const e = (await block()) + 300n;
  const sentence = await read<Hex>(WALLET, W.abi, "previewTransfer", [NATIVE, ALICE, AMOUNT, n, e]);
  crossCheck(sentence, WALLET, n, e, { action: "TRANSFER", token: QOR, payee: { address: ALICE, label: "alice" }, amount: AMOUNT });
  transferCall = relay(WALLET, encode({ abi: W.abi, functionName: "transfer", args: [NATIVE, ALICE, AMOUNT, n, e, signSentence(acc, sentence)] }));
  await step("TRANSFER 0.05 QOR to @alice (signed, relayed)", "success", FACTORY, transferCall);
}
const aliceGot = (await balance(ALICE)) - aliceBefore;
rows.push({ step: "@alice received exactly 0.05 QOR", expect: AMOUNT.toString(), observed: aliceGot.toString(), status: "check", pass: aliceGot === AMOUNT });

{
  // Drill 1: the screen showed 0.05 QOR to @alice; a compromised frontend submits 0.5 QOR to @bob.
  const n = await read<bigint>(WALLET, W.abi, "nonce");
  const e = (await block()) + 300n;
  const shown = await read<Hex>(WALLET, W.abi, "previewTransfer", [NATIVE, ALICE, AMOUNT, n, e]);
  const sig = signSentence(acc, shown);
  await step("drill 1: hacked screen submits 0.5 QOR to @bob with that signature", "BadPqcSignature", FACTORY,
    relay(WALLET, encode({ abi: W.abi, functionName: "transfer", args: [NATIVE, BOB, parseEther("0.5"), n, e, sig] })),
    { note: "the user signed TRANSFER 0.05 QOR to @alice" });
  await step("drill 1: the same signature on the honest call goes through", "success", FACTORY,
    relay(WALLET, encode({ abi: W.abi, functionName: "transfer", args: [NATIVE, ALICE, AMOUNT, n, e, sig] })));
}
await step("bonus: replay the first transfer", "BadNonce", FACTORY, transferCall);
{
  const n = await read<bigint>(WALLET, W.abi, "nonce");
  const e = (await block()) + 300n;
  const sentence = await read<Hex>(WALLET, W.abi, "previewTransfer", [NATIVE, ALICE, AMOUNT, n, e]);
  const ecdsaSig = await ecdsa.signMessage({ message: { raw: sentence } });
  await step("drill 2: classical key moves funds (ECDSA signature)", "BadPqcSignature", WALLET,
    encode({ abi: W.abi, functionName: "transfer", args: [NATIVE, ALICE, AMOUNT, n, e, ecdsaSig] }),
    { note: "sent by the owner's own secp256k1 address" });
}
{
  const before = await balance(WALLET);
  await step("drill 2: classical key removes @bob (a safety action)", "success", WALLET,
    encode({ abi: W.abi, functionName: "removePayee", args: [BOB] }));
  const after = await balance(WALLET);
  rows.push({ step: "drill 2: that classical call moved no funds", expect: before.toString(), observed: after.toString(), status: "check", pass: after === before });
}

{
  // The MyEscrow example: one ClearSign check protects the release.
  const e = (await block()) + 300n;
  const sentence = await read<Hex>(ESCROW, E.abi, "releaseSentence", [e]);
  await step("MyEscrow: release with the buyer's ML-DSA-87 signature", "success", ESCROW,
    encode({ abi: E.abi, functionName: "release", args: [e, signSentence(acc, sentence)] }));
}

if (!upgraded) {
  // No earlier wallet to migrate from: show UPGRADE by moving to a second wallet.
  await step("create a second wallet for the same owner", "success", FACTORY, encode({ abi: F.abi, functionName: "createWallet", args: [ME] }));
  const list = await read<Address[]>(FACTORY, F.abi, "walletsOf", [ME]);
  const NEXT = getAddress(list[list.length - 1]!);
  const left = await balance(WALLET);
  await signed("UPGRADE: move all funds to the second wallet (signed, relayed)", "success",
    { fn: "previewUpgrade", args: [NEXT] },
    { fn: "upgrade", args: (n, e, s) => [NEXT, n, e, s] },
    { action: "UPGRADE", newWallet: NEXT });
  const moved = await balance(NEXT);
  rows.push({ step: "the second wallet holds what the first held", expect: left.toString(), observed: moved.toString(), status: "check", pass: moved === left, note: NEXT });
}

// ---- summary ----------------------------------------------------------------------------------

const passed = rows.filter((r) => r.pass).length;
const allPass = passed === rows.length && liveSentencesMatched === liveSentences;
console.log(`\n${passed}/${rows.length} steps passed; ${liveSentencesMatched}/${liveSentences} on-chain sentences matched the TypeScript renderer`);

const result = {
  network: "qorechain-diana",
  startedAt,
  finishedAt: new Date().toISOString(),
  owner: { evm: ME, qor: acc.cosmos, note: "account B: owner and submitter, signing with its own registered ML-DSA-87 key" },
  contracts: { factory: FACTORY, escrow: ESCROW, wallet: WALLET },
  windows: { factoryAndEscrow: w1.hash, factoryWalletEscrow: w2.hash },
  sentencesMatchedTypeScript: `${liveSentencesMatched}/${liveSentences}`,
  passed: `${passed}/${rows.length}`,
  allPass,
  rows,
};
writeJson(join(ROOT, "deployments", "live-check.json"), result);

const md = [
  `Run ${startedAt} to ${result.finishedAt} (UTC) on qorechain-diana. Owner and submitter: account B \`${ME}\`, signing with its registered ML-DSA-87 key. Wallet \`${WALLET}\`.`,
  "",
  `**${passed}/${rows.length} steps passed. ${liveSentencesMatched}/${liveSentences} sentences the contract wrote on chain matched the TypeScript renderer byte for byte.**`,
  "",
  "| Step | Expected | Observed | Transaction |",
  "|---|---|---|---|",
  ...rows.map((r) => `| ${r.pass ? "✅" : "❌"} ${r.step}${r.note ? ` (${r.note})` : ""} | ${r.expect} | ${r.observed} | ${r.tx ? `[${r.tx.slice(0, 10)}…](${txLink(r.tx)})` : "-"} |`),
  "",
].join("\n");
const { writeFileSync } = await import("node:fs");
writeFileSync(join(ROOT, "deployments", "live-check.md"), md);
console.log("wrote deployments/live-check.json and deployments/live-check.md");
if (!allPass) process.exitCode = 1;
