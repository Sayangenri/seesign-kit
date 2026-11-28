/**
 * S4 (live) and S5 against the deployed SpikeProbe.
 *
 *   pnpm s5 --probe 0x…
 *
 * S4 live: eth_call keyStatusAt / verifyAt pointed at the inactive 0x…0b01 must
 *          revert PrecompileUnavailable(); pointed at 0x…0a02 it decodes.
 * S5:      gas of (a) a bare pqcVerify call to the precompile and (b) the minimal
 *          execute verifyAndBump (key check + prefixed verify + state change),
 *          estimated and then sent for real from spike account B through its
 *          scoped window. Signer: the owner (QoreX S1 signature) and, as the CLI
 *          fallback, account B itself.
 */
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { pqcSign } from "@qorechain/sdk";
import {
  createWalletClient,
  http,
  encodeFunctionData,
  toHex,
  type Address,
  type Hex,
  decodeErrorResult,
  BaseError,
  ContractFunctionRevertedError,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  diana,
  AI_RISK_SCORE,
  EVM_RPC,
  MSG_PREFIX,
  PQC_ABI,
  PQC_KEY_STATUS,
  PQC_VERIFY,
  RESULTS_DIR,
  SPIKE_DIR,
  accountB,
  loadResult,
  ownerEvm,
  publicClient,
  readKeyStatus,
  requireEnv,
  saveResult,
  shortError,
  txLink,
} from "./lib.js";
import { hexToBytes } from "viem";

const argOf = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const probe = argOf("probe") as Address | undefined;
if (!probe || !/^0x[0-9a-fA-F]{40}$/.test(probe)) throw new Error("pass --probe 0x… (the deployed SpikeProbe)");
const which = argOf("signer") ?? "both"; // owner | cli | both
if (!["owner", "cli", "both"].includes(which)) throw new Error("--signer must be owner, cli or both");
const abi = JSON.parse(readFileSync(join(SPIKE_DIR, "out", "SpikeProbe.sol", "SpikeProbe.json"), "utf8")).abi;

const b = accountB();
const wallet = createWalletClient({
  account: privateKeyToAccount(requireEnv("SPIKE_PRIVATE_KEY") as Hex),
  chain: diana,
  transport: http(EVM_RPC),
});
const owner = ownerEvm();
const ownerKey = hexToBytes((await readKeyStatus(owner)).decoded!.pubkey);

function revertName(err: unknown): string {
  if (err instanceof BaseError) {
    const r = err.walk((e) => e instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null;
    if (r?.data?.errorName) return r.data.errorName;
    const raw = (err.walk((e) => typeof (e as { data?: unknown }).data === "string") as { data?: Hex } | null)?.data;
    if (raw) {
      try {
        return decodeErrorResult({ abi, data: raw }).errorName;
      } catch {
        return `raw ${raw}`;
      }
    }
  }
  return shortError(err);
}

// ---- S4 live ----------------------------------------------------------------
const s4: Record<string, string> = {};
for (const [label, fn, args] of [
  ["keyStatusAt(0x…0b01 inactive)", "keyStatusAt", [AI_RISK_SCORE, owner]],
  ["keyStatusAt(0x…0a02 live)", "keyStatusAt", [PQC_KEY_STATUS, owner]],
  ["verifyAt(0x…0b01 inactive)", "verifyAt", [AI_RISK_SCORE, toHex(ownerKey), "0x01", "0x01"]],
] as const) {
  try {
    const out = (await publicClient.readContract({ address: probe, abi, functionName: fn, args })) as unknown[];
    s4[label] = `returned registered=${out[0]} algorithmId=${out[1]} pubkey=${((out[2] as string).length - 2) / 2} B possessionProven=${out[3]}`;
  } catch (err) {
    s4[label] = `reverted ${revertName(err)}`;
  }
  console.log(`S4 ${label.padEnd(32)} ${s4[label]}`);
}

// ---- S5 ---------------------------------------------------------------------
const enc = new TextEncoder();
type S1 = { outcome: string; text: string; signature?: { pq?: { signature?: string } } };
const s1 = existsSync(join(RESULTS_DIR, "s1-signarbitrary.json")) ? loadResult<S1>("s1-signarbitrary") : null;
const text = s1?.outcome === "signed" ? s1.text : loadResult<{ text: string }>("s2-verify").text;
const prefixed = enc.encode(MSG_PREFIX + text);

const block = await publicClient.getBlock();
const baseFee = block.baseFeePerGas ?? 0n;
const gasPrice = await publicClient.getGasPrice();
const maxFeePerGas = baseFee * 2n;
const maxPriorityFeePerGas = gasPrice > baseFee ? gasPrice - baseFee : 1_000_000_000n;
console.log(`\nS5 base fee ${baseFee} wei, gas price ${gasPrice} wei, using maxFee ${maxFeePerGas} / tip ${maxPriorityFeePerGas}`);

const runs: Array<{ signer: Address; signerLabel: string; sig: Uint8Array; pubkey: Uint8Array }> = [];
if (which !== "cli") {
  if (s1?.outcome !== "signed") throw new Error("no S1 signature yet: run S1 first, or use --signer cli");
  runs.push({ signer: owner, signerLabel: "owner (QoreX signArbitrary)", sig: Uint8Array.from(Buffer.from(s1.signature!.pq!.signature!, "base64")), pubkey: ownerKey });
}
if (which !== "owner") {
  runs.push({ signer: b.evm as Address, signerLabel: "account B (CLI signer)", sig: pqcSign(b.pqc.secretKey, prefixed), pubkey: b.pqc.publicKey });
}

const s5 = [];
for (const r of runs) {
  const directData = encodeFunctionData({ abi: PQC_ABI, functionName: "pqcVerify", args: [toHex(r.pubkey), toHex(r.sig), toHex(prefixed)] });
  const directGas = await publicClient.estimateGas({ account: b.evm as Address, to: PQC_VERIFY, data: directData });
  const execData = encodeFunctionData({ abi, functionName: "verifyAndBump", args: [r.signer, toHex(enc.encode(text)), toHex(r.sig)] });
  const execGas = await publicClient.estimateGas({ account: b.evm as Address, to: probe, data: execData });
  const gas = (execGas * 125n) / 100n;
  const hash = await wallet.sendTransaction({ to: probe, data: execData, gas, maxFeePerGas, maxPriorityFeePerGas });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  const windowCostUqor = (gas * maxFeePerGas + 999_999_999_999n) / 1_000_000_000_000n; // wei -> uqor, rounded up
  const row = {
    signer: r.signerLabel,
    calldataBytes: (execData.length - 2) / 2,
    precompileInputBytes: (directData.length - 2) / 2,
    estimate: { directPqcVerifyTx: directGas, verifyAndBump: execGas },
    sent: { hash, link: txLink(hash), status: receipt.status, gasLimit: gas, gasUsed: receipt.gasUsed, effectiveGasPrice: receipt.effectiveGasPrice },
    costQor: Number(receipt.gasUsed * receipt.effectiveGasPrice) / 1e18,
    windowMaxValueNeededUqor: windowCostUqor,
  };
  console.log(
    `S5 ${r.signerLabel.padEnd(28)} direct pqcVerify tx est ${directGas} | verifyAndBump est ${execGas}, used ${receipt.gasUsed} (${receipt.status}) | ${row.costQor.toFixed(5)} QOR | ${txLink(hash)}`,
  );
  s5.push(row);
}
console.log(`saved ${saveResult(`s5-gas-${which}`, { at: new Date().toISOString(), probe, baseFee, gasPrice, maxFeePerGas, maxPriorityFeePerGas, s4, s5 })}`);
