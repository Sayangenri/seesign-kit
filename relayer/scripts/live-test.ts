/**
 * The relayer, live on qorechain-diana, over HTTP: starts the server in this
 * process, then sends it real requests.
 *
 *   - POST /wallets for the owner's QoreX account (creates their demo wallet, or returns it)
 *   - signed actions on the live-check wallet, signed by its owner (account B) with
 *     its ML-DSA-87 key, prepared with @seesign/kit (sentence checked against the contract)
 *   - refusals: a tampered call is not sent (422), the same call as a drill is put on chain
 *
 *   pnpm --filter @seesign/relayer live-test
 * Writes deployments/relayer-live.json and deployments/relayer-live.md.
 */
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { fetchPqcStatus, isValidRecoveryCode, pqcSign, unifiedAccountFromSeed } from "@qorechain/sdk";
import { DIANA, encodeFinalizeAdd, encodeSignedCall, prepare, txUrl } from "@seesign/kit";
import { bytesToHex, getAddress, hexToBytes, parseEther, type Address, type Hex } from "viem";
import { createApp } from "../src/app.ts";
import { Chain } from "../src/chain.ts";
import { configFromEnv } from "../src/config.ts";
import { accountFromEnv, privateKeyFromEnv } from "../src/keys.ts";
import { Relayer } from "../src/relay.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const WALLET: Address = "0xC958A93fbe841bA1Dbc9927BCB6370E2CF55f571"; // the live-check wallet, owned by account B
const ALICE: Address = "0x7Cee8c9b8d704898F9DFdB74e37692f4C6B86a83";
const CAROL: Address = "0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB";
const OWNER = getAddress(process.env.OWNER_EVM ?? "");

// The wallet owner who signs: account B (its ML-DSA-87 key, from SPIKE_* in .env).
const code = process.env.SPIKE_PQC_RECOVERY_CODE ?? "";
if (!isValidRecoveryCode(code)) throw new Error("SPIKE_PQC_RECOVERY_CODE missing");
const signerB = unifiedAccountFromSeed(hexToBytes(process.env.SPIKE_PRIVATE_KEY as Hex), { recoveryCode: code });
const sign = (message: Uint8Array): Hex => bytesToHex(pqcSign(signerB.pqc.secretKey, message));

// The relayer itself, from RELAYER_* in .env.
const cfg = configFromEnv();
const account = accountFromEnv("RELAYER");
const chain = new Chain(cfg, account, privateKeyFromEnv("RELAYER"));
if (!(await fetchPqcStatus({ rest: cfg.rest, address: account.cosmos })).registered) {
  throw new Error("the relayer's ML-DSA-87 key is not registered: fund it, then run `account register`");
}
const server = serve({ fetch: createApp(new Relayer(chain, cfg), cfg).fetch, port: 8799, hostname: "127.0.0.1" });
const BASE = "http://127.0.0.1:8799";

