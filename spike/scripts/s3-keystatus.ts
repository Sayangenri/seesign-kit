/**
 * S3: the live shape of pqcKeyStatus (0x…0a02) on qorechain-diana.
 *
 * For each account: raw eth_call return (length and head words), the decoded
 * 4-output tuple, and a cross-check against the REST key registry
 * (/qorechain/pqc/v1/account/{qor1}) by SHA-256 of the public key.
 */
import { createHash } from "node:crypto";
import { qorToEvm, evmToQor } from "@qorechain/sdk";
import { hexToBytes, type Address, type Hex } from "viem";
import { accountB, ownerEvm, ownerQor, readKeyStatus, restJson, saveResult } from "./lib.js";

const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

/** Pull the public key out of the REST answer, whatever its exact field names. */
function restPubkey(body: unknown): Uint8Array | undefined {
  const seen = new Set<unknown>();
  const walk = (x: unknown): string | undefined => {
    if (x === null || typeof x !== "object" || seen.has(x)) return undefined;
    seen.add(x);
    for (const [k, v] of Object.entries(x as Record<string, unknown>)) {
      if (typeof v === "string" && /^(public_?key|pubkey|key)$/i.test(k) && v.length > 1000) return v;
      const found = walk(v);
      if (found) return found;
    }
    return undefined;
  };
  const s = walk(body);
  if (!s) return undefined;
  return /^(0x)?[0-9a-fA-F]+$/.test(s) ? hexToBytes((s.startsWith("0x") ? s : `0x${s}`) as Hex) : Uint8Array.from(Buffer.from(s, "base64"));
}

async function check(label: string, evm: Address) {
  const qor = evmToQor(evm);
  const live = await readKeyStatus(evm);
  const rest = (await restJson(`/qorechain/pqc/v1/account/${qor}`)) as { status: number; body: unknown };
  const restKey = restPubkey(rest.body);
  const liveKey = live.decoded && live.decoded.pubkeyBytes > 0 ? hexToBytes(live.decoded.pubkey) : undefined;
  const row = {
    label,
    evm,
    qor,
    rawBytes: live.rawBytes,
    headWords: live.headWords,
    registered: live.decoded?.registered ?? null,
    algorithmId: live.decoded?.algorithmId ?? null,
    pubkeyBytes: live.decoded?.pubkeyBytes ?? null,
    pubkeySha256: liveKey ? sha256(liveKey) : null,
    possessionProven: live.decoded?.possessionProven ?? null,
    rest: {
      status: rest.status,
      pubkeySha256: restKey ? sha256(restKey) : null,
      body: summarise(rest.body),
    },
    restMatchesPrecompile: liveKey && restKey ? sha256(liveKey) === sha256(restKey) : null,
  };
  console.log(
    `${label.padEnd(22)} raw ${String(row.rawBytes).padStart(4)} B | registered=${row.registered} algorithmId=${row.algorithmId} ` +
      `pubkey=${row.pubkeyBytes} B possessionProven=${row.possessionProven} | REST ${rest.status} key match=${row.restMatchesPrecompile}`,
  );
  return row;
}

/** Keep the REST answer readable: drop long key strings. */
function summarise(body: unknown): unknown {
  return JSON.parse(JSON.stringify(body, (_k, v) => (typeof v === "string" && v.length > 120 ? `<${v.length} chars>` : v)));
}

const b = accountB();
const rows = [
  await check("owner (Account 2)", ownerEvm()),
  await check("Account 1 (coin 118)", qorToEvm(process.env.ACCOUNT1_QOR ?? "") as Address),
  await check("spike account B", b.evm as Address),
  await check("never-used 0x…0001", "0x0000000000000000000000000000000000000001"),
];
if (rows[0].qor !== ownerQor()) throw new Error("owner address mismatch");
console.log(`\nraw layout (owner): ${rows[0].headWords?.join(" ")}`);
console.log(`saved ${saveResult("s3-keystatus", { at: new Date().toISOString(), rows })}`);
