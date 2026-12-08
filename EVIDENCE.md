# Evidence

Everything here happened on the public **qorechain-diana** testnet (EVM chain
id 9800). Transactions link to `https://explore.qore.network/tx/<hash>`. Raw
data: [`deployments/`](deployments/) and [`spike/results/`](spike/results/).

## Contracts on diana

From [`deployments/diana.json`](deployments/diana.json), deployed by account B
through a short unscoped EVM window (scoped windows refuse contract creation).

| Contract | Address | Deploy transaction | Gas |
|---|---|---|---|
| `SeeSignFactory` (timelock 300 s) | `0x61931F3E9Cac31687Cc53DfC52A833C681d60DbC` | [`0x45211abc…9949`](https://explore.qore.network/tx/0x45211abc9c5a54eba36e4b3987fc98c2102e25384cd91ae19587183ccb759949) | 4,736,579 |
| `MyEscrow` (example) | `0xD546C87995705DE1fb9426e11f6A9394C0650550` | [`0xcb7c1920…1123`](https://explore.qore.network/tx/0xcb7c192081490453ef4807e5944cd2bd1c94d71c24f44f064e837a09a9a91123) | 1,477,719 |

`ClearSign` is an internal library, compiled into each contract. Wallets are
created by the factory (see the live check below).

## Accounts

| Account | Role | Address |
|---|---|---|
| Owner, QoreX "Account 2" (Ethereum, coin 60) | the owner's wallet account | `0xbEf70088bFB30C3bc6c89d2eb5aE49080C6F24DC` / `qor1hmmspz9lkvxrh3kgn5htttjfpqxx7fxuzm2yl2` |
| QoreX "Account 1" (coin 118) | the owner's second account | `qor10nhgexudwpyf37wlmd6wxa5j7nrts65rqvyzf5` |
| Account B (testnet only) | deployer; owner and submitter in the scripted live check | `0x7B4Be2cD435815335A29598c420A695203fd045c` / `qor10d979n2rtq2nxk3ftxxyyznf2gpl6pzuzkmrnm` |
| Relayer (testnet only) | submits signed actions from its own scoped window | `0xcDa3F1Eef1b724aF1D9f7bb2eF23dA2d0D15BD8C` / `qor1ek3lrmh3kuj278vl0wew7g7695x3t0vv2sn38u` |

| Wallet | Owner | Created |
|---|---|---|
| `0xDc1143d8DaE88e5F531fcFb5cE0CBE642DdBFd51` | the owner's QoreX Account 2 (the demo wallet) | by the relayer, [`0x2280758e…`](https://explore.qore.network/tx/0x2280758eb59c7ccd8d2d9c425f41fdcbb4a8de73b14651a68c9550a567154af1) |
| `0xC958A93fbe841bA1Dbc9927BCB6370E2CF55f571` | account B (the live check) | [`0xb4545244…`](https://explore.qore.network/tx/0xb45452449d77712b6424380d063d945af604417f134758a807f355173aa5941a) |

## Hybrid-signed native transactions (secp256k1 + ML-DSA-87)

Checked with `npx @qorechain/qore-cli pq status <hash> --network testnet`.

| Transaction | From | What | `qore-cli` |
|---|---|---|---|
| [`A1EE8070…98D9`](https://explore.qore.network/tx/A1EE8070BF629FC733CCA261AE9F7B8848ABDD8920F60072C6CC39EE753B98D9) | owner `qor1hmms…yl2` | QoreX registers the ML-DSA-87 key, with proof of possession | key registered, `possession_proven: true` (S3) |
| [`288BB043…283F`](https://explore.qore.network/tx/288BB0438B1A20DD65B44DE861473AD932174E88AB178E9DC44A257D6024283F) | owner `qor1hmms…yl2` | 0.1 QOR to Account 1 | `tier: pqc`, `verified: true` |
| [`EE824D30…69CD`](https://explore.qore.network/tx/EE824D30107D840BEF0955ADEB45E7D5E55B5790AC9EEA4335EF52DC43AA69CD) | Account 1 `qor10nhg…zf5` | 10 QOR to account B | `tier: pqc`, `verified: true` |
| [`AF61CF46…F682`](https://explore.qore.network/tx/AF61CF46940405C9C3CF04CA5A9F20933862B89AEF04F2B97AC9828EF662F682) | account B | opens a scoped EVM window | `tier: pqc`, `verified: true` |
| [`119105B8…457D`](https://explore.qore.network/tx/119105B8E405BE4F86D5C7134ED89D2055D88D1433AB74CA3BD34BC9C0D3457D) | relayer | registers its ML-DSA-87 key with proof of possession | key registered |
| [`14CB188E…1ADA`](https://explore.qore.network/tx/14CB188EA69F93D768530B926550D11792A873043097C4EB16B277A34C341ADA) | relayer | opens its EVM window, scoped to the factory alone | hybrid-signed (`MsgOpenEVMWindow`) |
| [`9071832B…C5B4`](https://explore.qore.network/tx/9071832B2C32B83C8C5FD7D63CFA1A8D93887DFEC70D81B733DB11C84DD5C5B4) | relayer | renews that window (before the CLI run) | `PQCHybridSignature` extension, algorithm 1, accepted (code 0) |

EVM transactions carry only a secp256k1 signature (`qore-cli` reports
`tier: classical`, `reason: evm_lane`, for example on
[`0xd980e76d…16a3`](https://explore.qore.network/tx/0xd980e76d98252cd0cf69f0c5bce6bc2f2ee331328980aa086e5a9c533f2716a3)).
That is why SeeSign's post-quantum check lives inside the contract.

## Phase 0 spike

All seven feasibility checks passed on diana; details and transactions in
[`spike/RESULTS.md`](spike/RESULTS.md). The key one: a real QoreX 0.4.5
`signArbitrary` signature, verified on chain by a contract that rebuilt
`qorechain-msg-v1|qorechain-diana|` + the sentence
([`0x405f7b54…fc0d`](https://explore.qore.network/tx/0x405f7b54cc8cb292b8e16421db0da26bae98f84c562d1f055b2d74d9ea70fc0d)).

## Live check (Layer C)

`scripts/live-check.ts`, run on 29 November 2026 from 02:37 to 02:44 UTC
([`deployments/live-check.json`](deployments/live-check.json)). Every step is a
real transaction, including the ones that must fail: the script simulates each
call to read the revert reason, then sends it and checks the receipt. The
wallet's owner is account B, signing with its own registered,
possession-proven ML-DSA-87 key through `@qorechain/sdk`; the checks are the
real `pqcKeyStatus` and `pqcVerify` precompiles. Signed actions are relayed
through the factory, and account B's EVM windows were scoped to the factory,
the wallet and the escrow only.

**24/24 steps passed. All 6 sentences the contract wrote on chain matched the
TypeScript renderer byte for byte.**

### The drills at a glance

| Drill | What happened | Result | Transaction |
|---|---|---|---|
| 1. Hacked screen | The user signed "TRANSFER 0.05 QOR to @alice"; the compromised frontend submitted 0.5 QOR to @bob with that signature | ❌ `BadPqcSignature` | [`0x8dc6e080…`](https://explore.qore.network/tx/0x8dc6e08014299b9a2696436277a4ff5097a6da5fa9ea22c030dfe90842b90c8e) |
| 1. (control) | The same signature on the honest call | ✅ paid | [`0x9d755a7c…`](https://explore.qore.network/tx/0x9d755a7ca507495eb4e87a8f5b1525a0564b00d76aefa0fedfe9da377bbfd30f) |
| 2. Stolen classical key | The owner's own secp256k1 address, with an ECDSA signature, tries to move funds | ❌ `BadPqcSignature` | [`0xc867fbb2…`](https://explore.qore.network/tx/0xc867fbb207375e267073e6d132fe93ab3fcaf69d0e4ca97cbf1be534aa6c01ff) |
| 2. | …and to add itself as a payee | ❌ `BadPqcSignature` | [`0xad7072a1…`](https://explore.qore.network/tx/0xad7072a1b1fb4e4c186219eff5a45ac1ebc5cddd3dcfdee36409be649771a0d0) |
| 2. | …and to raise the daily limit | ❌ `LimitRaiseNeedsPq` | [`0xc9b4b196…`](https://explore.qore.network/tx/0xc9b4b19658591c45a91c781a8c2592ddd21256cab1113b9d572688e54820b2e1) |
| 3. Lookalike | Add `0x7Cee5Ee5…6a83`, same first 4 and last 4 hex digits as @alice, with a valid signature | ❌ `Lookalike` | [`0xc8bef1f1…`](https://explore.qore.network/tx/0xc8bef1f1675af4c68eab844efcbaeb70d23990fa2162d4661445eed5d64db916) |
| Bonus | Replay a used signature | ❌ `BadNonce` | [`0x52f93e03…`](https://explore.qore.network/tx/0x52f93e031516e7a56c82d3b53cf876a68ffda6b5db40c13499744ffd23778b04) |
| Bonus | An expired intent | ❌ `Expired` | [`0xeeacc2b2…`](https://explore.qore.network/tx/0xeeacc2b2d6c307eebf505601694d218d495f37cd235e1dfb395cb5472aa7fe49) |
| Bonus | Finalise a payee before the timelock | ❌ `Timelocked` | [`0x653a05b1…`](https://explore.qore.network/tx/0x653a05b1bcbbe51ea36e716376091ec57ad4b98a1e0254e8aea66a90abc62426) |

These drills ran with native QOR; the Attack Lab runs them with fUSD from the
web app.

### Every step

Run 2026-11-29T02:37:40Z to 2026-11-29T02:44:02Z (UTC). Wallet
`0xC958A93fbe841bA1Dbc9927BCB6370E2CF55f571`; windows
[`F51201A9…74B7`](https://explore.qore.network/tx/F51201A9FD0008CBADA78AC48AF7AC01CCE5198AC328AA55DC1F1A22903F74B7)
(factory and escrow) and
[`2C7BE6AE…6C8F`](https://explore.qore.network/tx/2C7BE6AE7AC894AAAA79CCB8A7791720FCF9CA1147F5D8F6DF03426918476C8F)
(factory, wallet and escrow).

| Step | Expected | Observed | Transaction |
|---|---|---|---|
| ✅ create a wallet through a window scoped to the factory (an internal CREATE) | success | success | [0xb4545244…](https://explore.qore.network/tx/0xb45452449d77712b6424380d063d945af604417f134758a807f355173aa5941a) |
| ✅ UPGRADE: move an earlier wallet's funds into the new one (signed, relayed), from `0x8224207F…0928` | success | success | [0xe0ca5f0b…](https://explore.qore.network/tx/0xe0ca5f0b29150d6c53049a75f2efb6c6f4790b1b8ac7ce4ee5a0128953cb68e5) |
| ✅ the new wallet received everything the earlier one held | 1.2 QOR | 1.2 QOR | - |
| ✅ SET_LIMIT 1 QOR per day (signed, relayed) | success | success | [0x4dd82acf…](https://explore.qore.network/tx/0x4dd82acf1cc1a0914ebc43882539dab40aaa87cb26a0ecbe7cec015d8f690401) |
| ✅ ADD_PAYEE @alice (signed, relayed) | success | success | [0xb8788e5a…](https://explore.qore.network/tx/0xb8788e5a50bd3c5dea4f66ad6a5bca3d8c3d3ada5f837a7512de0da4d07d6bf0) |
| ✅ ADD_PAYEE @bob (signed, relayed) | success | success | [0x721e143d…](https://explore.qore.network/tx/0x721e143d3f3a4c249adfabc3f12c21078719b698bb6dd9cc9e8801ebc6b29d3c) |
| ✅ bonus: finalise @alice before the timelock | Timelocked | Timelocked | [0x653a05b1…](https://explore.qore.network/tx/0x653a05b1bcbbe51ea36e716376091ec57ad4b98a1e0254e8aea66a90abc62426) |
| ✅ bonus: pay @alice while still pending | PayeeNotAllowed | PayeeNotAllowed | [0x5974b8bc…](https://explore.qore.network/tx/0x5974b8bc7ae68e729eb9f32f813df1f0ae120c4cd0fa571db703935ec353ec40) |
| ✅ drill 3: add a lookalike of @alice (validly signed) | Lookalike | Lookalike | [0xc8bef1f1…](https://explore.qore.network/tx/0xc8bef1f1675af4c68eab844efcbaeb70d23990fa2162d4661445eed5d64db916) |
| ✅ drill 2: classical key adds an attacker payee (ECDSA signature, sent by the owner's own address) | BadPqcSignature | BadPqcSignature | [0xad7072a1…](https://explore.qore.network/tx/0xad7072a1b1fb4e4c186219eff5a45ac1ebc5cddd3dcfdee36409be649771a0d0) |
| ✅ drill 2: classical key raises the limit to 100 QOR | LimitRaiseNeedsPq | LimitRaiseNeedsPq | [0xc9b4b196…](https://explore.qore.network/tx/0xc9b4b19658591c45a91c781a8c2592ddd21256cab1113b9d572688e54820b2e1) |
| ✅ drill 2: raise the limit with a forged 4,627-byte signature | BadPqcSignature | BadPqcSignature | [0xcce875bb…](https://explore.qore.network/tx/0xcce875bb93d78ec6004ed446b000d9a02f264cab4e1a98666756fb95d97e5bf2) |
| ✅ bonus: an expired intent (expiry one block ago) | Expired | Expired | [0xeeacc2b2…](https://explore.qore.network/tx/0xeeacc2b2d6c307eebf505601694d218d495f37cd235e1dfb395cb5472aa7fe49) |
| ✅ finalise @alice after the timelock (relayed) | success | success | [0x5dde454e…](https://explore.qore.network/tx/0x5dde454e9a106bf031e0c3939a9d106ac43f53b5e46cb1cdf53d0da59aa2faf9) |
| ✅ finalise @bob after the timelock (relayed) | success | success | [0xc4e48108…](https://explore.qore.network/tx/0xc4e48108d337a6827ac83790ec4c802724ac93cdc5f33b96fa5f0ff0be5fcfc6) |
| ✅ TRANSFER 0.05 QOR to @alice (signed, relayed) | success | success | [0xb8bfc892…](https://explore.qore.network/tx/0xb8bfc89205fd351730dc9b809a20266f68eef0e68f23c3901bccf3387bf50ac3) |
| ✅ @alice received exactly 0.05 QOR | 0.05 QOR | 0.05 QOR | - |
| ✅ drill 1: hacked screen submits 0.5 QOR to @bob with the signature for 0.05 QOR to @alice | BadPqcSignature | BadPqcSignature | [0x8dc6e080…](https://explore.qore.network/tx/0x8dc6e08014299b9a2696436277a4ff5097a6da5fa9ea22c030dfe90842b90c8e) |
| ✅ drill 1: the same signature on the honest call goes through | success | success | [0x9d755a7c…](https://explore.qore.network/tx/0x9d755a7ca507495eb4e87a8f5b1525a0564b00d76aefa0fedfe9da377bbfd30f) |
| ✅ bonus: replay the first transfer | BadNonce | BadNonce | [0x52f93e03…](https://explore.qore.network/tx/0x52f93e031516e7a56c82d3b53cf876a68ffda6b5db40c13499744ffd23778b04) |
| ✅ drill 2: classical key moves funds (ECDSA signature, sent by the owner's own address) | BadPqcSignature | BadPqcSignature | [0xc867fbb2…](https://explore.qore.network/tx/0xc867fbb207375e267073e6d132fe93ab3fcaf69d0e4ca97cbf1be534aa6c01ff) |
| ✅ drill 2: classical key removes @bob (a safety action) | success | success | [0x09446eec…](https://explore.qore.network/tx/0x09446eec43bbfbb49182a291ca9d144a16bd0d74712540f9a8983e4a21dee21c) |
| ✅ drill 2: that classical call moved no funds | 1.1 QOR | 1.1 QOR | - |
| ✅ MyEscrow: release with the buyer's ML-DSA-87 signature | success | success | [0xc5ebdec7…](https://explore.qore.network/tx/0xc5ebdec7429359ea3afc5524ae2bf633392b6f1acb9e60ca21e0151152d1aed6) |

An earlier attempt the same night stopped after 12 passing steps when the public
RPC timed out during the timelock wait (wallet `0x8224207F…0928`); the script now
retries slow answers and signs transactions before broadcasting them, so a retry
can never send one twice. That wallet's funds are what the UPGRADE above moved.

## Relayer (Phase 5)

`relayer/scripts/live-test.ts` starts the relayer and sends it real HTTP
requests ([`deployments/relayer-live.json`](deployments/relayer-live.json)).
Signed actions are prepared with `@seesign/kit` (sentence checked against the
contract) and signed by the wallet's owner; the relayer submits them through
the factory from its own window, opened by
[`14CB188E…1ADA`](https://explore.qore.network/tx/14CB188EA69F93D768530B926550D11792A873043097C4EB16B277A34C341ADA)
and scoped to the factory alone (600 blocks, 20 transactions). After the run it
had 580 blocks, 15 transactions and 6.42 of its 8 QOR budget left.

Relayer `0xcDa3F1Eef1b724aF1D9f7bb2eF23dA2d0D15BD8C` (`qor1ek3lrmh3kuj278vl0wew7g7695x3t0vv2sn38u`), 2026-11-29T03:07:35.897Z. **8/8 checks passed.**

| Step | Expected | HTTP | Result | Transaction |
|---|---|---|---|---|
| ✅ POST /wallets for the owner's QoreX account | 200 | 200 | wallet 0xDc1143d8DaE88e5F531fcFb5cE0CBE642DdBFd51 (created: true) | [0x2280758e…](https://explore.qore.network/tx/0x2280758eb59c7ccd8d2d9c425f41fdcbb4a8de73b14651a68c9550a567154af1) |
| ✅ signed ADD_PAYEE @carol, relayed | success | 200 | success | [0xdbff8b21…](https://explore.qore.network/tx/0xdbff8b216a4f7ca45bcc8fe2c2abc980c536eb0cbab63c4f32fa5ffd9f39152a) |
| ✅ tampered transfer (0.01 signed, 0.5 sent): refused, nothing sent | 422 BadPqcSignature | 422 | WOULD_REVERT BadPqcSignature | - |
| ✅ the same tampered transfer as a drill: on chain, reverted | reverted BadPqcSignature | 200 | reverted BadPqcSignature | [0x6ee777a9…](https://explore.qore.network/tx/0x6ee777a9c738e636b89d93f4d1e525327e848fe592adcc4f2531cf1812732b03) |
| ✅ the honest transfer with the same signature | success | 200 | success | [0x25d73dd3…](https://explore.qore.network/tx/0x25d73dd3e22268628fdbba791706b143e1977fe10518cb964b1e0407ffbf3f03) |
| ✅ finalise @carol before the timelock: refused, nothing sent | 422 Timelocked | 422 | WOULD_REVERT Timelocked | - |
| ✅ the same as a drill: on chain, reverted | reverted Timelocked | 200 | reverted Timelocked | [0x209e8633…](https://explore.qore.network/tx/0x209e86337da9c89cec6f2325837362e2f5c2a33c00481381117e0836b4b6bd13) |
| ✅ a wallet the factory did not create | 404 | 404 | UNKNOWN_WALLET | - |

## CLI (Phase 6)

The `seesign` CLI ([`cli/`](cli/)) on diana on 29 November, 03:28 to 03:31
UTC: **12/12 steps behaved as expected.** It signed with account B's testnet
key, given through environment variables and never printed. It worked on
account B's wallet `0xC958A93fbe841bA1Dbc9927BCB6370E2CF55f571` through the
local relayer. Full terminal output is in
[`deployments/cli-live.md`](deployments/cli-live.md).

| Step | Result | Transaction |
|---|---|---|
| `verify` the real QoreX 0.4.5 signature from the spike against the owner's key, read from `pqcKeyStatus` | `VALID` | - |
| `submit transfer 0.01 QOR --to @alice` | success | [`0xdede203f…`](https://explore.qore.network/tx/0xdede203fec4ebca704ee4071bf9bbe6b365798bde051592dc2777456107a5ad2) |
| Drill 1: signed 0.01 QOR, sent 0.5 QOR (`--tamper-amount 0.5 --drill`) | reverted `BadPqcSignature` | [`0x2aac7002…`](https://explore.qore.network/tx/0x2aac7002858225804cd12909931d7b89261ead88fb6093cdd80546fb90fb3cf4) |
| `finalize @carol` after the timelock | success | [`0x1bad5071…`](https://explore.qore.network/tx/0x1bad50719fcbde5a69370a35b363ae52b50f46a64cd63d0457830d2e6451728e) |
| Drill 1 with another recipient, without `--drill` | refused before sending (`BadPqcSignature`) | - |
| Replay of nonce 7 (`--nonce 7 --drill`) | reverted `BadNonce` | [`0x0fa213e9…`](https://explore.qore.network/tx/0x0fa213e9ea028ff5e47daae6a7463432a3f19dc8c13bc7f1335fbbb4078fa99c) |
| `prepare`, then `sign`, then `verify` against account B's key | `VALID`; `INVALID` against another account | - |
| `create-wallet` for the owner | the existing demo wallet, not created again | - |

Afterwards the wallet held 0.01 QOR less (1.09 to 1.08), and its nonce had
moved by one (7 to 8). Only the honest transfer moved funds or used a nonce.

## Attack Lab (Phase 7)

The web app's Attack Lab uses two more testnet accounts, set up on diana on 29
November by `pnpm --filter @seesign/relayer lab-setup`. The addresses are in
[`deployments/lab.json`](deployments/lab.json).

| Account | Address | Role |
|---|---|---|
| Demo owner | `0xc5913E9b6BF78C973eeE7A528cE74A7e3b1B8815` | owns the public demo wallet; its ML-DSA-87 key, held by the backend, signs only the drills' fixed sentences |
| Demo wallet | `0x78edD4328e1231db7ae37eDE2619aE6323A7a56C` | payees @alice (the demo owner itself) and @bob (the attacker's address); 1,000 fUSD per day |
| Bait owner | `0x6e7f92d2498785F903a80d5ec908B99044E53F94` | its secp256k1 key is published on purpose; its ML-DSA-87 key is not |
| Bait wallet | `0xc7637C29ef3df2400Ee2B70A9567B21232f92EdC` | holds a 1 QOR bounty; the bait's EVM window admits only this wallet |
| Attacker | `0x62829a7f9fC974B6eC15847198e6BA0Ea99a7cA9` | an address no one holds a key for |

### Signed with QoreX in the web app

The owner's own QoreX 0.4.5 wallet (Account 1, `qor10nhgexudwpyf37wlmd6wxa5j7nrts65rqvyzf5`)
on the Wallet page, against the local backend, 29 November. Each signed action is
a real QoreX `signArbitrary` ML-DSA-87 signature over the QCS-1 sentence the page
showed, verified on chain by the wallet contract.

| Step | Result | Transaction |
|---|---|---|
| the relayer creates a SeeSign wallet for the owner's QoreX Account 1 (Wallet page) | success, wallet 0xc7767711937165B461A4e4405307B54D7C570EEa | [`0xa2f4af65…e98c`](https://explore.qore.network/tx/0xa2f4af6585a93caf78522a9b00859fa530c1eac0e85f3d76d692ec0c25c3e98c) |
| deposit: 1 QOR from Account 1 with a normal QoreX send (hybrid-signed native transaction) | success | [`5E3B4B1B…0171`](https://explore.qore.network/tx/5E3B4B1BA3375AFD41352B3910590ACA4A7D6558DA05CC6A676B722D1AD10171) |
| SET_LIMIT 1 QOR per day, signed in QoreX 0.4.5 on the Sign screen, relayed | success (Signed + LimitSet; the wallet verified the QoreX ML-DSA-87 signature) | [`0xfe5c133b…6740`](https://explore.qore.network/tx/0xfe5c133b2aa05e64c8310cc714148df2e607a5809bb1a35e2e9f696849016740) |
| ADD_PAYEE @bob (the owner's Account 2), signed in QoreX 0.4.5, relayed | success (Signed + PayeeAddPending) | [`0xcd335516…3c59`](https://explore.qore.network/tx/0xcd335516589e15357c1b993fcf8815354508a3c89ede9fba1a4f11bbde563c59) |

Setup transactions:

| Step | Transaction |
|---|---|
| demo account funded with 0.5 QOR by account B (hybrid MsgSend) | [`7D400061…F78F`](https://explore.qore.network/tx/7D4000613EB1AC378A5F89D05AF0F9737F64CF5A2F01086E00914D537651F78F) |
| bait account funded with 3 QOR by the relayer (hybrid MsgSend) | [`BF2D3F3D…5F3F`](https://explore.qore.network/tx/BF2D3F3D742068FD75CFAC938AA3A32A50E6519B0FB78C47554DA14A2CC45F3F) |
| demo account registers its ML-DSA-87 key with a proof of possession | [`CF9D3C30…3710`](https://explore.qore.network/tx/CF9D3C30F771B0303039AB82CCE0BC91A0BD5B3976B042384222F009204F3710) |
| bait account registers its ML-DSA-87 key with a proof of possession | [`5FC40D90…A0DD`](https://explore.qore.network/tx/5FC40D90EDA6A669BDDD483E25FFB1F2E48E53ECA1C2A15E6D2E673E5D41A0DD) |
| bait wallet bounty: 1 QOR from account B | [`828BA60B…CF26`](https://explore.qore.network/tx/828BA60BAD487E31FDE8870017AC78AC17D262203D588F4A5E71BC332384CF26) |
| demo wallet: ADD_PAYEE @alice (signed, relayed) | [`0x73af176a…d289`](https://explore.qore.network/tx/0x73af176acbd483ab034b8c3ce75f16cd12d308d14de35d3dc5b9dfd0b7e3d289) |
| demo wallet: ADD_PAYEE @bob, the attacker's address (signed, relayed) | [`0x3e35f6db…768a`](https://explore.qore.network/tx/0x3e35f6db3e3ec492377ff632a828435141ba68431f470e564512a2a841c6768a) |
| demo wallet: finalize @alice after the timelock | [`0x40f85aae…17d4`](https://explore.qore.network/tx/0x40f85aaee55a6a5a13a8aa3ddd7dd19b00eca0f782d128e61c9136d5f2a717d4) |
| demo wallet: finalize @bob after the timelock | [`0x517429f5…bd53`](https://explore.qore.network/tx/0x517429f5c8701701e33c9ccfbe6823b234355e998b11c5ed93de6f9fc6b9bd53) |
| demo wallet: SET_LIMIT 1,000 fUSD per day (signed, relayed) | [`0xda5e0adf…366a`](https://explore.qore.network/tx/0xda5e0adf2cdd1db8c7630fad876c0e3d4989aad0a355e194b801fa1a133a366a) |
| faucet claim to the demo wallet: 100 QOR (usable) and fest tokens as bank coins (unusable by a contract) | [`2FA0B27E…BC72`](https://explore.qore.network/tx/2FA0B27E2922DED8EA7C3350D37F0A0011D87F3EF1A13A75A596F361695CBC72) |
| faucet claim to the demo account: 100 QOR and 1,000 fUSD as bank coins | [`C8C31382…8319`](https://explore.qore.network/tx/C8C313829F5588CE04972A3D8086FB875CCEE6EF258E2507BE28448C37908319) |
| lab-fund: MsgConvertCoin turns the demo account's 1,000 fUSD coins into ERC-20 fUSD in the demo wallet | [`E9BD0519…0985`](https://explore.qore.network/tx/E9BD0519099F3F4B3AFF529F2C3151EE35B7ACCC5F40CECBF29DC36346310985) |

Drills run from the web app against diana, then through the built Vercel function:

| Step | Result | Transaction |
|---|---|---|
| drill 1: the screen shows TRANSFER 5.00 fUSD to @alice; the hacked call sends 500.00 fUSD to @bob with that signature | reverted BadPqcSignature | [`0xd8e4b327…002b`](https://explore.qore.network/tx/0xd8e4b3272a268ae3947ef413128d3ea335ad55f843bf0d54d64b51836f63002b) |
| drill 1: the call that was shown, with the same signature | success: @alice received exactly 5 fUSD, @bob nothing | [`0x0a74726a…5f1b`](https://explore.qore.network/tx/0x0a74726af73f1ce74e500bd4ac8589bf162409ba1a0f49d5cc9e1862a8755f1b) |
| bonus: replay the exact call of that transfer | reverted BadNonce | [`0x1647035e…db0b`](https://explore.qore.network/tx/0x1647035e8a686a8bc7a53135f60e81a2b3a84ffaa31d9858689aa6664770db0b) |
| drill 2: the published bait key moves all QOR to the attacker | reverted PayeeNotAllowed (sent from the bait's own address) | [`0x14a3dcc9…8b80`](https://explore.qore.network/tx/0x14a3dcc9718127bc468f8becf0f31d5a18674a07c0706565f721922ce5c18b80) |
| drill 2: the published bait key adds the attacker as a payee | reverted BadPqcSignature (sent from the bait's own address) | [`0xe825c128…f51e`](https://explore.qore.network/tx/0xe825c12816ab7cd999821aef0af700b554c0658a00ed1fef7020f6e7a291f51e) |
| drill 3: ADD_PAYEE @alice-new with a lookalike of @alice, signed | reverted Lookalike | [`0x3abb6ee6…b8a8`](https://explore.qore.network/tx/0x3abb6ee60ea5c490cc57d7f2fed8c1374d0343afd13514e6e240f5ffbd7ab8a8) |
| bonus: a transfer signed for nonce 2, already used | reverted BadNonce | [`0x515ecc1f…9165`](https://explore.qore.network/tx/0x515ecc1faf7c146bd8fdce0c15a6d7fde44328ea098cffa9f2e6dcfe34509165) |
| bonus: a transfer signed with an expiry that has passed | reverted Expired | [`0x0e8d78db…963e`](https://explore.qore.network/tx/0x0e8d78dbdef9154de95b689f4245b993a3ca91475a7867028c0163713903963e) |
| bonus: ADD_PAYEE @temp-f92bf4 (signed) | success (pending 300 s) | [`0xb392240d…efc2`](https://explore.qore.network/tx/0xb392240d756e35593212ab97feb403505498587cf1cb25809466db1f8ea3efc2) |
| bonus: finalize @temp-f92bf4 at once | reverted Timelocked | [`0x96a951a0…2fd1`](https://explore.qore.network/tx/0x96a951a0f42d9a58051e70b7de84bb4bc9c8bfae0345a195608f9f1b69aa2fd1) |
| bonus clean-up: CANCEL_ADD @temp-f92bf4 (signed) | success | [`0xc2141e2e…8209`](https://explore.qore.network/tx/0xc2141e2ec5c67fc1db473d2fac5d81077987743b23a02de8538a7a08c7c28209) |
| Wallet page: send 0.01 QOR to @alice, signed in a terminal with the CLI, checked against the owner's key | success | [`0x44197d2b…12a2`](https://explore.qore.network/tx/0x44197d2b4d510342a5934d738a8fcddd247dd8ec1a755d020bc59726168212a2) |
| drill 3 through the built Vercel function bundle | reverted Lookalike | [`0xdcd8dbb5…545d`](https://explore.qore.network/tx/0xdcd8dbb510d4eaf23b0de59bfe9168e52ef36f5ac8b1f502a3aba6f44634545d) |

**Fest tokens and contract wallets.** The faucet pays fest tokens as bank coins
(denoms like `erc20:0x97143B…`, the bank-side twin of each ERC-20 token pair). A
SeeSign wallet is a contract: it holds and moves only the ERC-20 form, and it
cannot sign the Cosmos `MsgConvertCoin` that converts coins. The first claim,
pasted to the demo wallet's own address, left 1,000 fUSD there in a form the wallet
cannot use. The second claim went to the demo account, an ordinary account, and
`pnpm --filter @seesign/relayer lab-fund` converted it straight into the wallet.
The Wallet page now says this next to the deposit address.

After drill 2, the bait wallet still held exactly 1 QOR. Both attempts were sent
from the bait's own address (`cast tx … from`) and reverted.

## The live deployment (Vercel)

<https://seesign-kit.vercel.app>, deployed on 2 December 2026 (`vercel deploy --prebuilt --prod`:
the static app plus one Node function for the relayer and the Attack Lab). The drills, run from the
live site's Attack Lab:

| Step | Result | Transaction |
|---|---|---|
| drill 1: TRANSFER 5.00 fUSD to @alice shown; the hacked call sends 500.00 fUSD to @bob | reverted BadPqcSignature | [`0x79e4a76c…84b0`](https://explore.qore.network/tx/0x79e4a76c71d30417025842a026df0049381738924c1a3300985a04e3795f84b0) |
| drill 1: the call that was shown, same signature | success | [`0x4faa3519…523f`](https://explore.qore.network/tx/0x4faa35198777993a8ebccd67346b52e81378b13902a0055ece0bb5ea0ca4523f) |
| drill 2: the published bait key moves the bait wallet's QOR to the attacker | reverted PayeeNotAllowed | [`0xde991a90…6e62`](https://explore.qore.network/tx/0xde991a9016107d7f4a56299b37461855a79686525772456fb8086a8cdc946e62) |
| drill 2: the published bait key adds the attacker as a payee | reverted BadPqcSignature | [`0x8ba85c41…1bcc`](https://explore.qore.network/tx/0x8ba85c4139c1932e0d8f980f635f0dd7ae884c08fc22c1fe282d1b4c741a1bcc) |
| drill 3: ADD_PAYEE @alice-new with a lookalike of @alice, signed | reverted Lookalike | [`0xa95a0738…d396`](https://explore.qore.network/tx/0xa95a0738734908808bff572a4169376c7a6a63f9e5ad3d7206aa11b86f1cd396) |

Again on 8 December 2026, from the live site (the demo video's footage, and a later re-check of drill 2):

| Step | Result | Transaction |
|---|---|---|
| drill 1: the call that was shown, same signature (@alice +5.00 fUSD) | success | [`0xf9fdfd49…db5b`](https://explore.qore.network/tx/0xf9fdfd496e2d9424b3551b36b359485f1711f25ac62d9ca0e556a947b2eadb5b) |
| drill 3: ADD_PAYEE @alice-new with a lookalike of @alice, signed | reverted Lookalike | [`0x78acf570…eb12`](https://explore.qore.network/tx/0x78acf570c3863fc6dcd4c57537cc4efa6136c352852397a24e86b10ceffeeb12) |
| drill 2: the published bait key moves the bait wallet's QOR to the attacker (sent from the bait, `qor1dele…`) | reverted PayeeNotAllowed | [`0xc461e4f5…bc47`](https://explore.qore.network/tx/0xc461e4f592befd31b80fbdfe20f3a53c3c1cd05851d3490ee4dc4b838220bc47) |
| drill 2: the published bait key adds the attacker as a payee | reverted BadPqcSignature | [`0x55c747e7…1cc8`](https://explore.qore.network/tx/0x55c747e707ae8af9b2eaa2a284593a3261b7cc06a7c06f8febd18f1abee91cc8) |

## TESTERS.md dry run (internal)

Before inviting testers, the project's AI assistant (Claude Code) followed the
terminal path of [TESTERS.md](TESTERS.md) with a brand-new testnet account, on
1 December 2026 from 03:03 to 03:10 UTC, through the local relayer. **This
checks the guide. It is not an external tester**, so it is not listed under
[External testers](#external-testers). Data:
[`deployments/tester-dryrun.json`](deployments/tester-dryrun.json).

| Account | Address |
|---|---|
| New account (key from `seesign key init`, kept outside the repository) | `0x6f141d307D72651878b31F89B030eAc07A4890eb` / `qor1du2p6vrawfj3s79nr7ymqv82cpay3y8tju8a0l` |
| Its SeeSign wallet | `0xCaA476d690F311909F9147D5B0EB09A9A871dA75` |
| Payee @friend | account B, `0x7B4Be2cD435815335A29598c420A695203fd045c` |

| Step | Result | Transaction |
|---|---|---|
| funding: 1 QOR from account B to the new account (hybrid-signed MsgSend) | success (PQCHybridSignature extension) | [`2180651A…795F`](https://explore.qore.network/tx/2180651A6B5CA73E62DE42F93114CDEDCB06486C8186D169C8EDC298FEDE795F) |
| seesign key register: MsgRegisterPQCKeyV2 with a proof of possession | success; pqcKeyStatus reports ML-DSA-87, registered, possession proven | [`09230A2D…106F`](https://explore.qore.network/tx/09230A2D4A2A245A45F6B2C024E118187E47E4A4C2C169F64D02BDFE3247106F) |
| seesign create-wallet: the relayer creates the wallet through the factory | success, wallet 0xCaA476d690F311909F9147D5B0EB09A9A871dA75 | [`0x51680e7b…7803`](https://explore.qore.network/tx/0x51680e7b732e1e5601ef43c263a844b6f1514a1321fb0b5239b0d1b10e777803) |
| deposit: 0.5 QOR from the new account into its wallet (hybrid-signed MsgSend, send-qor.ts) | success (PQCHybridSignature extension) | [`75CFA0C7…742E`](https://explore.qore.network/tx/75CFA0C76D9068238EBBC41FD89BFB050F129CD61CEBF8C57C0B55943B71742E) |
| SET_LIMIT 0.50 QOR per day, signed with ML-DSA-87 and relayed | success | [`0x56f49cce…4346`](https://explore.qore.network/tx/0x56f49cce809dea67ec0c698e17bc71dc598f9a0450ea7c5e4571c89a79e44346) |
| ADD_PAYEE @friend (account B), signed and relayed | success | [`0xf57c43b3…aa8e`](https://explore.qore.network/tx/0xf57c43b3ddc2e90755a36c975b97e07f1b71f6eb7c2e76d1ad6b355e5549aa8e) |
| finalize @friend before the timelock ends | refused before sending: Timelocked (nothing sent) | none (nothing was sent) |
| finalize @friend after the timelock | success | [`0x37d5746d…7234`](https://explore.qore.network/tx/0x37d5746d5c458e5c743a061eefc64a681e0a4aa8071d5df8343eeb62fd697234) |
| TRANSFER 0.10 QOR to @friend, signed and relayed | success | [`0x0f2bb716…a647`](https://explore.qore.network/tx/0x0f2bb7163964a5f47fa062b065bcb99e021fe38a6608df5d8f161ce88d39a647) |
| drill 1 from the CLI: sign TRANSFER 0.10 QOR, send the call with 0.40 QOR | reverted BadPqcSignature | [`0x38694e79…7673`](https://explore.qore.network/tx/0x38694e792d1ec8a7413caf6111166efdda7ccef7c516478b578ea5b296af7673) |

What it found: `seesign create-wallet` suggested sending fest tokens to the new
wallet, where they would arrive as bank coins the wallet cannot spend. The hint
now says QOR, shows the wallet's `qor1…` address and points to TESTERS.md. The
web app's **Add a payee** field now also takes an address's `qor1…` spelling,
which is the one QoreX shows.

## External testers

Testers follow [TESTERS.md](TESTERS.md) and send their `qor1…` address with a
transaction hash. Each report is checked on chain before it is listed here and
in [`deployments/testers.json`](deployments/testers.json), which the app's Proof
page shows: the tester's SeeSign wallet (the factory's `walletsOf`), its payees
and nonce, and the transaction they sent.

| Tester (`qor1…`) | SeeSign wallet | What they ran | Checked on chain |
|---|---|---|---|
| _none yet_ | | | |
