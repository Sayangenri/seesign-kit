# SeeSign Kit

Clear signing that the contract itself checks. The wallet contract rebuilds a
human-readable sentence from the call data, and the user's ML-DSA-87 signature
over that exact sentence is verified on chain with QoreChain's `pqcVerify`
precompile. If a compromised interface changes the amount, the recipient or the
action, the rebuilt sentence differs and the signature fails.

Entry for the QoreChain Developer Fest "Build Before Q-Day", Post-Quantum dApp
track. Testnet only: `qorechain-diana`, EVM chain id 9800.

**Status:** in progress. See [PROGRESS.md](PROGRESS.md). Done so far: the Phase 0
spike on diana ([spike/RESULTS.md](spike/RESULTS.md)), the QCS-1 spec
([SPEC.md](SPEC.md)) with its [conformance vectors](test-vectors/), and the
contracts ([contracts/](contracts/)).

**Audit:** QCAI Stage 1 scored 78/100 (Ethereum (EVM/Solidity) setting); every
finding is answered with a regression test in [docs/AUDIT.md](docs/AUDIT.md).
Stage 2 runs on the final contracts.

Licence: [MIT](LICENSE).
