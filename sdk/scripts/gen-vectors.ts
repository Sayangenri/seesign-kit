/**
 * Builds test-vectors/qcs1.json from the reference renderer.
 *
 *   pnpm vectors           write the file
 *   pnpm vectors --check   exit 1 if the committed file is out of date
 *
 * The worked examples and the tricky amounts are pinned by hand-written
 * expectations below: if the renderer ever disagrees with them, generation
 * stops instead of writing new "expected" bytes. The output is deterministic
 * (no timestamps), so CI can check the committed file is current.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { getAddress, stringToHex } from "viem";
import {
  MAX_UINT64,
  MAX_UINT256,
  NATIVE_TOKEN,
  Qcs1Error,
  formatAmount,
  isLive,
  isLookalike,
  render,
  signedMessage,
  signingPrefix,
} from "../src/qcs1.ts";
import { decodeVectorInput, type LookalikeVector, type Vector, type VectorFile, type VectorInput } from "../src/vectors.ts";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "test-vectors", "qcs1.json");

// ---- fixtures ------------------------------------------------------------------
// Payee and wallet addresses are the EIP-55 test-case addresses, so their
// checksums are independently published. Tokens are the real fest tokens on diana.

const WALLET = "0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb";
const ALICE = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";
const BOB = "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359";
const CAROL = "0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB";
const NEW_WALLET = "0x52908400098527886E0F7030069857D2E4169EE7"; // EIP-55 form is all upper case
const ALL_LOWER = "0xde709f2102306220921060314715629080e2fb77"; // EIP-55 form is all lower case
const FUSD = { tokenAddress: "0x97143B771D34ddb9130b807b135Ae675A5a963CA", tokenSymbol: "fUSD", tokenDecimals: 6 };
const FETH = { tokenAddress: "0x02292293c13880a26242690eb70a0e42B8E91c28", tokenSymbol: "fETH", tokenDecimals: 18 };
const FBTC = { tokenAddress: "0x4604e7E45b2ecdbfbDc157103f5B2b62cb16451A", tokenSymbol: "fBTC", tokenDecimals: 8 };
const QOR = { tokenAddress: NATIVE_TOKEN, tokenSymbol: "QOR", tokenDecimals: 18 };
const TEST_TOKEN = "0x1111111111111111111111111111111111111111";
const EXPIRY = "10930000";
const MAX_U256 = MAX_UINT256.toString();

const BASE: VectorInput = {
  action: "TRANSFER",
  amount: "0",
  evmChainId: 9800,
  expiry: EXPIRY,
  newWallet: NATIVE_TOKEN,
  nonce: "7",
  payeeAddress: NATIVE_TOKEN,
  payeeLabel: "",
  tokenAddress: NATIVE_TOKEN,
  tokenDecimals: 0,
  tokenSymbol: "",
  wallet: WALLET,
};

/** Hand-written sentence for the default envelope, used to pin expectations. */
const S = (...action: string[]) =>
  ["SeeSign v1 | qorechain-diana", "wallet", WALLET, ...action, `nonce 7 | expires block ${EXPIRY}`].join("\n");

type Case = {
  id: string;
  description: string;
  input: Partial<VectorInput>;
  appliesTo?: Array<"ts" | "sol">;
  context?: { currentBlock: string };
  /** Hand-written expected sentence (pins the renderer). */
  sentence?: string;
  /** Hand-written expected error code. */
  error?: string;
};

const transfer = (o: Partial<VectorInput>) => ({ action: "TRANSFER", ...FUSD, payeeAddress: ALICE, payeeLabel: "alice", amount: "5000000", ...o });
const payeeAction = (action: string, o: Partial<VectorInput> = {}) => ({ action, payeeAddress: BOB, payeeLabel: "bob", ...o });

