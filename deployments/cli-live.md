# The SeeSign CLI on qorechain-diana (Phase 6)

29 November 2026, 03:28 to 03:31 UTC. The `seesign` CLI ([`cli/`](../cli/)) signed with account B's testnet key, given through environment variables and never printed. It worked on account B's wallet `0xC958A93fbe841bA1Dbc9927BCB6370E2CF55f571` through the local relayer ([`relayer/`](../relayer/)). Before the first relay, the relayer renewed its window, scoped to the factory alone: [`9071832B…C5B4`](https://explore.qore.network/tx/9071832B2C32B83C8C5FD7D63CFA1A8D93887DFEC70D81B733DB11C84DD5C5B4) (`MsgOpenEVMWindow`, hybrid-signed).

**12/12 steps behaved as expected.** Exit codes were 0 throughout, except step 10, which exits 1 for `INVALID`.

| # | Command | Expected | Result | Transaction |
|---|---|---|---|---|
| 1 | `verify --file s1.txt <signature> qor1hmms…yl2`: the real QoreX 0.4.5 signature from the spike, against the owner's key read from `pqcKeyStatus` | VALID | VALID | - |
| 2 | `key show` (account B, key from environment variables) | registered, possession proven, this key | as expected | - |
| 3 | `wallet 0xC958…f571` | owner, key, book, tokens, limits | read | - |
| 4 | `submit transfer 0.01 QOR --to @alice` | success | success | [`0xdede203f…`](https://explore.qore.network/tx/0xdede203fec4ebca704ee4071bf9bbe6b365798bde051592dc2777456107a5ad2) |
| 5 | Drill 1: `submit transfer 0.01 QOR --to @alice --tamper-amount 0.5 --drill` | reverted `BadPqcSignature` | reverted `BadPqcSignature` | [`0x2aac7002…`](https://explore.qore.network/tx/0x2aac7002858225804cd12909931d7b89261ead88fb6093cdd80546fb90fb3cf4) |
| 6 | `finalize @carol` (no key needed) | success | success | [`0x1bad5071…`](https://explore.qore.network/tx/0x1bad50719fcbde5a69370a35b363ae52b50f46a64cd63d0457830d2e6451728e) |
| 7 | Drill 1 without `--drill`: `submit transfer 0.01 QOR --to @alice --tamper-to @carol` | refused before sending (`BadPqcSignature`) | refused, nothing sent | - |
| 8 | Replay: `submit transfer 0.01 QOR --to @alice --nonce 7 --drill` | reverted `BadNonce` | reverted `BadNonce` | [`0x0fa213e9…`](https://explore.qore.network/tx/0x0fa213e9ea028ff5e47daae6a7463432a3f19dc8c13bc7f1335fbbb4078fa99c) |
| 9 | `prepare transfer 0.02 QOR --to @carol`, then `sign --file`, then `verify` against account B | VALID | VALID | - |
| 10 | The same signature, verified against the owner's account | INVALID | INVALID | - |
| 11 | `create-wallet --owner qor1hmms…yl2` | the owner's existing demo wallet | `0xDc1143d8…Fd51`, not created again | - |
| 12 | `wallet 0xC958…f571` afterwards | QOR down by exactly 0.01; nonce 7 to 8; @carol a payee | as expected | - |

The wallet's balance fell from 1.09 to 1.08 QOR. Only the honest 0.01 QOR transfer moved funds. The tampered 0.5 QOR call moved nothing, and only the honest transfer used up a nonce (7 to 8).

## Terminal output

Every command that loads a key prints this warning first. It is shown once here and left out below:

```text
  +----------------------------------------------------------------------+
  |  TESTNET ONLY (qorechain-diana).                                     |
  |  NEVER use a real mnemonic (recovery phrase) with this tool, or any  |
  |  key that has ever held real funds. Testnet keys are kept in plain   |
  |  text on this computer.                                              |
  +----------------------------------------------------------------------+
```

### 1. Verify the real QoreX signature against the chain

```bash
seesign verify --file s1.txt "$(cat s1.sig)" qor1hmmspz9lkvxrh3kgn5htttjfpqxx7fxuzm2yl2
```

```text
key      ML-DSA-87, registered on chain, possession proven
account  0xbEf70088bFB30C3bc6c89d2eb5aE49080C6F24DC  (qor1hmmspz9lkvxrh3kgn5htttjfpqxx7fxuzm2yl2)
signed   "qorechain-msg-v1|qorechain-diana|" + 219 bytes (free text, not a QCS-1 sentence)
VALID
A valid ML-DSA-87 signature by this account's key over exactly this text.
```

### 2. Account B's key

```bash
seesign key show
```

```text
account  0x7B4Be2cD435815335A29598c420A695203fd045c  (qor10d979n2rtq2nxk3ftxxyyznf2gpl6pzuzkmrnm)
source   SEESIGN_PRIVATE_KEY + SEESIGN_PQC_RECOVERY_CODE
balance  4.988858887499384012 QOR
ML-DSA   registered, algorithm 1, possession proven, this key
```

### 3. Account B's wallet

```bash
seesign wallet 0xC958A93fbe841bA1Dbc9927BCB6370E2CF55f571
```

```text
wallet   0xC958A93fbe841bA1Dbc9927BCB6370E2CF55f571
         https://explore.qore.network/address/0xC958A93fbe841bA1Dbc9927BCB6370E2CF55f571
owner    0x7B4Be2cD435815335A29598c420A695203fd045c  (qor10d979n2rtq2nxk3ftxxyyznf2gpl6pzuzkmrnm)
key      ML-DSA-87, registered, possession proven
nonce    7    paused no    payee timelock 300 s
payees   @alice 0x7Cee8c9b8d704898F9DFdB74e37692f4C6B86a83
pending  @carol 0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB  ready to finalize
QOR      balance 1.09    limit 1.00/day    spent today 0.11    left 0.89
```

### 4. An honest transfer

```bash
seesign submit transfer 0.01 QOR --to @alice --wallet 0xC958A93fbe841bA1Dbc9927BCB6370E2CF55f571 --yes
```

```text
You are about to sign this SeeSign sentence with your ML-DSA-87 key:

    SeeSign v1 | qorechain-diana
    wallet
    0xC958A93fbe841bA1Dbc9927BCB6370E2CF55f571
    TRANSFER 0.01 QOR
    token QOR (native)
    to @alice
    0x7Cee8c9b8d704898F9DFdB74e37692f4C6B86a83
    nonce 7 | expires block 10947240

signer   0x7B4Be2cD435815335A29598c420A695203fd045c  (the wallet owner's registered key)
sent     transfer: success on chain (block 10946949, gas 337,567)
tx       https://explore.qore.network/tx/0xdede203fec4ebca704ee4071bf9bbe6b365798bde051592dc2777456107a5ad2
0xdede203fec4ebca704ee4071bf9bbe6b365798bde051592dc2777456107a5ad2
```

### 5. Drill 1: the screen showed 0.01 QOR, the call sent 0.5 QOR

```bash
seesign submit transfer 0.01 QOR --to @alice --wallet 0xC958A93fbe841bA1Dbc9927BCB6370E2CF55f571 --tamper-amount 0.5 --drill --yes
```

```text
You are about to sign this SeeSign sentence with your ML-DSA-87 key:

    SeeSign v1 | qorechain-diana
    wallet
    0xC958A93fbe841bA1Dbc9927BCB6370E2CF55f571
    TRANSFER 0.01 QOR
    token QOR (native)
    to @alice
    0x7Cee8c9b8d704898F9DFdB74e37692f4C6B86a83
    nonce 8 | expires block 10947256

signer   0x7B4Be2cD435815335A29598c420A695203fd045c  (the wallet owner's registered key)
DRILL    the call sent will not match this sentence: 0.50 QOR instead of 0.01
expect   the wallet must refuse it with BadPqcSignature
refused  transfer: reverted on chain with BadPqcSignature (block 10946961)
tx       https://explore.qore.network/tx/0x2aac7002858225804cd12909931d7b89261ead88fb6093cdd80546fb90fb3cf4
As expected: the wallet refused it with BadPqcSignature.
0x2aac7002858225804cd12909931d7b89261ead88fb6093cdd80546fb90fb3cf4
```

### 6. Finalize @carol after the timelock

```bash
seesign finalize @carol --wallet 0xC958A93fbe841bA1Dbc9927BCB6370E2CF55f571
```

```text
sent     finalizeAdd: success on chain (block 10946974, gas 88,925)
tx       https://explore.qore.network/tx/0x1bad50719fcbde5a69370a35b363ae52b50f46a64cd63d0457830d2e6451728e
0x1bad50719fcbde5a69370a35b363ae52b50f46a64cd63d0457830d2e6451728e
```

### 7. Drill 1 with another recipient, without --drill

```bash
seesign submit transfer 0.01 QOR --to @alice --wallet 0xC958A93fbe841bA1Dbc9927BCB6370E2CF55f571 --tamper-to @carol --yes
```

```text
You are about to sign this SeeSign sentence with your ML-DSA-87 key:

    SeeSign v1 | qorechain-diana
    wallet
    0xC958A93fbe841bA1Dbc9927BCB6370E2CF55f571
    TRANSFER 0.01 QOR
    token QOR (native)
    to @alice
    0x7Cee8c9b8d704898F9DFdB74e37692f4C6B86a83
    nonce 8 | expires block 10947276

signer   0x7B4Be2cD435815335A29598c420A695203fd045c  (the wallet owner's registered key)
DRILL    the call sent will not match this sentence: to 0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB instead of @alice
expect   the wallet must refuse it with BadPqcSignature
refused  before sending: the wallet would refuse this call (BadPqcSignature); nothing was sent
         (add --drill to put the refused transaction on chain, where the explorer shows it)
As expected: the wallet refused it with BadPqcSignature.
```

### 8. A replay of nonce 7

```bash
seesign submit transfer 0.01 QOR --to @alice --wallet 0xC958A93fbe841bA1Dbc9927BCB6370E2CF55f571 --nonce 7 --drill --yes
```

```text
You are about to sign this SeeSign sentence with your ML-DSA-87 key:

    SeeSign v1 | qorechain-diana
    wallet
    0xC958A93fbe841bA1Dbc9927BCB6370E2CF55f571
    TRANSFER 0.01 QOR
    token QOR (native)
    to @alice
    0x7Cee8c9b8d704898F9DFdB74e37692f4C6B86a83
    nonce 7 | expires block 10947286

signer   0x7B4Be2cD435815335A29598c420A695203fd045c  (the wallet owner's registered key)
expect   the wallet must refuse it with BadNonce
refused  transfer: reverted on chain with BadNonce (block 10946991)
tx       https://explore.qore.network/tx/0x0fa213e9ea028ff5e47daae6a7463432a3f19dc8c13bc7f1335fbbb4078fa99c
As expected: the wallet refused it with BadNonce.
0x0fa213e9ea028ff5e47daae6a7463432a3f19dc8c13bc7f1335fbbb4078fa99c
```

### 9. Prepare, sign and verify

```bash
seesign prepare transfer 0.02 QOR --to @carol --wallet 0xC958A93fbe841bA1Dbc9927BCB6370E2CF55f571 > sentence.txt
seesign sign --file sentence.txt --yes > sig.txt
seesign verify --file sentence.txt "$(cat sig.txt)" qor10d979n2rtq2nxk3ftxxyyznf2gpl6pzuzkmrnm
```

```text
SeeSign v1 | qorechain-diana
wallet
0xC958A93fbe841bA1Dbc9927BCB6370E2CF55f571
TRANSFER 0.02 QOR
token QOR (native)
to @carol
0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB
nonce 8 | expires block 10947293

You are about to sign this SeeSign sentence with your ML-DSA-87 key:

    SeeSign v1 | qorechain-diana
    wallet
    0xC958A93fbe841bA1Dbc9927BCB6370E2CF55f571
    TRANSFER 0.02 QOR
    token QOR (native)
    to @carol
    0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB
    nonce 8 | expires block 10947293

signer   0x7B4Be2cD435815335A29598c420A695203fd045c  (qor10d979n2rtq2nxk3ftxxyyznf2gpl6pzuzkmrnm)
signed   4,627-byte ML-DSA-87 signature over "qorechain-msg-v1|qorechain-diana|" + the sentence
(sig.txt: 0xbc538c606f…27313c42, 4,627 bytes)

key      ML-DSA-87, registered on chain, possession proven
account  0x7B4Be2cD435815335A29598c420A695203fd045c  (qor10d979n2rtq2nxk3ftxxyyznf2gpl6pzuzkmrnm)
signed   "qorechain-msg-v1|qorechain-diana|" + 201 bytes (QCS-1 sentence)
VALID
A valid ML-DSA-87 signature by this account's key over exactly this text.
```

### 10. The same signature against another account

```bash
seesign verify --file sentence.txt "$(cat sig.txt)" 0xbEf70088bFB30C3bc6c89d2eb5aE49080C6F24DC
```

```text
key      ML-DSA-87, registered on chain, possession proven
account  0xbEf70088bFB30C3bc6c89d2eb5aE49080C6F24DC  (qor1hmmspz9lkvxrh3kgn5htttjfpqxx7fxuzm2yl2)
signed   "qorechain-msg-v1|qorechain-diana|" + 201 bytes (QCS-1 sentence)
INVALID
This signature does not match this text and this account's key.
```

### 11. The owner's wallet through the relayer

```bash
seesign create-wallet --owner qor1hmmspz9lkvxrh3kgn5htttjfpqxx7fxuzm2yl2
```

```text
0xDc1143d8DaE88e5F531fcFb5cE0CBE642DdBFd51
0xbEf70088bFB30C3bc6c89d2eb5aE49080C6F24DC already has this SeeSign wallet
wallet   https://explore.qore.network/address/0xDc1143d8DaE88e5F531fcFb5cE0CBE642DdBFd51
next     send it testnet QOR or fest tokens, then: seesign submit add-payee <label> <address> --wallet 0xDc1143d8DaE88e5F531fcFb5cE0CBE642DdBFd51
```

### 12. Account B's wallet afterwards

```bash
seesign wallet 0xC958A93fbe841bA1Dbc9927BCB6370E2CF55f571
```

```text
wallet   0xC958A93fbe841bA1Dbc9927BCB6370E2CF55f571
         https://explore.qore.network/address/0xC958A93fbe841bA1Dbc9927BCB6370E2CF55f571
owner    0x7B4Be2cD435815335A29598c420A695203fd045c  (qor10d979n2rtq2nxk3ftxxyyznf2gpl6pzuzkmrnm)
key      ML-DSA-87, registered, possession proven
nonce    8    paused no    payee timelock 300 s
payees   @alice 0x7Cee8c9b8d704898F9DFdB74e37692f4C6B86a83
         @carol 0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB
pending  (none)
QOR      balance 1.08    limit 1.00/day    spent today 0.12    left 0.88
```
