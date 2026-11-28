# QCS-1: QoreChain Clear Signing, version 1

| | |
|---|---|
| Version | 1.0.0 (sentence tag `SeeSign v1`) |
| Status | Draft, 28 November 2026 |
| Network | `qorechain-diana` testnet, EVM chain id 9800 |
| Conformance vectors | [`test-vectors/qcs1.json`](test-vectors/qcs1.json) (50 render or refuse vectors, 7 lookalike vectors) |
| Reference implementations | TypeScript: [`sdk/src/qcs1.ts`](sdk/src/qcs1.ts). Solidity: `contracts/src/ClearSign.sol` (Phase 2) |
| Licence | MIT |

The key words MUST, MUST NOT, SHOULD and MAY are used as in RFC 2119.

## 1. Purpose and scope

What you see is not always what you sign. Clear-signing schemes today change
only what is *displayed*; the check happens off chain, so a compromised
interface can show one action and submit another.

QCS-1 moves the check on chain. It defines exactly one human-readable sentence
for each wallet action. The wallet contract **rebuilds that sentence from the
call data itself** and verifies the user's ML-DSA-87 signature over it with
QoreChain's `pqcVerify` precompile. If an interface changes the amount, the
recipient, the token or the action, the sentence the contract rebuilds is
different and the signature fails.

QCS-1 covers the sentence, how it is signed and verified, and the wallet rules
the SeeSign reference wallet applies. It does not cover how a wallet app
displays the sentence, beyond requiring that the full sentence is shown.

## 2. Sentence format

A QCS-1 sentence is a sequence of lines.

1. Its bytes MUST be printable ASCII (0x20 to 0x7E) or LF (0x0A). Nothing
   else: no CR, no tab, no byte above 0x7E.
2. Lines are separated by a single LF. There is no LF at the end, no empty
   line, no space at the start or end of a line, and never two spaces in a row.
3. It MUST NOT exceed **512 bytes**. Within the field limits below the longest
   possible sentence is 396 bytes (vector `longest-sentence`).
4. Its structure is fixed: a header line, the wallet block, the action block,
   and a footer line (§5).
5. Every address stands alone on its own line, in full EIP-55 form, and the line
   before it says what it is.
6. No field can contain LF, `|`, `@` or a space, so the content of a field can
   never create, end or impersonate a line or a field.

## 3. Constants

| Name | Value |
|---|---|
| Version tag | `SeeSign v1` |
| Chain name for EVM chain id 9800 | `qorechain-diana` (no other chain has a QCS-1 v1 name) |
| Native token | address `0x0000000000000000000000000000000000000000`, symbol `QOR`, 18 decimals |
| Longest label | 32 bytes |
| Longest symbol | 11 bytes |
| Most decimals | 36 |
| Nonce and expiry | 0 to 2^64 − 1 |
| Amounts | 0 to 2^256 − 1 base units |
| Longest sentence | 512 bytes |
| Signing prefix | `qorechain-msg-v1\|qorechain-diana\|` (33 bytes) |

## 4. Field rules

### 4.1 Chain name

The chain name is taken from the EVM chain id the contract runs on
(`block.chainid`), never from the caller. Chain id 9800 renders
`qorechain-diana`. Any other chain id is refused with `UnsupportedChain`.

### 4.2 Addresses

An address is printed as `0x` followed by its 40 hex digits in EIP-55
mixed-case checksum form. Renderers that take addresses as text MUST accept
lower case, upper case or a correct EIP-55 checksum, and MUST refuse a
mixed-case input whose checksum is wrong (`BadAddress`). The wallet, a payee
and a new wallet MUST NOT be the zero address (`ZeroAddress`); for tokens the
zero address means native QOR (§4.5).

### 4.3 Labels

Each payee has a label, chosen when it is added and printed as `@label`.

- 1 to 32 bytes (more is `LabelTooLong`).
- Only `a` to `z`, `0` to `9`, `.`, `_` and `-`; the first character is a letter
  or digit; a label MUST NOT start with `0x` (it would read like an address).
  Anything else is `BadLabel`: upper case, non-ASCII, spaces, `|`, LF.
