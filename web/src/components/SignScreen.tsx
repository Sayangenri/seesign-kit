/**
 * The sign screen. It shows the full QCS-1 sentence exactly as it will be
 * signed, which the TypeScript renderer and the wallet contract must agree on
 * byte for byte before anything is offered for signing. Then it signs with
 * QoreX, or takes a signature made in a terminal with the SeeSign CLI. It checks
 * the signature against the owner's on-chain key and sends the call through the
 * relayer.
 */
import {
  ML_DSA_87_SIGNATURE_BYTES,
  SentenceMismatchError,
  findQorex,
  isLookalike,
  prepare,
  qorexCanSign,
  readKeyStatus,
  signWithQoreX,
  verifySentence,
  type Draft,
  type Prepared,
} from "@seesign/kit";
import { useEffect, useMemo, useState } from "react";
import { bytesToHex, isHex, type Address, type Hex } from "viem";
import { relayOutcome } from "../api.ts";
import { client, settle } from "../chain.ts";
import { errorText } from "../errors.ts";
import { LANGS, explain, type Lang } from "../i18n.ts";
import { Copy } from "./Copy.tsx";
import { Icon } from "./Icon.tsx";
import { SentenceView } from "./SentenceView.tsx";
import { TxLine, type Step } from "./TxLine.tsx";
import { Badge } from "./ui.tsx";

export { errorText };

type Stage =
  | { kind: "preparing" }
  | { kind: "ready"; p: Prepared }
  | { kind: "working"; p: Prepared; note: string }
  | { kind: "done"; p: Prepared; step: Step }
  | { kind: "error"; message: string; detail?: string };

export function parseSignature(text: string): Hex {
  const t = text.trim();
  let bytes: Uint8Array;
  if (isHex(t)) bytes = Uint8Array.from((t.slice(2).match(/../g) ?? []).map((h) => parseInt(h, 16)));
  else if (/^[A-Za-z0-9+/]+={0,2}$/.test(t)) bytes = Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
  else throw new Error("The signature must be 0x hex or base64.");
  if (bytes.length !== ML_DSA_87_SIGNATURE_BYTES) throw new Error(`An ML-DSA-87 signature is 4,627 bytes; this one is ${bytes.length.toLocaleString("en-US")}.`);
  return bytesToHex(bytes);
}

