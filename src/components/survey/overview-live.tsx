"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Mark, Panel, cx } from "@/components/ui";
import { useStore } from "@/lib/client/store";
import { STATUSES, type WorkspaceStatus } from "@/lib/plan";
import { ago } from "./recent-inspections";
import { wsFetch } from "./ws-api";

type Net = {
  id: string;
  name: string;
  chainId: number;
  reachable: boolean;
  blockNumber: string | null;
  gasPriceGwei: string | null;
  latencyMs: number | null;
  error: string | null;
  checkedAt: string;
};

export function NetworkPanel() {
  const [nets, setNets] = useState<Net[] | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    let stop = false;
    const tick = () =>
      fetch("/api/network/status")
        .then((r) => (r.ok ? r.json() : Promise.reject()))
        .then((d: Net[]) => {
          if (stop) return;
          setNets(d);
          setErr(false);
        })
        .catch(() => !stop && setErr(true));
    tick();
    const t = setInterval(tick, 20_000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, []);
  return (
    <Panel title="Robinhood Chain, live" note="Refreshes every 20 s">
      {err && !nets && <p className="text-sm text-paper-dim">Could not reach the status probe.</p>}
      {!nets && !err && <p className="text-sm text-paper-dim">Probing RPC…</p>}
      {nets && (
        <ul className="grid gap-4 sm:grid-cols-2" aria-live="polite">
          {nets.map((n) => (
            <li key={n.id} className="border border-line p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold">{n.id === "mainnet" ? "Mainnet" : "Testnet"}</span>
                {n.reachable ? <Mark tone="ok">Reachable</Mark> : <Mark tone="critical">Unreachable</Mark>}
              </div>
              <dl className="mt-2 grid grid-cols-3 gap-2 text-sm">
                <div>
                  <dt className="text-paper-dim">Block</dt>
                  <dd className="tabular-nums">{n.blockNumber ? Number(n.blockNumber).toLocaleString("en-US") : "n/a"}</dd>
                </div>
                <div>
                  <dt className="text-paper-dim">Gas</dt>
                  <dd className="tabular-nums">{n.gasPriceGwei ? `${Number(n.gasPriceGwei).toPrecision(3)} gwei` : "n/a"}</dd>
                </div>
                <div>
                  <dt className="text-paper-dim">Latency</dt>
                  <dd className="tabular-nums">{n.latencyMs != null ? `${n.latencyMs} ms` : "n/a"}</dd>
                </div>
              </dl>
              <div className="mt-1 text-xs text-paper-dim">
                Chain {n.chainId}
                {n.error ? `: ${n.error}` : ""}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

type Summary = {
  inspections: number;
  addressesInspected: number;
  ecdsaKeysFound: number;
  workspaces: number | null;
  workspacesByStatus: Record<WorkspaceStatus, number> | null;
};

export function SummaryPanel() {
  const token = useStore((s) => s.workspaceToken);
  const [s, setS] = useState<Summary | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    if (!token) return;
    wsFetch<Summary>("/api/dashboard/summary")
      .then(setS)
      .catch(() => setErr(true));
  }, [token]);
  const max = s?.workspacesByStatus ? Math.max(1, ...Object.values(s.workspacesByStatus)) : 1;
  return (
    <Panel title="Counts">
      {err ? (
        <p className="text-sm text-paper-dim">Could not load counts.</p>
      ) : !s ? (
        <p className="text-sm text-paper-dim">Loading…</p>
      ) : (
        <>
          <dl className="grid grid-cols-3 gap-4">
            <div>
              <dd className="display text-3xl tabular-nums">{s.inspections}</dd>
              <dt className="mt-1 text-sm text-paper-dim">Inspections, all visitors</dt>
            </div>
            <div>
              <dd className="display text-3xl text-sodium tabular-nums">{s.ecdsaKeysFound}</dd>
              <dt className="mt-1 text-sm text-paper-dim">ECDSA keys found in them</dt>
            </div>
            <div>
              <dd className="display text-3xl tabular-nums">{s.workspaces ?? 0}</dd>
              <dt className="mt-1 text-sm text-paper-dim">Workspaces in this browser</dt>
            </div>
          </dl>
          <h3 className="mt-5 mb-2 text-sm font-semibold">This browser&apos;s workspaces by status</h3>
          <ul className="space-y-1.5">
            {STATUSES.map((st) => {
              const n = s.workspacesByStatus?.[st.key] ?? 0;
              return (
                <li key={st.key} className="grid grid-cols-[130px_1fr_28px] items-center gap-2 text-sm">
                  <span className="text-paper-dim">{st.label}</span>
                  <span className="h-2.5 border border-line">
                    <span
                      className={cx("block h-full", st.key === "needs-recheck" ? "bg-signal" : st.key === "enforced" ? "bg-paper" : "bg-paper-dim")}
                      style={{ width: `${(n / max) * 100}%` }}
                    />
                  </span>
                  <span className="text-right tabular-nums">{n}</span>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </Panel>
  );
}

type Act = { id: number; kind: string; message: string; ref: string | null; createdAt: string };

export function ActivityFeed() {
  const [rows, setRows] = useState<Act[] | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    fetch("/api/activity?limit=12")
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then(setRows)
      .catch(() => setErr(true));
  }, []);
  return (
    <Panel title="Activity" note="Public events only">
      {err ? (
        <p className="text-sm text-paper-dim">Could not load activity.</p>
      ) : !rows ? (
        <p className="text-sm text-paper-dim">Loading…</p>
      ) : !rows.length ? (
        <p className="text-sm text-paper-dim">Nothing yet.</p>
      ) : (
        <ul className="divide-y divide-line">
          {rows.map((a) => (
            <li key={a.id} className="flex gap-3 py-2 text-sm">
              <span className="w-16 shrink-0 text-xs text-paper-dim tabular-nums">{ago(a.createdAt)}</span>
              {a.kind === "inspection" && a.ref ? (
                <Link href={`/console/inspections/${a.ref}`} className="min-w-0 hover:underline">
                  {a.message}
                </Link>
              ) : (
                <span className="min-w-0">{a.message}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

export function BrowserPanel() {
  const keys = useStore((s) => s.keys);
  const tracked = useStore((s) => s.tracked);
  const watch = useStore((s) => s.watch);
  const accounts = tracked.filter((t) => t.kind !== "controller").length;
  const controllers = tracked.filter((t) => t.kind === "controller").length;
  return (
    <Panel title="In this browser" note="Stored here only, never sent">
      <dl className="grid grid-cols-3 gap-4">
        <div>
          <dd className="display text-3xl tabular-nums">{keys.length}</dd>
          <dt className="mt-1 text-sm text-paper-dim">
            <Link href="/console/keys" className="hover:underline">
              Post-quantum keys
            </Link>
          </dt>
        </div>
        <div>
          <dd className="display text-3xl tabular-nums">{accounts}</dd>
          <dt className="mt-1 text-sm text-paper-dim">
            <Link href="/console/accounts" className="hover:underline">
              Tracked accounts
            </Link>
          </dt>
        </div>
        <div>
          <dd className="display text-3xl tabular-nums">{controllers}</dd>
          <dt className="mt-1 text-sm text-paper-dim">
            <Link href="/console/controllers" className="hover:underline">
              Tracked controllers
            </Link>
          </dt>
        </div>
      </dl>
      <h3 className="mt-5 mb-2 text-sm font-semibold">Watchlist</h3>
      {watch.length === 0 ? (
        <p className="text-sm text-paper-dim">
          Empty. Star a chain on{" "}
          <Link href="/console/chains" className="underline underline-offset-4">
            Readiness
          </Link>{" "}
          or save an address from{" "}
          <Link href="/console/risk" className="underline underline-offset-4">
            Exposure
          </Link>
          .
        </p>
      ) : (
        <ul className="divide-y divide-line text-sm">
          {watch.map((w) => (
            <li key={w.kind + w.id} className="flex items-center justify-between gap-3 py-1.5">
              {w.kind === "chain" ? (
                <Link href={`/console/chains/${w.id}`} className="hover:underline">
                  {w.note ?? w.id}
                </Link>
              ) : (
                <span className="hex min-w-0">
                  {w.id.includes(":") ? `${w.id.split(":")[0]} ` : ""}
                  {(w.id.split(":").pop() ?? "").slice(0, 10)}…
                </span>
              )}
              <span className="text-xs text-paper-dim">{w.kind === "chain" ? "chain" : w.note ?? "address"}</span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