- A label is never printed without its address: the line after `@label` is
  always the payee's full address.

Lower case only means `Bob` and `bob` cannot both exist; ASCII only removes
Unicode homoglyphs.

### 4.4 Amounts

An amount is a whole number of base units `v` (0 to 2^256 − 1) and the token's
decimals `d` (0 to 36; more is `BadDecimals`). Its text is built as follows.

1. Write `v` in decimal without leading zeros (`0` for zero).
2. If `d > 0`, pad on the left with zeros to at least `d + 1` digits. The
   last `d` digits are the fraction, the rest the integer part. Remove trailing
   zeros from the fraction, then append zeros until it has at least `min(2, d)`
   digits.
3. Put `,` between every group of three integer digits, counted from the right.
4. The amount is the integer part, then `.` and the fraction if the fraction is
   not empty.

| Base units | Decimals | Text |
|---|---|---|
| 5000000 | 6 | `5.00` |
| 5500000 | 6 | `5.50` |
| 0 | 6 | `0.00` |
| 1234567891234 | 6 | `1,234,567.891234` |
| 2500000 | 8 | `0.025` |
| 1 | 18 | `0.000000000000000001` |
| 50 | 1 | `5.0` |
| 1000 | 0 | `1,000` |

There is always at least one integer digit, and the separators make a 5 easy to
tell from a 500 or a 5,000.

### 4.5 Tokens

An ERC-20 token is identified by its address, which the sentence prints on its
own line after `token`. Its symbol and decimals are read from the token
contract when the sentence is rendered (`symbol()` as an ABI `string`,
`decimals()` as `uint8`).

- The symbol MUST be 1 to 11 bytes of `A` to `Z`, `a` to `z`, `0` to `9`
  (`BadSymbol` otherwise).
- If the token contract does not answer `symbol()` or `decimals()` in that form,
  the call is refused (`TokenMetadataUnavailable`, raised on chain only).
- The symbol is for reading; the address is what binds the signature to a token.

Native QOR is token `0x0`: symbol `QOR`, 18 decimals, and the token block is
the single line `token QOR (native)`.

### 4.6 Integers

The nonce and the expiry block are printed in decimal with no separators and no
leading zeros.

## 5. Grammar

In ABNF (RFC 5234), with the field rules of §4:

```abnf
sentence     = header LF wallet-block LF action LF footer

header       = "SeeSign v1 | " chain-name
chain-name   = "qorechain-diana"                       ; EVM chain id 9800 (§4.1)
wallet-block = "wallet" LF address
footer       = "nonce " uint64 " | expires block " uint64

action       = transfer / add-payee / remove-payee / cancel-add / set-limit / upgrade
transfer     = "TRANSFER " amount " " symbol LF token-block LF "to @" label LF address
add-payee    = "ADD_PAYEE @" label LF address
remove-payee = "REMOVE_PAYEE @" label LF address
cancel-add   = "CANCEL_ADD @" label LF address
set-limit    = "SET_LIMIT " amount " " symbol " per day" LF token-block
upgrade      = "UPGRADE move all funds to new wallet" LF address

token-block  = ("token" LF address) / "token QOR (native)"   ; §4.5

address      = "0x" 40HEXDIG                            ; EIP-55 form (§4.2)
label        = (%x61-7A / DIGIT) *31(%x61-7A / DIGIT / "." / "_" / "-")   ; not "0x..." (§4.3)
symbol       = 1*11(ALPHA / DIGIT)                      ; "QOR" for native QOR
amount       = int-part ["." 1*36DIGIT]                 ; §4.4
int-part     = 1*3DIGIT *("," 3DIGIT)
uint64       = 1*20DIGIT                                ; 0 to 18446744073709551615, no leading zeros
LF           = %x0A
```