export function SignScreen(props: {
  wallet: Address;
  owner: Address;
  draft: Draft;
  /** Book addresses (payees and pending), for the lookalike warning. */
  book: Address[];
  title: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const { wallet, owner, draft, book } = props;
  const [stage, setStage] = useState<Stage>({ kind: "preparing" });
  const [lang, setLang] = useState<Lang>("en");
  const [terminal, setTerminal] = useState(false);
  const [pasted, setPasted] = useState("");
  const [canQorex, setCanQorex] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setStage({ kind: "preparing" });
    prepare(client, wallet, draft)
      .then((p) => live && setStage({ kind: "ready", p }))
      .catch((err: unknown) => {
        if (!live) return;
        if (err instanceof SentenceMismatchError) {
          setStage({ kind: "error", message: "STOP: the sentence from this page differs from the wallet contract's own sentence. Do not sign.", detail: `${err.local}\n\n--- contract ---\n${err.contract}` });
        } else setStage({ kind: "error", message: errorText(err) });
      });
    const q = findQorex();
    if (q) qorexCanSign(q).then((ok) => live && setCanQorex(ok)).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [wallet, draft, attempt]);

  const p = stage.kind === "ready" || stage.kind === "working" || stage.kind === "done" ? stage.p : null;
  const lookalikes = useMemo(() => {
    if (draft.action !== "ADD_PAYEE") return [];
    return book.filter((a) => isLookalike(a, draft.payee));
  }, [draft, book]);
  const fileUrl = useMemo(() => (p ? URL.createObjectURL(new Blob([p.sentence], { type: "text/plain" })) : ""), [p]);

  async function submit(p: Prepared, signature: Hex) {
    setStage({ kind: "working", p, note: "Checking the signature against the owner's key on chain…" });
    const key = await readKeyStatus(client, owner);
    if (!key.ready) return setStage({ kind: "error", message: "The wallet owner has no ready ML-DSA-87 key on chain." });
    if (!verifySentence(key.pubkey, p.sentence, signature)) {
      return setStage({ kind: "error", message: "This signature was not made by the wallet owner's key over this exact sentence. Nothing was sent." });
    }
    setStage({ kind: "working", p, note: "Sending through the relayer…" });
    const out = await relayOutcome({ wallet, data: p.signedCall(signature) });
    if (out.kind === "failed") return setStage({ kind: "error", message: out.message });
    if (out.kind === "refused") return setStage({ kind: "done", p, step: { status: "refused", error: out.error, note: out.message } });
    let { status } = out.result;
    if (status === "pending") status = await settle(out.result.hash);
    setStage({
      kind: "done",
      p,
      step: status === "success" ? { status: "ok", hash: out.result.hash } : { status: "refused", error: out.result.error ?? "reverted", hash: out.result.hash },
    });
    props.onDone();
  }

  async function withQorex(p: Prepared) {
    setStage({ kind: "working", p, note: "Waiting for QoreX: read the text in its window before you approve." });
    try {
      const signed = await signWithQoreX({ sentence: p.sentence }, { expectedSigner: owner });
      await submit(p, signed.signature);
    } catch (err) {
      setStage({ kind: "error", message: errorText(err) });
    }
  }

  async function withPasted(p: Prepared) {
    try {
      await submit(p, parseSignature(pasted));
    } catch (err) {
      setStage({ kind: "error", message: errorText(err) });
    }
  }

  const why = p ? explain(p.env, p.intent, lang) : null;
  const phase = stage.kind === "done" ? 3 : stage.kind === "working" ? 2 : 1;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="sign-title">
      <div className="modal">
        <header className="modal-head">
          <div className="row" style={{ alignItems: "center" }}>
            <span className="icon-tile">
              <Icon name="fingerprint" />
            </span>
            <div>
              <h2 id="sign-title">{props.title}</h2>
              <span className="faint small-text">Read it. Then sign exactly this.</span>
            </div>
          </div>
          <button type="button" className="small ghost" onClick={props.onClose} aria-label="Close">
            <Icon name="x" size={16} />
          </button>
        </header>
        <div className="progress-steps" aria-label="Progress">
          {["Review", "Sign", "Sent"].map((name, i) => (
            <span key={name} className={i + 1 === phase ? "on" : i + 1 < phase ? "done" : ""}>
              {i + 1 < phase && <Icon name="check" size={12} strokeWidth={2.6} />}
              {i + 1}. {name}
            </span>
          ))}
        </div>

        {stage.kind === "preparing" && (
          <>
            <p className="muted small-text">Reading the wallet and asking the contract for its own sentence…</p>
            <div className="skeleton" style={{ height: 190 }} />
          </>
        )}

        {stage.kind === "error" && (
          <div className="alert error">
            <Icon name="alert" />
            <div>
              <p>{stage.message}</p>
              {stage.detail && <pre className="small-pre">{stage.detail}</pre>}
              <button type="button" className="small" onClick={() => setAttempt((n) => n + 1)}>
                <Icon name="refresh" size={14} /> Prepare again
              </button>
            </div>
          </div>
        )}

        {p && (
          <>
            <SentenceView
              sentence={p.sentence}
              caption={`The exact text you sign · ${new TextEncoder().encode(p.sentence).length} bytes`}
            />
            <div className="row" style={{ alignItems: "center" }}>
              <Badge tone="ok" icon="shield">
                the wallet contract renders the same bytes
              </Badge>
              <Badge tone="info" icon="clock">
                valid until block {p.env.expiry.toString()} (about 7 minutes)
              </Badge>
              <Badge tone="pq" icon="atom">
                signed with ML-DSA-87
              </Badge>
            </div>

            {lookalikes.map((a) => (
              <div key={a} className="alert error">
                <Icon name="alert" />
                <div>Careful: this address looks like {a} in this wallet's book (same first 4 and last 4 characters). The wallet will refuse it.</div>
              </div>
            ))}

            {why && (
              <section className="explain" aria-label="Explanation">
                <div className="row" style={{ alignItems: "center", justifyContent: "space-between" }}>
                  <strong className="small-text">What this means</strong>
                  <div className="seg" role="group" aria-label="Explanation language">
                    {LANGS.map((l) => (
                      <button key={l.id} type="button" aria-pressed={l.id === lang} onClick={() => setLang(l.id)}>
                        {l.name}
                      </button>
                    ))}
                  </div>
                </div>
                <p lang={lang}>{why.what}</p>
                <p lang={lang} className="muted small-text">
                  {why.when}
                </p>
                <p lang={lang} className="muted small-text">
                  {why.why}
                </p>
                <p lang={lang} className="tiny">
                  {why.note}
                </p>
              </section>
            )}

            {stage.kind === "ready" && !terminal && (
              <>
                <div className="actions">
                  <button type="button" className="primary big" disabled={!canQorex} onClick={() => withQorex(p)} title={canQorex ? "" : "QoreX with signArbitrary was not found on this page"}>
                    <Icon name="fingerprint" /> Sign with QoreX
                  </button>
                  <button type="button" className="big" onClick={() => setTerminal(true)}>
                    <Icon name="terminal" /> Sign in a terminal
                  </button>
                </div>
                {!canQorex && <p className="muted small-text">QoreX (with message signing) was not found on this page. Install or update it, or sign in a terminal with the SeeSign CLI.</p>}
              </>
            )}

            {stage.kind === "ready" && terminal && (
              <section className="terminal">
                <ol>
                  <li>
                    Save the sentence:{" "}
                    <a href={fileUrl} download="seesign-sentence.txt">
                      seesign-sentence.txt
                    </a>{" "}
                    <Copy text={p.sentence} label="or copy it" />
                  </li>
                  <li>
                    In the SeeSign Kit repository, with a <strong>testnet</strong> key (never a real recovery phrase), run:
                    <pre className="small-pre">pnpm seesign sign --file ~/Downloads/seesign-sentence.txt</pre>
                    <span className="muted small-text">It shows the same text and asks before signing.</span>
                  </li>
                  <li>
                    <label htmlFor="sig">Paste the signature it prints:</label>
                    <textarea id="sig" rows={4} value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder="0x… (4,627 bytes)" spellCheck={false} />
                  </li>
                </ol>
                <div className="actions">
                  <button type="button" className="primary" disabled={!pasted.trim()} onClick={() => withPasted(p)}>
                    <Icon name="shield" size={16} /> Check and send
                  </button>
                  <button type="button" onClick={() => setTerminal(false)}>
                    Back
                  </button>
                </div>
              </section>
            )}

            {stage.kind === "working" && (
              <ul className="steps" aria-live="polite">
                <TxLine label={props.title} step={{ status: "running", note: stage.note }} />
              </ul>
            )}

            {stage.kind === "done" && (
              <>
                <ul className="steps" aria-live="polite">
                  <TxLine label={props.title} step={stage.step} />
                </ul>
                <div className="actions">
                  <button type="button" className="primary" onClick={props.onClose}>
                    Done
                  </button>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
