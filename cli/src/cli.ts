/** Argument parsing and dispatch for the `seesign` command. */
import { parseArgs } from "node:util";
import { createWallet, describe, finalize, key, prepareCmd, sign, submit, verify, walletInfo, type Command, type Flags } from "./commands.ts";
import { UsageError } from "./input.ts";
import type { Io } from "./io.ts";

export const USAGE = `seesign: sign and verify SeeSign (QCS-1) sentences with a testnet ML-DSA-87 key.
qorechain-diana testnet only. Never use a real mnemonic (recovery phrase) with it.

Signing and checking
  seesign sign "<sentence>" [--yes] [--json]          sign a sentence (or --file <path>, or - for stdin)
  seesign verify "<sentence>" <signature> <address>   check a signature against the account's
                                                      registered key (0x or qor1; hex or base64)

Wallet actions, read from the chain and sent through a relayer
  seesign prepare <action> --wallet <wallet>          print the sentence the wallet will check
  seesign submit <action> --wallet <wallet> [--yes]   prepare, show, sign and send it
  seesign finalize <pending payee> --wallet <wallet>  end a payee's timelock
  seesign wallet <wallet>                             owner, key, payees, tokens and limits
  seesign create-wallet [--owner <address>]           your SeeSign wallet (created if needed)

  actions:  transfer <amount> <token> --to <payee>    token: QOR, fUSD, fETH, fBTC or 0x address
            add-payee <label> <address>               payee: @label from the book, or 0x address
            remove-payee <payee>
            cancel-add <pending payee>
            set-limit <amount per day> <token>
            upgrade <new wallet>

Attack Lab drills (submit)
  --tamper-amount <amount>   sign the sentence, then send the call with another amount
  --tamper-to <payee>        ... or with another payee (transfer, add-payee, upgrade)
  --drill                    let the relayer put the refused transaction on chain
  --nonce <n>                sign for another nonce (an old one shows replay protection)

Your testnet key
  seesign key init | show | register

Environment
  SEESIGN_KEY_FILE            key file (default ~/.config/seesign/key.json, mode 600)
  SEESIGN_PRIVATE_KEY and
  SEESIGN_PQC_RECOVERY_CODE   a testnet key and its QRC1 recovery code, instead of the file
  SEESIGN_MNEMONIC            a THROWAWAY testnet phrase: the same key as its QoreX
                              Ethereum (coin 60) account, index SEESIGN_ACCOUNT_INDEX (0)
  SEESIGN_RELAYER             relayer URL (default http://127.0.0.1:8788)
  SEESIGN_EVM_RPC             EVM RPC (default https://evm-testnet.qore.host)

Other options: --json, --yes (-y), --file (-f), --pubkey <hex>, --expiry-blocks <n> (default 300)
`;

const COMMANDS: Record<string, Command> = {
  sign,
  verify,
  prepare: prepareCmd,
  submit,
  finalize,
  wallet: walletInfo,
  "create-wallet": createWallet,
  key,
};

const OPTIONS = {
  yes: { type: "boolean", short: "y" },
  json: { type: "boolean" },
  file: { type: "string", short: "f" },
  pubkey: { type: "string" },
  wallet: { type: "string", short: "w" },
  to: { type: "string" },
  owner: { type: "string" },
  "tamper-amount": { type: "string" },
  "tamper-to": { type: "string" },
  drill: { type: "boolean" },
  nonce: { type: "string" },
  "expiry-blocks": { type: "string" },
  help: { type: "boolean", short: "h" },
} as const;

/** Runs one command; returns the exit code (0 ok, 1 refused or failed, 2 usage). */
export async function run(argv: string[], io: Io): Promise<number> {
  let values: Flags & { help?: boolean };
  let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true }));
  } catch (err) {
    io.err(`seesign: ${(err as Error).message}\n`);
    io.err(USAGE);
    return 2;
  }
  const [cmd, ...args] = positionals;
  if (values.help || cmd === "help") {
    io.err(USAGE);
    return 0;
  }
  const command = cmd ? COMMANDS[cmd] : undefined;
  if (!command) {
    io.err(cmd ? `seesign: unknown command "${cmd}"\n` : "");
    io.err(USAGE);
    return 2;
  }
  try {
    return await command(args, values, io);
  } catch (err) {
    io.err(`seesign ${cmd}: ${describe(err)}`);
    return err instanceof UsageError ? 2 : 1;
  }
}