| Action | Fields | What it does in the SeeSign wallet |
|---|---|---|
| `TRANSFER` | token, amount, payee (label and address) | Pays a Payee Book entry, within the daily limit |
| `ADD_PAYEE` | payee | Starts the timelock for a new payee |
| `REMOVE_PAYEE` | payee | Removes a payee |
| `CANCEL_ADD` | payee | Cancels a pending add |
| `SET_LIMIT` | token, daily limit | Sets the daily limit for a token |
| `UPGRADE` | new wallet | Moves all funds to a new SeeSign wallet of the same owner |

## 6. Refusal and errors

**A call that cannot be rendered is refused.** A QCS-1 wallet MUST NOT offer
any entry point that moves funds, adds a payee, raises a limit or replaces the
wallet without verifying a signature over a rendered sentence: no
`execute(bytes)`, no raw passthrough, no "advanced mode". Entry points that can
only make the wallet safer (§7.5) MAY skip the sentence.

| Code | Refused when | Raised by |
|---|---|---|
| `UnsupportedChain` | the EVM chain id has no QCS-1 chain name | both |
| `UnknownAction` | the action is not one of the six | both |
| `ZeroAddress` | the wallet, a payee or the new wallet is `0x0` | both |
| `BadLabel` | empty, a character outside the label set, a bad first character, or starts with `0x` | both |
| `LabelTooLong` | the label is longer than 32 bytes | both |
| `BadSymbol` | empty, longer than 11 bytes, or a character outside `A-Za-z0-9` | both |
| `BadDecimals` | more than 36 decimals | both |
| `SentenceTooLong` | the sentence is longer than 512 bytes (cannot happen within the field limits) | both |
| `BadAddress` | not `0x` + 40 hex digits, or a mixed-case input with a wrong checksum | TypeScript only (Solidity addresses are typed) |
| `ValueOutOfRange` | an amount above 2^256 − 1, a nonce or expiry above 2^64 − 1 | TypeScript only (typed in Solidity) |
| `TokenMetadataUnavailable` | the token does not answer `symbol()` / `decimals()` as specified | Solidity only (TypeScript receives the metadata as input) |

Renderers check in this order and report the first failure, so every
implementation reports the same code for the same input:

1. the chain;
2. the wallet address;
3. the action;
4. the action's fields: for `TRANSFER` the token (address; then, if not
   native, decimals and symbol), the amount, the payee label, the payee
   address; for `ADD_PAYEE`, `REMOVE_PAYEE` and `CANCEL_ADD` the label, then
   the address; for `SET_LIMIT` the token, then the limit; for `UPGRADE` the
   new wallet;
5. the nonce, then the expiry;
6. the length.

## 7. Signing and wallet rules

### 7.1 Signed bytes

The user's ML-DSA-87 key signs the bytes

```text
"qorechain-msg-v1|" + chain-name + "|" + sentence
```

which is the QoreSign message-signing-v1 domain that QoreX's `signArbitrary`
applies (FIPS 204 ML-DSA-87, empty context). On `qorechain-diana` the prefix
is the 33 bytes `716f7265636861696e2d6d73672d76317c716f7265636861696e2d6469616e617c`.
The chain is therefore bound twice: in the prefix the wallet app adds, and in
the header the contract renders.

### 7.2 Verification

The wallet verifies a signed action in this order, and fails closed:

1. Render the sentence from the call's own arguments and the wallet's state
   (labels, token metadata, `address(this)`, `block.chainid`).
2. Call `pqcKeyStatus(owner)` (precompile `0x…0a02`). The answer MUST be the
   v3.2.4 shape `(bool registered, uint8 algorithmId, bytes pubkey, bool
   possessionProven)`; a shorter or empty answer is `PrecompileUnavailable`.
   Require `registered` (`KeyNotRegistered`), `algorithmId == 1`, ML-DSA-87
   (`WrongAlgorithm`), and `possessionProven` (`KeyNotProven`).
