/**
 * Moves fest tokens into the Attack Lab's demo wallet in their ERC-20 form.
 * Testnet only; keys from the gitignored .env, never printed.
 *
 * The faucet pays fest tokens (fUSD, fETH, fBTC) as bank coins with denoms like
 * `erc20:0x97143B…`. A SeeSign wallet is a contract: it holds and moves only the
 * ERC-20 form, and it cannot sign the Cosmos message that converts coins. So the
 * coins go to the demo account (an ordinary account whose key the backend holds),
 * and this script converts them straight into the demo wallet with
 * MsgConvertCoin (cosmos/evm erc20 module), receiver = the wallet's 0x address.
 *
 *   pnpm --filter @seesign/relayer lab-fund [amount-in-fUSD]    (default: all of the demo account's fUSD coins)
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { StargateClient } from "@cosmjs/stargate";
import { EthNativeSigner, qorechainRegistry } from "@qorechain/sdk";
import { DIANA, txUrl } from "@seesign/kit";
import { createPublicClient, erc20Abi, formatUnits, getAddress, http, parseUnits } from "viem";
import { accountFromEnv } from "../src/keys.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const lab = JSON.parse(readFileSync(join(ROOT, "deployments", "lab.json"), "utf8")) as { demo: { owner: string; wallet: string }; token: string };
const REST = DIANA.endpoints.rest;
const FUSD = getAddress(DIANA.tokens.fUSD.address);
const DENOM = `erc20:${FUSD}`;
const TYPE_URL = "/cosmos.evm.erc20.v1.MsgConvertCoin";

// MsgConvertCoin { cosmos.base.v1beta1.Coin coin = 1; string receiver = 2; string sender = 3; }, encoded by hand.
type ConvertCoin = { coin: { denom: string; amount: string }; receiver: string; sender: string };
const utf8 = new TextEncoder();
const varint = (n: number) => {
  const out: number[] = [];
  for (; n > 127; n >>>= 7) out.push((n & 0x7f) | 0x80);
  out.push(n);
  return out;
};
const field = (no: number, bytes: Uint8Array) => [(no << 3) | 2, ...varint(bytes.length), ...bytes];
export function encodeConvertCoin(m: ConvertCoin): Uint8Array {
  const coin = Uint8Array.from([...field(1, utf8.encode(m.coin.denom)), ...field(2, utf8.encode(m.coin.amount))]);
  return Uint8Array.from([...field(1, coin), ...field(2, utf8.encode(m.receiver)), ...field(3, utf8.encode(m.sender))]);
}
const MsgConvertCoin = {
  encode: (m: ConvertCoin) => ({ finish: () => encodeConvertCoin(m) }),
  decode: () => {
    throw new Error("decoding MsgConvertCoin is not needed here");
  },
  fromPartial: (o: ConvertCoin) => o,
};

const demo = accountFromEnv("DEMO");
if (getAddress(demo.evm) !== getAddress(lab.demo.owner)) throw new Error("DEMO_* in .env is not the demo owner in deployments/lab.json");
const wallet = getAddress(lab.demo.wallet);
const client = createPublicClient({ transport: http(DIANA.endpoints.evmRpc) });

const coins = async () => {
  const r = await fetch(`${REST}/cosmos/bank/v1beta1/balances/${demo.cosmos}/by_denom?denom=${encodeURIComponent(DENOM)}`);
  return BigInt(((await r.json()) as { balance?: { amount?: string } }).balance?.amount ?? "0");
};
const erc20 = () => client.readContract({ address: FUSD, abi: erc20Abi, functionName: "balanceOf", args: [wallet] });

const have = await coins();
const amount = process.argv[2] ? parseUnits(process.argv[2], 6) : have;
console.log(`demo account ${demo.cosmos}: ${formatUnits(have, 6)} fUSD as bank coins (${DENOM})`);
console.log(`demo wallet ${wallet}: ${formatUnits(await erc20(), 6)} fUSD as ERC-20`);
if (amount === 0n || amount > have) throw new Error(`nothing to convert: send fUSD coins to ${demo.cosmos} first`);

const res = await fetch(`${REST}/cosmos/auth/v1beta1/accounts/${demo.cosmos}`);
const acc = ((await res.json()) as { account: Record<string, unknown> }).account;
const base = (acc.base_account ?? acc) as Record<string, string>;
const signer = new EthNativeSigner(demo, { signMode: "hybrid", rest: REST, registry: qorechainRegistry([[TYPE_URL, MsgConvertCoin as never]]) });
const transport = await StargateClient.connect(DIANA.endpoints.rpc);
try {
  const r = (await signer.signAndBroadcast(transport, {
    chainId: DIANA.chainId,
    accountNumber: BigInt(base.account_number ?? "0"),
    sequence: BigInt(base.sequence ?? "0"),
    fee: { amount: [{ denom: "uqor", amount: "100000" }], gas: "800000" },
    messages: [{ typeUrl: TYPE_URL, value: { coin: { denom: DENOM, amount: amount.toString() }, receiver: wallet, sender: demo.cosmos } }],
  })) as unknown as { transactionHash: string; code: number; rawLog?: string };
  if (r.code !== 0) throw new Error(`MsgConvertCoin failed (code ${r.code}): ${r.rawLog ?? ""}`);
  console.log(`converted ${formatUnits(amount, 6)} fUSD into the demo wallet: ${txUrl(r.transactionHash)}`);
} finally {
  transport.disconnect();
}
for (let i = 0; i < 20; i++) {
  const now = await erc20();
  if (now > 0n) {
    console.log(`demo wallet now holds ${formatUnits(now, 6)} fUSD as ERC-20`);
    break;
  }
  await new Promise((r) => setTimeout(r, 2_000));
}
