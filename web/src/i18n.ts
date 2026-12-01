/**
 * A plain-English explanation of a QCS-1 sentence. What the person signs is
 * always the canonical ASCII sentence itself. Addresses, amounts and labels are
 * inserted exactly as they appear in the sentence.
 */
import { formatAmount, type Envelope, type Intent } from "@seesign/kit";

type Fields = { amount: string; symbol: string; label: string; address: string; expiry: string; nonce: string };
type Templates = Record<Intent["action"], string> & { footer: string; common: string; note: string };

const EN: Templates = {
  TRANSFER: "Send {amount} {symbol} from this wallet to your saved payee @{label}, at the address on its own line ({address}). Check that address before you sign.",
  ADD_PAYEE: "Add a new payee called @{label}, with the address {address}. For your safety, it can only receive money after a waiting period (the timelock).",
  REMOVE_PAYEE: "Remove @{label} ({address}) from your Payee Book. This wallet will no longer send money to that address.",
  CANCEL_ADD: "Cancel the pending payee @{label} ({address}) before its waiting period ends.",
  SET_LIMIT: "Set the most this wallet can send per day to {amount} {symbol}.",
  UPGRADE: "Move all the funds in this wallet to the new SeeSign wallet at {address}. Only do this if you created that wallet yourself.",
  footer: "Valid until block {expiry}, and only once (nonce {nonce}).",
  common: "Your wallet contract rebuilds this exact text from the transaction and checks your ML-DSA-87 signature over it. If anything is different, the signature fails and nothing moves.",
  note: "This is a summary to help you read it. What you sign is always the exact text above.",
};

function fields(env: Envelope, intent: Intent): Fields {
  const f: Fields = { amount: "", symbol: "", label: "", address: "", expiry: env.expiry.toString(), nonce: env.nonce.toString() };
  switch (intent.action) {
    case "TRANSFER":
      return { ...f, amount: formatAmount(intent.amount, intent.token.decimals), symbol: intent.token.symbol, label: intent.payee.label, address: intent.payee.address };
    case "ADD_PAYEE":
    case "REMOVE_PAYEE":
    case "CANCEL_ADD":
      return { ...f, label: intent.payee.label, address: intent.payee.address };
    case "SET_LIMIT":
      return { ...f, amount: formatAmount(intent.limit, intent.token.decimals), symbol: intent.token.symbol };
    case "UPGRADE":
      return { ...f, address: intent.newWallet };
  }
}

const fill = (template: string, f: Fields) => template.replace(/\{(\w+)\}/g, (_, k: keyof Fields) => f[k] ?? "");

/** The explanation of one signed action. */
export function explain(env: Envelope, intent: Intent): { what: string; when: string; why: string; note: string } {
  const t = EN;
  const f = fields(env, intent);
  return { what: fill(t[intent.action], f), when: fill(t.footer, f), why: t.common, note: t.note };
}

/** Every template, for the tests. */
export const TEMPLATES = EN;
