# Testing SeeSign Kit

Thank you for helping. It takes about 15 minutes, on the QoreChain testnet
(`qorechain-diana`). Nothing here has real value.

> **Never use a real recovery phrase, or an account that has ever held real
> funds.** Create fresh testnet accounts in QoreX for this.

- **The app:** _the public link is added here when the app is deployed._
- **What you'll do:** get testnet QOR, create a SeeSign wallet, add a payee,
  send to it, run one attack, and tell us your `qor1…` address.

## What you need

- Chrome with **QoreX** 0.4.5 or later (QoreChain's wallet extension), set to
  **Testnet**.
- Two QoreX accounts: **A** will own your SeeSign wallet, and **B** is the
  payee you send to.

## 1. Get testnet QOR (2 minutes)

1. Open the faucet at <https://dashboard.qorechain.io/faucet>, sign in, and
   paste account **A**'s `qor1…` address.
2. You get 100 QOR, plus the fest tokens fUSD, fETH and fBTC. You can claim
   once every 24 hours.

Don't paste your SeeSign wallet's address into the faucet later: the faucet
pays fest tokens as native coins, which a wallet contract can't spend
([why](#why-this-guide-uses-qor)).

## 2. Register A's post-quantum key (1 minute)

In QoreX, send **0.1 QOR from A to B**. With an account's first transaction,
QoreX also registers its ML-DSA-87 key on chain, with a proof of possession.
It shows "One-time ML-DSA-87 key registration" and a small fee (0.09 QOR when
we did it).

## 3. Create your SeeSign wallet (1 minute)

1. Select account **A** in QoreX. Open the app, go to **Wallet** and click
   **Connect QoreX**.
2. Your account card should say **ML-DSA-87 key registered**. If it doesn't,
   wait a few seconds after step 2 and reload the page.
3. Click **Create my SeeSign wallet**. The relayer creates it through the
   factory and pays the gas.

## 4. Deposit and set a daily limit (2 minutes)

1. Copy the `qor1…` address in the wallet's **Deposit** card. In QoreX, send
   **2 QOR** from A to it.
2. Under **Balances and daily limits**, click **Set limit** on the QOR row,
   type **1**, and click **Review**.
3. Read the sentence, click **Sign in QoreX**, and approve in QoreX. The wallet
   sends a token only up to its daily limit, and raising a limit needs your
   post-quantum signature.

## 5. Add a payee, wait 5 minutes, then send (7 minutes)

1. Under **Add a payee**, type a label such as `friend` and account **B**'s
   address (`qor1…` or `0x…`). Click **Review** and sign in QoreX.
2. The new payee shows a 5-minute countdown. This is the timelock: a payee
   added by mistake, or by a trick, can still be cancelled. At zero, click
   **Finalize**.
3. In **Send**, type **0.1**, pick **QOR** and **@friend**, click **Review the
   sentence**, read it, and sign in QoreX. Open the explorer link once it's
   sent.

Want to poke at it? Try to send more than your daily limit. The wallet refuses,
and nothing is sent.

## 6. Run one attack (1 minute)

Open **Attack Lab** and run any drill. Each one sends a real transaction on
diana, which a SeeSign wallet refuses, and shows its hash and explorer link:

| Drill | The attack | Refused with |
|---|---|---|
| 1. Hacked screen | The screen shows 5 fUSD to @alice; the call sends 500 fUSD to @bob | `BadPqcSignature` |
| 2. Stolen classical key | The bait wallet's secp256k1 key is published on the page. With it, the attacker tries to pay itself, then to add itself as a payee | `PayeeNotAllowed`, then `BadPqcSignature` |
| 3. Lookalike | A new payee whose first and last four characters match @alice's | `Lookalike` |

## 7. Tell us (1 minute)

Send us:

- account **A**'s `qor1…` address (your wallet's owner);
- one transaction hash or explorer link, from step 5 or 6;
- anything that confused you, or broke.

Open an issue titled **Tester report** on this repository, or reply where you
found this guide. We check every report on chain, then list your `qor1…`
address in [EVIDENCE.md](EVIDENCE.md#external-testers) and on the app's Proof
page. Nothing else about you is recorded.

## Why this guide uses QOR

The fest tokens are ERC-20 contracts on QoreChain's EVM side, each with a twin
native coin (denom `erc20:0x…`). The faucet pays the coin. A SeeSign wallet is a
contract, so it can only hold and send the ERC-20 form, and a contract can't
sign the conversion. The conversion is a native `MsgConvertCoin` message signed
by an ordinary account, and QoreX sends only QOR. The Attack Lab's demo wallet
holds fUSD that we converted with
[`relayer/scripts/lab-fund.ts`](relayer/scripts/lab-fund.ts).

## If something goes wrong

- **QoreX doesn't connect:** unlock it, check it's on Testnet, select account
  A, and reload the page.
- **Create my SeeSign wallet is greyed out:** A's key isn't registered yet. Do
  step 2, then reload.
- **"pending":** the transaction was sent and is still confirming. Wait a few
  seconds and reload.
- **Refused before you sign, or before anything is sent:** the app and the
  relayer check everything first (balance, daily limit, the Payee Book,
  lookalikes), so a call that would fail is never sent.

## From a terminal (developers)

The [SeeSign CLI](cli/README.md) does all of this with a testnet key it keeps
on your computer. Run it from this repository after `pnpm install`:
`seesign key init`, `key register`, `create-wallet`, then `submit set-limit`,
`submit add-payee`, `finalize`, `submit transfer`, and the drills
(`--tamper-amount … --drill`). Point it at the app's relayer with
`SEESIGN_RELAYER=<app link>/api`. The CLI has no deposit command: send QOR to the
wallet's `qor1…` address from QoreX, or with
[`relayer/scripts/send-qor.ts`](relayer/scripts/send-qor.ts).

Our own run of this path, with a brand-new account, is in
[EVIDENCE.md](EVIDENCE.md#testersmd-dry-run-internal). It is an internal check
of this guide, not an external tester.
