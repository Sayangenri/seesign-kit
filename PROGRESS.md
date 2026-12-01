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

- **Phase 1, the QCS-1 spec (28 Nov):** [SPEC.md](SPEC.md) with the grammar,
  field rules, refusal rule and error order, signing and wallet rules, and a
  worked example with exact bytes for all six actions.
  [test-vectors/qcs1.json](test-vectors/qcs1.json): 50 render-or-refuse
  vectors and 7 lookalike vectors. The TypeScript reference renderer
  (`sdk/src/qcs1.ts`) passes all of them, plus a 5,000-case seeded fuzz and a
  check that SPEC.md's examples match the vectors byte for byte (83 tests).

- **Phase 2, the contracts (28 Nov):** `contracts/` (Foundry).
  `ClearSign.sol` (library), `SeeSignWallet.sol`, `SeeSignFactory.sol`,
  `examples/MyEscrow.sol`. 120 Layer A tests pass, including the Solidity
  run of all 47 Solidity conformance vectors (byte-identical to the
  TypeScript renderer on the first run) and drills 1 to 3. Coverage of `src`:
  100% lines, 96% branches; the uncovered branches are guards that cannot be
  reached (`SentenceTooLong` within the field limits; a failed native send to
  a factory wallet). Sizes: wallet 18.8 KB, factory 21.7 KB (limit 24 KB).
  Stage 1 audit input ready: `docs/audit/stage1-source.sol`.

- **QCAI Stage 1 (28 Nov, 20:11 UTC):** 78/100, risk Medium, 5 findings (1
  High, 2 Medium, 1 Low, 1 Info), run by the owner with the Ethereum
  (EVM/Solidity) setting. None was a vulnerability: 2 by design, 2 false
  positives, 1 bounded by design. Each has regression tests
  (`contracts/test/AuditStage1.t.sol`, 11 tests, 4 of them fuzz) and the access
  model is now explicit in NatSpec. Mapping in [docs/AUDIT.md](docs/AUDIT.md);
  report in `docs/audit/stage1-2026-11-28.pdf`. Contracts: 131 tests pass.

- **Phase 3, testing (28 Nov):**
  - Layer A: 138 Foundry tests, now with a renderer fuzz suite (any input gives
    a well-formed sentence with the action's fixed line count, or a QCS-1
    refusal; amounts read back exactly) and wallet invariants (funds leave only
    through PQ-verified transfers to book payees; the nonce moves by exactly one
    per verified action; payees only after a verified add and its timelock).
  - Layer B (`FOUNDRY_PROFILE=ffi`): a real FIPS 204 verifier behind
    `pqcVerify` through FFI; every flow with real ML-DSA-87 signatures; the real
    QoreX 0.4.5 signature from the spike passes the same check. The
    TypeScript-vs-Solidity differential test: 2,000 random cases per run,
    17,000 checked across seeds with no mismatch.
  - Layer C: contracts deployed to diana (`deployments/diana.json`).
    `scripts/live-check.ts` (29 Nov, 02:37 to 02:44 UTC): **24/24 steps
    passed**, drills 1 to 3 and the bonus drills as real transactions, and
    6/6 sentences the contract wrote on chain matched the TypeScript
    renderer. A wallet created through a window scoped to the factory proved
    internal CREATE works under a scoped window. Hashes in EVIDENCE.md.
  - CI: `.github/workflows/ci.yml` runs Layers A and B and the TypeScript
    suite on every push; green on GitHub.

- **Phase 4, the SDK (29 Nov):** `@seesign/kit` in `sdk/`. `renderIntent`,
  `messageToSign`, `signWithQoreX` (capability, network and account checks;
  a missing `signArbitrary` points to the CLI signer), encoders for every
  wallet and factory function, generated ABIs (CI checks they match the
  contracts), diana constants (checked against `deployments/diana.json`),
  local ML-DSA-87 verification, and `prepare()`, which refuses to continue
  unless the TypeScript sentence equals the deployed contract's own sentence.
  137 tests; a read-only smoke check against the live wallet passes.

