# Evidence

Everything here happened on the public **qorechain-diana** testnet (EVM chain
id 9800). Transactions link to `https://explore.qore.network/tx/<hash>`. Raw
data: [`deployments/`](deployments/) and [`spike/results/`](spike/results/).

## Contracts on diana

From [`deployments/diana.json`](deployments/diana.json), deployed by account B
through a short unscoped EVM window (scoped windows refuse contract creation).

| Contract | Address | Deploy transaction | Gas |
|---|---|---|---|
| `SeeSignFactory` (timelock 300 s) | `0x61931F3E9Cac31687Cc53DfC52A833C681d60DbC` | [`0x45211abc…9949`](https://explore.qore.network/tx/0x45211abc9c5a54eba36e4b3987fc98c2102e25384cd91ae19587183ccb759949) | 4,736,579 |
| `MyEscrow` (example) | `0xD546C87995705DE1fb9426e11f6A9394C0650550` | [`0xcb7c1920…1123`](https://explore.qore.network/tx/0xcb7c192081490453ef4807e5944cd2bd1c94d71c24f44f064e837a09a9a91123) | 1,477,719 |

`ClearSign` is an internal library, compiled into each contract. Wallets are
created by the factory (see the live check below).

## Accounts

| Account | Role | Address |
|---|---|---|
| Owner, QoreX "Account 2" (Ethereum, coin 60) | the owner's wallet account | `0xbEf70088bFB30C3bc6c89d2eb5aE49080C6F24DC` / `qor1hmmspz9lkvxrh3kgn5htttjfpqxx7fxuzm2yl2` |
| QoreX "Account 1" (coin 118) | the owner's second account | `qor10nhgexudwpyf37wlmd6wxa5j7nrts65rqvyzf5` |
| Account B (testnet only) | deployer; owner and submitter in the scripted live check | `0x7B4Be2cD435815335A29598c420A695203fd045c` / `qor10d979n2rtq2nxk3ftxxyyznf2gpl6pzuzkmrnm` |

## Hybrid-signed native transactions (secp256k1 + ML-DSA-87)

Checked with `npx @qorechain/qore-cli pq status <hash> --network testnet`.

| Transaction | From | What | `qore-cli` |
|---|---|---|---|
| [`A1EE8070…98D9`](https://explore.qore.network/tx/A1EE8070BF629FC733CCA261AE9F7B8848ABDD8920F60072C6CC39EE753B98D9) | owner `qor1hmms…yl2` | QoreX registers the ML-DSA-87 key, with proof of possession | key registered, `possession_proven: true` (S3) |
| [`288BB043…283F`](https://explore.qore.network/tx/288BB0438B1A20DD65B44DE861473AD932174E88AB178E9DC44A257D6024283F) | owner `qor1hmms…yl2` | 0.1 QOR to Account 1 | `tier: pqc`, `verified: true` |
| [`EE824D30…69CD`](https://explore.qore.network/tx/EE824D30107D840BEF0955ADEB45E7D5E55B5790AC9EEA4335EF52DC43AA69CD) | Account 1 `qor10nhg…zf5` | 10 QOR to account B | `tier: pqc`, `verified: true` |
| [`AF61CF46…F682`](https://explore.qore.network/tx/AF61CF46940405C9C3CF04CA5A9F20933862B89AEF04F2B97AC9828EF662F682) | account B | opens a scoped EVM window | `tier: pqc`, `verified: true` |

EVM transactions carry only a secp256k1 signature (`qore-cli` reports
`tier: classical`, `reason: evm_lane`, for example on
[`0xd980e76d…16a3`](https://explore.qore.network/tx/0xd980e76d98252cd0cf69f0c5bce6bc2f2ee331328980aa086e5a9c533f2716a3)).
That is why SeeSign's post-quantum check lives inside the contract.

## Phase 0 spike

All seven feasibility checks passed on diana; details and transactions in
[`spike/RESULTS.md`](spike/RESULTS.md). The key one: a real QoreX 0.4.5
`signArbitrary` signature, verified on chain by a contract that rebuilt
`qorechain-msg-v1|qorechain-diana|` + the sentence
([`0x405f7b54…fc0d`](https://explore.qore.network/tx/0x405f7b54cc8cb292b8e16421db0da26bae98f84c562d1f055b2d74d9ea70fc0d)).

## Live check (Layer C)

_Filled in from `deployments/live-check.md` when the run finishes._
