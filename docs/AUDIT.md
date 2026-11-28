# Audit

SeeSign Kit's contracts go through the two-stage QCAI audit of the QoreChain
dashboard [Contract Auditor](https://dashboard.qorechain.io/audit), with the
**Ethereum (EVM/Solidity)** setting in both stages. An AI audit is a fast
second look, not a formal audit; it does not replace a human review before
mainnet.

| Stage | Date (UTC) | What was audited | Score | Risk | Findings | Report |
|---|---|---|---|---|---|---|
| 1 | 2026-11-28 20:11 | [`audit/stage1-source.sol`](audit/stage1-source.sol): ClearSign, SeeSignWallet, SeeSignFactory, MyEscrow at commit `6bf94f6` | **78/100** | Medium | 5 (1 High, 2 Medium, 1 Low, 1 Info) | [`audit/stage1-2026-11-28.pdf`](audit/stage1-2026-11-28.pdf) |
| 2 | _to be run on the final contracts_ | | | | | |

Quantum readiness reads "not scored for this setting". That is expected for
Solidity: on the EVM the ML-DSA-87 check is done by the chain's precompiles,
which the next section explains.

## Post-quantum design

| Where | Precompile call | What it protects | Tests |
|---|---|---|---|
| `ClearSign.keyStatus` | `pqcKeyStatus(owner)` at `0x…0a02` | The key used is the one registered on chain for the owner, as ML-DSA-87 (algorithm 1), with a proof of possession. Fails closed on an empty answer (inactive precompile), the old three-output shape, or any other layout | `test_requireSigned_KeyNotRegistered`, `_WrongAlgorithm`, `_KeyNotProven`, `test_requireSigned_emptyKeyStatusFailsClosed`, `test_keyStatus_oldThreeFieldShapeFailsClosed` |
| `ClearSign.requireSigned` | `pqcVerify(pubkey, sig, "qorechain-msg-v1\|qorechain-diana\|" + sentence)` at `0x…0a01` | The owner's signature covers exactly the sentence the contract built from the call's own arguments. `false` is `BadPqcSignature`; anything but one 32-byte word is `PrecompileUnavailable` | `test_requireSigned_*`, `test_drill1_hackedScreen_BadPqcSignature`, `test_transfer_tampered*`, `test_requireSigned_emptyVerifyFailsClosed`, `test_requireSigned_dirtyVerifyAnswerFailsClosed` |
| `SeeSignWallet._consume` | both, through `requireSigned` | `transfer`, `addPayee`, `setLimit`, `upgrade`, `removePayeeSigned`, `cancelAddSigned`: nothing moves funds, adds a payee, raises a limit or migrates without the owner's ML-DSA-87 signature | `test/SeeSignWallet.t.sol`, `test_drill2_stolenClassicalKey_cannotMoveFundsOrAddPayees` |
| `SeeSignFactory.createWallet` | `pqcKeyStatus` | A wallet is only created for an owner whose key is registered, ML-DSA-87 and proven | `test_createWallet_ownerWithoutKey_KeyNotReady`, `test_createWallet_unprovenKey_KeyNotReady` |
| `MyEscrow.release` | both | The release pays exactly the balance and the seller the buyer signed for | `test/MyEscrow.t.sol` |

Unit tests use stand-ins etched at the precompile addresses (Foundry cannot run
them); the same calls were run against the real precompiles on diana in the
Phase 0 spike ([`spike/RESULTS.md`](../spike/RESULTS.md)).

## Stage 1 findings

The auditor's line numbers do not match the pasted file (line 323, for
example, is inside `checksum`), so each finding is matched by its description.

| # | Severity | Finding | What it refers to | Response | Change | Regression tests |
|---|---|---|---|---|---|---|
| 1 | High | Missing access control on critical functions: "ensure the logic enforces that newLimit is less than or equal to the current dailyLimit" | `SeeSignWallet.setLimit` has no `msg.sender` check | **By design, not a vulnerability.** Signed actions are authorised by the owner's ML-DSA-87 signature over the contract-built sentence, not by the sender (so the relayer can submit them). Raising a limit without that signature reverts `BadPqcSignature`. The classical key's only path, `setLimitClassical`, already enforces `newLimit <= dailyLimit` (`LimitRaiseNeedsPq`). The access model is now spelled out in NatSpec. | `83225ec` (NatSpec) | `test_audit1_raisingALimitNeedsTheOwnersPqSignature`, `testFuzz_audit1_noRaiseWithoutTheOwnersSignature`, `testFuzz_audit1_classicalKeyCanOnlyLower` |
| 2 | Medium | Potential overflow in the daily spending calculation | `_recordSpend`: `_spent[token] += amount` | **False positive.** Solidity 0.8 arithmetic is checked, and `amount <= remainingToday(token)` is checked first, so the running total never exceeds the limit. Even at `type(uint256).max` it reaches the limit exactly, without overflow. | `83225ec` (NatSpec) | `test_audit2_spentReachesTheLargestLimitWithoutOverflow`, `testFuzz_audit2_spendingIsCheckedAgainstTheLimitFirst` |
| 3 | Medium | Unchecked return values from external calls | (no specific call named) | **False positive.** Every external call's result is checked; see the table below. | none | `test_audit3_erc20TransferResultIsChecked`, `test_audit3_nativeSendResultIsChecked`, `test_audit3_upgradeReportsATokenItCouldNotMove` |
| 4 | Low | Unbounded loop in `_removeFrom` | Removal from the Payee Book or the pending list | **Bounded.** The book holds at most `MAX_PAYEES` = 16 entries (`MAX_PENDING` = 4 of them pending), and at most `MAX_TOKENS` = 8 tokens carry a limit, which bounds the upgrade loop. Removing the last-scanned entry of a full book costs under 120,000 gas. | `83225ec` (NatSpec) | `test_audit4_bookIsCappedAndRemovalGasIsBounded`, `test_addPayee_tooManyPending_BookFull` |
| 5 | Info | Potential front-running of `finalizeAdd` | `finalizeAdd` is callable by anyone | **Harmless, by design.** It only ends a timelock the owner already signed for: before `readyAt` it reverts for everyone, afterwards the result is the same whoever calls, it cannot be repeated, and the owner can cancel the add until then. | `83225ec` (NatSpec) | `test_audit5_finalizeAddByAnyoneIsHarmless`, `test_audit5_aCancelledAddCannotBeFinalized` |

