"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Mark } from "@/components/ui";

export type RecentRow = { id: string; network: "mainnet" | "testnet"; address: string; score: number; ecdsaPaths: number; summary: string; createdAt: string };

export function ago(iso: string) {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s} s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

export function RecentInspections({ limit = 10 }: { limit?: number }) {
  const [rows, setRows] = useState<RecentRow[] | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    fetch("/api/inspections")
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d: RecentRow[]) => setRows(d.slice(0, limit)))
      .catch(() => setErr(true));
  }, [limit]);
  if (err) return <p className="text-sm text-paper-dim">Could not load recent inspections.</p>;
  if (!rows) return <p className="text-sm text-paper-dim">Loading…</p>;
  if (!rows.length) return <p className="text-sm text-paper-dim">No inspections yet. Run the first one.</p>;
  return (
    <ul className="divide-y divide-line">
      {rows.map((r) => (
        <li key={r.id}>
          <Link href={`/console/inspections/${r.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 hover:bg-white/5">
            <span className="hex text-paper">
              {r.address.slice(0, 8)}…{r.address.slice(-6)}
            </span>
            <span className="text-xs text-paper-dim">{r.network}</span>
            <span className="ml-auto flex items-center gap-2">
              {r.ecdsaPaths > 0 ? <Mark tone="ecdsa">{r.ecdsaPaths} ECDSA</Mark> : <Mark tone="muted">0 ECDSA</Mark>}
              <span className="w-16 text-right text-xs text-paper-dim tabular-nums">{ago(r.createdAt)}</span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