const CASES: Case[] = [
  // ---- worked examples, one per action (SPEC.md §8) ----
  {
    id: "transfer-fusd",
    description: "Worked example: send 5 fUSD (6 decimals) to the payee @alice.",
    input: transfer({}),
    sentence: S("TRANSFER 5.00 fUSD", "token", FUSD.tokenAddress, "to @alice", ALICE),
  },
  {
    id: "add-payee",
    description: "Worked example: add @bob to the Payee Book (starts the timelock).",
    input: payeeAction("ADD_PAYEE"),
    sentence: S("ADD_PAYEE @bob", BOB),
  },
  {
    id: "remove-payee",
    description: "Worked example: remove @alice from the Payee Book.",
    input: payeeAction("REMOVE_PAYEE", { payeeAddress: ALICE, payeeLabel: "alice" }),
    sentence: S("REMOVE_PAYEE @alice", ALICE),
  },
  {
    id: "cancel-add",
    description: "Worked example: cancel the pending add of @bob.",
    input: payeeAction("CANCEL_ADD"),
    sentence: S("CANCEL_ADD @bob", BOB),
  },
  {
    id: "set-limit-fusd",
    description: "Worked example: set the fUSD daily limit to 100 fUSD.",
    input: { action: "SET_LIMIT", ...FUSD, amount: "100000000" },
    sentence: S("SET_LIMIT 100.00 fUSD per day", "token", FUSD.tokenAddress),
  },
  {
    id: "upgrade",
    description: "Worked example: move all funds to a new wallet (the EIP-55 form of this address is all upper case).",
    input: { action: "UPGRADE", newWallet: NEW_WALLET },
    sentence: S("UPGRADE move all funds to new wallet", NEW_WALLET),
  },

  // ---- Drill 1: what the contract rebuilds for a tampered call ----
  {
    id: "transfer-tampered",
    description: "Drill 1: a compromised UI submits 500 fUSD to @bob with the signature made for transfer-fusd. The rebuilt sentence differs, so the signature fails.",
    input: transfer({ amount: "500000000", payeeAddress: BOB, payeeLabel: "bob" }),
    sentence: S("TRANSFER 500.00 fUSD", "token", FUSD.tokenAddress, "to @bob", BOB),
  },

  // ---- amounts ----
  { id: "transfer-zero-amount", description: "A zero amount renders as 0.00 (the wallet may still refuse a zero transfer).", input: transfer({ amount: "0" }), sentence: S("TRANSFER 0.00 fUSD", "token", FUSD.tokenAddress, "to @alice", ALICE) },
  { id: "transfer-one-base-unit-18", description: "One base unit of an 18-decimal token.", input: transfer({ ...FETH, amount: "1" }), sentence: S("TRANSFER 0.000000000000000001 fETH", "token", FETH.tokenAddress, "to @alice", ALICE) },
  {
    id: "transfer-max-uint256-18",
    description: "The largest uint256 amount with 18 decimals.",
    input: transfer({ ...FETH, amount: MAX_U256 }),
    sentence: S("TRANSFER 115,792,089,237,316,195,423,570,985,008,687,907,853,269,984,665,640,564,039,457.584007913129639935 fETH", "token", FETH.tokenAddress, "to @alice", ALICE),
  },
  {
    id: "transfer-max-uint256-6",
    description: "The largest uint256 amount with 6 decimals: same value, different text than with 18.",
    input: transfer({ amount: MAX_U256 }),
    sentence: S("TRANSFER 115,792,089,237,316,195,423,570,985,008,687,907,853,269,984,665,640,564,039,457,584,007,913,129.639935 fUSD", "token", FUSD.tokenAddress, "to @alice", ALICE),
  },
  { id: "transfer-fbtc-fraction", description: "0.025 fBTC (8 decimals): trailing zeros removed.", input: transfer({ ...FBTC, amount: "2500000" }), sentence: S("TRANSFER 0.025 fBTC", "token", FBTC.tokenAddress, "to @alice", ALICE) },
  { id: "transfer-grouping", description: "Thousands separators in the integer part only.", input: transfer({ amount: "1234567891234" }), sentence: S("TRANSFER 1,234,567.891234 fUSD", "token", FUSD.tokenAddress, "to @alice", ALICE) },
  { id: "transfer-native-qor", description: "Native QOR (token 0x0): fixed symbol QOR, 18 decimals, no token address line.", input: transfer({ ...QOR, amount: "1500000000000000000" }), sentence: S("TRANSFER 1.50 QOR", "token QOR (native)", "to @alice", ALICE) },
  { id: "transfer-decimals-0", description: "A token with 0 decimals renders no fraction.", input: transfer({ tokenAddress: TEST_TOKEN, tokenSymbol: "PTS", tokenDecimals: 0, amount: "1000" }), sentence: S("TRANSFER 1,000 PTS", "token", TEST_TOKEN, "to @alice", ALICE) },
  { id: "transfer-decimals-1", description: "A token with 1 decimal keeps one fraction digit.", input: transfer({ tokenAddress: TEST_TOKEN, tokenSymbol: "ONE", tokenDecimals: 1, amount: "50" }), sentence: S("TRANSFER 5.0 ONE", "token", TEST_TOKEN, "to @alice", ALICE) },
  { id: "transfer-decimals-36", description: "36 decimals, the most QCS-1 renders.", input: transfer({ tokenAddress: TEST_TOKEN, tokenSymbol: "TINY", tokenDecimals: 36, amount: "1" }), sentence: S("TRANSFER 0.000000000000000000000000000000000001 TINY", "token", TEST_TOKEN, "to @alice", ALICE) },
  { id: "transfer-decimals-37", description: "37 decimals is refused.", input: transfer({ tokenAddress: TEST_TOKEN, tokenSymbol: "TINY", tokenDecimals: 37, amount: "1" }), error: "BadDecimals" },
  { id: "transfer-amount-over-uint256", description: "An amount above uint256 is refused (string inputs only).", appliesTo: ["ts"], input: transfer({ amount: (MAX_UINT256 + 1n).toString() }), error: "ValueOutOfRange" },

  // ---- symbols ----
  { id: "transfer-symbol-11", description: "An 11-character symbol, the longest allowed.", input: transfer({ tokenAddress: TEST_TOKEN, tokenSymbol: "ABCDEFGHIJK" }), sentence: S("TRANSFER 5.00 ABCDEFGHIJK", "token", TEST_TOKEN, "to @alice", ALICE) },
  { id: "transfer-symbol-12", description: "A 12-character symbol is refused.", input: transfer({ tokenAddress: TEST_TOKEN, tokenSymbol: "ABCDEFGHIJKL" }), error: "BadSymbol" },
  { id: "transfer-symbol-non-ascii", description: "A symbol with a non-ASCII character is refused.", input: transfer({ tokenAddress: TEST_TOKEN, tokenSymbol: "fUSD€" }), error: "BadSymbol" },
  { id: "transfer-symbol-space", description: "A symbol with a space is refused (it could shift the line).", input: transfer({ tokenAddress: TEST_TOKEN, tokenSymbol: "f USD" }), error: "BadSymbol" },
  { id: "transfer-symbol-empty", description: "An empty symbol is refused.", input: transfer({ tokenAddress: TEST_TOKEN, tokenSymbol: "" }), error: "BadSymbol" },

  // ---- labels ----
  { id: "transfer-label-32", description: "A 32-byte label, the longest allowed.", input: transfer({ payeeLabel: "a".repeat(32) }), sentence: S("TRANSFER 5.00 fUSD", "token", FUSD.tokenAddress, `to @${"a".repeat(32)}`, ALICE) },
  { id: "transfer-label-33", description: "A 33-byte label is refused.", input: transfer({ payeeLabel: "a".repeat(33) }), error: "LabelTooLong" },
  { id: "add-payee-label-allowed-punctuation", description: "Dots, underscores and dashes are allowed after the first character.", input: payeeAction("ADD_PAYEE", { payeeLabel: "bob.k_9-x" }), sentence: S("ADD_PAYEE @bob.k_9-x", BOB) },
  { id: "add-payee-label-non-ascii", description: "A non-ASCII label is refused.", input: payeeAction("ADD_PAYEE", { payeeLabel: "bøb" }), error: "BadLabel" },
  { id: "add-payee-label-uppercase", description: "Upper case is refused: labels are lower case so 'Bob' and 'bob' cannot both exist.", input: payeeAction("ADD_PAYEE", { payeeLabel: "Bob" }), error: "BadLabel" },
  { id: "add-payee-label-0x", description: "A label starting with 0x is refused: it would read like an address.", input: payeeAction("ADD_PAYEE", { payeeLabel: "0x5aae" }), error: "BadLabel" },
  { id: "add-payee-label-pipe", description: "A label with a space and '|' is refused (it could fake a field).", input: payeeAction("ADD_PAYEE", { payeeLabel: "bob | x" }), error: "BadLabel" },
  { id: "add-payee-label-newline", description: "A label with a line feed is refused (it could fake a line).", input: payeeAction("ADD_PAYEE", { payeeLabel: "bob\nx" }), error: "BadLabel" },
  { id: "add-payee-label-leading-dot", description: "A label must start with a letter or digit.", input: payeeAction("ADD_PAYEE", { payeeLabel: ".bob" }), error: "BadLabel" },
  { id: "add-payee-label-empty", description: "An empty label is refused: a payee always has a label.", input: payeeAction("ADD_PAYEE", { payeeLabel: "" }), error: "BadLabel" },
  { id: "add-payee-label-long-and-non-ascii", description: "Precedence: a label that is too long and non-ASCII reports LabelTooLong.", input: payeeAction("ADD_PAYEE", { payeeLabel: `${"b".repeat(31)}ø` }), error: "LabelTooLong" },

  // ---- addresses ----
  { id: "transfer-lowercase-input", description: "A lower-case address input is printed in EIP-55 form.", input: transfer({ payeeAddress: ALICE.toLowerCase() }), sentence: S("TRANSFER 5.00 fUSD", "token", FUSD.tokenAddress, "to @alice", ALICE) },
  { id: "transfer-all-lowercase-checksum", description: "An address whose EIP-55 form is all lower case.", input: transfer({ payeeAddress: ALL_LOWER, payeeLabel: "carl" }), sentence: S("TRANSFER 5.00 fUSD", "token", FUSD.tokenAddress, "to @carl", ALL_LOWER) },
  { id: "transfer-bad-checksum", description: "A mixed-case address with a wrong checksum is refused (string inputs only).", appliesTo: ["ts"], input: transfer({ payeeAddress: "0x5AAeb6053F3E94C9b9A09f33669435E7Ef1BeAed" }), error: "BadAddress" },
  { id: "add-payee-zero-address", description: "The zero address cannot be a payee.", input: payeeAction("ADD_PAYEE", { payeeAddress: NATIVE_TOKEN }), error: "ZeroAddress" },
  { id: "upgrade-zero-address", description: "The zero address cannot be the new wallet.", input: { action: "UPGRADE", newWallet: NATIVE_TOKEN }, error: "ZeroAddress" },
  { id: "wallet-zero-address", description: "The wallet itself cannot be the zero address.", input: { ...payeeAction("REMOVE_PAYEE", { payeeAddress: CAROL, payeeLabel: "carol" }), wallet: NATIVE_TOKEN }, error: "ZeroAddress" },

  // ---- set limit ----
  { id: "set-limit-zero", description: "A zero daily limit: no transfers of this token until it is raised.", input: { action: "SET_LIMIT", ...FUSD, amount: "0" }, sentence: S("SET_LIMIT 0.00 fUSD per day", "token", FUSD.tokenAddress) },
  { id: "set-limit-native-qor", description: "A daily limit for native QOR.", input: { action: "SET_LIMIT", ...QOR, amount: "10000000000000000000" }, sentence: S("SET_LIMIT 10.00 QOR per day", "token QOR (native)") },

  // ---- envelope ----
  { id: "nonce-max-uint64", description: "The largest nonce (uint64).", input: payeeAction("CANCEL_ADD", { nonce: MAX_UINT64.toString() }), sentence: ["SeeSign v1 | qorechain-diana", "wallet", WALLET, "CANCEL_ADD @bob", BOB, `nonce ${MAX_UINT64} | expires block ${EXPIRY}`].join("\n") },
  { id: "nonce-over-uint64", description: "A nonce above uint64 is refused (string inputs only).", appliesTo: ["ts"], input: payeeAction("CANCEL_ADD", { nonce: (MAX_UINT64 + 1n).toString() }), error: "ValueOutOfRange" },
  { id: "wrong-chain", description: "EVM chain id 9801 (mainnet) has no QCS-1 v1 chain name: refused.", input: transfer({ evmChainId: 9801 }), error: "UnsupportedChain" },
  { id: "expiry-equals-current-block", description: "Expiry equal to the current block: still live in that block.", input: transfer({}), context: { currentBlock: EXPIRY }, sentence: S("TRANSFER 5.00 fUSD", "token", FUSD.tokenAddress, "to @alice", ALICE) },
  { id: "expiry-before-current-block", description: "Expiry one block before the current block: expired.", input: transfer({}), context: { currentBlock: (BigInt(EXPIRY) + 1n).toString() }, sentence: S("TRANSFER 5.00 fUSD", "token", FUSD.tokenAddress, "to @alice", ALICE) },
  { id: "unknown-action", description: "A raw passthrough such as EXECUTE is not an action: refused.", input: { action: "EXECUTE" }, error: "UnknownAction" },
  {
    id: "longest-sentence",
    description: "The longest sentence the field limits allow: well under the 512-byte cap.",
    input: transfer({ tokenAddress: TEST_TOKEN, tokenSymbol: "ABCDEFGHIJK", tokenDecimals: 0, amount: MAX_U256, payeeLabel: "z".repeat(32), nonce: MAX_UINT64.toString(), expiry: MAX_UINT64.toString() }),
  },
];

