<p align="center"><img src="docs/logo.png" alt="SeeSign: smart contract wallet" width="220"></p>

# SeeSign Kit

**Sign what you see, with a post-quantum key.** The wallet contract writes the
sentence you sign and checks your ML-DSA-87 signature over that exact sentence
on chain, with QoreChain's `pqcVerify`. If a hacked screen changes the amount,
the payee or the action, the sentence changes, the signature fails, and nothing
moves.

[![CI](https://github.com/Sayangenri/seesign-kit/actions/workflows/ci.yml/badge.svg)](https://github.com/Sayangenri/seesign-kit/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@seesign/kit)](https://www.npmjs.com/package/@seesign/kit)
Testnet only: QoreChain `qorechain-diana`, EVM chain id 9800. Entry for the
QoreChain Developer Fest "Build Before Q-Day", Post-Quantum dApp track.

| | |
|---|---|
| **Live demo** | <https://seesign-kit.vercel.app> · **[Try the attacks](https://seesign-kit.vercel.app/#/lab)** |
| **Video** | 37-second demo, with real drills on the live site: [docs/video/seesign-demo.mp4](docs/video/seesign-demo.mp4) |
| **Drill 1: hacked screen** | The screen shows 5.00 fUSD to @alice; the call sends 500.00 fUSD to @bob. Refused, `BadPqcSignature`: [`0xd8e4b327…002b`](https://explore.qore.network/tx/0xd8e4b3272a268ae3947ef413128d3ea335ad55f843bf0d54d64b51836f63002b) |
| **Drill 2: stolen classical key** | The published bait key pays the attacker: `PayeeNotAllowed`, [`0x14a3dcc9…8b80`](https://explore.qore.network/tx/0x14a3dcc9718127bc468f8becf0f31d5a18674a07c0706565f721922ce5c18b80). It adds the attacker as a payee: `BadPqcSignature`, [`0xe825c128…f51e`](https://explore.qore.network/tx/0xe825c12816ab7cd999821aef0af700b554c0658a00ed1fef7020f6e7a291f51e) |
| **Drill 3: lookalike** | A payee with @alice's first and last 4 hex characters, validly signed. Refused, `Lookalike`: [`0x3abb6ee6…b8a8`](https://explore.qore.network/tx/0x3abb6ee60ea5c490cc57d7f2fed8c1374d0343afd13514e6e240f5ffbd7ab8a8) |
| **SDK on npm** | [`@seesign/kit`](https://www.npmjs.com/package/@seesign/kit): `npm install @seesign/kit viem` ([sdk/](sdk/)) |
| **Tests** | 357 automated tests, plus 2,000 differential cases per CI run; 100% line coverage of the contracts ([details](#tests)) |
| **Audit** | QCAI Stage 1: 78/100, every finding answered with a regression test ([docs/AUDIT.md](docs/AUDIT.md)). Stage 2: on the final contracts |

Every drill above, and every other run, is a transaction on diana:
[EVIDENCE.md](EVIDENCE.md). Testers: [TESTERS.md](TESTERS.md).

![The SeeSign home page: a hacked screen's sentence, refused on chain with BadPqcSignature](docs/featured.png)

## The problem

In February 2025 Bybit lost about $1.5 billion. Attackers changed the signing
screen: the signers saw a routine transfer and approved a change to the wallet's
own logic. They signed what a screen told them, and the chain could not tell
the difference.

There is a slower problem too. The classical ECDSA keys most wallets use face a
future quantum risk: a large enough quantum computer could derive a private key
from an exposed public key. NIST plans to deprecate such signatures after 2030
and to disallow them after 2035.

## The solution

The wallet contract writes every action as a short, fixed-format sentence
([QCS-1](SPEC.md)), built from the call's own arguments:

```text
SeeSign v1 | qorechain-diana
wallet
0xCaA476d690F311909F9147D5B0EB09A9A871dA75
TRANSFER 0.10 QOR
token QOR (native)
to @friend
0x7B4Be2cD435815335A29598c420A695203fd045c
nonce 2 | expires block 11064700
```

1. The app renders this sentence in TypeScript and refuses to continue unless
   it equals the contract's own `preview*` sentence, byte for byte.
2. The owner signs `qorechain-msg-v1|qorechain-diana|` + the sentence with
   ML-DSA-87: in QoreX (`signArbitrary`), or with the [SeeSign CLI](cli/).
3. A relayer submits the call and pays the gas.
4. The wallet rebuilds the sentence from the call and checks the signature with
   `pqcVerify`, against the owner's key from `pqcKeyStatus` (registered,
   ML-DSA-87, possession proven). One changed character and it reverts.

Around that check, the wallet keeps a **Payee Book** (money goes only to saved
payees, and a new payee waits out a timelock), **daily limits** per token, an
on-chain **lookalike guard**, and one-time signatures with an **expiry**.

## Where post-quantum is used

| Feature | Post-quantum? | How |
|---|---|---|
| Register a key (once) | Yes | ML-DSA-87 key registered on chain with a proof of possession (QoreX, the SDK or `seesign key register`) |
| The relayer's EVM window | Yes | Opening a window takes a hybrid (secp256k1 + ML-DSA-87) signed native transaction |
| `TRANSFER` | Yes | ML-DSA-87 signature over the contract-rebuilt sentence, checked by `pqcVerify` |
| `ADD_PAYEE` | Yes | ML-DSA-87 signature, then a timelock |
| `SET_LIMIT` (raise) | Yes | ML-DSA-87 signature |
| `UPGRADE` | Yes | ML-DSA-87 signature (Bybit was an upgrade-style attack) |
| Key check | Yes | `pqcKeyStatus` must say registered, ML-DSA-87, `possessionProven = true`; it fails closed otherwise |
| `REMOVE_PAYEE`, `CANCEL_ADD`, lowering a limit | Not required (the classical key may do them) | They can only make the wallet safer; signed forms exist too |
| Lookalike check, daily limit | No | Plain Solidity checks |
| Gas | No | QoreChain's EVM lane is secp256k1 |

EVM transactions on QoreChain carry only a secp256k1 signature (`qore-cli`
reports `tier: classical, reason: evm_lane`). **That is why the post-quantum
check lives inside the contract.** QoreChain's native transactions, such as
deposits, key registrations and EVM windows, are hybrid-signed.

## Architecture

```mermaid
flowchart LR
  subgraph you["You"]
    qorex["QoreX<br/>secp256k1 + ML-DSA-87"]
    cli["seesign CLI<br/>testnet key file"]
  end
  subgraph app["Web app and relayer (one Vercel deploy)"]
    web["Web app<br/>React + Vite"]
    relayer["Relayer<br/>Hono"]
  end
  subgraph native["QoreChain native side (qor1…)"]
    reg["MsgRegisterPQCKeyV2<br/>proof of possession"]
    dep["Deposit: MsgSend<br/>hybrid-signed"]
    win["MsgOpenEVMWindow<br/>hybrid-signed, scoped to the factory"]
  end
  subgraph evm["QoreChain EVM side (0x…)"]
    factory["SeeSignFactory.relay"]
    wallet["SeeSignWallet<br/>Payee Book, limits, nonce"]
    clear["ClearSign<br/>rebuilds the sentence"]
    pre[("pqcKeyStatus 0x…0a02<br/>pqcVerify 0x…0a01")]
  end
  web -- "the sentence, checked against the contract's preview" --> qorex
  qorex -- "ML-DSA-87 signature" --> web
  web -- "signed call" --> relayer
  cli -- "signed call" --> relayer
  relayer -- "EVM transaction inside its window" --> factory
  factory --> wallet --> clear --> pre
  qorex --> reg
  qorex --> dep --> wallet
  relayer --> win
```

| Folder | What it is |
|---|---|
| [`contracts/`](contracts/) | `ClearSign.sol` (the library), `SeeSignWallet.sol`, `SeeSignFactory.sol`, `examples/MyEscrow.sol`; Foundry tests |
| [`sdk/`](sdk/) | `@seesign/kit`, [on npm](https://www.npmjs.com/package/@seesign/kit): the TypeScript renderer, QoreX signing, encoders, `prepare()` |
| [`relayer/`](relayer/) | The relayer and the Attack Lab backend (Hono), and the setup scripts |
| [`cli/`](cli/) | `seesign`: sign, verify and submit from a terminal; the drills |
| [`web/`](web/) | The web app (Home, Wallet, Sign screen, Attack Lab, Proof) and the Vercel build |
| [`spike/`](spike/) | The Phase 0 feasibility spike on diana |
| [`test-vectors/`](test-vectors/) | QCS-1 conformance vectors |
| [`deployments/`](deployments/) | Addresses and evidence data, which the Proof page reads |

Docs: [SPEC.md](SPEC.md) (QCS-1), [EVIDENCE.md](EVIDENCE.md),
[THREAT_MODEL.md](THREAT_MODEL.md), [docs/AUDIT.md](docs/AUDIT.md),
[TESTERS.md](TESTERS.md), [AI_USAGE.md](AI_USAGE.md),
[PROGRESS.md](PROGRESS.md).

## Run it locally

```bash
pnpm install
cp .env.example .env                               # testnet-only values; never commit .env
pnpm --filter @seesign/relayer account init        # the relayer's own testnet key (never printed)
pnpm --filter @seesign/relayer account status      # fund its qor1 address from the faucet
pnpm --filter @seesign/relayer account register    # register its ML-DSA-87 key
pnpm --filter @seesign/relayer start               # relayer on http://127.0.0.1:8788
pnpm --filter @seesign/web dev                     # web app on http://localhost:5173
```

The Attack Lab's demo and bait accounts are set up with
`pnpm --filter @seesign/relayer lab-setup` ([relayer/README.md](relayer/README.md)).
Live deployment: <https://seesign-kit.vercel.app> (Vercel). Deploying it yourself: [web/README.md](web/README.md).

## Protect your own contract with ClearSign

Any contract can require an ML-DSA-87 signature over a sentence it writes itself.
[`MyEscrow`](contracts/examples/MyEscrow.sol) releases funds only when the
buyer has signed the exact payout:

```solidity
import {ClearSign} from "../src/ClearSign.sol";

function releaseSentence(uint64 expiry) public view returns (bytes memory) {
    return ClearSign.transfer(
        ClearSign.envelope(0, expiry), ClearSign.tokenInfo(ClearSign.NATIVE), seller, "seller", address(this).balance
    );
}

function release(uint64 expiry, bytes calldata mldsaSignature) external {
    if (released) revert AlreadyReleased();
    ClearSign.requireLive(expiry);
    ClearSign.requireSigned(buyer, releaseSentence(expiry), mldsaSignature); // the one check
    released = true;
    (bool ok,) = seller.call{value: address(this).balance}("");
    if (!ok) revert PayoutFailed();
}
```

On the client, [`@seesign/kit`](https://www.npmjs.com/package/@seesign/kit)
(`npm install @seesign/kit viem`) renders the same sentence, and QoreX or the CLI
signs it.

## QoreChain features and kits used

| Feature | Where |
|---|---|
| `pqcVerify` precompile (`0x…0a01`) | `ClearSign.requireSigned`: every signed action |
| `pqcKeyStatus` precompile (`0x…0a02`) | `ClearSign.keyStatus` and `SeeSignFactory.createWallet` |
| ML-DSA-87 key registration with proof of possession (`MsgRegisterPQCKeyV2`) | QoreX; `seesign key register`; the relayer, demo and bait accounts |
| Hybrid-signed native transactions (`PQCHybridSignature`) | Deposits, top-ups, `send-qor`, EVM windows ([EVIDENCE.md](EVIDENCE.md#hybrid-signed-native-transactions-secp256k1--ml-dsa-87)) |
| Scoped EVM windows (`MsgOpenEVMWindow`) | The relayer's window admits only the factory; the bait's admits only the bait wallet |
| QoreX `signArbitrary` (QoreX 0.4.5) | The Sign screen |
| ERC-20 token pairs (`MsgConvertCoin`) | `lab-fund`: fest fUSD into the demo wallet |
| Faucet, explorer, public RPC and REST | Throughout |

Kits: [`@qorechain/sdk`](https://github.com/qorechain/qorechain-sdk) (accounts,
recovery codes, `EthNativeSigner`, key registration, EVM windows, `pqcSign`),
`@qorechain/evm`, and `@qorechain/qoresign` in the spike.

## Prior art and what is different

**Crumena**, another fest project, already rebuilds a readable statement in the
contract and verifies it with `pqcVerify`, with an approved-payee list. Credit
to it. **LatticePay** (payroll over a contract-built message) and **PQ Permit**
(readable token approvals checked with `pqcVerify`) use the same core idea;
**Qrow** checks lookalike addresses in the interface before signing.

What SeeSign Kit adds:

1. **A published, versioned clear-signing standard,** [QCS-1](SPEC.md), with 57
   conformance vectors.
2. **A reusable Solidity library and a TypeScript renderer proven
   byte-identical** by a differential fuzz test (2,000 cases per CI run, 17,000
   checked).
3. **On-chain lookalike rejection** in the Payee Book.
4. **A live Attack Lab:** every drill is one click and a real transaction on
   diana.

## Business model

SeeSign is free and open source (MIT) today, and earns nothing: it runs on the
testnet only. The code stays open so that the QCS-1 signing format can spread.
The plan is to charge for the infrastructure people would rather not run
themselves.

1. **Relayer as a service.** SeeSign users pay no gas; the relayer does. On
   mainnet, apps that want "no gas, no setup" for their users would pay a small
   fee per transaction or a monthly plan.
2. **A hosted treasury for teams.** Companies, DAOs and exchanges, the targets
   of Bybit-style attacks, would pay a monthly fee per organization for shared
   payee books, limits, timelocks, approval history, alerts and audit exports.
3. **Integration and support.** ClearSign and the `@seesign/kit` SDK stay free.
   Teams that want clear signing in their own contracts would pay for
   integration help, custom actions and priority support.
4. **QCS-1 conformance checks.** Paid checks that a contract's sentences pass
   the QCS-1 test vectors, so a wallet can show a trust badge.
5. **Grants first.** Until mainnet, the realistic funding is milestone grants,
   such as the fest's follow-on grants in QOR. They would pay for a
   professional audit and the move to mainnet.

The limits: nothing above can earn money until `pqcVerify` is live on mainnet,
which has no date yet. Anyone can run their own relayer, so the paid service has
to win on reliability, convenience and features, not lock-in.

## Honest limits

- **Testnet only.** `pqcVerify` is not active on mainnet.
- **A compromised QoreX or signing device is not covered.** SeeSign guarantees
  that what you sign is what runs, not that your screen shows what you sign.
- **The timelock is 5 minutes in the demo.** A real wallet would use hours.
- **Address poisoning is a classical attack.** The lookalike check (the first
  and last 4 hex characters) is a bonus defence. The post-quantum value is that
  a stolen classical key cannot add payees.
- **Gas is classical.** QoreChain's EVM lane is secp256k1-only, so the
  post-quantum check runs inside the contract, and the relayer's own
  transactions are classical.
- **A stolen classical key can pause the wallet** while one of the owner's EVM
  windows is open. Nothing moves, but the wallet is frozen until the owner
  unpauses.
- **No professional audit.** The contracts had the QCAI AI audit and the tests
  below. More in [THREAT_MODEL.md](THREAT_MODEL.md).

## Tests

| Layer | What | Count |
|---|---|---|
| A: logic | Foundry, precompile stand-ins etched at `0x…0a01` / `0x…0a02`: every action and revert path, the three drills, renderer fuzz, wallet invariants, all QCS-1 vectors | 138 tests (fuzz 512 runs, invariants 128 × 48 calls) |
| B: real ML-DSA-87 | Foundry with FFI: a real FIPS 204 verifier behind `pqcVerify`, real signatures for every flow, and a real QoreX 0.4.5 signature | 7 tests |
| B: differential | The TypeScript and Solidity renderers on random inputs, byte for byte | 2,000 cases per CI run (17,000 checked, no mismatch) |
| TypeScript | The SDK ([sdk/](sdk/)): every QCS-1 vector, 5,000-case seeded fuzz, SPEC.md examples, encoders, QoreX signing, `prepare`, the real QoreX signature | 137 tests |
| CLI | The `seesign` signer ([cli/](cli/)): input rules, key loading and the git guard, `sign` and `verify` (including the real QoreX signature), `submit` with every drill, against a fake chain and relayer | 30 tests |
| Relayer and Attack Lab | Relay rules, window renewal, rate limits; every drill's calls and signatures (real ML-DSA-87), the bait's refusals, the clean-up rules | 38 tests |
| Web | The plain-English explanations, the sentence view (it changes no text), signature parsing, `0x` and `qor1` payees, the proof data | 7 tests |
| C: live | The happy path and every drill as real transactions on qorechain-diana, real precompiles, real ML-DSA-87 | live check 24/24, relayer 8/8, CLI 12/12, the Attack Lab from the web app, a fresh-account dry run of TESTERS.md ([EVIDENCE.md](EVIDENCE.md)) |

Coverage of the contracts (`forge coverage`, Layer A):

| Contract | Lines | Statements | Branches | Functions |
|---|---|---|---|---|
| `ClearSign.sol` | 100% | 99.6% | 96.9% | 100% |
| `SeeSignWallet.sol` | 100% | 98.7% | 95.1% | 100% |
| `SeeSignFactory.sol` | 100% | 100% | 100% | 100% |
| `examples/MyEscrow.sol` | 100% | 100% | 100% | 100% |

The uncovered branches are guards that cannot be reached (the 512-byte
sentence cap, which the field limits keep at 396; a failed QOR send to a
factory wallet).

```bash
cd contracts && ./install-deps.sh
forge test                          # Layer A
FOUNDRY_PROFILE=ffi forge test -vv  # Layer B: real ML-DSA-87 and the differential test (needs pnpm install)
pnpm install && pnpm test           # TypeScript: SDK, relayer, CLI and web
pnpm seesign --help                 # the CLI signer (testnet keys only)
```

## Built with

All the code in this repository was written during the fest. It uses these
outside libraries and tools, under their own licences:

| Library or tool | Used for | Licence |
|---|---|---|
| [OpenZeppelin Contracts](https://github.com/OpenZeppelin/openzeppelin-contracts) 5.7 | `SafeERC20`, `ReentrancyGuard` in the wallet | MIT |
| [Foundry](https://github.com/foundry-rs/foundry) and [forge-std](https://github.com/foundry-rs/forge-std) | building and testing the contracts | MIT / Apache-2.0 |
| [`@qorechain/sdk`](https://github.com/qorechain/qorechain-sdk), `@qorechain/evm`, `@qorechain/qoresign` | QoreChain accounts, recovery codes, hybrid-signed native transactions, EVM windows (the last two in the spike only) | Apache-2.0 |
| [viem](https://github.com/wevm/viem) | EVM reads, calldata, transactions | MIT |
| [`@noble/post-quantum`](https://github.com/paulmillr/noble-post-quantum) | ML-DSA-87 (FIPS 204) verification off chain and in the FFI tests | MIT |
| [`@scure/base`](https://github.com/paulmillr/scure-base) | bech32 (`qor1…`) addresses | MIT |
| [CosmJS](https://github.com/cosmos/cosmjs) (`@cosmjs/stargate`) | broadcasting native transactions | Apache-2.0 |
| [Hono](https://github.com/honojs/hono) and `@hono/node-server` | the relayer's HTTP API | MIT |
| [tsx](https://github.com/privatenumber/tsx), [TypeScript](https://github.com/microsoft/TypeScript), [Vitest](https://github.com/vitest-dev/vitest) | running, type-checking and testing the TypeScript | MIT / Apache-2.0 / MIT |
| [React](https://github.com/facebook/react), [Vite](https://github.com/vitejs/vite), [esbuild](https://github.com/evanw/esbuild) | the web app, its build, and the Vercel function bundle | MIT |
| [Inter](https://github.com/rsms/inter), [Space Grotesk](https://github.com/floriankarsten/space-grotesk), [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono), via [Fontsource](https://github.com/fontsource/fontsource) | the web app's typefaces, self-hosted (no requests to font services) | OFL-1.1 |

AI: built with Claude Code; see [AI_USAGE.md](AI_USAGE.md).

Licence: [MIT](LICENSE).
