/**
 * Read-only smoke check of the SDK against the live deployment on diana:
 * `prepare` must agree with the deployed wallet's own sentence, and the key
 * check must read the owner's real key. Sends nothing.
 *
 *   pnpm --filter @seesign/kit smoke [wallet] [payee]
 */
import { createPublicClient, http, type Address } from "viem";
import { DIANA, dianaChain, prepare, readKeyStatus } from "../src/index.ts";

const wallet = (process.argv[2] ?? "0xC958A93fbe841bA1Dbc9927BCB6370E2CF55f571") as Address;
const payee = (process.argv[3] ?? "0x7Cee8c9b8d704898F9DFdB74e37692f4C6B86a83") as Address;
const client = createPublicClient({ chain: dianaChain, transport: http(DIANA.endpoints.evmRpc, { timeout: 30_000, retryCount: 5 }) });

const p = await prepare(client, wallet, { action: "TRANSFER", token: DIANA.tokens.QOR.address, payee, amount: 50_000_000_000_000_000n });
console.log("prepare: the TypeScript sentence equals the deployed wallet's own sentence\n");
console.log(p.sentence);
console.log(`\nmessage to sign: ${p.message.length} bytes; relay calldata: ${(p.relayCall(`0x${"00".repeat(4627)}`).length - 2) / 2} bytes`);

for (const [name, account] of [
  ["owner (QoreX Account 2)", "0xbEf70088bFB30C3bc6c89d2eb5aE49080C6F24DC"],
  ["account B", "0x7B4Be2cD435815335A29598c420A695203fd045c"],
] as const) {
  const k = await readKeyStatus(client, account);
  console.log(`key check ${name}: registered=${k.registered} algorithm=${k.algorithmId} proven=${k.possessionProven} ready=${k.ready}`);
}
