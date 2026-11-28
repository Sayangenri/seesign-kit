# Phase 0 spike

Throwaway code that proved the risky assumptions on the live `qorechain-diana`
testnet before any real code was written. It stays in the repo so every result
in [RESULTS.md](RESULTS.md) can be reproduced. Nothing here is production code,
and nothing here holds funds.

Testnet only: `qorechain-diana`, EVM chain id 9800.

## What is here

| Path | What it does |
|---|---|
| `src/SpikeProbe.sol` | Probe contract: fail-closed `pqcKeyStatus` / `pqcVerify` wrappers, a minimal `verifyAndBump` execute, and `ping()` for the window test |
| `test/SpikeProbe.t.sol` | Local Foundry tests with `vm.etch` stand-ins at `0x…0a01` / `0x…0a02` (9 tests) |
| `negative/MixedCaseAddress.sol` | Must not compile: the precompile address in mixed case |
| `scripts/account.ts` | Spike account B: recovery code, status, key registration with proof of possession |
| `scripts/window.ts` | S7: open, read and close EVM windows from code |
| `scripts/s3-keystatus.ts` | S3: live `pqcKeyStatus` shape, cross-checked with the REST key registry |
| `scripts/s6-limits.ts` | S6: `evm_limits`, and `pqcVerify` around the 16,384-byte input cap |
| `scripts/s1-server.mjs`, `s1/index.html` | S1: local page that asks QoreX for `signArbitrary` (never asks for a phrase or key) |
| `scripts/s1-check.ts` | S1: checks the QoreX signature off chain (QoreSign + FIPS 204) |
| `scripts/s2-verify.ts` | S2: which bytes `pqcVerify` accepts for that signature |
| `scripts/s5-gas.ts` | S4 live and S5: fail-closed reverts and real gas, against the deployed probe |
| `results/` | Raw JSON output of every run (no secrets) |

## Run it

Needs Node 22+, pnpm and Foundry. Secrets live in `../.env` (gitignored, see
`../.env.example`); the scripts never print them.

```bash
pnpm install
forge install foundry-rs/forge-std --no-git
forge test
pnpm s3 && pnpm s6                      # read-only
pnpm account recovery-code && pnpm account status && pnpm account register
pnpm window open --blocks 300 --txs 2 --max-uqor 800000
forge create src/SpikeProbe.sol:SpikeProbe --broadcast --rpc-url diana --private-key "$SPIKE_PRIVATE_KEY"
pnpm window open --blocks 600 --txs 6 --max-uqor 2000000 --target <probe>
pnpm s1:serve                          # then sign in QoreX at http://127.0.0.1:8787
pnpm s1:check && pnpm s2 && pnpm s5 --probe <probe>
```

## Credits

- QoreChain's [build-before-qday](https://github.com/qorechain/build-before-qday)
  Workshop 2 (Apache-2.0) was the reference for how the SDK registers a key
  with proof of possession and opens a window (`EthNativeSigner`,
  `buildRegisterPqcKeyMsg`, `openEvmWindowMsg`). The spike code is written
  fresh.
- Libraries: `@qorechain/sdk`, `@qorechain/evm`, `@qorechain/qoresign`
  (QoreChain), `@noble/post-quantum` (MIT), `viem` (MIT), `@cosmjs/*`
  (Apache-2.0), `forge-std` (MIT / Apache-2.0).
