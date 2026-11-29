# seesign: the SeeSign CLI signer

The `seesign` command signs and verifies SeeSign (QCS-1) sentences with an
ML-DSA-87 key. It can also prepare, sign and send wallet actions through a
relayer, and it scripts the Attack Lab drills from a terminal.

**Testnet only:** `qorechain-diana`, EVM chain id 9800. The CLI checks the chain
id before every chain read and refuses any other network.

> **Never use a real mnemonic (recovery phrase) with this tool, or a key that
> has ever held real funds.** Testnet keys are kept in plain text on your
> computer. The CLI prints this warning every time it loads a key.

It is also the fallback signer. When QoreX cannot sign arbitrary messages,
`signWithQoreX` in `@seesign/kit` fails with a hint to run
`seesign sign "<sentence>"` instead.

## Install and run

From the repository root, after `pnpm install`:

```bash
pnpm seesign --help
```

Inside this repository, `npx seesign …` and `node_modules/.bin/seesign` run
the same local CLI with no download (checked with `npx --no-install`). The CLI
is not published to npm, so always run it from this repository: elsewhere,
`npx seesign` would fetch whatever npm package has that name. The bin loads the
TypeScript sources through `tsx`, so there is no build step.

## Your testnet key

The CLI loads its key from the first of these that is set:

1. `SEESIGN_MNEMONIC`: a **throwaway testnet** phrase. It gives the account the
   QoreChain SDK derives for QoreX's Ethereum (coin 60) accounts at index
   `SEESIGN_ACCOUNT_INDEX` (default 0), using `deriveUnifiedAccount`: secp256k1
   at `m/44'/60'/0'/0/index`, and the ML-DSA-87 key from
   `SHAKE256("qorechain:pqc:v1|" + qor1 + "|" + phrase)`.
2. `SEESIGN_PRIVATE_KEY` (0x + 64 hex) and `SEESIGN_PQC_RECOVERY_CODE` (a
   `QRC1-…` code). The ML-DSA-87 key comes from the recovery code, a second
   secret that the classical key says nothing about.
3. A key file: `SEESIGN_KEY_FILE`, by default `~/.config/seesign/key.json`.

`seesign key init` creates the key file with a new private key and recovery
code. The file is mode 600, outside any repository, and its secrets are never
printed. The CLI refuses to write or read a key file that git would commit: one
inside a work tree that `.gitignore` does not cover. It also warns when other
users can read the file.

```bash
seesign key init        # new testnet key; prints its 0x address
                        # get testnet QOR for it from the QoreChain faucet, then:
seesign key register    # registers the ML-DSA-87 key, with a proof of possession
seesign key show        # address, balance, and the key as pqcKeyStatus reports it
seesign create-wallet   # your SeeSign wallet, created by the relayer if needed
```

## Signing and checking

```bash
seesign sign "<sentence>"                          # or --file sentence.txt, or - for stdin
seesign verify "<sentence>" <signature> <address>
```

`sign` signs only well-formed QCS-1 sentences for qorechain-diana:

- printable ASCII and line feeds only;
- the first line is `SeeSign v1 | qorechain-diana`;
- the wallet lines come next, and the last line is `nonce N | expires block E`;
- at most 512 bytes.

It prints the sentence and the signer, and asks `Sign it? [y/N]` unless you
pass `--yes`. When there is no terminal to ask on, it refuses unless `--yes`
is given. The signature goes to stdout as 0x hex: 4,627 bytes of ML-DSA-87
(FIPS 204) over `qorechain-msg-v1|qorechain-diana|` + the sentence. These are
the same bytes QoreX `signArbitrary` signs and the wallet's `pqcVerify` call
checks. `--json` adds the signer and public key.

`verify` reads the account's key from the `pqcKeyStatus` precompile (0x or
qor1 address) and checks the signature (0x hex, or base64 as QoreX returns it).
It prints `VALID` (exit 0) or `INVALID` (exit 1). It accepts any text, so it
also checks QoreX signatures over free text. With `--pubkey <hex>` it checks
offline against that key instead, and then the address is not checked. A final
line feed in a `--file` is dropped, since a sentence never ends with one.

