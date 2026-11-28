/**
 * Differential test, TypeScript side. contracts/test-ffi/Differential.t.sol
 * generates random inputs, renders each with the Solidity ClearSign renderer and
 * writes one line per case; this script renders the same inputs with the
 * TypeScript reference renderer and compares the bytes, or the error code.
 *
 *   tsx differential.ts <cases file>
 *
 * A line is space-separated:
 *   action chainId wallet token symbolHex decimals payee labelHex amount nonce expiry newWallet result
 * where result is "ok:0x<sentence bytes>" or "err:<QCS-1 error code>".
 *
 * Prints 0x + abi.encode(bool allMatch, uint256 checked, uint256 rendered, string firstMismatch).
 */
import { readFileSync } from "node:fs";
import { encodeAbiParameters, hexToBytes, stringToHex } from "viem";
import { Qcs1Error, render, type Intent } from "../src/qcs1.ts";

const text = new TextDecoder();
const lines = readFileSync(process.argv[2] ?? "", "utf8").split("\n").filter(Boolean);

let checked = 0;
let rendered = 0;
let firstMismatch = "";

for (const line of lines) {
  const [action, chainId, wallet, token, symbolHex, decimals, payee, labelHex, amount, nonce, expiry, newWallet, solidity] =
    line.split(" ");
  const env = { evmChainId: Number(chainId), wallet: wallet!, nonce: BigInt(nonce!), expiry: BigInt(expiry!) };
  const tok = { address: token!, symbol: text.decode(hexToBytes(symbolHex as `0x${string}`)), decimals: Number(decimals) };
  const pay = { address: payee!, label: text.decode(hexToBytes(labelHex as `0x${string}`)) };
  let intent: Intent;
  switch (action) {
    case "TRANSFER":
      intent = { action, token: tok, payee: pay, amount: BigInt(amount!) };
      break;
    case "ADD_PAYEE":
    case "REMOVE_PAYEE":
    case "CANCEL_ADD":
      intent = { action, payee: pay };
      break;
    case "SET_LIMIT":
      intent = { action, token: tok, limit: BigInt(amount!) };
      break;
    default:
      intent = { action: "UPGRADE", newWallet: newWallet! };
  }

  let ts: string;
  try {
    ts = `ok:${stringToHex(render(env, intent))}`;
  } catch (err) {
    ts = err instanceof Qcs1Error ? `err:${err.code}` : `crash:${String(err)}`;
  }
  ++checked;
  if (solidity!.startsWith("ok:")) ++rendered;
  if (ts !== solidity && firstMismatch === "") {
    firstMismatch = `case ${checked} (${action}): solidity=${solidity!.slice(0, 80)} typescript=${ts.slice(0, 80)}`;
  }
}

process.stdout.write(
  encodeAbiParameters(
    [{ type: "bool" }, { type: "uint256" }, { type: "uint256" }, { type: "string" }],
    [firstMismatch === "", BigInt(checked), BigInt(rendered), firstMismatch],
  ),
);
