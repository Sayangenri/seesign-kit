# SeeSign web app

The SeeSign web app, with a testnet banner on every page. Testnet only: QoreChain `qorechain-diana`, EVM chain id 9800. Its pages:

- **Home:** the problem, the fix, and links to try it.
- **Wallet:**
  - connect QoreX (Testnet), or look up any wallet;
  - create a SeeSign wallet through the factory, with the relayer paying the gas;
  - the deposit address, balances and daily limits;
  - the Payee Book, with a countdown on pending payees.
- **Sign screen:**
  - the full QCS-1 sentence exactly as signed, addresses on their own lines and labels in bold;
  - before anything is offered for signing, the TypeScript sentence must be byte-identical to the wallet contract's own;
  - an explanation in English, Hindi or Bengali (the signed sentence is always the canonical ASCII);
  - signing with QoreX (`signArbitrary`), or with the SeeSign CLI in a terminal;
  - the signature is checked against the owner's on-chain ML-DSA-87 key before the relayer sends it.
- **Attack Lab:** every drill is one button that sends real diana transactions and shows ✅ or ❌ with the transaction hash.
  - **Drill 1, a hacked screen:** the screen shows 5.00 fUSD to @alice; the call sent carries 500.00 fUSD and/or goes to @bob, the attacker. Refused with `BadPqcSignature`; then the shown call goes through.
  - **Drill 2, a stolen classical key:** the bait account's secp256k1 key is published. From the bait's own address and its open window, it tries to move the funds and to add itself as a payee. Refused with `PayeeNotAllowed` and `BadPqcSignature`.
  - **Drill 3, a lookalike address:** refused with `Lookalike`.
  - **Bonus:** a replayed nonce (`BadNonce`), an expired intent (`Expired`), and a payee used before its timelock (`Timelocked`).
- **Proof:** contracts, accounts and every recorded transaction, generated from `deployments/*.json`.

The demo wallet's owner key is held by the backend, so anyone can run the drills without setting anything up. That key signs only the drills' fixed sentences ([`relayer/src/lab.ts`](../relayer/src/lab.ts)). In real use only the owner holds their key, in QoreX.

## Run it locally

```bash
pnpm install
pnpm --filter @seesign/relayer start     # relayer + Attack Lab on 127.0.0.1:8788 (keys from ../.env)
```

```bash
pnpm --filter @seesign/web dev           # http://localhost:5173 (proxies /api to the relayer)
```

The Attack Lab needs `DEMO_*` and `BAIT_*` in `.env` and `deployments/lab.json`, both created by `pnpm --filter @seesign/relayer lab-setup`. Drill 1 needs at least 500 fUSD in the demo wallet.

## Build for Vercel

```bash
pnpm --filter @seesign/web vercel-build   # .vercel/output: the app + one Node function at /api
```

```bash
pnpm --filter @seesign/web serve-output   # serves that output locally on :8790, routed like Vercel
```

The function (`api-src/handler.ts`) is the relayer and the Attack Lab, bundled with esbuild. Its routes are in `.vercel/output/config.json`.

## Deploy

The first two commands use your Vercel account, so run them yourself, in `web/`:

```bash
npx --yes vercel@latest login
```

```bash
npx --yes vercel@latest link --yes --project seesign-kit
```

```bash
bash scripts/vercel-env.sh                 # copies the testnet keys from ../.env, without printing them
```

```bash
pnpm vercel-build && npx --yes vercel@latest deploy --prebuilt --prod
```

## Tests

```bash
pnpm --filter @seesign/web test
```

The tests cover:

- the explanations in all three languages: every action, the same placeholders, nothing left unfilled;
- the sentence view: it changes no text, and marks labels, addresses and changed lines;
- signature parsing;
- the proof data.