3. Call `pqcVerify(pubkey, signature, prefix + sentence)` (precompile
   `0x…0a01`). The answer MUST be exactly one 32-byte word; anything else is
   `PrecompileUnavailable`. `false` is `BadPqcSignature`.

Write the precompile addresses in lower case: their EIP-55 form is all lower
case and solc rejects the mixed-case spelling. All of this was tested on diana
in the Phase 0 spike ([`spike/RESULTS.md`](spike/RESULTS.md)).

### 7.3 Lookalike addresses

Two addresses are lookalikes when they are **different** and their first 4 and
last 4 hex digits after `0x` are equal, ignoring case. The same address twice is
not a lookalike. The SeeSign wallet refuses `ADD_PAYEE` with `Lookalike` when
the new address is a lookalike of any payee, any pending payee, or the owner.

### 7.4 Expiry and nonce

- An action is live while the current block number is at or before its expiry
  block: `block.number <= expiry`. Later it is `Expired`.
- The sentence's nonce MUST equal the wallet's nonce. The wallet has one nonce
  for all signed actions and increments it before any external call, so a
  signature works once.
- The sentence names the chain and the wallet, so a signature cannot be replayed
  on another chain or against another wallet.

### 7.5 The SeeSign reference wallet

These rules are how SeeSign uses QCS-1. Other QCS-1 wallets MAY choose
differently, but MUST keep §6 and §7.1 to §7.4.

- **Post-quantum key required:** `TRANSFER`, `ADD_PAYEE`, raising a limit with
  `SET_LIMIT`, `UPGRADE`.
- **Safety-only, classical key also accepted:** `REMOVE_PAYEE`, `CANCEL_ADD`,
  lowering a limit, pausing. These cannot move funds, so the owner's secp256k1
  address may call them directly; a post-quantum signature over the same
  sentence is also accepted (for example through the relayer).
- **Payee Book:** labels are unique among payees and pending payees. A new
  payee becomes usable after a timelock fixed at deployment (5 minutes on the
  demo deployment, 24 hours recommended).
- **Transfers** go only to payees in the book, and within the token's daily
  limit. The default limit is 0, so a token needs a `SET_LIMIT` first. The
  wallet MAY refuse a zero amount.
- **`UPGRADE` migrates** native QOR and every token that has a limit to a new
  wallet that the SeeSign factory created for the same owner. There is no proxy
  and no `delegatecall`: the new wallet is checked by the same ML-DSA-87 key,
  and the old one keeps nothing to upgrade.

## 8. Worked examples

All examples use the same envelope: wallet
`0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb`, nonce 7, expiry block
10930000, chain id 9800. Payees and the new wallet are EIP-55 test-case
addresses; fUSD is the fest token on diana (6 decimals). The bytes below are
the sentence only; the signed bytes are the 33-byte prefix of §7.1 followed by
them. A test checks these blocks against the vector file.

### 8.1 TRANSFER (vector `transfer-fusd`, 232 bytes)

Call: `transfer(fUSD, 0x5aAe…BeAed, 5000000, 7, 10930000, sig)` with that payee
stored as `alice`.

<!-- qcs1-text transfer-fusd -->
```text
SeeSign v1 | qorechain-diana
wallet
0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb
TRANSFER 5.00 fUSD
token
0x97143B771D34ddb9130b807b135Ae675A5a963CA
to @alice
0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed
nonce 7 | expires block 10930000
```

<!-- qcs1-hex transfer-fusd -->
```text
5365655369676e207631207c20716f7265636861696e2d6469616e610a77616c
6c65740a30784431323230413063663437633742394265374132453642413839
46343239373632653762396144620a5452414e5346455220352e303020665553
440a746f6b656e0a307839373134334237373144333464646239313330623830
3762313335416536373541356139363343410a746f2040616c6963650a307835
6141656236303533463345393443396239413039663333363639343335453745
663142654165640a6e6f6e63652037207c206578706972657320626c6f636b20
3130393330303030
```

If a compromised interface submits 500 fUSD to `@bob` with this signature, the
contract rebuilds the sentence of vector `transfer-tampered` instead:

