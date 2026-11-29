/**
 * Who is using the app: an account connected through QoreX (it can sign), or an
 * address looked up to view (signing then happens in a terminal with the CLI).
 * Shared by the header and the Wallet page.
 */
import { DIANA, QorexError, evmToQor, findQorex, qorToEvm, seeSignFactoryAbi, seeSignWalletAbi } from "@seesign/kit";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { getAddress, isAddress, type Address } from "viem";
import { client } from "./chain.ts";
import { errorText } from "./errors.ts";

export type Owner = { evm: Address; qor: string; via: "qorex" | "lookup" };

interface Session {
  owner: Owner | null;
  /** A wallet to open directly (a looked-up wallet address). */
  wallet: Address | null;
  busy: boolean;
  error?: string;
  connect(): Promise<boolean>;
  lookup(text: string): Promise<void>;
  setWallet(w: Address | null): void;
  disconnect(): void;
}

const Ctx = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [owner, setOwner] = useState<Owner | null>(null);
  const [wallet, setWallet] = useState<Address | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function connect(): Promise<boolean> {
    setError(undefined);
    const q = findQorex();
    if (!q) {
      setError("QoreX was not found on this page. Install the QoreX extension (or enable it for this site), then reload.");
      return false;
    }
    setBusy(true);
    try {
      try {
        await q.enable(DIANA.chainId);
      } catch (err) {
        throw new QorexError("WRONG_NETWORK", `QoreX did not open the testnet (qorechain-diana). Switch QoreX to Testnet and try again. (${errorText(err)})`);
      }
      const key = await q.getKey(DIANA.chainId);
      setOwner({ evm: qorToEvm(key.bech32Address), qor: key.bech32Address, via: "qorex" });
      setWallet(null);
      return true;
    } catch (err) {
      setError(errorText(err));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function lookup(text: string) {
    setError(undefined);
    const t = text.trim();
    try {
      const evm = t.toLowerCase().startsWith("qor1") ? qorToEvm(t.toLowerCase()) : isAddress(t) ? getAddress(t) : null;
      if (!evm) return setError("Enter a 0x or qor1 address.");
      const isWallet = await client.readContract({ address: DIANA.contracts.factory, abi: seeSignFactoryAbi, functionName: "isWallet", args: [evm] });
      if (isWallet) {
        const o = (await client.readContract({ address: evm, abi: seeSignWalletAbi, functionName: "owner" })) as Address;
        setOwner({ evm: o, qor: evmToQor(o), via: "lookup" });
        setWallet(evm);
      } else {
        setOwner({ evm, qor: evmToQor(evm), via: "lookup" });
        setWallet(null);
      }
    } catch (err) {
      setError(errorText(err));
    }
  }

  const value: Session = {
    owner,
    wallet,
    busy,
    error,
    connect,
    lookup,
    setWallet,
    disconnect: () => (setOwner(null), setWallet(null), setError(undefined)),
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): Session {
  const s = useContext(Ctx);
  if (!s) throw new Error("useSession outside SessionProvider");
  return s;
}

/** The chain's latest block, refreshed every 12 seconds (null until the first answer). */
export function useBlock(): bigint | null {
  const [block, setBlock] = useState<bigint | null>(null);
  useEffect(() => {
    let live = true;
    const tick = () => client.getBlockNumber().then((b) => live && setBlock(b)).catch(() => undefined);
    tick();
    const t = setInterval(tick, 12_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, []);
  return block;
}
