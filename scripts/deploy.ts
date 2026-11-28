/**
 * Deploys SeeSignFactory (5-minute timelock for the demo) and the MyEscrow example
 * to qorechain-diana from account B, through a short unscoped EVM window (a
 * scoped window refuses contract creation), and writes deployments/diana.json.
 *
 *   forge build --root contracts && pnpm --filter @seesign/scripts deploy
 */
import { execSync } from "node:child_process";
import { join } from "node:path";
import { encodeDeployData, getAddress, parseEther, type Address } from "viem";
import { ROOT, accountB, artifact, estimate, keyReady, openWindow, publicClient, send, txLink, writeJson } from "./lib/chain.ts";

const TIMELOCK = 300; // seconds; 5 minutes on the demo deployment (24 hours recommended)
const ESCROW_SELLER: Address = "0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB"; // an EIP-55 test address
const ESCROW_VALUE = parseEther("0.01");

const acc = accountB();
const me = acc.evm as Address;
if (!(await keyReady(acc))) throw new Error("account B has no registered ML-DSA-87 key");
console.log(`deployer ${me} (${acc.cosmos})`);

const factory = artifact("SeeSignFactory");
const escrow = artifact("MyEscrow");
const factoryData = encodeDeployData({ abi: factory.abi, bytecode: factory.bytecode, args: [BigInt(TIMELOCK)] });
const escrowData = encodeDeployData({ abi: escrow.abi, bytecode: escrow.bytecode, args: [me, ESCROW_SELLER] });
const factoryGas = await estimate(me, undefined, factoryData);
const escrowGas = await estimate(me, undefined, escrowData, ESCROW_VALUE);

// Budget: both deploys at the 2 x base fee cap, plus the escrow's value, in uqor.
const block = await publicClient.getBlock();
const cap = (block.baseFeePerGas ?? 100_000_000_000n) * 2n;
const maxUqor = ((factoryGas + escrowGas) * cap + ESCROW_VALUE) / 1_000_000_000_000n + 1n;
const win = await openWindow(acc, { blocks: 300, txs: 2, maxUqor });
console.log(`unscoped window ${win.hash} (${maxUqor} uqor)`);

const f = await send({ data: factoryData, gas: factoryGas });
if (f.status !== "success" || !f.contractAddress) throw new Error(`factory deploy failed: ${f.hash}`);
console.log(`SeeSignFactory ${f.contractAddress}  ${txLink(f.hash)}  gas ${f.gasUsed}`);
const e = await send({ data: escrowData, gas: escrowGas, value: ESCROW_VALUE });
if (e.status !== "success" || !e.contractAddress) throw new Error(`escrow deploy failed: ${e.hash}`);
console.log(`MyEscrow       ${e.contractAddress}  ${txLink(e.hash)}  gas ${e.gasUsed}`);

const commit = execSync("git rev-parse --short HEAD", { cwd: ROOT }).toString().trim();
writeJson(join(ROOT, "deployments", "diana.json"), {
  network: "qorechain-diana",
  evmChainId: 9800,
  deployedAt: new Date().toISOString(),
  commit,
  deployer: { evm: me, qor: acc.cosmos },
  window: win,
  contracts: {
    SeeSignFactory: { address: getAddress(f.contractAddress), tx: f.hash, block: f.block, gasUsed: f.gasUsed, timelockSeconds: TIMELOCK },
    MyEscrow: { address: getAddress(e.contractAddress), tx: e.hash, block: e.block, gasUsed: e.gasUsed, buyer: me, seller: ESCROW_SELLER, value: ESCROW_VALUE },
  },
  notes: [
    "ClearSign is an internal library: it is compiled into each contract, not deployed on its own.",
    "SeeSignWallet instances are created by SeeSignFactory.createWallet.",
    "Testnet only. The explorer has no source verification; the sources and compiler settings are in contracts/.",
  ],
});
console.log("wrote deployments/diana.json");
