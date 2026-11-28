# Progress

Running log for SeeSign Kit, updated at the end of every phase.
Submission deadline: **2 December 2026, 23:59 UTC**.

## Done

- Research (28 Nov): the official docs (docs.qorechain.io, v3.2.6 index), the
  `build-before-qday` workshops, the `qorechain-sdk`, `qoresign` and
  `qorex-integrations` sources, the fest rules, prizes and FAQ, and an overlap
  scan of all 237 project pages on build.qorechain.io.
- Repo hygiene: `.gitignore`, `.env.example`, MIT licence.

## In progress

- Phase 0: feasibility spike S1 to S7 on `qorechain-diana` (see `spike/`).

## Blocked

- Nothing yet.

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
