"use client";
import { useEffect, useRef, useState } from "react";
import { connect, disconnect, useWallet } from "@/lib/client/wallet";
import { Button } from "./ui";

export function WalletButton() {
  const w = useWallet();
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("click", close);
    return () => document.removeEventListener("click", close);
  }, []);

  if (w.account)
    return (
      <Button variant="line" size="sm" onClick={disconnect} title="Relaying wallet: pays gas only. Click to disconnect.">
        <span className="hex">{`${w.account.slice(0, 6)}…${w.account.slice(-4)}`}</span>
      </Button>
    );

  return (
    <div className="relative" ref={ref}>
      <Button size="sm" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        Connect wallet
      </Button>
      {open && (
        <div className="absolute right-0 top-11 z-50 w-72 border border-line-strong bg-prussian-ink p-3 shadow-2xl">
          <p className="mb-2 text-xs text-paper-dim">This wallet only relays transactions and pays gas. Your post-quantum key, not this wallet, authorises them.</p>
          {w.providers.length === 0 && <p className="text-sm">No browser wallet found. Install one (MetaMask, Rabby, Coinbase Wallet) to relay transactions.</p>}
          <ul className="space-y-1">
            {w.providers.map((p) => (
              <li key={p.info.uuid}>
                <button
                  type="button"
                  className="flex w-full items-center gap-2 px-2 py-2 text-left hover:bg-white/5"
                  onClick={() =>
                    connect(p)
                      .then(() => setOpen(false))
                      .catch((e: Error) => setErr(e.message))
                  }
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {p.info.icon && <img src={p.info.icon} alt="" width={20} height={20} />}
                  {p.info.name}
                </button>
              </li>
            ))}
          </ul>
          {err && <p className="mt-2 text-xs text-signal">{err}</p>}
        </div>
      )}
    </div>
  );
}
