"use client";
// Public rewards dashboard: revenue wallet balance, revenue per week, what was published to holders and claimed.
import Link from "next/link";
import { useEffect, useState } from "react";
import { formatUnits, type Address, type Hex } from "viem";
import { Mark, Note, Panel, Stat } from "@/components/ui";
import { explorer } from "@/lib/latch/chains";

type Stats = {
  checkedAt: string;
  block: string;
  revenueWallet: Address | null;
  revenueWalletBalance: string | null;
  distributor: { address: Address; owner: Address; sweepTo: Address; claimWindowSeconds: number; balance: string | null } | null;
  revenue: { weekOf: string; paidCalls: number; x402: string; topUps: string; total: string }[];
  weeks: { week: number; total: string; claims: number; claimed: string; swept: string | null; sweepAfter: string; publishTx: Hex }[];
  totals: { distributed: string; claimed: string; claims: number; holdersInTrees: number };
  note: string;
};

const usdg = (v: string | null | undefined) => (v == null ? "–" : `${Number(formatUnits(BigInt(v), 6)).toLocaleString("en-US", { maximumFractionDigits: 2 })} USDG`);
const A = ({ a }: { a: Address }) => (
  <a className="hex underline decoration-line-strong underline-offset-4" href={explorer("mainnet", "address", a)} target="_blank" rel="noreferrer">
    {a}
  </a>
);

export function RewardsStats() {
  const [s, setS] = useState<Stats | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    fetch("/api/rewards/stats")
      .then(async (r) => (r.ok ? setS(await r.json()) : setErr((await r.json()).error ?? "Could not load.")))
      .catch((e) => setErr((e as Error).message));
  }, []);
  return (
    <div className="space-y-8">
      <header className="max-w-3xl">
        <h1 className="wide text-4xl font-semibold">Rewards dashboard</h1>
        <p className="mt-3 text-paper-dim">
          Every number here comes from the chain or from the API&apos;s own payment records. Rewards depend on real API revenue; nothing is promised.{" "}
          <Link className="underline" href="/rewards">Claim</Link>
        </p>
      </header>
      {err && <Note tone="error">{err}</Note>}
      {!s && !err && <p className="text-paper-dim">Reading the chain…</p>}
      {s && (
        <>
          <div className="grid gap-6 border-y border-line py-6 sm:grid-cols-2 lg:grid-cols-4">
            <Stat value={usdg(s.revenueWalletBalance)} label="in the revenue wallet now" />
            <Stat value={usdg(s.totals.distributed)} label="published to holders" />
            <Stat value={usdg(s.totals.claimed)} label="claimed" />
            <Stat value={String(s.totals.claims)} label="claims" />
          </div>
          <div className="grid gap-6 lg:grid-cols-2">
            <Panel title="Addresses">
              <dl className="grid gap-2 text-sm sm:grid-cols-[160px_1fr]">
                <dt className="text-paper-dim">Revenue wallet</dt>
                <dd>{s.revenueWallet ? <A a={s.revenueWallet} /> : <Mark tone="muted">not set yet</Mark>}</dd>
                <dt className="text-paper-dim">Distributor</dt>
                <dd>{s.distributor ? <A a={s.distributor.address} /> : <Mark tone="muted">not deployed yet</Mark>}</dd>
                {s.distributor && (
                  <>
                    <dt className="text-paper-dim">Publisher (owner)</dt>
                    <dd>
                      <A a={s.distributor.owner} />
                    </dd>
                    <dt className="text-paper-dim">Claim window</dt>
                    <dd>{Math.round(s.distributor.claimWindowSeconds / 86400)} days, then unclaimed amounts return to the revenue wallet</dd>
                    <dt className="text-paper-dim">Held by distributor</dt>
                    <dd>{usdg(s.distributor.balance)}</dd>
                  </>
                )}
              </dl>
              <p className="mt-3 text-xs text-paper-dim">
                Block {s.block}, {new Date(s.checkedAt).toUTCString()}. The distributor is not audited and only holds the weeks already published.
              </p>
            </Panel>
            <Panel title="API revenue per week" note="week starting Monday, UTC">
              {s.revenue.length === 0 ? (
                <p className="text-sm text-paper-dim">No paid calls yet.</p>
              ) : (
                <table className="w-full text-left text-sm">
                  <thead className="text-paper-dim">
                    <tr className="border-b border-line">
                      <th className="py-2 font-medium">Week of</th>
                      <th className="py-2 text-right font-medium">Paid calls</th>
                      <th className="py-2 text-right font-medium">x402</th>
                      <th className="py-2 text-right font-medium">Key top-ups</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.revenue.map((r) => (
                      <tr key={r.weekOf} className="border-b border-line last:border-0">
                        <td className="py-2">{r.weekOf}</td>
                        <td className="py-2 text-right tabular-nums">{r.paidCalls}</td>
                        <td className="py-2 text-right tabular-nums">{usdg(r.x402)}</td>
                        <td className="py-2 text-right tabular-nums">{usdg(r.topUps)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Panel>
          </div>
          <Panel title="Weeks published to holders">
            {s.weeks.length === 0 ? (
              <p className="text-sm text-paper-dim">No week has been published yet.</p>
            ) : (
              <table className="w-full text-left text-sm">
                <thead className="text-paper-dim">
                  <tr className="border-b border-line">
                    <th className="py-2 font-medium">Week</th>
                    <th className="py-2 text-right font-medium">Published</th>
                    <th className="py-2 text-right font-medium">Claimed</th>
                    <th className="py-2 text-right font-medium">Claims</th>
                    <th className="py-2 text-right font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {s.weeks.map((w) => (
                    <tr key={w.week} className="border-b border-line last:border-0">
                      <td className="py-2">
                        <a className="underline" href={explorer("mainnet", "tx", w.publishTx)} target="_blank" rel="noreferrer">
                          {w.week}
                        </a>
                      </td>
                      <td className="py-2 text-right tabular-nums">{usdg(w.total)}</td>
                      <td className="py-2 text-right tabular-nums">{usdg(w.claimed)}</td>
                      <td className="py-2 text-right tabular-nums">{w.claims}</td>
                      <td className="py-2 text-right">{w.swept != null ? `swept ${usdg(w.swept)}` : Number(w.sweepAfter) * 1000 < Date.parse(s.checkedAt) ? "window over" : "open"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Panel>
          <p className="text-sm text-paper-dim">{s.note}</p>
        </>
      )}
    </div>
  );
}
