"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { Input, cx } from "@/components/ui";
import { actions, useStore } from "@/lib/client/store";
import type { ChainReadiness, ReadinessStatus } from "@/lib/readiness";
import { LADDER, Ladder, PATH_LABEL, ReadinessMark } from "./readiness-ladder";

type Filter = "all" | "protectable" | "watchlist";
const protectable = (c: ChainReadiness) => c.pqUserPath.value === "native" || c.pqUserPath.value === "smart-account";

export function StarButton({ id, name }: { id: string; name: string }) {
  const on = useStore((s) => s.watch.some((w) => w.kind === "chain" && w.id === id));
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={on ? `Remove ${name} from watchlist` : `Add ${name} to watchlist`}
      title={on ? "On your watchlist" : "Add to watchlist"}
      onClick={() => actions.toggleWatch({ kind: "chain", id, note: name })}
      className={cx("grid h-9 w-9 shrink-0 place-items-center border", on ? "border-sodium text-sodium" : "border-line text-paper-dim hover:border-paper hover:text-paper")}
    >
      <svg viewBox="0 0 20 20" width={16} height={16} aria-hidden>
        <path d="M10 1.8l2.5 5.3 5.7.7-4.2 3.9 1.1 5.7L10 14.6l-5.1 2.8 1.1-5.7-4.2-3.9 5.7-.7z" fill={on ? "currentColor" : "none"} stroke="currentColor" strokeWidth={1.3} strokeLinejoin="round" />
      </svg>
    </button>
  );
}

export function ChainList({ chains }: { chains: ChainReadiness[] }) {
  const watch = useStore((s) => s.watch);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [status, setStatus] = useState<ReadinessStatus | null>(null);

  const counts = useMemo(() => Object.fromEntries(LADDER.map((l) => [l.key, chains.filter((c) => c.status === l.key).length])) as Record<ReadinessStatus, number>, [chains]);

  const shown = chains.filter((c) => {
    if (status && c.status !== status) return false;
    if (filter === "protectable" && !protectable(c)) return false;
    if (filter === "watchlist" && !watch.some((w) => w.kind === "chain" && w.id === c.id)) return false;
    const s = q.trim().toLowerCase();
    if (!s) return true;
    return [c.name, c.accountSig, c.consensusSig, c.statusNote, ...c.roadmap.map((r) => r.title)].some((x) => x?.toLowerCase().includes(s));
  });

  if (!chains.length) return <p className="text-paper-dim">The readiness research has no chains yet. Check back once it is published.</p>;

  return (
    <div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {LADDER.map((l) => (
          <button
            key={l.key}
            type="button"
            aria-pressed={status === l.key}
            onClick={() => setStatus(status === l.key ? null : l.key)}
            className={cx("border p-3 text-left", status === l.key ? "border-paper bg-white/5" : "border-line-strong hover:border-paper")}
          >
            <div className="flex items-end justify-between gap-2">
              <span className="display text-3xl tabular-nums">{counts[l.key]}</span>
              <Ladder status={l.key} className="text-paper" />
            </div>
            <div className="mt-1 font-semibold">{l.label}</div>
            <div className="text-xs text-paper-dim">{l.text}</div>
          </button>
        ))}
      </div>

      <div className="mt-6 flex flex-wrap items-end gap-3">
        <label className="min-w-[220px] flex-1">
          <span className="mb-1 block text-sm font-medium text-paper-dim">Search chain, scheme or proposal</span>
          <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ML-DSA, EIP, Falcon…" />
        </label>
        <div role="group" aria-label="Filter" className="inline-flex border border-line-strong">
          {(
            [
              ["all", "All"],
              ["protectable", "User path today"],
              ["watchlist", "Watchlist"],
            ] as [Filter, string][]
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              aria-pressed={filter === k}
              onClick={() => setFilter(k)}
              className={cx("h-11 px-3 text-sm", filter === k ? "bg-paper text-prussian-ink" : "text-paper-dim hover:text-paper")}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <p className="mt-2 text-sm text-paper-dim" aria-live="polite">
        {shown.length} of {chains.length} chains{status ? `, status ${LADDER.find((l) => l.key === status)?.label.toLowerCase()}` : ""}
        {filter === "protectable" ? ", with a native or smart-account post-quantum path" : ""}.
      </p>

      <ul className="mt-3 divide-y divide-line border-y border-line">
        {shown.map((c) => (
          <li key={c.id} className="flex gap-3 py-3">
            <StarButton id={c.id} name={c.name} />
            <Link href={`/console/chains/${c.id}`} className="grid min-w-0 flex-1 gap-1 hover:text-white md:grid-cols-[1fr_220px] md:gap-4">
              <span className="min-w-0">
                <span className="flex flex-wrap items-baseline gap-x-2">
                  <span className="wide font-semibold">{c.name}</span>
                  {c.chainId != null && <span className="text-xs text-paper-dim tabular-nums">chain {c.chainId}</span>}
                </span>
                <span className="mt-0.5 block text-sm text-paper-dim">{c.statusNote}</span>
                <span className="mt-1 block text-xs text-paper-dim">
                  Accounts: {c.accountSig}. {PATH_LABEL[c.pqUserPath.value] ?? c.pqUserPath.value}. {c.roadmap.length} roadmap item{c.roadmap.length === 1 ? "" : "s"}.
                </span>
              </span>
              <span className="flex items-center gap-3 md:justify-end">
                <ReadinessMark status={c.status} />
                <Ladder status={c.status} className="text-paper" />
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {!shown.length && <p className="mt-3 text-paper-dim">{filter === "watchlist" ? "No chains on your watchlist yet. Star one." : "No chain matches."}</p>}
    </div>
  );
}
