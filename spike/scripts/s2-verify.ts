/**
 * S2: which bytes does pqcVerify (0x…0a01) accept for a signArbitrary signature?
 *
 * Two signature sources over the same text:
 *   qorex  the S1 signature from QoreX (owner's registered key)
 *   cli    spike account B signing prefix || text with the SDK (the CLI fallback)
 * Each runs the same cases as direct eth_calls to the precompile (no window
 * needed for eth_call).
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { pqcSign } from "@qorechain/sdk";
import { hexToBytes } from "viem";
import { MSG_PREFIX, RESULTS_DIR, accountB, callPqcVerify, loadResult, ownerEvm, readKeyStatus, saveResult } from "./lib.js";

const enc = new TextEncoder();
const FALLBACK_TEXT = [
  "SeeSign v1 | qorechain-diana",
  "SPIKE TEST ONLY - NOT A REAL ACTION",
  "wallet",
  "0xbEf70088bFB30C3bc6c89d2eb5aE49080C6F24DC",
  "TRANSFER 5.00 fUSD to @alice",
  "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed",
  "nonce 0 | expires block 99999999",
].join("\n");

type S1 = { outcome: string; text: string; signature?: { pq?: { signature?: string } } };
const s1File = join(RESULTS_DIR, "s1-signarbitrary.json");
const s1 = existsSync(s1File) ? loadResult<S1>("s1-signarbitrary") : null;
const haveQorex = s1?.outcome === "signed";
const text = haveQorex ? s1!.text : FALLBACK_TEXT;

const b = accountB();
const owner = await readKeyStatus(ownerEvm());
const ownerKey = hexToBytes(owner.decoded!.pubkey);

const prefixed = enc.encode(MSG_PREFIX + text);
const flipped = prefixed.slice();
const at = MSG_PREFIX.length + text.indexOf("5.00");
flipped[at] = "6".charCodeAt(0); // "5.00 fUSD" becomes "6.00 fUSD": one byte

const sources = [
  ...(haveQorex
    ? [{ name: "qorex", key: ownerKey, otherKey: b.pqc.publicKey, sig: Uint8Array.from(Buffer.from(s1!.signature!.pq!.signature!, "base64")) }]
    : []),
  { name: "cli", key: b.pqc.publicKey, otherKey: ownerKey, sig: pqcSign(b.pqc.secretKey, prefixed) },
];

const rows = [];
for (const s of sources) {
  const cases = [
    { id: "A", what: "prefix || text (expected true)", key: s.key, sig: s.sig, msg: prefixed, expect: true },
    { id: "B", what: "bare text, no prefix (expected false)", key: s.key, sig: s.sig, msg: enc.encode(text), expect: false },
    { id: "C", what: "one byte changed: 5.00 -> 6.00 (expected false)", key: s.key, sig: s.sig, msg: flipped, expect: false },
    { id: "D", what: "someone else's public key (expected false)", key: s.otherKey, sig: s.sig, msg: prefixed, expect: false },
    { id: "E", what: "mainnet chain id in the prefix (expected false)", key: s.key, sig: s.sig, msg: enc.encode(`qorechain-msg-v1|qorechain-vladi|${text}`), expect: false },
    { id: "F", what: "signature truncated to 4,626 bytes (observe)", key: s.key, sig: s.sig.slice(0, 4626), msg: prefixed, expect: null },
  ];
  for (const c of cases) {
    const r = await callPqcVerify(c.key, c.sig, c.msg);
    const got = r.ok ? r.valid : `refused: ${r.error}`;
    const pass = c.expect === null ? null : r.ok && r.valid === c.expect;
    console.log(`${s.name.padEnd(5)} ${c.id} ${c.what.padEnd(50)} -> ${String(got).padEnd(6)} ${pass === null ? "(observed)" : pass ? "PASS" : "FAIL"}`);
    rows.push({ source: s.name, case: c.id, what: c.what, expect: c.expect, pass, ...r, raw: r.ok ? r.raw : undefined });
  }
}

console.log(`\nQoreX signature available: ${haveQorex}${haveQorex ? "" : " (run S1 first; the cli rows are the fallback path)"}`);
console.log(`saved ${saveResult("s2-verify", { at: new Date().toISOString(), text, prefix: MSG_PREFIX, haveQorex, rows })}`);
