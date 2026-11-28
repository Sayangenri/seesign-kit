# SeeSign Kit

Clear signing that the contract itself checks. The wallet contract rebuilds a
human-readable sentence from the call data, and the user's ML-DSA-87 signature
over that exact sentence is verified on chain with QoreChain's `pqcVerify`
precompile. If a compromised interface changes the amount, the recipient or the
action, the rebuilt sentence differs and the signature fails.

Entry for the QoreChain Developer Fest "Build Before Q-Day", Post-Quantum dApp
track. Testnet only: `qorechain-diana`, EVM chain id 9800.

**Status:** Phase 0, the feasibility spike. See [PROGRESS.md](PROGRESS.md) and
[spike/](spike/).

Licence: [MIT](LICENSE).
