# SeeSign contracts

Foundry project. Solidity 0.8.28, EVM `cancun`, optimizer on (200 runs).
OpenZeppelin Contracts v5.7.0 (MIT) for `SafeERC20` and `ReentrancyGuard`;
forge-std v1.17.0 for tests.

| File | What it is |
|---|---|
| [`src/ClearSign.sol`](src/ClearSign.sol) | The QCS-1 library: one pure renderer per action (byte-identical to `sdk/src/qcs1.ts`), `requireSigned` (pqcKeyStatus + pqcVerify, fail closed), `tokenInfo`, lookalike and expiry rules |
| [`src/SeeSignWallet.sol`](src/SeeSignWallet.sol) | The wallet: funds stay inside, every fund-moving or rule-loosening action is a signed sentence; Payee Book with timelock and on-chain lookalike rejection; daily limits; migrate-style upgrade |
| [`src/SeeSignFactory.sol`](src/SeeSignFactory.sol) | Creates wallets and is the single relay entry point (a scoped EVM window lists at most 16 targets) |
| [`examples/MyEscrow.sol`](examples/MyEscrow.sol) | About 30 lines: another contract protecting a release with one `ClearSign.requireSigned` call |

## Run the tests

```bash
./install-deps.sh            # pinned forge-std and OpenZeppelin into lib/ (gitignored)
forge test
forge coverage --report summary
```

Foundry cannot execute QoreChain's precompiles, so the unit tests (Layer A) etch
stand-ins at `0x…0a01` and `0x…0a02` ([`test/utils/Mocks.sol`](test/utils/Mocks.sol)):
a key-status stub with the live four-output shape, and a verifier that accepts
only a stand-in signature bound to the exact key and message. Real ML-DSA-87
signatures are checked in the FFI suite and on diana.

`test/ClearSignVectors.t.sol` runs every QCS-1 conformance vector in
[`../test-vectors/qcs1.json`](../test-vectors/qcs1.json) through the Solidity
renderer; the same file is run against the TypeScript renderer in `sdk/`.

## Order of checks in a signed action

1. paused (where it applies), expiry, nonce;
2. render the sentence from the arguments and the wallet's own state (refuse if
   it cannot be rendered: unknown payee, bad label, token without metadata);
3. the rules that would refuse the action even with a perfect signature
   (balance, daily limit, duplicates, lookalikes, capacity, upgrade target);
4. the ML-DSA-87 signature, then the nonce is used up;
5. state changes, then the external call (checks, effects, interactions).
