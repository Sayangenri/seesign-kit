/**
 * S6: the EVM limits in force, and whether the 16,384-byte precompile input cap
 * is enforced on pqcVerify.
 *
 * pqcVerify input = selector (4) + 3 offsets (96) + key (32 + 2592)
 *                 + signature (32 + 4640 padded) + message (32 + pad32(len))
 *                 = 7428 + pad32(len)
 * so a 8,928-byte message gives 16,356 bytes (under the cap) and a 8,929-byte
 * message gives 16,388 (over it).
 *
 * Each size is tried twice: with a random signature under the owner's key
 * (expect false) and with a VALID signature from spike account B's ML-DSA-87
 * key (expect true unless the cap is enforced). Only the valid-signature row
 * can tell "cap enforced" apart from "bad signature".
 */
import { randomBytes } from "node:crypto";
import { hexToBytes } from "viem";
import { pqcSign, pqcVerify as localVerify } from "@qorechain/sdk";
import { MSG_PREFIX, accountB, callPqcVerify, ownerEvm, readKeyStatus, restJson, saveResult } from "./lib.js";

const limits = (await restJson("/qorechain/pqc/v1/evm_limits")) as { status: number; body: Record<string, unknown> };
console.log(`evm_limits HTTP ${limits.status}: tx_max_gas=${limits.body.tx_max_gas} precompile_input_max_bytes=${limits.body.precompile_input_max_bytes}`);

const status = await readKeyStatus(ownerEvm());
if (!status.decoded?.registered) throw new Error("owner key not registered");
const pubkey = hexToBytes(status.decoded.pubkey);
const sig = randomBytes(4627);

const sentence512 = MSG_PREFIX + "x".repeat(512);
const cases = [
  { name: "typical: prefix + 512-byte sentence", message: new TextEncoder().encode(sentence512) },
  { name: "just under the cap (8,928-byte message)", message: new Uint8Array(8928).fill(0x61) },
  { name: "just over the cap (8,929-byte message)", message: new Uint8Array(8929).fill(0x61) },
  { name: "well over the cap (12,000-byte message)", message: new Uint8Array(12000).fill(0x61) },
];

const b = accountB();
const show = (r: Awaited<ReturnType<typeof callPqcVerify>>) =>
  r.ok ? `returned ${r.raw.length === 66 ? `bool ${r.valid}` : r.raw}` : `REFUSED: ${r.error}`;

const rows = [];
for (const c of cases) {
  const random = await callPqcVerify(pubkey, sig, c.message);
  const validSig = pqcSign(b.pqc.secretKey, c.message);
  const localOk = localVerify(b.pqc.publicKey, c.message, validSig);
  const valid = await callPqcVerify(b.pqc.publicKey, validSig, c.message);
  console.log(`${c.name.padEnd(42)} input ${String(valid.inputBytes).padStart(5)} B | random sig -> ${show(random)} | valid sig (local ${localOk}) -> ${show(valid)}`);
  rows.push({ case: c.name, messageBytes: c.message.length, randomSignature: random, validSignature: { localVerify: localOk, ...valid } });
}
console.log(`saved ${saveResult("s6-limits", { at: new Date().toISOString(), evmLimits: limits, rows })}`);
