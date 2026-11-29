# SeeSign relayer

Submits users' ML-DSA-87-signed wallet actions on **qorechain-diana** (testnet
only) and pays the gas. Users never open an EVM window per payment: the relayer
has its own window, scoped to the SeeSign factory alone, and renews it itself.

It never holds user funds and adds no authority: every call it sends goes
through `SeeSignFactory.relay`, and the wallet checks the owner's ML-DSA-87
signature over the sentence it builds itself.

## API

| Route | Body | What it does |
|---|---|---|
| `GET /health` | | The relayer's account and balance, and its window: remaining blocks, transactions and QOR, and the allowed target |
| `POST /relay` | `{ wallet, data, drill? }` | `data` is a signed wallet call (`transfer`, `addPayee`, `setLimit`, `upgrade`, `removePayeeSigned`, `cancelAddSigned`) or `finalizeAdd`. Simulated first; a call the wallet would refuse is not sent (422, with the wallet's error) unless `drill` is true and the error is an Attack Lab drill error, in which case it is sent so the refusal is on chain with a hash |
| `POST /wallets` | `{ owner }` | Returns the owner's wallet, or creates one if the owner's ML-DSA-87 key is registered with proof of possession |
| `GET /wallets/:owner` | | The owner's wallets |

## Safety rails

- **Scoped window:** `allowedTargets = [factory]`, 600 blocks, 20 transactions, a
  capped QOR budget; renewed when low, but never more often than every 120 blocks,
  which caps what the relayer can spend whatever the traffic.
- **Gas:** `eth_estimateGas` × 1.3, never more than 8,000,000; the window budget
  is sized for gas limit × fee cap (2 × base fee).
- **Validation:** checksummed factory wallets only, relayable functions only,
  calldata up to 12 KB, request bodies up to 64 KB.
- **Rate limits per client:** 20 relays a minute, 30 drills an hour, 5 wallet
  creations an hour (in memory, per instance).
- **Balance floor:** below 2 QOR it stops relaying, so it can still renew.
- **One transaction at a time**, each signed locally before broadcast, so a
  retried broadcast can never send it twice.

## Run it

Keys come only from the environment (`.env` at the repository root, gitignored):
`RELAYER_PRIVATE_KEY` and `RELAYER_PQC_RECOVERY_CODE`. Testnet keys only.

```bash
pnpm --filter @seesign/relayer account init       # new testnet key and QRC1 code into .env (never printed)
pnpm --filter @seesign/relayer account status     # fund the qor1 address from the faucet
pnpm --filter @seesign/relayer account register   # register its ML-DSA-87 key with a proof of possession
pnpm --filter @seesign/relayer start              # http://127.0.0.1:8788
pnpm --filter @seesign/relayer test
```

Optional settings: `PORT`, `HOST`, `RELAYER_CORS_ORIGINS` (comma-separated, default
`*`), `RELAYER_WINDOW_BLOCKS`, `RELAYER_WINDOW_TXS`, `RELAYER_WINDOW_MAX_UQOR`,
`RELAYER_WINDOW_COOLDOWN_BLOCKS`, `RELAYER_MIN_BALANCE_UQOR`,
`RELAYER_RELAYS_PER_MINUTE`, `RELAYER_DRILLS_PER_HOUR`, `RELAYER_WALLETS_PER_HOUR`.
