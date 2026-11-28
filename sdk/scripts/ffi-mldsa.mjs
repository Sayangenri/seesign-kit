#!/usr/bin/env node
// Real ML-DSA-87 (FIPS 204) for the Foundry Layer B suite, called through vm.ffi.
// Every answer is printed as 0x-hex so Foundry decodes it as bytes.
//
//   node ffi-mldsa.mjs pubkey <seed32>                  -> 2,592-byte public key
//   node ffi-mldsa.mjs sign   <seed32> <message>        -> 4,627-byte signature
//   node ffi-mldsa.mjs verify <pubkey> <sig> <message>  -> ABI-encoded bool
//
// Test keys only: the seed is a public test constant, never a real key.
import { ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";

const bytes = (hex) => Uint8Array.from(Buffer.from(String(hex).replace(/^0x/, ""), "hex"));
const print = (b) => process.stdout.write("0x" + Buffer.from(b).toString("hex"));

const [cmd, a, b, c] = process.argv.slice(2);
switch (cmd) {
  case "pubkey":
    print(ml_dsa87.keygen(bytes(a)).publicKey);
    break;
  case "sign":
    print(ml_dsa87.sign(bytes(b), ml_dsa87.keygen(bytes(a)).secretKey));
    break;
  case "verify": {
    let ok = false;
    try {
      ok = ml_dsa87.verify(bytes(b), bytes(c), bytes(a)); // (signature, message, publicKey)
    } catch {
      ok = false; // malformed sizes verify as false, as the precompile does
    }
    const word = new Uint8Array(32);
    word[31] = ok ? 1 : 0;
    print(word);
    break;
  }
  default:
    process.stderr.write("usage: pubkey <seed> | sign <seed> <msg> | verify <pk> <sig> <msg>\n");
    process.exit(2);
}