- **Phase 5, the relayer (29 Nov):** `relayer/` (Hono, Node). Its own testnet
  account (`0xcDa3…BD8C`, funded by the owner with 20 QOR, key registered with
  proof of possession), its own EVM window scoped to the factory alone,
  renewed with a cooldown; simulation before every send; Attack Lab drills put
  refused calls on chain on purpose; rate limits, validation, a balance floor,
  `/health`. 21 unit tests; live on diana over HTTP, 8/8 checks passed. It
  created the owner's demo wallet `0xDc1143d8DaE88e5F531fcFb5cE0CBE642DdBFd51`.

- **Phase 6, the CLI signer (29 Nov):** `seesign` in `cli/`.
  - `sign` signs only well-formed QCS-1 sentences for diana. It shows the
    sentence first, asks before signing, and prints a 4,627-byte ML-DSA-87
    signature.
  - `verify` checks a signature against the account's key from
    `pqcKeyStatus`.
  - `prepare`, `submit`, `finalize`, `wallet` and `create-wallet` go through
    the relayer.
  - `submit` runs the drills: `--tamper-amount`, `--tamper-to`, `--nonce` and
    lookalike payees, with `--drill` to put the refusal on chain.
  - The testnet key comes from environment variables or a mode-600 key file
    that git cannot commit. A warning never to use a real mnemonic prints
    whenever a key is loaded.
  - 30 tests, in CI. Live on diana: 12/12 steps behaved as expected (honest
    transfer, drill 1 on chain, refused before sending, replay, finalize, the
    real QoreX signature verified against the chain).

## In progress