<!-- qcs1-text transfer-tampered -->
```text
SeeSign v1 | qorechain-diana
wallet
0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb
TRANSFER 500.00 fUSD
token
0x97143B771D34ddb9130b807b135Ae675A5a963CA
to @bob
0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359
nonce 7 | expires block 10930000
```

The bytes differ, so `pqcVerify` returns false and the call reverts
`BadPqcSignature`.

### 8.2 ADD_PAYEE (vector `add-payee`, 169 bytes)

Call: `addPayee(0xfB69…d359, "bob", 7, 10930000, sig)`.

<!-- qcs1-text add-payee -->
```text
SeeSign v1 | qorechain-diana
wallet
0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb
ADD_PAYEE @bob
0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359
nonce 7 | expires block 10930000
```

<!-- qcs1-hex add-payee -->
```text
5365655369676e207631207c20716f7265636861696e2d6469616e610a77616c
6c65740a30784431323230413063663437633742394265374132453642413839
46343239373632653762396144620a4144445f50415945452040626f620a3078
6642363931363039356361316466363062423739436539326345334561373463
33376335643335390a6e6f6e63652037207c206578706972657320626c6f636b
203130393330303030
```

### 8.3 REMOVE_PAYEE (vector `remove-payee`, 174 bytes)

Call: `removePayee(0x5aAe…BeAed)` from the owner's address, or the signed form
with nonce 7 and expiry 10930000.

<!-- qcs1-text remove-payee -->
```text
SeeSign v1 | qorechain-diana
wallet
0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb
REMOVE_PAYEE @alice
0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed
nonce 7 | expires block 10930000
```

<!-- qcs1-hex remove-payee -->
```text
5365655369676e207631207c20716f7265636861696e2d6469616e610a77616c
6c65740a30784431323230413063663437633742394265374132453642413839
46343239373632653762396144620a52454d4f56455f50415945452040616c69
63650a3078356141656236303533463345393443396239413039663333363639
343335453745663142654165640a6e6f6e63652037207c206578706972657320
626c6f636b203130393330303030
```

### 8.4 CANCEL_ADD (vector `cancel-add`, 170 bytes)

Call: `cancelAdd(0xfB69…d359)` from the owner's address, or the signed form.

<!-- qcs1-text cancel-add -->
```text
SeeSign v1 | qorechain-diana
wallet
0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb
CANCEL_ADD @bob
0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359
nonce 7 | expires block 10930000
```

<!-- qcs1-hex cancel-add -->
```text
5365655369676e207631207c20716f7265636861696e2d6469616e610a77616c
6c65740a30784431323230413063663437633742394265374132453642413839
46343239373632653762396144620a43414e43454c5f4144442040626f620a30
7866423639313630393563613164663630624237394365393263453345613734
6333376335643335390a6e6f6e63652037207c206578706972657320626c6f63
6b203130393330303030
```

### 8.5 SET_LIMIT (vector `set-limit-fusd`, 190 bytes)

Call: `setLimit(fUSD, 100000000, 7, 10930000, sig)`.

<!-- qcs1-text set-limit-fusd -->
```text
SeeSign v1 | qorechain-diana
wallet
0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb
SET_LIMIT 100.00 fUSD per day
token
0x97143B771D34ddb9130b807b135Ae675A5a963CA
nonce 7 | expires block 10930000
```

<!-- qcs1-hex set-limit-fusd -->
```text
5365655369676e207631207c20716f7265636861696e2d6469616e610a77616c
6c65740a30784431323230413063663437633742394265374132453642413839
46343239373632653762396144620a5345545f4c494d4954203130302e303020
6655534420706572206461790a746f6b656e0a30783937313433423737314433
34646462393133306238303762313335416536373541356139363343410a6e6f
6e63652037207c206578706972657320626c6f636b203130393330303030
```

### 8.6 UPGRADE (vector `upgrade`, 191 bytes)