### Every external call and how its result is handled (finding 3)

| Call | Where | On failure | Test |
|---|---|---|---|
| `pqcKeyStatus` staticcall | `ClearSign.keyStatus` | `PrecompileUnavailable` (call failed, under 160 bytes, or not the v3.2.4 layout) | `test_requireSigned_emptyKeyStatusFailsClosed`, `test_keyStatus_oldThreeFieldShapeFailsClosed` |
| `pqcVerify` staticcall | `ClearSign.requireSigned` | `PrecompileUnavailable` (call failed, not exactly 32 bytes, not 0 or 1); `false` is `BadPqcSignature` | `test_requireSigned_emptyVerifyFailsClosed`, `test_requireSigned_dirtyVerifyAnswerFailsClosed` |
| token `decimals()` / `symbol()` | `ClearSign.tokenInfo`: 50,000 gas cap, copies at most 32 / 320 bytes | `TokenMetadataUnavailable` | `test_tokenInfo_noMetadataRefused`, `_eoaRefused`, `_bytes32SymbolRefused`, `_hugeSymbolRefused`, `_decimalsAbove255Refused` |
| ERC-20 `transfer` | `SeeSignWallet._send`, through SafeERC20 | reverts `SafeERC20FailedOperation` | `test_audit3_erc20TransferResultIsChecked` |
| native send | `SeeSignWallet._send` | `TransferFailed` | `test_audit3_nativeSendResultIsChecked` |
| `balanceOf` / `trySafeTransfer` per token in an upgrade | `SeeSignWallet.upgrade` | the token is skipped with `UpgradeTokenSkipped`; the rest still moves, and the token stays in the old wallet under the owner's control | `test_audit3_upgradeReportsATokenItCouldNotMove`, `test_upgrade_skipsBrokenTokenAndMovesTheRest` |
| native send in an upgrade | `SeeSignWallet.upgrade` | `TransferFailed` (cannot happen: every factory wallet accepts QOR) | none (unreachable) |
| `isWallet` / `owner()` on the upgrade target | `SeeSignWallet.upgrade` | typed calls revert; a non-factory or foreign wallet is `BadUpgradeTarget` | `test_upgrade_notAFactoryWallet_BadUpgradeTarget`, `test_upgrade_walletOfAnotherOwner_BadUpgradeTarget` |
| the wallet call in `relay` | `SeeSignFactory.relay` | the wallet's revert is bubbled up unchanged | `test_relay_bubblesTheWalletsError` |

## Found by our own tooling before Stage 1

`forge lint` ran on the first draft; these were fixed before it was audited.

| Lint | Where | Fix | Test |
|---|---|---|---|
| return-bomb | `ClearSign.tokenInfo` | gas-capped staticcall in assembly that copies at most 32 or 320 bytes | `test_tokenInfo_hugeSymbolRefused` |
| calls-loop (a DoS on upgrade) | `SeeSignWallet.upgrade` | `try` / `trySafeTransfer`: skip a misbehaving token and emit `UpgradeTokenSkipped` | `test_upgrade_skipsBrokenTokenAndMovesTheRest`, `test_upgrade_skipsTokenWhoseTransferReturnsFalse` |
| require-revert-in-loop, uninitialized-local | `ClearSign` label and symbol checks | validate, then revert once; explicit initialisation | the conformance vectors |

Accepted, with reasons: **block-timestamp** (the timelock and the UTC day use
timestamps; seconds of validator skew do not matter at those scales),
**arbitrary-send-eth** (recipients are payees the owner signed into the book,
or factory-verified wallets of the same owner), **reentrancy-events** in the
factory (the only external call before the event is the constructor of our own
wallet).

## Stage 2

To be run on the final contracts, after the remaining phases, with the same
setting; target 80 or more. The input will be rebuilt with
`contracts/script/audit-bundle.sh`, and the result and any new findings will be
added here.
