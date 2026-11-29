/**
 * Plain-language explanations of a QCS-1 sentence, in English, Hindi and
 * Bengali. Only the explanation is translated: what the person signs is always
 * the canonical ASCII sentence. Addresses, amounts and labels are inserted
 * exactly as they appear in the sentence.
 */
import { formatAmount, type Envelope, type Intent } from "@seesign/kit";

export type Lang = "en" | "hi" | "bn";
export const LANGS: { id: Lang; name: string }[] = [
  { id: "en", name: "English" },
  { id: "hi", name: "हिन्दी" },
  { id: "bn", name: "বাংলা" },
];

type Fields = { amount: string; symbol: string; label: string; address: string; expiry: string; nonce: string };
type Templates = Record<Intent["action"], string> & { footer: string; common: string; note: string };

const T: Record<Lang, Templates> = {
  en: {
    TRANSFER: "Send {amount} {symbol} from this wallet to your saved payee @{label}, at the address on its own line ({address}). Check that address before you sign.",
    ADD_PAYEE: "Add a new payee called @{label}, with the address {address}. For your safety, it can only receive money after a waiting period (the timelock).",
    REMOVE_PAYEE: "Remove @{label} ({address}) from your Payee Book. This wallet will no longer send money to that address.",
    CANCEL_ADD: "Cancel the pending payee @{label} ({address}) before its waiting period ends.",
    SET_LIMIT: "Set the most this wallet can send per day to {amount} {symbol}.",
    UPGRADE: "Move all the funds in this wallet to the new SeeSign wallet at {address}. Only do this if you created that wallet yourself.",
    footer: "Valid until block {expiry}, and only once (nonce {nonce}).",
    common: "Your wallet contract rebuilds this exact text from the transaction and checks your ML-DSA-87 signature over it. If anything is different, the signature fails and nothing moves.",
    note: "This explanation is a translation aid. What you sign is always the exact text above.",
  },
  hi: {
    TRANSFER: "इस वॉलेट से {amount} {symbol} आपके सहेजे गए प्राप्तकर्ता @{label} को भेजें, जिसका पता अलग पंक्ति में दिखाया गया है ({address})। हस्ताक्षर करने से पहले वह पता जाँच लें।",
    ADD_PAYEE: "पते {address} के साथ @{label} नाम का नया प्राप्तकर्ता जोड़ें। आपकी सुरक्षा के लिए, उसे प्रतीक्षा अवधि (टाइमलॉक) के बाद ही पैसे भेजे जा सकेंगे।",
    REMOVE_PAYEE: "@{label} ({address}) को अपनी प्राप्तकर्ता सूची से हटाएँ। यह वॉलेट उस पते पर अब पैसे नहीं भेजेगा।",
    CANCEL_ADD: "प्रतीक्षा अवधि खत्म होने से पहले लंबित प्राप्तकर्ता @{label} ({address}) को रद्द करें।",
    SET_LIMIT: "यह वॉलेट एक दिन में अधिकतम {amount} {symbol} भेज सके, यह सीमा तय करें।",
    UPGRADE: "इस वॉलेट की सारी राशि पते {address} वाले नए SeeSign वॉलेट में भेजें। ऐसा तभी करें जब वह वॉलेट आपने खुद बनाया हो।",
    footer: "ब्लॉक {expiry} तक मान्य, और केवल एक बार (nonce {nonce})।",
    common: "आपका वॉलेट कॉन्ट्रैक्ट लेन-देन से ठीक यही पाठ दोबारा बनाता है और उस पर आपके ML-DSA-87 हस्ताक्षर की जाँच करता है। अगर कुछ भी अलग हुआ, तो हस्ताक्षर विफल होगा और कोई राशि नहीं जाएगी।",
    note: "यह व्याख्या समझने में मदद के लिए अनुवाद है। आप हमेशा ऊपर लिखे ठीक उसी पाठ पर हस्ताक्षर करते हैं।",
  },
  bn: {
    TRANSFER: "এই ওয়ালেট থেকে {amount} {symbol} আপনার সংরক্ষিত প্রাপক @{label}-কে পাঠান, যার ঠিকানা আলাদা লাইনে দেখানো আছে ({address})। স্বাক্ষর করার আগে ঠিকানাটি মিলিয়ে নিন।",
    ADD_PAYEE: "ঠিকানা {address} সহ @{label} নামে নতুন প্রাপক যোগ করুন। আপনার নিরাপত্তার জন্য, অপেক্ষার সময় (টাইমলক) শেষ হওয়ার পরেই তাকে টাকা পাঠানো যাবে।",
    REMOVE_PAYEE: "@{label} ({address})-কে আপনার প্রাপকের তালিকা থেকে সরান। এই ওয়ালেট আর সেই ঠিকানায় টাকা পাঠাবে না।",
    CANCEL_ADD: "অপেক্ষার সময় শেষ হওয়ার আগে অপেক্ষমাণ প্রাপক @{label} ({address})-কে বাতিল করুন।",
    SET_LIMIT: "এই ওয়ালেট দিনে সর্বোচ্চ {amount} {symbol} পাঠাতে পারবে, এই সীমা ঠিক করুন।",
    UPGRADE: "এই ওয়ালেটের সব অর্থ ঠিকানা {address}-এর নতুন SeeSign ওয়ালেটে সরান। শুধু তখনই করুন যদি সেই ওয়ালেটটি আপনি নিজে তৈরি করে থাকেন।",
    footer: "ব্লক {expiry} পর্যন্ত বৈধ, এবং মাত্র একবার (nonce {nonce})।",
    common: "আপনার ওয়ালেট কন্ট্র্যাক্ট লেনদেন থেকে হুবহু এই লেখাটি আবার তৈরি করে এবং তার উপর আপনার ML-DSA-87 স্বাক্ষর যাচাই করে। কিছু আলাদা হলে স্বাক্ষর ব্যর্থ হবে এবং কোনো অর্থ সরবে না।",
    note: "এই ব্যাখ্যাটি বোঝার সুবিধার জন্য অনুবাদ। আপনি সবসময় উপরের হুবহু লেখাটিতেই স্বাক্ষর করেন।",
  },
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

/** The explanation of one signed action, in one language. */
export function explain(env: Envelope, intent: Intent, lang: Lang): { what: string; when: string; why: string; note: string } {
  const t = T[lang];
  const f = fields(env, intent);
  return { what: fill(t[intent.action], f), when: fill(t.footer, f), why: t.common, note: t.note };
}

/** Every template, for the tests: each language covers every action and keeps every placeholder. */
export const TEMPLATES = T;