// ---- lookalike vectors (SPEC.md §7.3) --------------------------------------------

const lookalikeOf = (addr: string, middle: string) => getAddress(`0x${addr.slice(2, 6)}${middle}${addr.slice(-4)}`.toLowerCase());
const ALICE_LOOKALIKE = lookalikeOf(ALICE, "1234567890abcdef1234567890abcdef");

const LOOKALIKE: LookalikeVector[] = [
  { id: "same-first4-last4", description: "Same first 4 and last 4 hex characters as @alice, different middle.", a: ALICE, b: ALICE_LOOKALIKE, lookalike: true },
  { id: "same-first4-last4-other-case", description: "The same pair written in lower case: the check ignores case.", a: ALICE.toLowerCase(), b: ALICE_LOOKALIKE.toLowerCase(), lookalike: true },
  { id: "identical", description: "The same address is not a lookalike (it is a duplicate).", a: ALICE, b: ALICE, lookalike: false },
  { id: "identical-other-case", description: "The same address in another case is still the same address.", a: ALICE, b: ALICE.toLowerCase(), lookalike: false },
  { id: "first4-only", description: "Only the first 4 match.", a: ALICE, b: getAddress(`0x5aae${"0".repeat(32)}0000`), lookalike: false },
  { id: "last4-only", description: "Only the last 4 match.", a: ALICE, b: getAddress(`0x0000${"0".repeat(32)}eaed`), lookalike: false },
  { id: "unrelated", description: "Unrelated addresses.", a: ALICE, b: BOB, lookalike: false },
];

