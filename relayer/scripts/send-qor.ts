/**
 * Sends testnet QOR with a hybrid-signed bank send (secp256k1 + ML-DSA-87).
 *
 * The SeeSign CLI has no deposit command, so the TESTERS.md dry run used this
 * script to fund its fresh account and to deposit into the new wallet.
 *
 *   pnpm --filter @seesign/relayer send-qor --from SPIKE --to qor1… --amount 1
 *   pnpm --filter @seesign/relayer send-qor --key-file ~/.config/seesign/key.json --to 0x… --amount 0.5
 *
 * Keys come only from the environment (`<NAME>_PRIVATE_KEY` and
 * `<NAME>_PQC_RECOVERY_CODE`, read from the gitignored .env) or from a SeeSign
 * CLI key file. They are never printed. Testnet only: qorechain-diana.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { parseArgs } from "node:util";
import { StargateClient } from "@cosmjs/stargate";
import { EthNativeSigner, MSG_SEND_TYPE_URL, fetchPqcStatus, isValidRecoveryCode, unifiedAccountFromSeed, type UnifiedAccount } from "@qorechain/sdk";
import { DIANA, evmToQor, txUrl } from "@seesign/kit";
import { hexToBytes, isAddress, parseUnits, type Hex } from "viem";
import { accountFromEnv, type AccountName } from "../src/keys.ts";

const REST = DIANA.endpoints.rest;
const FEE_UQOR = 100_000n;

const { values } = parseArgs({
  options: { from: { type: "string" }, "key-file": { type: "string" }, to: { type: "string" }, amount: { type: "string" } },
});

function sender(): UnifiedAccount {
  if (values.from && values["key-file"]) throw new Error("use --from or --key-file, not both");
  if (values.from) {
    if (!/^[A-Z][A-Z0-9_]*$/.test(values.from)) throw new Error("--from is an account name from .env, like SPIKE or RELAYER");
    return accountFromEnv(values.from as AccountName);
  }
  if (values["key-file"]) {
    const path = values["key-file"].replace(/^~(?=\/)/, homedir());
    const j = JSON.parse(readFileSync(path, "utf8")) as { privateKey?: string; recoveryCode?: string };
    if (!j.privateKey || !/^0x[0-9a-fA-F]{64}$/.test(j.privateKey)) throw new Error(`${path} has no valid privateKey`);
    if (!j.recoveryCode || !isValidRecoveryCode(j.recoveryCode)) throw new Error(`${path} has no valid recoveryCode`);
    return unifiedAccountFromSeed(hexToBytes(j.privateKey as Hex), { recoveryCode: j.recoveryCode });
  }
  throw new Error("say who sends: --from <NAME> (keys in .env) or --key-file <path>");
}

function recipient(to: string | undefined): string {
  if (!to) throw new Error("--to is required (qor1… or 0x…)");
  if (/^qor1[02-9ac-hj-np-z]{38}$/.test(to)) return to;
  if (isAddress(to)) return evmToQor(to);
  throw new Error(`--to is not a qor1… or 0x… address: ${to}`);
}

async function uqor(qor1: string): Promise<bigint> {
  const res = await fetch(`${REST}/cosmos/bank/v1beta1/balances/${qor1}/by_denom?denom=uqor`);
  if (!res.ok) return 0n;
  return BigInt(((await res.json()) as { balance?: { amount?: string } }).balance?.amount ?? "0");
}

async function sequence(qor1: string) {
  const res = await fetch(`${REST}/cosmos/auth/v1beta1/accounts/${qor1}`);
  if (!res.ok) throw new Error(`${qor1} is not on chain yet (HTTP ${res.status}); fund it first`);
  const body = (await res.json()) as { account?: Record<string, unknown> };
  const a = (body.account?.base_account ?? body.account ?? {}) as Record<string, string>;
  return { accountNumber: BigInt(a.account_number ?? "0"), sequence: BigInt(a.sequence ?? "0") };
}

const from = sender();
const to = recipient(values.to);
if (!values.amount || !/^\d+(\.\d{1,6})?$/.test(values.amount)) throw new Error("--amount is QOR with at most 6 decimals, like 0.5");
const amount = parseUnits(values.amount, 6);
if (amount <= 0n) throw new Error("--amount must be more than 0");

const status = await fetchPqcStatus({ rest: REST, address: from.cosmos });
if (!status.registered) throw new Error(`${from.cosmos} has no registered ML-DSA-87 key, so it cannot hybrid-sign; register it first (seesign key register)`);
const have = await uqor(from.cosmos);
if (have < amount + FEE_UQOR) throw new Error(`${from.cosmos} has ${Number(have) / 1e6} QOR; it needs ${Number(amount + FEE_UQOR) / 1e6} with the fee`);

const before = await uqor(to);
const { accountNumber, sequence: seq } = await sequence(from.cosmos);
const signer = new EthNativeSigner(from, { signMode: "hybrid", rest: REST });
const transport = await StargateClient.connect(DIANA.endpoints.rpc);
try {
  const r = (await signer.signAndBroadcast(transport, {
    chainId: DIANA.chainId,
    accountNumber,
    sequence: seq,
    fee: { amount: [{ denom: "uqor", amount: FEE_UQOR.toString() }], gas: "800000" },
    messages: [{ typeUrl: MSG_SEND_TYPE_URL, value: { fromAddress: from.cosmos, toAddress: to, amount: [{ denom: "uqor", amount: amount.toString() }] } }] as never,
  })) as unknown as { transactionHash: string; code: number; rawLog?: string };
  if (r.code !== 0) throw new Error(`the send failed (code ${r.code}): ${r.rawLog ?? ""}`);
  for (let i = 0; i < 30 && (await uqor(to)) < before + amount; i++) await new Promise((res) => setTimeout(res, 2_000));
  console.log(`sent ${values.amount} QOR, hybrid-signed (secp256k1 + ML-DSA-87)`);
  console.log(`  from ${from.cosmos} (${from.evm})`);
  console.log(`  to   ${to}, which now holds ${Number(await uqor(to)) / 1e6} QOR`);
  console.log(`  ${txUrl(r.transactionHash)}`);
} finally {
  transport.disconnect();
}
