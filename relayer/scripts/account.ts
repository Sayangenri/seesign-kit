/**
 * The relayer's (or the bait's) testnet account.
 *
 *   pnpm --filter @seesign/relayer account init      [--as DEMO|BAIT]   new key + QRC1 code into ../.env (never printed)
 *   pnpm --filter @seesign/relayer account status    [--as DEMO|BAIT]   addresses, balance, key, window
 *   pnpm --filter @seesign/relayer account register  [--as DEMO|BAIT]   register the ML-DSA-87 key with a proof of possession
 */
import { appendFileSync, chmodSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { StargateClient } from "@cosmjs/stargate";
import {
  EthNativeSigner,
  buildRegisterPqcKeyMsg,
  fetchEvmWindow,
  fetchPqcStatus,
  generatePqcRecoveryCode,
  signProofOfPossession,
} from "@qorechain/sdk";
import { DIANA } from "@seesign/kit";
import { generatePrivateKey } from "viem/accounts";
import { ACCOUNT_NAMES, accountFromEnv, hasAccount, type AccountName } from "../src/keys.ts";

const ENV = join(dirname(fileURLToPath(import.meta.url)), "..", "..", ".env");
const i = process.argv.indexOf("--as");
const name = (i > 0 ? process.argv[i + 1] : "RELAYER") as AccountName;
if (!ACCOUNT_NAMES.includes(name)) throw new Error(`--as must be one of ${ACCOUNT_NAMES.join(", ")}`);

async function init() {
  const env = readFileSync(ENV, "utf8");
  if (new RegExp(`^${name}_PRIVATE_KEY=\\S+`, "m").test(env)) {
    console.log(`${name}_PRIVATE_KEY is already set; keeping it.`);
  } else {
    appendFileSync(ENV, `${name}_PRIVATE_KEY=${generatePrivateKey()}\n${name}_PQC_RECOVERY_CODE=${generatePqcRecoveryCode()}\n`);
    chmodSync(ENV, 0o600);
    console.log(`${name}_PRIVATE_KEY and ${name}_PQC_RECOVERY_CODE written to .env (not printed).`);
    process.env[`${name}_PRIVATE_KEY`] = readFileSync(ENV, "utf8").match(new RegExp(`^${name}_PRIVATE_KEY=(\\S+)`, "m"))![1];
    process.env[`${name}_PQC_RECOVERY_CODE`] = readFileSync(ENV, "utf8").match(new RegExp(`^${name}_PQC_RECOVERY_CODE=(\\S+)`, "m"))![1];
  }
  await status();
}

async function status() {
  if (!hasAccount(name)) throw new Error(`no ${name} account in .env: run init`);
  const acc = accountFromEnv(name);
  const res = await fetch(`${DIANA.endpoints.rest}/cosmos/bank/v1beta1/balances/${acc.cosmos}/by_denom?denom=uqor`);
  const bal = res.ok ? BigInt(((await res.json()) as { balance?: { amount?: string } }).balance?.amount ?? "0") : 0n;
  const pqc = await fetchPqcStatus({ rest: DIANA.endpoints.rest, address: acc.cosmos });
  const w = await fetchEvmWindow({ rest: DIANA.endpoints.rest, address: acc.cosmos });
  console.log(`${name.toLowerCase()} ${acc.evm}`);
  console.log(`${" ".repeat(name.length)} ${acc.cosmos}`);
  console.log(`balance  ${Number(bal) / 1e6} QOR`);
  console.log(`PQC key  ${pqc.registered ? "registered" : "not registered"}`);
  console.log(`window   ${w.found ? `${w.live ? "live" : "not usable"}, ${w.remainingBlocks} blocks, ${w.remainingTxs} txs left` : "none"}`);
}

async function register() {
  const acc = accountFromEnv(name);
  if ((await fetchPqcStatus({ rest: DIANA.endpoints.rest, address: acc.cosmos })).registered) {
    console.log("already registered");
    return;
  }
  const res = await fetch(`${DIANA.endpoints.rest}/cosmos/auth/v1beta1/accounts/${acc.cosmos}`);
  if (!res.ok) throw new Error(`${acc.cosmos} is not on chain yet: fund it first (HTTP ${res.status})`);
  const body = (await res.json()) as { account?: Record<string, unknown> };
  const a = (body.account?.base_account ?? body.account ?? {}) as Record<string, string>;
  const proofOfPossession = signProofOfPossession({ chainId: DIANA.chainId, account: acc.cosmos, keypair: acc.pqc });
  const msg = buildRegisterPqcKeyMsg(acc.cosmos, { pqcKeypair: acc.pqc, proofOfPossession });
  const signer = new EthNativeSigner(acc, { signMode: "classical", rest: DIANA.endpoints.rest });
  const transport = await StargateClient.connect(DIANA.endpoints.rpc);
  try {
    const r = (await signer.signAndBroadcast(transport, {
      chainId: DIANA.chainId,
      accountNumber: BigInt(a.account_number ?? "0"),
      sequence: BigInt(a.sequence ?? "0"),
      fee: { amount: [{ denom: "uqor", amount: "100000" }], gas: "800000" },
      messages: [msg],
    })) as unknown as { transactionHash: string; code: number; rawLog?: string };
    if (r.code !== 0) throw new Error(`registration failed (code ${r.code}): ${r.rawLog ?? ""}`);
    console.log(`registered with proof of possession: ${r.transactionHash}`);
  } finally {
    transport.disconnect();
  }
}

const commands: Record<string, () => Promise<void>> = { init, status, register };
const run = commands[process.argv[2] ?? "status"];
if (!run) throw new Error("use: init | status | register [--as DEMO|BAIT]");
await run();
