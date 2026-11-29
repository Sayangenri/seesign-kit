export function Home() {
  return (
    <div className="page home">
      <section className="hero">
        <h1>The wallet reads it back before it accepts your signature.</h1>
        <p className="problem">
          In February 2025, Bybit lost about $1.5 billion: attackers changed the signing interface, so the screen showed a routine transfer while the signers'
          wallets approved something else.
        </p>
        <p className="fix">
          SeeSign makes the wallet contract itself rebuild, from the transaction, the sentence you read, and check your post-quantum ML-DSA-87 signature over
          that exact sentence on chain. If the screen lied, the signature does not match and nothing moves.
        </p>
        <div className="cta">
          <a className="button primary" href="#/wallet">
            Try it
          </a>
          <a className="button" href="#/lab">
            Try the attacks
          </a>
        </div>
      </section>

      <section className="cards">
        <div className="card">
          <h3>A sentence, not a hash</h3>
          <p>
            You sign plain text like <code>TRANSFER 5.00 fUSD</code>, the token's address, <code>to @alice</code> and her full address. The wallet renders the
            same text itself (QCS-1) and refuses anything else.
          </p>
        </div>
        <div className="card">
          <h3>Checked on chain, post-quantum</h3>
          <p>
            The signature is ML-DSA-87 (FIPS 204), verified by QoreChain's <code>pqcVerify</code> precompile against the key registered for your account. A
            stolen classical (ECDSA) key cannot move funds, add payees, raise limits or upgrade.
          </p>
        </div>
        <div className="card">
          <h3>Real attacks, real refusals</h3>
          <p>
            The Attack Lab sends real transactions on the QoreChain testnet: a hacked screen, a stolen classical key, a lookalike address, a replay, an expired
            intent and an early payee. Each refusal has a transaction hash.
          </p>
        </div>
      </section>

      <section className="why">
        <h2>Why post-quantum</h2>
        <p>
          Classical ECDSA keys face a future quantum risk: a large enough quantum computer could derive a private key from an exposed public key. NIST plans to
          deprecate ECDSA after 2030 and disallow it after 2035. QoreChain verifies ML-DSA signatures on chain, on its testnet today.
        </p>
      </section>
    </div>
  );
}
