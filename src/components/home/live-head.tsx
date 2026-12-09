"use client";
import Link from "next/link";
import { useEffect, useState } from "react";

export function LiveHead() {
  const [block, setBlock] = useState<string | null>(null);
  const [ok, setOk] = useState(true);
  useEffect(() => {
    fetch("/api/network/status")
      .then((r) => r.json())
      .then((d: { id: string; blockNumber: string | null; reachable: boolean }[]) => {
        const m = d.find((x) => x.id === "mainnet");
        setBlock(m?.blockNumber ?? null);
        setOk(!!m?.reachable);
      })
      .catch(() => setOk(false));
  }, []);
  return (
    <Link href="/status" className="inline-flex items-center gap-2 border border-line-strong px-2.5 py-1 text-sm text-paper-dim hover:text-paper">
      <span className={`h-2 w-2 ${ok ? "bg-frost" : "bg-sodium"}`} aria-hidden />
      Robinhood Chain 4663{block ? `, block ${Number(block).toLocaleString("en-US")}` : ok ? ", reading…" : ", RPC unreachable"}
    </Link>
  );
}