Call: `upgrade(0x5290…9EE7, 7, 10930000, sig)`. The EIP-55 form of this
address is all upper case.

<!-- qcs1-text upgrade -->
```text
SeeSign v1 | qorechain-diana
wallet
0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb
UPGRADE move all funds to new wallet
0x52908400098527886E0F7030069857D2E4169EE7
nonce 7 | expires block 10930000
```

<!-- qcs1-hex upgrade -->
```text
5365655369676e207631207c20716f7265636861696e2d6469616e610a77616c
6c65740a30784431323230413063663437633742394265374132453642413839
46343239373632653762396144620a55504752414445206d6f766520616c6c20
66756e647320746f206e65772077616c6c65740a307835323930383430303039
3835323738383645304637303330303639383537443245343136394545370a6e
6f6e63652037207c206578706972657320626c6f636b203130393330303030
```

## 9. Conformance

An implementation conforms to QCS-1 when, for every vector in
[`test-vectors/qcs1.json`](test-vectors/qcs1.json) whose `appliesTo` includes
it, it produces exactly `sentenceHex` or refuses with exactly `error`, applies
the expiry rule as in `live`, and agrees with every `lookalike` vector. The file
format is described in [`test-vectors/README.md`](test-vectors/README.md).

The vectors cover every action, zero and maximum amounts, 0, 1, 6, 8, 18 and
36 decimals and the refusal of 37, native QOR, labels and symbols at and past
their limits, non-ASCII and injection attempts, lower-case, all-upper and
all-lower EIP-55 addresses, the zero address, the largest nonce, the wrong
chain, expiry at and before the current block, an unknown action, and the
longest possible sentence.

The TypeScript and Solidity renderers are additionally held byte-identical by a
differential fuzz test over random valid inputs (at least 1,000 cases in CI).

## 10. Security considerations

- **What QCS-1 protects.** A compromised website or wallet interface that
  changes any field of an action. The contract checks the signature against the
  sentence it builds itself, so the attacker would need the user's ML-DSA-87
  key.
- **A stolen classical key.** A secp256k1 key, whether stolen today or one day
  recovered by a quantum computer, cannot move funds, add payees, raise limits
  or upgrade: those need the ML-DSA-87 signature. It can only make the wallet
  safer (§7.5).
- **What QCS-1 does not protect.** A compromised signing device or wallet
  (QoreX itself), a user who signs a sentence without reading it, and a user
  talked into adding an attacker as a payee. The timelock, the lookalike check
  and printing every label next to its full address reduce the last risk; they
  do not remove it.
- **Forged structure.** Labels and symbols cannot contain LF, `|`, `@` or
  spaces, so no field can fake a line or a field. Every line has a fixed role.
- **Lookalike addresses.** Address poisoning is a classical attack. The
  on-chain lookalike check is an extra defence; the post-quantum value is that a
  stolen classical key cannot add a payee at all.
- **Display.** Wallet apps MUST show the whole sentence, with its line breaks,
  before signing. QoreX's documentation says the user sees the whole message
  for `signArbitrary`, and Phase 0 (S1) confirmed that QoreX 0.4.5 signs the
  bytes unchanged, line breaks included. How its approval window lays the
  sentence out is recorded in `spike/RESULTS.md` once the owner reports it.
- **Token symbols are not identities.** Anyone can deploy a token called
  `fUSD`; the token's address on its own line is what the signature binds.
- **Sizes.** A sentence of at most 512 bytes gives a `pqcVerify` input under
  8.1 KB, half the 16,384-byte precompile input limit; QoreX signs messages of
  up to 4,096 bytes.

## 11. Versioning

The tag `SeeSign v1` names this grammar. Any change to the grammar, a field rule
or the signed bytes requires a new tag (`SeeSign v2`) and a new vector file; a
v1 wallet MUST refuse sentences it cannot render as v1, which it does by
construction because it only ever renders its own.

| Version | Date | Change |
|---|---|---|
| 1.0.0 | 2026-11-28 | First version |