- **Phase 7, the web app and the Attack Lab (29 Nov).**
  - **Built and tested locally against diana:**
    - `web/` (Vite + React): Home, Wallet, the Sign screen (with a plain-English explanation; Hindi and Bengali were removed on 1 Dec at the owner's request), Attack Lab and Proof, with the testnet banner;
    - the Attack Lab backend in the relayer;
    - the demo and bait accounts, set up on chain;
    - the Vercel build (static app + one Node function), checked locally with a real drill.
  - **Run from the browser:** every drill. Drill 1 used the brief's amounts: 5.00 fUSD shown, 500.00 fUSD sent, refused with `BadPqcSignature`, then the shown call went through. Also drills 2 and 3, the three bonus drills (a true replay of drill 1's transfer), a send signed on the Sign screen with a CLI signature, and the owner's own QoreX 0.4.5 signatures on the Wallet page.
  - **Tests:** relayer 38, web 6, all in CI with the production build.
  - **UI redesign (owner's request):**
    - Patterns studied: Safe, Uniswap, Rabby and Aave.
    - What changed: a dark design system with one accent gradient; a sticky header with a live network badge and the account pill; a home page whose demo card flips between the honest sentence and the hacked one; a wallet dashboard (token list with daily-limit meters, Payee Book contact cards with timelock rings, a send card, deposit guidance); a stepped sign screen; an Attack Lab with a session scoreboard and threat-tagged drill cards; and a Proof page with stat tiles and outcome badges.
    - Checked at desktop and phone widths, with drill 1 rerun on chain.
  - **Waiting on the owner:** the go-ahead for the Vercel deploy (on hold at the owner's request), then a Vercel login, `vercel link` and the env script.
- **Phase 8, testers (1 Dec).**
  - [TESTERS.md](TESTERS.md): faucet, key, wallet, deposit and limit, payee and
    timelock, send, one attack, then the report. It explains why testers use QOR:
    the faucet pays fest tokens as bank coins, which a wallet contract cannot
    spend or convert.
  - A dry run of its terminal path with a brand-new account on diana: 10 steps,
    all as expected, including a finalize refused before sending (`Timelocked`)
    and drill 1 refused on chain (`BadPqcSignature`). It is labelled internal,
    not an external tester ([EVIDENCE.md](EVIDENCE.md#testersmd-dry-run-internal)).
    It found a CLI hint that suggested sending fest tokens to a new wallet;
    fixed.
  - The web app's Add a payee field takes `qor1…` addresses (QoreX shows
    those); `relayer/scripts/send-qor.ts` sends hybrid-signed QOR.
  - **Waiting:** external testers. They need the public link, so the deploy
    comes first.
- **Phase 9, QCAI Stage 2.** The input is ready:
  [docs/audit/stage2-source.sol](docs/audit/stage2-source.sol), the deployed
  contracts (no source change since the deploy at `0922467`, which includes the
  Stage 1 answers). **Waiting:** the owner's run with the same setting (target
  80 or more); then the report goes in `docs/audit/` and the findings in
  docs/AUDIT.md.
- **Phase 10, docs (1 Dec).** Done: the README first screen and sections,
  [THREAT_MODEL.md](THREAT_MODEL.md), [AI_USAGE.md](AI_USAGE.md), TESTERS.md,
  the honest limits, and the featured image
  ([docs/featured.png](docs/featured.png), 1600 × 900, from the app's home
  page). **Waiting:** the demo link (deploy), the video link, the Stage 2 score,
  testers, and making the repository public (the owner).

- **The SDK on npm (1 Dec):** [`@seesign/kit` 0.1.0](https://www.npmjs.com/package/@seesign/kit),
  ES modules with type declarations, published by the owner through npm's
  staged publishing (approved with 2FA). A fresh install from npm renders the
  drill 1 sentence, reads a live key from diana, and passes a strict TypeScript
  check. npm also lists `0.0.0-stage`, the placeholder staged publishing makes
  for a new name; `latest` is 0.1.0.

## Blocked

- External testers need the public demo link; the Vercel deploy waits on the
  owner's login.
- Open item: the owner's report on how the QoreX approval window displayed the
  S1 sentence (line breaks, full addresses), for RESULTS.md and the threat
  model.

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
| 2026-11-28 | QCS-1 prints the token's address on its own line, not only its symbol | Anyone can deploy a token named `fUSD`; the address is what the signature must bind |
| 2026-11-28 | Labels are lower-case ASCII `[a-z0-9._-]`, 1 to 32 bytes, unique, never starting with `0x` | No homoglyphs, no `Bob`/`bob` pairs, no label that reads like an address, no field that can fake a line |
| 2026-11-28 | Amounts use `,` thousands separators and at least two decimals | A 5 is easy to tell from a 500 or a 5,000 when reading the sentence |
| 2026-11-28 | `UPGRADE` migrates funds to a new factory wallet of the same owner; no proxy | No `delegatecall` or storage-layout risk, a simpler audit; the new wallet is held by the same ML-DSA-87 key |
| 2026-11-28 | Safety actions (`REMOVE_PAYEE`, `CANCEL_ADD`, lowering a limit) accept the classical owner key or a PQ signature | They cannot move funds; the PQ form lets them go through the relayer too |
| 2026-11-28 | The TypeScript reference renderer was written in Phase 1 | It produced the vectors' exact bytes; in Phase 4 it becomes the SDK's `renderIntent` |
| 2026-11-28 | `ClearSign` is an internal library (inlined) | Reusable by any contract with one import (see `MyEscrow`); no linking at deploy time |
| 2026-11-28 | In signed actions every other check runs before the signature check | An action that would fail anyway is refused cheaply with a clear error; the signature is checked last, then the nonce is used up, then funds move |
| 2026-11-28 | Drill 1 runs with a fUSD daily limit of at least 500 | So the tampered 500 fUSD call reaches the signature check and fails with `BadPqcSignature`, not `OverDailyLimit` |
| 2026-11-28 | Daily limits reset per UTC day (`block.timestamp / 1 days`) | Simple and predictable; validator time skew of seconds does not matter at this scale |
| 2026-11-28 | Payee Book: at most 16 entries, at most 4 pending; at most 8 tokens with limits | Bounds every loop (lookalike checks, upgrade) and the gas of each action |
| 2026-11-28 | `pause` and `unpause` are classical owner calls; a pause freezes transfers, adds, finalising, raising limits and upgrades | They cannot move funds. A stolen classical key can toggle the pause but every signed action still needs the ML-DSA-87 key. Recorded as a known limit for the threat model |
| 2026-11-28 | An upgrade skips a token that will not report or send its balance, and emits `UpgradeTokenSkipped` | One misbehaving token must not trap the others (found by `forge lint`, calls-loop) |
| 2026-11-28 | The wallet exposes `preview*` views that return the exact sentence | The web app and SDK can show the contract's own sentence, and cross-check it against the TypeScript renderer |
| 2026-11-28 | `createWallet` is permissionless but needs the owner's registered, possession-proven key | The relayer onboards users without their sending an EVM transaction; a wallet does nothing without the owner's signatures |
| 2026-11-28 | The Stage 1 audit input bundles our four contracts and imports OpenZeppelin instead of inlining it | So the auditor reviews our code; `contracts/script/audit-bundle.sh` rebuilds it for Stage 2 |
| 2026-11-28 | FFI tests live in `contracts/test-ffi` under a separate `ffi` profile | A plain `forge test` never runs shell commands |
| 2026-11-28 | The differential test batches: Solidity writes every case to a file, one FFI call checks them all in TypeScript | 2,000 cases in about 3 seconds instead of one process per case |
| 2026-11-28 | The scripted live check uses account B as wallet owner and submitter | B has its own registered, possession-proven ML-DSA-87 key, so every drill runs unattended with real signatures; the owner's QoreX wallet is used in the web app and the Attack Lab |
| 2026-11-28 | Live-check payees are the owner's two QoreX accounts | Test transfers come back to the owner instead of being burned |
| 2026-11-29 | Scripts retry slow RPC answers and sign each transaction before broadcasting it | The first live run died on a public-RPC timeout; signing first makes a retried broadcast idempotent (same hash) |
| 2026-11-29 | A live-check run moves what an earlier run left behind into its new wallet with a signed UPGRADE | Reuses the funds instead of stranding them, and shows UPGRADE live |
| 2026-11-29 | `prepare()` reads the contract's `preview*` sentence and refuses to sign on any difference from the TypeScript renderer | Two independent renderers must agree before the user is asked to sign: the differential test, live in the browser |
| 2026-11-29 | The SDK defines its own QoreX types instead of using `@qorechain/qorex-types` | That package types `signArbitrary` as `Promise<never>`, which is out of date |
| 2026-11-29 | The SDK is browser-safe (no Node `Buffer`; bech32 from `@scure/base`) | The web app imports it directly |
| 2026-11-29 | The relayer is a Hono app | The same app runs as a Node server and as a Vercel function next to the web app, so judges can reach it without another host |
| 2026-11-29 | The relayer simulates every call and sends a failing one only as an explicit drill with an expected drill error | No gas is wasted on refusals, yet the Attack Lab can still put each refusal on chain with a hash |
| 2026-11-29 | Window renewals have a 120-block cooldown | Caps the relayer's spending whatever the traffic; per-client rate limits are in memory only |
| 2026-11-29 | One wallet per owner through the relayer (`POST /wallets` returns the existing one) | Stops wallet spam; owners can still create more through the factory directly |
| 2026-11-29 | The CLI loads its key from `SEESIGN_MNEMONIC` (throwaway testnet phrase), then `SEESIGN_PRIVATE_KEY` + `SEESIGN_PQC_RECOVERY_CODE`, then a key file | Environment variables or a local file, as the brief asks. The phrase option signs for a QoreX test account; the key file needs no shell setup |
| 2026-11-29 | The CLI refuses a key file that git would commit, and writes its own outside the repository (`~/.config/seesign/key.json`, mode 600) | "No secrets in git", enforced by the tool rather than only by `.gitignore` |
| 2026-11-29 | `sign` signs only QCS-1 sentences for diana; `verify` accepts any text | A signer that signs anything is a blind-signing tool. Verifying free text lets the CLI check QoreX signatures such as the spike's |
| 2026-11-29 | The CLI checks the RPC's chain id (9800) before every chain read | Testnet only: a mis-set RPC cannot point it at another chain |
| 2026-11-29 | `submit` exits 0 only when the outcome is the expected one: success for an honest call, the expected wallet error for a drill | Drills can be scripted, and an accepted tampered call shows up as a failure |
| 2026-11-29 | Drill 2 (leaked classical key) is not a CLI command | It needs the owner's own EVM address and window; it stays in `scripts/live-check.ts` and the web app |
| 2026-11-29 | The QoreX hint says `pnpm seesign` in this repository, not `npx seesign` | The CLI is not on npm, so `npx seesign` outside the repository would run whatever npm package has that name |
| 2026-11-29 | The Attack Lab runs on a public demo wallet whose owner key the backend holds; that key signs only fixed drill sentences | Anyone can run every drill with one click and no setup. The fixed sentences cannot move funds anywhere but to the demo account's own address |
| 2026-11-29 | Drill 2 uses a bait account whose secp256k1 key is published, with its own window scoped to the bait wallet | The stolen classical key really can send transactions; the wallet still refuses (`PayeeNotAllowed`, `BadPqcSignature`). Its ML-DSA-87 key stays private |
| 2026-11-29 | In drill 1 the attacker's address is already in the book as @bob | An address outside the book is refused even earlier (`PayeeNotAllowed`); with @bob, only the signature can stop the tampered call |
| 2026-11-29 | The demo wallet's @alice is the demo account itself | Drill 1's honest transfers stay recoverable instead of leaving the demo |
| 2026-11-29 | The relayer signs again with the next nonce when another instance took its nonce, and answers "pending" after its receipt wait | Several serverless instances share one account; a request must end inside the function's time limit |
| 2026-11-29 | Vercel gets a prebuilt Build Output (static app + one esbuild-bundled Node function), deployed with `vercel deploy --prebuilt` | The workspace TypeScript (with `.ts` imports) is bundled once, the same way locally and in CI |
| 2026-11-29 | The owner runs the Vercel login and the key upload | They use the owner's account and send testnet secrets to Vercel; `web/scripts/vercel-env.sh` never prints them |
| 2026-11-29 | Fest tokens reach a SeeSign wallet through `MsgConvertCoin`, signed by an ordinary account, never by a bank send to the wallet | The faucet pays bank coins (`erc20:0x…`); a contract can only use the ERC-20 form and cannot sign the conversion. `lab-fund` converts the demo account's coins straight into the demo wallet |
| 2026-11-29 | API responses carry `cache-control: no-store` | A cached lab state showed the demo wallet empty after it was funded |
| 2026-11-29 | The UI's look is original: patterns borrowed from well-known Web3 apps, with no brand assets; fonts are self-hosted and icons are drawn for SeeSign | Keeps the fest's originality rule. The page makes no third-party requests, apart from the testnet RPC and REST it reads |
| 2026-12-01 | The TESTERS.md dry run is listed as internal, never as an external tester | It checks the guide; only people outside the project count as testers |
| 2026-12-01 | TESTERS.md uses QOR, not fest tokens | The faucet pays fest tokens as bank coins; a wallet contract cannot spend or convert them, and QoreX cannot send `MsgConvertCoin` |
| 2026-12-01 | The Add a payee field also accepts `qor1…` addresses | QoreX shows testers the `qor1…` spelling; the signed sentence still prints the 0x form |
| 2026-12-01 | QCAI Stage 2 audits the deployed contracts as they are | No contract source changed after the deploy (`0922467`), which already had the Stage 1 answers; a change now would mean redeploying and redoing the evidence |
| 2026-12-01 | The featured image is a screenshot of the app's own home page (headless Chrome, reduced motion, cropped to 1600 × 900) | It shows the real product and its real numbers, with no mock-up |
| 2026-12-01 | The SDK is published on npm as `@seesign/kit`, under the owner's `seesign` organization | The owner's choice; it matches the name in the code, the docs and the video. `pnpm publish` swaps the workspace's TypeScript entry points for `dist/` |
