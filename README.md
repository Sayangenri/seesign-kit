# SeeSign Kit

[![CI](https://github.com/Sayangenri/seesign-kit/actions/workflows/ci.yml/badge.svg)](https://github.com/Sayangenri/seesign-kit/actions/workflows/ci.yml)

Clear signing that the contract itself checks. The wallet contract rebuilds a
human-readable sentence from the call data, and the user's ML-DSA-87 signature
over that exact sentence is verified on chain with QoreChain's `pqcVerify`
precompile. If a compromised interface changes the amount, the recipient or the
action, the rebuilt sentence differs and the signature fails.

Entry for the QoreChain Developer Fest "Build Before Q-Day", Post-Quantum dApp
track. Testnet only: `qorechain-diana`, EVM chain id 9800.

**Status:** in progress. See [PROGRESS.md](PROGRESS.md). Done so far: the Phase 0
spike on diana ([spike/RESULTS.md](spike/RESULTS.md)), the QCS-1 spec
([SPEC.md](SPEC.md)) with its [conformance vectors](test-vectors/), the
contracts ([contracts/](contracts/)), the test suites, the live check on
diana ([EVIDENCE.md](EVIDENCE.md)), the SDK ([sdk/](sdk/)), the relayer
([relayer/](relayer/)), the CLI signer ([cli/](cli/)), and the web app with the
Attack Lab ([web/](web/), running locally; the Vercel deploy is next).

**Audit:** QCAI Stage 1 scored 78/100 (Ethereum (EVM/Solidity) setting); every
finding is answered with a regression test in [docs/AUDIT.md](docs/AUDIT.md).
Stage 2 runs on the final contracts.

## Tests

| Layer | What | Count |
|---|---|---|
| A: logic | Foundry, precompile stand-ins etched at `0x…0a01` / `0x…0a02`: every action and revert path, the three drills, renderer fuzz, wallet invariants, all QCS-1 vectors | 138 tests (fuzz 512 runs, invariants 128 × 48 calls) |
| B: real ML-DSA-87 | Foundry with FFI: a real FIPS 204 verifier behind `pqcVerify`, real signatures for every flow, and a real QoreX 0.4.5 signature | 7 tests |
| B: differential | The TypeScript and Solidity renderers on random inputs, byte for byte | 2,000 cases per CI run (17,000 checked, no mismatch) |
| TypeScript | The SDK ([sdk/](sdk/)): every QCS-1 vector, 5,000-case seeded fuzz, SPEC.md examples, encoders, QoreX signing, `prepare`, the real QoreX signature | 137 tests |
| CLI | The `seesign` signer ([cli/](cli/)): input rules, key loading and the git guard, `sign` and `verify` (including the real QoreX signature), `submit` with every drill, against a fake chain and relayer | 30 tests |
| Relayer and Attack Lab | Relay rules, window renewal, rate limits; every drill's calls and signatures (real ML-DSA-87), the bait's refusals, the clean-up rules | 38 tests |
| Web | The explanations in English, Hindi and Bengali, the sentence view (it changes no text), signature parsing, the proof data | 6 tests |
| C: live | The happy path and every drill as real transactions on qorechain-diana, real precompiles, real ML-DSA-87 | 24/24 steps passed; 6/6 on-chain sentences matched the TypeScript renderer; relayer 8/8; CLI 12/12; Attack Lab drills 2, 3 and bonus from the web app ([EVIDENCE.md](EVIDENCE.md)) |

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
pnpm install && pnpm test           # TypeScript: SDK, relayer and CLI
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

Licence: [MIT](LICENSE).