## Wallet actions

Actions are read from the chain and sent through a relayer (`SEESIGN_RELAYER`,
default `http://127.0.0.1:8788`; start one with
`pnpm --filter @seesign/relayer start`).

```bash
seesign prepare transfer 5 fUSD --to @alice --wallet 0x…   # the sentence only
seesign submit  transfer 5 fUSD --to @alice --wallet 0x…   # prepare, show, sign, send
seesign finalize @carol --wallet 0x…                       # end a payee's timelock
seesign wallet 0x…                                         # owner, key, book, tokens, limits
```

The actions are:

| Action | Arguments |
|---|---|
| `transfer` | `<amount> <token> --to <payee>` |
| `add-payee` | `<label> <address>` |
| `remove-payee` | `<payee>` |
| `cancel-add` | `<pending payee>` |
| `set-limit` | `<amount per day> <token>` |
| `upgrade` | `<new wallet>` |

A token is `QOR`, `fUSD`, `fETH`, `fBTC` or a token address. A payee is a
`@label` from the wallet's book, or an address. Amounts are plain decimals with
no separators, and no more decimals than the token has.

`prepare` and `submit` build the action from on-chain state and render the
sentence with the TypeScript renderer. They also read the wallet's own sentence
(`preview*`) and stop unless the two are byte-identical.

`submit` checks more before it signs:

- the key must be the wallet owner's registered ML-DSA-87 key;
- a new payee must not look like an existing one (same first and last 4 hex
  digits).

A sentence expires 300 blocks after it is prepared, about 6 to 7 minutes. Set
`--expiry-blocks` to change this, up to 17,280.

## Attack Lab drills

| Flags on `submit` | What it shows | The wallet refuses with |
|---|---|---|
| `--tamper-amount <x>` | Drill 1: you sign the sentence you see; a compromised app sends another amount with that signature (transfer, set-limit) | `BadPqcSignature` |
| `--tamper-to <payee>` | Drill 1 with another recipient (transfer, add-payee, upgrade) | `BadPqcSignature` |
| `--nonce <old>` | a replay of a used nonce | `BadNonce` |
| `add-payee` with a lookalike address | drill 3 | `Lookalike` |

Without `--drill`, the relayer simulates the call, sees the refusal and sends
nothing. With `--drill`, it puts the refused transaction on chain, so the
explorer shows it. The exit code is 0 only when the wallet refuses with the
expected error. An accepted tampered call is reported as a security failure.

Drill 2, a leaked classical key, needs the owner's own EVM address, so the CLI
does not run it. It runs in `scripts/live-check.ts`, and the web app's Attack
Lab (Phase 7) will run it too.

## Environment

| Variable | Default | Use |
|---|---|---|
| `SEESIGN_KEY_FILE` | `~/.config/seesign/key.json` | the key file |
| `SEESIGN_PRIVATE_KEY`, `SEESIGN_PQC_RECOVERY_CODE` | | a testnet key and its recovery code |
| `SEESIGN_MNEMONIC`, `SEESIGN_ACCOUNT_INDEX` | index 0 | a throwaway testnet phrase |
| `SEESIGN_RELAYER` | `http://127.0.0.1:8788` | the relayer |
| `SEESIGN_EVM_RPC` | `https://evm-testnet.qore.host` | the EVM RPC (it must be chain 9800) |

## Tests

```bash
pnpm --filter seesign test
```

The 30 tests run offline with a fake terminal, a fake chain and a fake relayer,
using real ML-DSA-87 signatures from throwaway keys. They cover:

- the input rules, and every valid QCS-1 test vector;
- key loading and the key file, including the git guard;
- `sign` and `verify`, including the real QoreX 0.4.5 signature from the spike;
- `submit` with every drill;
- the refusals and their messages.

The live run on diana is in
[`deployments/cli-live.md`](../deployments/cli-live.md).
