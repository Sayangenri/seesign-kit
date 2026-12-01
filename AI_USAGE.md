# How AI was used

SeeSign Kit was built with **Claude Code**, Anthropic's coding agent (in the
Claude desktop app, model Claude Opus 5.5), working as the lead engineer under
the owner's direction. This file says what the AI did, what the owner did, and
how the AI's work was checked. The product itself uses no AI when it runs.

## Who did what

| | The owner | Claude Code |
|---|---|---|
| **Brief** | Provided the brief: the problem, the post-quantum usage map, eleven phases (0 to 10) with "Done when" checks, the drills, and the rules (testnet only, no secrets in git, honest claims, what may never be cut) | Proposed a plan for each phase, with the exact commands for the Phase 0 spike |
| **Decisions** | Approved every phase before it started ("Start Phase N"). Chose the wallet-owner account, the private repository, the UI redesign, and when to deploy | Proposed options, and recorded every decision with its reason in [PROGRESS.md](PROGRESS.md#decisions) |
| **Research** | | Read QoreChain's documentation, the `build-before-qday` workshops, the `qorechain-sdk`, `qoresign` and `qorex-integrations` sources and the fest rules, and scanned all 237 fest project pages for overlap |
| **Code** | | Wrote all of it: the contracts, every test suite, the SDK, the relayer, the CLI, the web app and the scripts |
| **Actions tied to the owner's identity** | Approved every QoreX signature (the Phase 0 spike, the Wallet page), claimed faucet funds, funded the relayer and account B, ran QCAI Stage 1 in the QoreChain dashboard (and runs Stage 2), published the SDK to npm (login, 2FA and the staged-release approval), made the repository public, and owns the Vercel login, the video and the testers | Did everything that used testnet-only keys from the gitignored `.env`: deployments, live checks, the relayer, the Attack Lab setup, the tester dry run |
| **Testing by hand** | Created a SeeSign wallet with their own QoreX account in the web app, and signed a limit and a payee with it | Ran every drill in the browser and from the CLI, and checked the layout at desktop and phone widths |
| **Docs** | Asked for explanations (the folders, where post-quantum is used, the money flow, why addresses have two spellings) and for changes | Wrote SPEC, EVIDENCE, AUDIT, PROGRESS, README, TESTERS, THREAT_MODEL and this file |

The repository's history has no hand edits: every commit was made through
Claude Code and carries its `Co-Authored-By: Claude` trailer (37 commits when
this was written, the first on 28 November at 18:49 UTC). The owner steered through reviews, decisions
and instructions.

## The workflow

1. **Phases with gates.** Eleven phases, from a feasibility spike (Phase 0) to
   the docs (Phase 10). A phase started only after the owner's go-ahead and the
   previous phase's checks.
2. **Each phase:** research, a plan shown to the owner, code, tests, a live run
   on diana, then evidence, docs, a commit, and CI on GitHub.
3. **Rails for the AI.**
   - Testnet only.
   - Keys only in the gitignored `.env` or a mode-600 key file, and never
     printed.
   - The AI never typed a password, never asked for a recovery phrase, and
     never clicked a wallet approval or a cookie banner.
   - Outward-facing steps were left to the owner: the deploy login, making the
     repository public, posting to testers.

## How the AI's work was checked

The rule was: trust a test, a transaction or a second implementation, not the
AI's word.

- **Two independent renderers.** The sentence is written once in TypeScript and
  once in Solidity. They must agree byte for byte on:
  - 57 conformance vectors;
  - a 5,000-case seeded fuzz;
  - 2,000 random differential cases on every CI run (17,000 checked, no
    mismatch).

  In the app and the CLI, `prepare()` refuses to ask for a signature unless the
  contract's own `preview*` sentence matches.
- **Real cryptography in tests.** Layer B puts a real FIPS 204 verifier behind
  `pqcVerify` and checks real ML-DSA-87 signatures, including one QoreX made.
- **Everything claimed is on chain.** Each result in [EVIDENCE.md](EVIDENCE.md)
  has a transaction hash on diana.
- **A second AI reviewed the contracts.** QoreChain's QCAI Contract Auditor
  (Stage 1: 78/100). Every finding has a written answer and a regression test
  ([docs/AUDIT.md](docs/AUDIT.md)).
- **Tooling.** `forge lint`, coverage (100% of lines in the contracts), and type
  checks on every package.
- **A fresh-account dry run** of [TESTERS.md](TESTERS.md), before any tester
  saw it.

## Where the AI got it wrong, and what caught it

| What went wrong | Caught by | Fix |
|---|---|---|
| The published `@qorechain/evm` 0.14.0 ABI gives `pqcKeyStatus` three outputs; the live chain returns four | The Phase 0 spike, against diana | `ClearSign` uses its own ABI and checks the answer's length and layout |
| The `@qorechain/qorex-types` typing for `signArbitrary` is out of date | The spike's real QoreX call | The SDK defines its own QoreX types |
| The first faucet claim went to the demo wallet's own address, and its fest tokens arrived as bank coins the wallet can't spend. The AI's deposit guidance was wrong about this | The Attack Lab showing an empty fUSD balance | `lab-fund` converts coins with `MsgConvertCoin`; the Wallet page and TESTERS.md explain it |
| A cached API answer showed the funded demo wallet as empty | Checking the page against the chain | `cache-control: no-store` on every API answer |
| The redesigned layout overflowed sideways at 1,024 px | Browser checks at several widths | Every grid track uses `minmax(0, …)` |
| The Proof page counted 4 QoreX signatures instead of 2 | Comparing the page with EVIDENCE.md | A stricter filter |
| `seesign create-wallet` suggested sending fest tokens straight to a new wallet | The TESTERS.md dry run | The hint now says QOR and points to TESTERS.md |
| The SDK could not be published as it was: its entry points were TypeScript source, and `dianaChain`'s type could not be written to a declaration file | Building and installing the packed package in an empty project before publishing | A `dist/` build with type declarations, swapped in at publish time; an explicit `Chain` type. The published `@seesign/kit` was installed fresh from npm and checked |

## What still needs a human

- **Translations.** The Hindi and Bengali explanations on the Sign screen were
  written by the AI. Native speakers should review them. The signed sentence is
  always the English ASCII text.
- **A professional audit** before any use beyond the testnet.
- **QoreX's approval window.** Someone has to look at how it lays out the
  sentence's line breaks and long addresses.

## Size

At the time of writing:

- about 11,500 lines of source (contracts, SDK, relayer, CLI, web app, scripts);
- about 4,300 lines of tests;
- the Phase 0 spike (1,000 lines), kept in `spike/`.
