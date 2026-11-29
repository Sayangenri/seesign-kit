import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Home } from "./pages/Home.tsx";
import { LabPage } from "./pages/Lab.tsx";
import { Proof } from "./pages/Proof.tsx";
import { WalletPage } from "./pages/Wallet.tsx";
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

function App() {
  const route = useRoute();
  const page = PAGES.find((p) => p.path === route) ?? PAGES[0]!;
  useEffect(() => {
    document.title = page.path === "/" ? "SeeSign: clear signing the contract checks (testnet)" : `${page.name} · SeeSign (testnet)`;
  }, [page]);
  return (
    <>
      <div className="testnet-banner" role="note">
        TESTNET ONLY: QoreChain qorechain-diana. Nothing here holds real value. Never use a real recovery phrase.
      </div>
      <header className="top">
        <a href="#/" className="brand">
          SeeSign
        </a>
        <nav aria-label="Main">
          {PAGES.slice(1).map((p) => (
            <a key={p.path} href={`#${p.path}`} aria-current={p.path === page.path ? "page" : undefined}>
              {p.name}
            </a>
          ))}
        </nav>
      </header>
      <main>{page.el}</main>
      <footer className="foot">
        <p>
          SeeSign Kit, for the QoreChain Developer Fest "Build Before Q-Day". Contracts, SDK, relayer and CLI are MIT-licensed. Testnet only: qorechain-diana,
          EVM chain id 9800.
        </p>
      </footer>
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