// ---- build -------------------------------------------------------------------------

/** Pinned amount strings: formatAmount must agree with these before anything is written. */
const PINNED_AMOUNTS: Array<[bigint, number, string]> = [
  [5_000_000n, 6, "5.00"],
  [0n, 6, "0.00"],
  [1n, 18, "0.000000000000000001"],
  [2_500_000n, 8, "0.025"],
  [1_234_567_891_234n, 6, "1,234,567.891234"],
  [1000n, 0, "1,000"],
  [50n, 1, "5.0"],
  [5_500_000n, 6, "5.50"],
  [123n, 2, "1.23"],
  [MAX_UINT256, 0, "115,792,089,237,316,195,423,570,985,008,687,907,853,269,984,665,640,564,039,457,584,007,913,129,639,935"],
];

export function buildVectors(): VectorFile {
  for (const [value, decimals, text] of PINNED_AMOUNTS) {
    const got = formatAmount(value, decimals);
    if (got !== text) throw new Error(`formatAmount(${value}, ${decimals}) = "${got}", pinned "${text}"`);
  }

  const vectors: Vector[] = CASES.map((c) => {
    const input: VectorInput = sortKeys({ ...BASE, ...c.input });
    const { env, intent } = decodeVectorInput(input);
    let expect: Vector["expect"];
    try {
      const sentence = render(env, intent);
      if (c.error) throw new Error(`${c.id}: rendered, but the case expects ${c.error}`);
      if (c.sentence !== undefined && sentence !== c.sentence) {
        throw new Error(`${c.id}: renderer output differs from the hand-written expectation\n--- got\n${sentence}\n--- want\n${c.sentence}`);
      }
      expect = {
        ok: true,
        sentence,
        sentenceHex: stringToHex(sentence),
        bytes: new TextEncoder().encode(sentence).length,
        signedHex: stringToHex(signedMessage(env, intent)),
        ...(c.context ? { live: isLive(env.expiry, BigInt(c.context.currentBlock)) } : {}),
      };
    } catch (err) {
      if (!(err instanceof Qcs1Error)) throw err;
      if (!c.error) throw new Error(`${c.id}: unexpected refusal ${err.code} (${err.message})`);
      if (err.code !== c.error) throw new Error(`${c.id}: refused with ${err.code}, the case expects ${c.error}`);
      expect = { ok: false, error: err.code };
    }
    return {
      id: c.id,
      description: c.description,
      appliesTo: c.appliesTo ?? ["ts", "sol"],
      input,
      ...(c.context ? { context: c.context } : {}),
      expect,
    };
  });

  const ids = new Set(vectors.map((v) => v.id));
  if (ids.size !== vectors.length) throw new Error("duplicate vector id");
  for (const l of LOOKALIKE) {
    if (isLookalike(l.a, l.b) !== l.lookalike) throw new Error(`lookalike ${l.id}: expected ${l.lookalike}`);
  }

  return {
    name: "QCS-1 conformance vectors",
    spec: "SPEC.md",
    specVersion: "1.0.0",
    generatedBy: "sdk/scripts/gen-vectors.ts",
    chain: { name: "qorechain-diana", evmChainId: 9800 },
    prefix: signingPrefix("qorechain-diana"),
    vectors,
    lookalike: LOOKALIKE,
  };
}

function sortKeys<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) as T;
}

export const serialise = (file: VectorFile) => JSON.stringify(file, null, 2) + "\n";

function main(): void {
  const text = serialise(buildVectors());
  if (process.argv.includes("--check")) {
    const current = readFileSync(OUT, "utf8");
    if (current !== text) {
      console.error("test-vectors/qcs1.json is out of date: run `pnpm vectors`");
      process.exit(1);
    }
    console.log("test-vectors/qcs1.json is up to date");
    return;
  }
  writeFileSync(OUT, text);
  const file = JSON.parse(text) as VectorFile;
  const ok = file.vectors.filter((v) => v.expect.ok).length;
  console.log(`wrote ${OUT}: ${file.vectors.length} vectors (${ok} render, ${file.vectors.length - ok} refuse), ${file.lookalike.length} lookalike`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