type Row = { step: string; expect: string; got: string; http: number; tx?: string; pass: boolean };
const rows: Row[] = [];
const call = async (method: "GET" | "POST", path: string, body?: unknown) => {
  const res = await fetch(`${BASE}${path}`, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { http: res.status, json: (await res.json()) as Record<string, unknown> };
};
const record = (step: string, expect: string, r: { http: number; json: Record<string, unknown> }, got: string, pass: boolean) => {
  const tx = (r.json.hash as string | undefined) ?? undefined;
  rows.push({ step, expect, got, http: r.http, tx, pass });
  console.log(`${pass ? "PASS" : "FAIL"}  ${step.padEnd(62)} HTTP ${r.http}  ${got}${tx ? `  ${txUrl(tx)}` : ""}`);
};

try {
  const before = await call("GET", "/health");
  console.log(`relayer ${account.evm}; window before: ${JSON.stringify(before.json.window)}\n`);

  const w = await call("POST", "/wallets", { owner: OWNER });
  record("POST /wallets for the owner's QoreX account", "200", w, `wallet ${w.json.wallet} (created: ${w.json.created})`, w.http === 200 && Boolean(w.json.wallet));

  const client = chain.client;
  const add = await prepare(client, WALLET, { action: "ADD_PAYEE", payee: CAROL, label: "carol" });
  const r1 = await call("POST", "/relay", { wallet: WALLET, data: add.signedCall(sign(add.message)) });
  record("signed ADD_PAYEE @carol, relayed", "success", r1, String(r1.json.status), r1.http === 200 && r1.json.status === "success");

  const pay = await prepare(client, WALLET, { action: "TRANSFER", token: DIANA.tokens.QOR.address, payee: ALICE, amount: parseEther("0.01") });
  const sig = sign(pay.message);
  const tampered = encodeSignedCall({ ...pay.intent, amount: parseEther("0.5") } as typeof pay.intent, pay.env.nonce, pay.env.expiry, sig);
  const r2 = await call("POST", "/relay", { wallet: WALLET, data: tampered });
  record("tampered transfer (0.01 signed, 0.5 sent): refused, nothing sent", "422 BadPqcSignature", r2, `${r2.json.error} ${r2.json.walletError ?? ""}`, r2.http === 422 && r2.json.walletError === "BadPqcSignature" && !r2.json.hash);
  const r3 = await call("POST", "/relay", { wallet: WALLET, data: tampered, drill: true });
  record("the same tampered transfer as a drill: on chain, reverted", "reverted BadPqcSignature", r3, `${r3.json.status} ${r3.json.error ?? ""}`, r3.http === 200 && r3.json.status === "reverted" && r3.json.error === "BadPqcSignature");
  const r4 = await call("POST", "/relay", { wallet: WALLET, data: pay.signedCall(sig) });
  record("the honest transfer with the same signature", "success", r4, String(r4.json.status), r4.http === 200 && r4.json.status === "success");

  const early = encodeFinalizeAdd(CAROL);
  const r5 = await call("POST", "/relay", { wallet: WALLET, data: early });
  record("finalise @carol before the timelock: refused, nothing sent", "422 Timelocked", r5, `${r5.json.error} ${r5.json.walletError ?? ""}`, r5.http === 422 && r5.json.walletError === "Timelocked");
  const r6 = await call("POST", "/relay", { wallet: WALLET, data: early, drill: true });
  record("the same as a drill: on chain, reverted", "reverted Timelocked", r6, `${r6.json.status} ${r6.json.error ?? ""}`, r6.http === 200 && r6.json.status === "reverted" && r6.json.error === "Timelocked");

  const r7 = await call("POST", "/relay", { wallet: CAROL, data: pay.signedCall(sig) });
  record("a wallet the factory did not create", "404", r7, String(r7.json.error), r7.http === 404);

  const after = await call("GET", "/health");
  const used = BigInt((before.json.window as { remainingTxs: string }).remainingTxs) - BigInt((after.json.window as { remainingTxs: string }).remainingTxs);
  console.log(`\nwindow after: ${JSON.stringify(after.json.window)} (transactions used here: ${used}, or a fresh window if it was renewed)`);

  const passed = rows.filter((r) => r.pass).length;
  console.log(`\n${passed}/${rows.length} relayer checks passed`);
  const result = { at: new Date().toISOString(), relayer: { evm: account.evm, qor: account.cosmos }, healthBefore: before.json, healthAfter: after.json, rows, passed: `${passed}/${rows.length}` };
  writeFileSync(join(ROOT, "deployments", "relayer-live.json"), JSON.stringify(result, null, 2) + "\n");
  writeFileSync(
    join(ROOT, "deployments", "relayer-live.md"),
    [
      `Relayer \`${account.evm}\` (\`${account.cosmos}\`), ${result.at}. **${passed}/${rows.length} checks passed.**`,
      "",
      "| Step | Expected | HTTP | Result | Transaction |",
      "|---|---|---|---|---|",
      ...rows.map((r) => `| ${r.pass ? "✅" : "❌"} ${r.step} | ${r.expect} | ${r.http} | ${r.got} | ${r.tx ? `[${r.tx.slice(0, 10)}…](${txUrl(r.tx)})` : "-"} |`),
      "",
    ].join("\n"),
  );
  if (passed !== rows.length) process.exitCode = 1;
} finally {
  server.close();
}
