/**
 * Spike account B: create its PQC recovery code, show its status, register its
 * ML-DSA-87 key with a proof of possession.
 *
 *   pnpm account recovery-code   append SPIKE_PQC_RECOVERY_CODE to ../.env (never printed)
 *   pnpm account status          addresses (public), balance, PQC key, EVM window
 *   pnpm account register        MsgRegisterPQCKeyV2 + proof of possession (classical bootstrap)
 */
import { appendFileSync, readFileSync, chmodSync } from "node:fs";
import {
  buildRegisterPqcKeyMsg,
  fetchEvmWindow,
  fetchPqcStatus,
  generatePqcRecoveryCode,
  isRegisteredPqcKey,
  signProofOfPossession,
} from "@qorechain/sdk";
import { CHAIN_ID, ENV_FILE, REST, accountB, balanceUqor, broadcastNative, saveResult, txLink } from "./lib.js";

async function recoveryCode(): Promise<void> {
  const env = readFileSync(ENV_FILE, "utf8");
  if (/^SPIKE_PQC_RECOVERY_CODE=\S+/m.test(env)) {
    console.log("SPIKE_PQC_RECOVERY_CODE is already set; keeping it (a new code would mean a new ML-DSA-87 key).");
    return;
  }
  appendFileSync(ENV_FILE, `SPIKE_PQC_RECOVERY_CODE=${generatePqcRecoveryCode()}\n`);
  chmodSync(ENV_FILE, 0o600);
  console.log("SPIKE_PQC_RECOVERY_CODE written to .env (not printed).");
}

async function status(): Promise<void> {
  const acc = accountB();
  const bal = await balanceUqor(acc.cosmos);
  const pqc = await fetchPqcStatus({ rest: REST, address: acc.cosmos });
  const mine = pqc.registered ? isRegisteredPqcKey(pqc, acc.pqc.publicKey) : undefined;
  const w = await fetchEvmWindow({ rest: REST, address: acc.cosmos });
  console.log(`account B  ${acc.evm}`);
  console.log(`           ${acc.cosmos}`);
  console.log(`balance    ${Number(bal) / 1e6} QOR (${bal} uqor)`);
  console.log(`PQC key    ${pqc.registered ? (mine === false ? "registered, but NOT this key" : "registered") : "not registered"}`);
  console.log(`window     ${w.found ? `${w.live ? "live" : "not usable"}, ${w.remainingBlocks} blocks, ${w.remainingTxs} txs, ${w.remainingValue} uqor left` : "none"}`);
}

async function register(): Promise<void> {
  const acc = accountB();
  const before = await fetchPqcStatus({ rest: REST, address: acc.cosmos });
  if (before.registered) {
    console.log("Account B already has a PQC key registered; nothing to do.");
    return;
  }
  // The one message the chain accepts classically signed: there is no key to check yet.
  const proofOfPossession = signProofOfPossession({ chainId: CHAIN_ID, account: acc.cosmos, keypair: acc.pqc });
  const msg = buildRegisterPqcKeyMsg(acc.cosmos, { pqcKeypair: acc.pqc, proofOfPossession });
  const res = await broadcastNative(acc, "classical", [msg]);
  console.log(`registered: ${res.hash} (height ${res.height}, gas ${res.gasUsed})`);
  console.log(`            ${txLink(res.hash)}`);
  saveResult("b-register", { account: { evm: acc.evm, qor: acc.cosmos }, ...res });
}

const commands: Record<string, () => Promise<void>> = { "recovery-code": recoveryCode, status, register };
const run = commands[process.argv[2] ?? "status"];
if (!run) {
  console.error("Use: recovery-code | status | register");
  process.exit(1);
}
run().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
