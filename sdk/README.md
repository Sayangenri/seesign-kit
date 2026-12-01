# @seesign/kit

The TypeScript side of SeeSign Kit: the QCS-1 renderer (byte-identical to
`ClearSign.sol`), the message the ML-DSA-87 key signs, QoreX signing, call
encoders, the contract ABIs and the qorechain-diana constants. Browser-safe.
Testnet only.

## Install

```bash
npm install @seesign/kit viem
```

ES modules with TypeScript types, for Node 20 or later and any modern bundler.
Source, contracts and docs: <https://github.com/Sayangenri/seesign-kit>.

## The usual flow

```ts
import { createPublicClient, http } from "viem";
import { DIANA, dianaChain, prepare, signWithQoreX } from "@seesign/kit";

const client = createPublicClient({ chain: dianaChain, transport: http(DIANA.endpoints.evmRpc) });

// 1. Build the intent from chain state. prepare() renders the sentence locally,
//    reads the wallet contract's own sentence (preview*), and throws
//    SentenceMismatchError unless the two are byte-identical.
const p = await prepare(client, wallet, {
  action: "TRANSFER",
  token: DIANA.tokens.fUSD.address,
  payee: alice,
  amount: 5_000_000n, // 5.00 fUSD
});

// 2. QoreX shows the user exactly p.sentence and signs prefix + sentence with ML-DSA-87.
const signed = await signWithQoreX(p, { expectedSigner: owner });

// 3. Calldata for the factory's relay entry point (or p.signedCall for the wallet itself).
const data = p.relayCall(signed.signature);
```

If QoreX cannot sign messages (`signArbitrary` missing), `signWithQoreX` throws
a `QorexError` with code `SIGN_ARBITRARY_UNAVAILABLE` that points to the CLI
signer ([`cli/`](https://github.com/Sayangenri/seesign-kit/tree/main/cli): `pnpm seesign sign "<sentence>"` in the
SeeSign Kit repository). It never asks for a recovery phrase.

## API

| Export | What it does |
|---|---|
| `render(env, intent)` | The QCS-1 sentence as a string; throws `Qcs1Error` with a QCS-1 error code for anything it cannot render |
| `renderIntent(env, intent)` | The exact sentence bytes (what the contract rebuilds) |
| `messageToSign(env, intent)` | `qorechain-msg-v1\|qorechain-diana\|` + sentence: what the ML-DSA-87 key signs |
| `messageForSentence(sentence)` | The same, for a sentence you already have |
| `prepare(client, wallet, draft)` | Intent from chain state, checked against the contract's sentence; returns the sentence, the message and call builders |
| `signWithQoreX(input, opts)` | QoreX `signArbitrary` with capability, network and account checks; returns the 4,627-byte ML-DSA-87 signature |
| `qorexCanSign(provider)`, `findQorex()` | Capability detection (works on builds that do not declare capabilities) |
| `encodeSignedCall(intent, nonce, expiry, sig)` | Calldata for the wallet's signed entry point (`transfer`, `addPayee`, `removePayeeSigned`, `cancelAddSigned`, `setLimit`, `upgrade`) |
| `encodeRelay`, `encodeCreateWallet`, `encodeFinalizeAdd` | Factory relay, wallet creation, ending a timelock |
| `encodeRemovePayee`, `encodeCancelAdd`, `encodeSetLimitClassical`, `encodePause`, `encodeUnpause` | The classical safety calls (sent by the owner's EVM address) |
| `readKeyStatus(client, account)` | The background key check: registered, ML-DSA-87, possession proven (`ready`) |
| `readToken(client, token)` | Symbol and decimals as `ClearSign.tokenInfo` reads them |
| `verifyMlDsa87`, `verifySentence` | Local FIPS 204 verification (for a relayer's pre-check or the CLI) |
| `qorToEvm`, `evmToQor`, `sameAccount` | The two encodings of a QoreChain account |
| `seeSignWalletAbi`, `seeSignFactoryAbi`, `myEscrowAbi` | Generated from the Foundry build (`pnpm abi`; CI checks it is current) |
| `DIANA`, `dianaChain`, `txUrl` | Endpoints, precompiles, the deployment and the fest tokens (checked against `deployments/diana.json`) |

## Tests

```bash
pnpm test        # 137 tests: every QCS-1 vector, a 5,000-case fuzz, SPEC.md examples,
                 # encoders, QoreX signing (with a real ML-DSA-87 stand-in), prepare,
                 # and the real QoreX signature from the Phase 0 spike
pnpm smoke       # read-only check against the live deployment on diana
```

Licence: MIT.
