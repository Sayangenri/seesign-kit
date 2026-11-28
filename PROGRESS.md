# Progress

Running log for SeeSign Kit, updated at the end of every phase.
Submission deadline: **2 December 2026, 23:59 UTC**.

## Done

- Research (28 Nov): the official docs (docs.qorechain.io, v3.2.6 index), the
  `build-before-qday` workshops, the `qorechain-sdk`, `qoresign` and
  `qorex-integrations` sources, the fest rules, prizes and FAQ, and an overlap
  scan of all 237 project pages on build.qorechain.io.
- Repo hygiene: `.gitignore`, `.env.example`, MIT licence; private repo
  `Sayangenri/seesign-kit` (to be made public before the deadline).
- **Phase 0, feasibility spike (28 Nov): S1 to S7 all pass on diana.** See
  [spike/RESULTS.md](spike/RESULTS.md). QoreX 0.4.5 `signArbitrary` returns a
  4,627-byte ML-DSA-87 signature over `qorechain-msg-v1|qorechain-diana|` +
  text, and a contract that rebuilds those bytes verifies it with `pqcVerify`
  (tx `0x405f7b54…fc0d`, 211,598 gas). Scoped windows admit only the listed
  target and refuse contract creation.

## In progress

- Waiting for the owner's go-ahead to start Phase 1 (QCS-1 spec and vectors).

## Blocked

- Nothing. Open item: the owner's report on how the QoreX approval window
  displayed the S1 sentence (line breaks, full addresses), for RESULTS.md and
  the threat model.

## Decisions

| Date (UTC) | Decision | Why |
|---|---|---|
| 2026-11-28 | Wallet owner is the QoreX Ethereum (coin 60) account `0xbEf70088bFB30C3bc6c89d2eb5aE49080C6F24DC` | Only coin-60 accounts can send EVM transactions, which the classical-only safety functions need |
| 2026-11-28 | The factory is the single relay entry point, so the factory is required | A scoped EVM window accepts at most 16 `allowed_targets`, so the relayer cannot list every wallet |
| 2026-11-28 | Drill 2 is "classical key leaked while a window was open" | On QoreChain a classical key alone cannot send an EVM transaction: opening a window needs the ML-DSA-87 key |
| 2026-11-28 | QCS-1 is printable ASCII (0x20 to 0x7E) plus LF (0x0A) | Addresses go on their own line |
| 2026-11-28 | Audit reports go in `docs/audit/` (dated PDFs), the finding map in `docs/AUDIT.md` | The layout the fest FAQ asks for |
| 2026-11-28 | README cites Crumena, LatticePay, PQ Permit and Qrow as related work | Found in the overlap scan |
| 2026-11-28 | Never cut: the pqcVerify and pqcKeyStatus checks, scoped windows, the two-stage QCAI audit, the test suites, the 3 core drills | Owner's instruction; anything else is cut only with the owner's OK |
| 2026-11-28 | Signed bytes are `qorechain-msg-v1\|qorechain-diana\|` + QCS-1 sentence | S1/S2: exactly what QoreX `signArbitrary` signs and what `pqcVerify` accepts |
| 2026-11-28 | ClearSign uses its own four-output `pqcKeyStatus` ABI and checks the answer's length and offset | The published `@qorechain/evm@0.14.0` ABI has three outputs and no `possessionProven` (S3) |
| 2026-11-28 | Sentences stay under 512 bytes | QoreX signs at most 4,096; a 512-byte sentence is an 8,004-byte `pqcVerify` input, under the 16,384 cap (S6) |
| 2026-11-28 | Gas budget about 230k per PQ-gated action; gas limit = estimate × 1.25 | S5 measured 211,598 to 228,674 for the minimal execute |
| 2026-11-28 | Deploy under a short unscoped window, then use scoped windows only | Scoped windows refuse contract creation (S7) |
| 2026-11-28 | Spike account B (`0x7B4B…045c`) is testnet-only and stays the deployer for now | Registered with proof of possession; its secrets live only in the gitignored `.env` |
