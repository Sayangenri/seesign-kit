# Threat model

SeeSign Kit v1 on the QoreChain testnet (`qorechain-diana`, EVM chain id 9800):
what it protects, from whom, how, and what it does not stop.

## What is protected

| Asset | Where it lives |
|---|---|
| Funds in a SeeSign wallet: QOR and ERC-20 tokens | the wallet contract |
| The Payee Book: the only addresses the wallet can pay | wallet storage |
| Daily limits, per token | wallet storage |
| The owner's ML-DSA-87 key, which approves everything that moves funds or widens access | QoreX, or the CLI's key file; the public key is registered on chain with a proof of possession |
| The owner's classical secp256k1 key | QoreX, or the CLI's key file |
| The relayer's gas and EVM window | the relayer's testnet account |

## Who can do what

| Authority | Can do |
|---|---|
| The owner's **ML-DSA-87 signature** over the sentence the contract builds from the call, checked on chain by `pqcVerify` against the key from `pqcKeyStatus` | `transfer`, `addPayee`, `setLimit` (raise or lower), `upgrade`, and the signed forms of remove payee and cancel add |
| The owner's **classical key**, in an EVM transaction from the owner's address | only calls that cannot move funds: `removePayee`, `cancelAdd`, `setLimitClassical` (lower only), `pause`, `unpause` |
| **Anyone** | `finalizeAdd` (it only ends a timelock the owner signed for), `createWallet` (the owner must have a registered, proven ML-DSA-87 key), and submitting signed calls |
| **The relayer** | pays gas and submits calls; it cannot sign for anyone |

## Trust assumptions

1. QoreChain's consensus and its precompiles `pqcVerify` (`0x…0a01`) and
   `pqcKeyStatus` (`0x…0a02`) work as documented. The contracts fail closed if
   either is missing or answers in an unexpected shape (`PrecompileUnavailable`).
2. The wallet that signs (QoreX, or the CLI) shows the user the exact sentence
   and signs only that. The contract can check what was signed, not what was
   shown. Phase 0 confirmed that QoreX signs exactly the bytes it is given; how
   its approval window lays out line breaks and long addresses still needs a
   visual check ([PROGRESS.md](PROGRESS.md#blocked)).
3. The user reads the sentence before approving it.
4. Each public key was registered with a proof of possession, so no one can
   register another person's key as their own.

## Attackers and what stops them

| Attacker | What they try | What stops it | Shown by |
|---|---|---|---|
| **Hacked dApp or signing screen** (the Bybit pattern) | Show "5 fUSD to @alice", then submit a call that sends 500 fUSD to @bob with the user's signature | The contract rebuilds the sentence from the call's own arguments; the signature covers different bytes, so `BadPqcSignature`. Before asking for a signature, the SDK's `prepare()` (used by the app and the CLI) checks that its sentence and the contract's `preview*` sentence are byte-identical | Drill 1; `test_drill1_hackedScreen_BadPqcSignature`; the differential test |
| **Stolen classical (secp256k1) key** | Pay themselves, add themselves as a payee, raise a limit, upgrade into their own wallet | All of these need the owner's ML-DSA-87 signature (`BadPqcSignature`); an address outside the book is `PayeeNotAllowed`. On QoreChain the stolen key cannot even send an EVM transaction unless an EVM window is open, and opening one needs the ML-DSA-87 key | Drill 2, with a published bait key; `test_drill2_stolenClassicalKey_cannotMoveFundsOrAddPayees` |
| **Future quantum computer** that recovers secp256k1 keys from exposed public keys | The same as a stolen classical key, at scale | The same: a classical key alone moves nothing. Approvals use ML-DSA-87 (FIPS 204), a post-quantum signature | Drill 2; the design |
| **Lookalike address or address poisoning** | Get an address that looks like a saved payee into the book | Adding a payee needs the owner's ML-DSA-87 signature. The contract refuses a payee whose first and last 4 hex characters match any payee's (`Lookalike`). The app warns before signing. A new payee waits out a timelock (5 minutes in this demo) and can be cancelled | Drill 3; the lookalike vectors |
| **Replay** | Resend an old signature, use one after it expires, or reuse one on another wallet or chain | Each sentence names the wallet, a nonce and an expiry block. The nonce moves by one per verified action (`BadNonce`), and a late signature is `Expired`. The signed bytes start with `qorechain-msg-v1\|qorechain-diana\|` | Bonus drills: replay, expired |
| **Rushing a new payee** | Pay a payee right after it is added, before the owner notices | `Timelocked` until the payee's ready time; the owner can cancel during the wait | Bonus drill: timelock |
| **Malicious or compromised relayer** | Change, forge or replay a call to take funds | Every call that moves funds carries the owner's ML-DSA-87 signature over contract-built text, so the relayer cannot change it. Its own EVM window is scoped to the factory alone and capped in blocks, transactions and gas value | Relayer tests; the scoped window ([EVIDENCE.md](EVIDENCE.md)) |
| **Fake token** | Deploy a token named "fUSD" and get it signed | The sentence prints the token's address on its own line, not only its symbol | [SPEC.md](SPEC.md) §4.5 |
| **Draining over time** | Spend the wallet empty through a series of signed sends | Per-token daily limits that reset each UTC day; raising a limit needs an ML-DSA-87 signature | Wallet tests and invariants |

## What SeeSign does not stop

- **A compromised signing device or wallet.** Malware that controls QoreX or
  the computer can show one sentence and sign another. SeeSign guarantees that
  what you sign is what runs, not that your screen shows what you sign.
- **A user who approves a harmful sentence.** If you sign "TRANSFER 500.00 fUSD
  to @bob", it runs. The Payee Book, the timelock and the daily limits narrow
  the damage.
- **Denial of service.**
  - The relayer can be down or rate-limited, or can refuse a call. Funds stay
    put; another relayer, or the owner, can submit the same signed call.
  - While one of the owner's EVM windows is open, a stolen classical key can
    pause the wallet, remove payees, cancel pending adds and lower limits.
    Nothing moves, but a paused wallet stays frozen until the owner unpauses,
    and the thief can pause it again until that window ends.
  - An owner whose QoreX account cannot send EVM transactions (a coin type 118
    account) has no classical calls at all, so cannot pause either. The signed
    forms of remove payee, cancel add and lowering a limit still work.
- **Lookalikes outside the rule.** The check compares the first and last 4 hex
  characters; other near-misses get through. It is a bonus defence: the
  post-quantum value is that a stolen classical key cannot add payees at all.
- **Mainnet.** Testnet only: `pqcVerify` is not active on mainnet.
- **Unreviewed code.** The contracts have extensive tests and the QCAI AI audit
  ([docs/AUDIT.md](docs/AUDIT.md)), not a professional human audit.
- **Privacy.** Every action, payee and amount is public on chain.
- **Translations.** The Hindi and Bengali explanations were machine-written and
  have not yet been reviewed by native speakers. The signed sentence is always
  the canonical ASCII text.

## The Attack Lab's own accounts

- **The demo wallet's owner key is held by the backend,** so anyone can run the
  drills with one click. The backend signs only fixed drill sentences. Their
  honest transfers go to @alice, which is the demo account itself. If the
  backend were compromised, its keys could move the demo wallet's testnet funds.
- **The bait account's secp256k1 key is published on purpose.** Its ML-DSA-87
  key stays private. Its wallet holds a 1 QOR bounty, and the bait's EVM window
  is scoped to that wallet alone.
