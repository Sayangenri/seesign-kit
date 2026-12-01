import "@fontsource-variable/inter";
import "@fontsource-variable/space-grotesk";
import "@fontsource-variable/jetbrains-mono";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { short } from "./chain.ts";
import { Icon, Logo } from "./components/Icon.tsx";
import { Avatar } from "./components/ui.tsx";
import { Home } from "./pages/Home.tsx";
import { LabPage } from "./pages/Lab.tsx";
import { Proof } from "./pages/Proof.tsx";
import { WalletPage } from "./pages/Wallet.tsx";
import { SessionProvider, useBlock, useSession } from "./state.tsx";
import "./styles.css";

const PAGES = [
  { path: "/", name: "Home", el: <Home /> },
  { path: "/wallet", name: "Wallet", el: <WalletPage /> },
  { path: "/lab", name: "Attack Lab", el: <LabPage /> },
  { path: "/proof", name: "Proof", el: <Proof /> },
];

function useRoute() {
  const get = () => window.location.hash.replace(/^#/, "") || "/";
  const [route, setRoute] = useState(get);
  useEffect(() => {
    const on = () => (setRoute(get()), window.scrollTo(0, 0));
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return route;
}

function AccountButton() {
  const s = useSession();
  if (s.owner) {
    return (
      <a className="account-pill" href="#/wallet" title={s.owner.via === "qorex" ? "Connected with QoreX" : "Viewing (not connected)"}>
        <Avatar address={s.owner.evm} size={24} />
        <span className="mono">{short(s.owner.evm)}</span>
        {s.owner.via === "lookup" && <span className="faint small-text">view</span>}
      </a>
    );
  }
  return (
    <button
      type="button"
      className="primary small"
      onClick={async () => {
        await s.connect();
        window.location.hash = "#/wallet";
      }}
      disabled={s.busy}
    >
      <Icon name="wallet" size={16} />
      {s.busy ? "Connecting…" : "Connect QoreX"}
    </button>
  );
}

function App() {
  const route = useRoute();
  const block = useBlock();
  const page = PAGES.find((p) => p.path === route) ?? PAGES[0]!;
  useEffect(() => {
    document.title = page.path === "/" ? "SeeSign: sign what you see (testnet)" : `${page.name} · SeeSign (testnet)`;
  }, [page]);
  return (
    <>
      <div className="chrome">
      <div className="testnet-banner" role="note">
        <Icon name="alert" size={14} strokeWidth={2.2} />
        <span className="long">TESTNET ONLY: QoreChain qorechain-diana. Nothing here holds real value. Never use a real recovery phrase.</span>
        <span className="short">TESTNET ONLY · never use a real recovery phrase</span>
      </div>
      <header className="topbar">
        <div className="topbar-inner">
          <a href="#/" className="brand" aria-label="SeeSign home">
            <Logo size={34} />
            SeeSign
          </a>
          <nav className="nav" aria-label="Main">
            {PAGES.slice(1).map((p) => (
              <a key={p.path} href={`#${p.path}`} aria-current={p.path === page.path ? "page" : undefined}>
                {p.name}
              </a>
            ))}
          </nav>
          <div className="topbar-right">
            <span className="net-chip" title="Connected to the QoreChain testnet">
              <span className="pulse" aria-hidden="true" />
              <span className="label">qorechain-diana</span>
              {block !== null && <span className="mono faint">#{block.toLocaleString("en-US")}</span>}
            </span>
            <AccountButton />
          </div>
        </div>
      </header>
      </div>
      <main>
        <div className="page" key={page.path}>
          {page.el}
        </div>
      </main>
      <footer className="foot">
        <span>
          SeeSign Kit · QoreChain Developer Fest "Build Before Q-Day" · MIT licence
        </span>
        <span>Testnet only: qorechain-diana, EVM chain id 9800</span>
      </footer>
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <SessionProvider>
      <App />
    </SessionProvider>
  </StrictMode>,
);
