# Phase 0 spike results (qorechain-diana)

Run on 28 November 2026 (UTC) against the public testnet: chain
`qorechain-diana` v3.2.9, EVM chain id 9800, around block 10,926,000. S1 used
the QoreX browser extension **0.4.5** in Chrome 158 on macOS. Raw output of
every run is in [`results/`](results/). Explorer links use
`https://explore.qore.network/tx/<hash>`.

**Verdict: all seven checks pass.** The design in the brief works on diana as
written: QoreX signs the sentence with ML-DSA-87, and a contract that rebuilds
`qorechain-msg-v1|qorechain-diana|` + sentence verifies it with `pqcVerify`
against the key from `pqcKeyStatus`. That was shown end to end in one
transaction ([`0x405f7b54…fc0d`](https://explore.qore.network/tx/0x405f7b54cc8cb292b8e16421db0da26bae98f84c562d1f055b2d74d9ea70fc0d)).

| Account | Role | Address |
|---|---|---|
| Owner, QoreX "Account 2" (Ethereum, coin 60) | wallet owner, S1 signer | `0xbEf70088bFB30C3bc6c89d2eb5aE49080C6F24DC` / `qor1hmmspz9lkvxrh3kgn5htttjfpqxx7fxuzm2yl2` |
| QoreX "Account 1" (coin 118) | funded account B | `qor10nhgexudwpyf37wlmd6wxa5j7nrts65rqvyzf5` |
| Spike account B (testnet only) | deployer, window opener, CLI signer | `0x7B4Be2cD435815335A29598c420A695203fd045c` / `qor10d979n2rtq2nxk3ftxxyyznf2gpl6pzuzkmrnm` |
| SpikeProbe | probe contract | `0x5CDd06F52Bb2F77D8A79aA6507BAaE545a40c746` |

## Summary

| # | Question | Result |
|---|---|---|
| S1 | Does QoreX `signArbitrary` return an ML-DSA-87 signature? | **Pass**: QoreX 0.4.5 declares the capability and returns a 4,627-byte ML-DSA-87 signature (algorithm 1) over `prefix` + text; QoreSign verifies both layers against the key on chain |
| S2 | Does `pqcVerify` accept `qorechain-msg-v1\|qorechain-diana\|` + text? | **Pass** for the QoreX and the CLI signature: true only for the prefixed bytes |
| S3 | Live `pqcKeyStatus` shape | **Pass**: 4 outputs; owner registered, algorithm 1, 2,592-byte key, possession proven |
| S4 | Empty return from an inactive precompile, and our fail-closed guard | **Pass**: `0x` returned; the probe reverts `PrecompileUnavailable` locally and live |
| S5 | Gas | **Pass**: minimal execute 211,598 to 228,674 gas; direct `pqcVerify` tx about 321,000 (estimate) |
| S6 | Limits | **Pass, with a finding**: 30,000,000 / 16,384 as documented, but `pqcVerify` is not capped at 16,384 bytes in `eth_call` |
| S7 | Scoped window from code | **Pass**: the allowed target passes; another recipient and a contract creation are refused |
| — | Precompile addresses in lowercase | **Pass**: the mixed-case spelling does not compile |

## S1: QoreX `signArbitrary`

The local page `s1/index.html` (served by `pnpm s1:serve` on 127.0.0.1 only)
asked QoreX to sign a fixed seven-line test sentence with the owner's Account 2
(Ethereum, coin 60). It never asks for a phrase or key. The owner approved in
QoreX ([`results/s1-signarbitrary.json`](results/s1-signarbitrary.json),
checked by `pnpm s1:check` into [`results/s1-check.json`](results/s1-check.json)).

```text
SeeSign v1 | qorechain-diana
SPIKE TEST ONLY - NOT A REAL ACTION
wallet
0xbEf70088bFB30C3bc6c89d2eb5aE49080C6F24DC
TRANSFER 5.00 fUSD to @alice
0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed
nonce 0 | expires block 99999999
```

| Check | Result |
|---|---|
| `window.qorex.native.capabilities` | `listAccounts`, `connectProofPicksAccount`, `executeRequest`, `signAndBroadcast`, `signDirectAddsPqcLayer`, **`signArbitrary`** |
| Account | `qor1hmmspz9lkvxrh3kgn5htttjfpqxx7fxuzm2yl2`, algo `ethsecp256k1` (coin 60) |
| Returned object | `signatureType: "ml-dsa-87-hybrid"`; `classical` (ADR-36, `eth_secp256k1`, 64 bytes); `pq.algorithmId: 1`; Keplr-style `pub_key` and `signature` fields |
| ML-DSA-87 part | **4,627 bytes** (6,172 base64 characters) |
| Text | 219 bytes, 7 lines, printable ASCII plus LF only, signed unchanged |
| QoreX `verifyArbitrary` | true |
| `@qorechain/qoresign` `verifyMessageWithChain` (both layers, key from chain) | **verified** |
| FIPS 204 verify (`@noble/post-quantum`) with the key from `pqcKeyStatus` | true over `prefix` + text, false over the bare text |

The `@qorechain/qorex-types` 0.1.0 typing for `signArbitrary` is
`Promise<never>` ("refused in current builds"), which is out of date: call
`window.qorex.native.signArbitrary` and cast. How the QoreX approval window
displayed the line breaks and the two full addresses: _to be added from the
owner's report_.

## S2: the message prefix

`pqcVerify` (`0x…0a01`) was called directly with `eth_call` (no window needed)
over the same seven-line test sentence ([`results/s2-verify.json`](results/s2-verify.json)).

| Case | QoreX signature (owner) | CLI signer (account B, SDK `pqcSign`) |
|---|---|---|
| A `qorechain-msg-v1\|qorechain-diana\|` + text | **true** | **true** |
| B bare text, no prefix | false | false |
| C one byte changed (`5.00` to `6.00`) | false | false |
| D someone else's public key | false | false |
| E mainnet chain id in the prefix | false | false |
| F signature truncated to 4,626 bytes | false (no revert) | false (no revert) |

The same holds inside a contract: `SpikeProbe.verifyAndBump` rebuilt the
prefixed bytes on chain and accepted the QoreX signature in tx
[`0x405f7b54…fc0d`](https://explore.qore.network/tx/0x405f7b54cc8cb292b8e16421db0da26bae98f84c562d1f055b2d74d9ea70fc0d)
(`Verified` event, signer `0xbEf7…24DC`).

`pqcVerify` checks plain ML-DSA-87 (FIPS 204, empty context) over exactly the
bytes it is given, so the contract must pass the prefixed bytes. A malformed
signature returns `false` rather than reverting.

## S3: `pqcKeyStatus` shape

Raw `eth_call` to `0x…0a02`, decoded as `(bool, uint8, bytes, bool)` and
cross-checked by SHA-256 against the REST registry
`/qorechain/pqc/v1/account/{qor1}` ([`results/s3-keystatus.json`](results/s3-keystatus.json)).

| Account | Raw bytes | registered | algorithmId | key | possessionProven | REST key matches |
|---|---|---|---|---|---|---|
| Owner (Account 2) | 2,752 | true | 1 | 2,592 B | **true** | yes |
| Account 1 (coin 118) | 2,752 | true | 1 | 2,592 B | true | yes |
| Account B (after registering) | 2,752 | true | 1 | 2,592 B | true | yes |
| `0x…0001` (never used) | 160 | false | 0 | 0 B | false | n/a |

Raw layout for a registered key: `registered` · `algorithmId` · offset `0x80` ·
`possessionProven` · length `0xa20` (2,592) · key. An unknown account returns
160 bytes: `false, 0, 0x, false`, as documented.

**Finding:** the published `@qorechain/evm@0.14.0` declares `pqcKeyStatus` with
three outputs and its `PqcKeyStatus` type has no `possessionProven` (the GitHub
source has four). SeeSign uses its own four-output ABI and never the SDK helper
for this check.

Account B's key was registered with a proof of possession in tx
[`3FBF8A0E…CAFE11`](https://explore.qore.network/tx/3FBF8A0E05DB706C21363A151DD70D0DEE32E4ADE52B17FA5424CC0C34CAFE11)
(classically signed: the bootstrap message, 297,114 gas, 0.1 QOR fee).

## S4: empty return data

- `eth_call` to the inactive AI Risk Score precompile `0x…0b01` and to the
  unused `0x…0a03`: success with empty data `0x`.
- Active list on diana (`/cosmos/evm/vm/v1/params`): `0x…0901`, `0x…0C01`,
  `0x…0a01`, `0x…0a02`.
- `SpikeProbe.keyStatusAt` and `verifyAt` check the answer length (at least 160
  bytes for the key status, exactly 32 for verify). Live: pointed at `0x…0b01`
  both revert `PrecompileUnavailable()`; pointed at `0x…0a02` the key decodes.
- Locally (`forge test`, 9 tests): an empty answer from either precompile, and
  the old three-output shape, revert `PrecompileUnavailable`; unregistered,
  wrong-algorithm and unproven keys revert with their own errors.

## S5: gas

Measured with `eth_estimateGas` and real transactions from account B through
its scoped window ([`results/s5-gas-cli.json`](results/s5-gas-cli.json),
[`results/s5-gas-owner.json`](results/s5-gas-owner.json)). Base fee 100 gwei,
gas price 112.5 gwei. Sentence: the 219-byte S1 text (252 bytes with the prefix).

| What | Gas | Notes |
|---|---|---|
| Minimal execute `verifyAndBump` (key status + prefixed `pqcVerify` + counter + event), CLI signature, first write to the counter | **228,674** used (estimate exact) | calldata 5,028 B; tx [`0x2fbd207f…1b42`](https://explore.qore.network/tx/0x2fbd207f57659936d24eab6c591c79e89f7b2f08f0d86a3a2ef2ead80d151b42); 0.0257 QOR |
| Same, QoreX signature, counter already non-zero | **211,598** used (estimate 216,540) | tx [`0x405f7b54…fc0d`](https://explore.qore.network/tx/0x405f7b54cc8cb292b8e16421db0da26bae98f84c562d1f055b2d74d9ea70fc0d); 0.0238 QOR; the 17,076 difference is the zero-to-non-zero storage write |
| A transaction straight to `pqcVerify` with the key in calldata | 321,010 / 321,220 (estimates) | matches the ~315k another builder reported |
| `pqcVerify` itself, by the documented formula | ~86,500 | 25,000 + 8 per input byte, 7,684-byte input |
| Deploying SpikeProbe | 571,129 | at 100 gwei |

The execute is cheaper than the direct call because the contract reads the
2,592-byte key from `pqcKeyStatus` instead of carrying it in calldata. Sizing
for later phases: gas limit = estimate × 1.25 (285,842 for the first run), and
at a 200 gwei fee cap one such transaction needs about 57,000 uqor of window
`maxValue`; a 20-transaction relayer window needs about 1.2 QOR of `maxValue`.

## S6: limits

`GET /qorechain/pqc/v1/evm_limits`: `tx_max_gas` **30,000,000**,
`precompile_input_max_bytes` **16,384** ([`results/s6-limits.json`](results/s6-limits.json)).

| Input to `pqcVerify` | Random signature | Valid signature (account B) |
|---|---|---|
| 8,004 B (prefix + 512-byte sentence) | false | **true** |
| 16,356 B (just under the cap) | false | **true** |
| 16,388 B (just over the cap) | false | **true** |
| 19,428 B | false | **true** |

**Finding:** the 16,384-byte cap is not enforced on `pqcVerify` in `eth_call`;
inside a transaction it was not tested. It does not matter for SeeSign: a
512-byte sentence makes an 8,004-byte input, and QoreX signs at most 4,096
bytes. We keep sentences under 512 bytes and treat 16,384 as a hard design limit.

## S7: scoped EVM window from code

Opened with `openEvmWindowMsg` from `@qorechain/sdk` 0.14.0, hybrid-signed
(secp256k1 + ML-DSA-87) by account B ([`results/s7-scope.json`](results/s7-scope.json)).

| Step | Result |
|---|---|
| Unscoped window for the deploy (300 blocks, 2 txs, 800,000 uqor) | tx [`61060CB0…EC25`](https://explore.qore.network/tx/61060CB00F548AA611521DF2A4D472631A8EA0B08660290FF20D37B13260EC25), 186,709 gas |
| Deploy SpikeProbe | tx [`0x87a67bbf…5fd8`](https://explore.qore.network/tx/0x87a67bbfc040ffa1bdfc33aba1d9ac2c0c307fbeafaa72b8a1b7bbbc47215fd8) |
| Scoped window (600 blocks, 6 txs, 2,000,000 uqor, `allowedTargets` = probe) | tx [`AF61CF46…F682`](https://explore.qore.network/tx/AF61CF46940405C9C3CF04CA5A9F20933862B89AEF04F2B97AC9828EF662F682), 189,149 gas; replaced the unscoped window |
| `ping()` on the probe | **admitted**, tx [`0xd980e76d…16a3`](https://explore.qore.network/tx/0xd980e76d98252cd0cf69f0c5bce6bc2f2ee331328980aa086e5a9c533f2716a3) |
| 0-value send to `0x…dEaD` | **refused**: "the window does not list 0x…dEaD as an allowed recipient" |
| Contract creation | **refused**: "the window admits listed recipients only, not contract creation" |
| Window read back | `used_txs` 1, `remaining_txs` 5: refused transactions use nothing |

`qore-cli pq status`: the EVM `ping()` reports `tier: classical`,
`reason: evm_lane`; the window-opening transaction reports `tier: pqc`,
`verified: true`. That is why SeeSign's post-quantum check lives inside the
contract.

## Lowercase precompile addresses

The EIP-55 checksum form of `0x…0a01` and `0x…0a02` is all lowercase.
`negative/MixedCaseAddress.sol` (`0x…0A01`) fails with solc error 9429,
"This looks like an address but has an invalid checksum".

## Consequences for Phase 1 and 2

1. `ClearSign.requireSigned` uses its own four-output ABI, requires
   `ret.length >= 160` and the `0x80` offset word, then `registered`,
   algorithm 1 and `possessionProven`.
2. `pqcVerify` must get `qorechain-msg-v1|qorechain-diana|` + sentence, and
   exactly one 32-byte word back; anything else is `PrecompileUnavailable`,
   `false` is `BadPqcSignature`.
3. Budget about 230k gas per PQ-gated action; relayer gas limit = estimate × 1.25.
4. Sentences stay under 512 bytes.
5. Deploys go through a short unscoped window; everything after through scoped ones.
6. A scope refusal is a broadcast error ("does not admit this transaction") and
   costs nothing, so the relayer can classify it before retrying.
7. The SDK's viem chain object does not type-check with current viem; define
   the chain locally.
8. In the web app, check `capabilities.includes("signArbitrary")`, call
   `window.qorex.native.signArbitrary("qorechain-diana", qor1, sentence)`
   directly (the 0.1.0 types say `never`), and send `pq.signature` (base64,
   4,627 bytes) to the contract. A CLI signer with the SDK's `pqcSign` produces
   signatures the same contract accepts, so drills can be scripted.
