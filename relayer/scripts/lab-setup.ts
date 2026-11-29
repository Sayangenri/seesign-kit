/**
 * One-time (idempotent) setup of the Attack Lab on qorechain-diana. Testnet only;
 * keys live only in the gitignored .env and are never printed.
 *
 *   pnpm --filter @seesign/relayer lab-setup
 *
 *  1. DEMO and BAIT accounts: new keys + QRC1 codes into .env if missing.
 *  2. Funds them with test QOR (hybrid-signed bank sends): the demo account and the
 *     bait wallet's bounty from account B, the bait account from the relayer.
 *  3. Registers their ML-DSA-87 keys, with a proof of possession.
 *  4. Creates their SeeSign wallets through the relayer.
 *  5. Bait wallet: a 1 QOR bounty, and the bait's EVM window, scoped to it alone.
 *  6. Demo wallet: payees @alice (the demo account itself) and @bob (the attacker's
 *     address), and a fUSD daily limit of 1,000.
 *  7. Writes deployments/lab.json (public addresses and drill amounts only).
 * The demo wallet still needs fUSD (at least 500) from the faucet for drill 1.
 */
import { appendFileSync, chmodSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { StargateClient } from "@cosmjs/stargate";
import {
  EthNativeSigner,
  MSG_SEND_TYPE_URL,
  buildRegisterPqcKeyMsg,
  fetchPqcStatus,
  generatePqcRecoveryCode,
  pqcSign,
  signProofOfPossession,
  type UnifiedAccount,
} from "@qorechain/sdk";
import { DIANA, encodeFinalizeAdd, evmToQor, formatAmount, isLookalike, prepare, readKeyStatus, seeSignWalletAbi, txUrl, type Draft } from "@seesign/kit";
import { bytesToHex, erc20Abi, getAddress, keccak256, stringToBytes, type Address } from "viem";
import { generatePrivateKey } from "viem/accounts";
import { Chain } from "../src/chain.ts";
import { appFromEnv, baitConfig } from "../src/env.ts";
import { accountFromEnv, hasAccount, privateKeyFromEnv, type AccountName } from "../src/keys.ts";
import { BAIT_GAS } from "../src/lab.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const ENV_FILE = join(ROOT, ".env");
const REST = DIANA.endpoints.rest;
const QOR = 1_000_000n; // uqor
const FUSD = getAddress(DIANA.tokens.fUSD.address);
const AMOUNT = 5_000_000n; // 5 fUSD shown
const TAMPERED = 500_000_000n; // 500 fUSD sent by the hacked screen
const LIMIT = 1_000_000_000n; // 1,000 fUSD a day
const ATTACKER = getAddress(`0x${keccak256(stringToBytes("SeeSign Attack Lab: the attacker")).slice(-40)}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = (s: string) => console.log(s);

// ---------------------------------------------------------------- accounts

function ensureKeys(name: AccountName) {
  if (hasAccount(name)) return;
  appendFileSync(ENV_FILE, `${name}_PRIVATE_KEY=${generatePrivateKey()}\n${name}_PQC_RECOVERY_CODE=${generatePqcRecoveryCode()}\n`);
  chmodSync(ENV_FILE, 0o600);
  const env = readFileSync(ENV_FILE, "utf8");
  process.env[`${name}_PRIVATE_KEY`] = env.match(new RegExp(`^${name}_PRIVATE_KEY=(\\S+)`, "m"))![1];
  process.env[`${name}_PQC_RECOVERY_CODE`] = env.match(new RegExp(`^${name}_PQC_RECOVERY_CODE=(\\S+)`, "m"))![1];
  log(`${name}: new key and recovery code written to .env (not printed)`);
}

async function uqor(qor1: string): Promise<bigint> {
  const res = await fetch(`${REST}/cosmos/bank/v1beta1/balances/${qor1}/by_denom?denom=uqor`);
  if (!res.ok) return 0n;
  return BigInt(((await res.json()) as { balance?: { amount?: string } }).balance?.amount ?? "0");
}

async function sequence(qor1: string) {
  const res = await fetch(`${REST}/cosmos/auth/v1beta1/accounts/${qor1}`);
  if (!res.ok) throw new Error(`${qor1} is not on chain yet (HTTP ${res.status})`);
  const body = (await res.json()) as { account?: Record<string, unknown> };
  const a = (body.account?.base_account ?? body.account ?? {}) as Record<string, string>;
  return { accountNumber: BigInt(a.account_number ?? "0"), sequence: BigInt(a.sequence ?? "0") };
}

async function nativeTx(acc: UnifiedAccount, messages: { typeUrl: string; value: unknown }[], signMode: "hybrid" | "classical"): Promise<string> {
  const { accountNumber, sequence: seq } = await sequence(acc.cosmos);
  const signer = new EthNativeSigner(acc, { signMode, rest: REST });
  const transport = await StargateClient.connect(DIANA.endpoints.rpc);
  try {
    const r = (await signer.signAndBroadcast(transport, {
      chainId: DIANA.chainId,
      accountNumber,
      sequence: seq,
      fee: { amount: [{ denom: "uqor", amount: "100000" }], gas: "800000" },
      messages: messages as never,
    })) as unknown as { transactionHash: string; code: number; rawLog?: string };
    if (r.code !== 0) throw new Error(`native transaction failed (code ${r.code}): ${r.rawLog ?? ""}`);
    return r.transactionHash;
  } finally {
    transport.disconnect();
  }
}

/** Tops `toQor` up to `target` uqor from `from` (a hybrid-signed bank send). */
async function topUp(from: UnifiedAccount, toQor: string, target: bigint, what: string) {
  const have = await uqor(toQor);
  if (have >= target) return log(`${what}: ${Number(have) / 1e6} QOR, enough`);
  const amount = target - have;
  const hash = await nativeTx(from, [{ typeUrl: MSG_SEND_TYPE_URL, value: { fromAddress: from.cosmos, toAddress: toQor, amount: [{ denom: "uqor", amount: amount.toString() }] } }], "hybrid");
  for (let i = 0; i < 30 && (await uqor(toQor)) < target; i++) await sleep(2_000);
  log(`${what}: sent ${Number(amount) / 1e6} QOR from ${from.cosmos}: ${txUrl(hash)}`);
}

async function register(acc: UnifiedAccount, name: string) {
  if ((await fetchPqcStatus({ rest: REST, address: acc.cosmos })).registered) return log(`${name}: ML-DSA-87 key already registered`);
  const proofOfPossession = signProofOfPossession({ chainId: DIANA.chainId, account: acc.cosmos, keypair: acc.pqc });
  const hash = await nativeTx(acc, [buildRegisterPqcKeyMsg(acc.cosmos, { pqcKeypair: acc.pqc, proofOfPossession })], "classical");
  log(`${name}: ML-DSA-87 key registered with a proof of possession: ${txUrl(hash)}`);
}

// ---------------------------------------------------------------- main

for (const name of ["DEMO", "BAIT"] as const) ensureKeys(name);
const funder = accountFromEnv("SPIKE" as AccountName); // account B, testnet only
const demo = accountFromEnv("DEMO");
const bait = accountFromEnv("BAIT");
const { relayer, chain, cfg } = appFromEnv(process.env, { lab: null });
log(`demo  ${demo.evm} (${demo.cosmos})`);
log(`bait  ${bait.evm} (${bait.cosmos})`);
log(`attacker ${ATTACKER}`);
if (isLookalike(demo.evm, ATTACKER)) throw new Error("the attacker address looks like the demo account; pick another seed");

await topUp(funder, demo.cosmos, 500_000n, "demo account");
await topUp(accountFromEnv("RELAYER"), bait.cosmos, 3n * QOR, "bait account"); // from the relayer: account B keeps enough to redeploy
await register(demo, "demo");
await register(bait, "bait");
for (const [acc, name] of [[demo, "demo"], [bait, "bait"]] as const) {
  for (let i = 0; i < 30 && !(await readKeyStatus(chain.client, getAddress(acc.evm))).ready; i++) await sleep(2_000);
  if (!(await readKeyStatus(chain.client, getAddress(acc.evm))).ready) throw new Error(`${name}'s key is not ready on chain yet; run again shortly`);
}

const demoWallet = (await relayer.createWallet({ owner: demo.evm })).wallet;
const baitWallet = (await relayer.createWallet({ owner: bait.evm })).wallet;
log(`demo wallet ${demoWallet}`);
log(`bait wallet ${baitWallet}`);

// The bait wallet's bounty, and the bait's own window.
await topUp(funder, evmToQor(baitWallet), QOR, "bait wallet bounty");
const baitChain = new Chain(baitConfig(cfg), bait, privateKeyFromEnv("BAIT"), { windowTarget: baitWallet });
await baitChain.ensureWindow(await baitChain.windowCost(BAIT_GAS));
const bw = await baitChain.window();
log(`bait window: live ${bw.live}, ${bw.remainingBlocks} blocks, ${bw.remainingTxs} txs, ${Number(bw.remainingValue) / 1e6} QOR, scoped to ${bw.allowedTargets.join(", ")}`);

// The demo wallet: payees and the fUSD limit, signed by the demo key and relayed.
const read = <T>(fn: string, args: unknown[] = []) =>
  chain.client.readContract({ address: demoWallet, abi: seeSignWalletAbi, functionName: fn, args } as never) as Promise<T>;
const signed = async (draft: Draft, what: string) => {
  const p = await prepare(chain.client, demoWallet, draft);
  const r = await relayer.relay({ wallet: demoWallet, data: p.signedCall(bytesToHex(pqcSign(demo.pqc.secretKey, p.message))) });
  if (r.status !== "success") throw new Error(`${what}: ${r.status} ${r.error ?? ""} ${r.explorer}`);
  log(`${what}: ${r.explorer}`);
};
const wanted: [Address, string][] = [
  [getAddress(demo.evm), "alice"],
  [ATTACKER, "bob"],
];
for (const [address, label] of wanted) {
  const [onBook, pendingAt] = await Promise.all([read<string>("labelOf", [address]), read<bigint>("readyAt", [address])]);
  if (!onBook && pendingAt === 0n) await signed({ action: "ADD_PAYEE", payee: address, label }, `ADD_PAYEE @${label}`);
}
for (const [address, label] of wanted) {
  if (await read<string>("labelOf", [address])) continue;
  const at = await read<bigint>("readyAt", [address]);
  for (;;) {
    const now = (await chain.client.getBlock()).timestamp;
    if (now >= at) break;
    log(`@${label}: timelock ends in ${at - now} s`);
    await sleep(Number(at - now + 3n) * 1_000 > 30_000 ? 30_000 : Number(at - now + 3n) * 1_000);
  }
  const r = await relayer.relay({ wallet: demoWallet, data: encodeFinalizeAdd(address) });
  if (r.status !== "success") throw new Error(`finalize @${label}: ${r.status} ${r.error ?? ""}`);
  log(`finalize @${label}: ${r.explorer}`);
}
if ((await read<bigint>("dailyLimit", [FUSD])) < LIMIT) await signed({ action: "SET_LIMIT", token: FUSD, limit: LIMIT }, "SET_LIMIT 1,000 fUSD per day");

const lab = {
  network: DIANA.chainId,
  createdAt: new Date().toISOString(),
  demo: { owner: getAddress(demo.evm), wallet: demoWallet, alice: getAddress(demo.evm), bob: ATTACKER },
  bait: { owner: getAddress(bait.evm), wallet: baitWallet },
  attacker: ATTACKER,
  token: FUSD,
  amount: AMOUNT.toString(),
  tampered: TAMPERED.toString(),
};
writeFileSync(join(ROOT, "deployments", "lab.json"), JSON.stringify(lab, null, 2) + "\n");
log("wrote deployments/lab.json");

const fusd = await chain.client.readContract({ address: FUSD, abi: erc20Abi, functionName: "balanceOf", args: [demoWallet] });
log(`demo wallet fUSD: ${formatAmount(fusd, 6)}${fusd < TAMPERED ? `  <- drill 1 needs at least 500.00: send fUSD to ${demoWallet} (${evmToQor(demoWallet)})` : ""}`);
