"use client";
// Everything tracked in this browser, read live: balances, limits, pending raises and recoveries, queued changes.
import Link from "next/link";
import { useEffect, useState } from "react";
import { formatEther, type Address } from "viem";
import { formatDelay } from "@/lib/inspect/inspect";
import { useStore, type Tracked } from "@/lib/client/store";
import { download, readAccount, readController, readQueue, toCsv, type AccountState, type ControllerState, type QueuedOp } from "@/lib/client/latch-read";
import { ButtonLink, Hex, Mark, Note, Panel, Stat } from "@/components/ui";
import { describeCall } from "./controller-detail";

type Row = { t: Tracked; account?: AccountState; controller?: ControllerState; queue?: QueuedOp[]; error?: string };

const eth = (w: bigint) => Number(formatEther(w)).toLocaleString("en-US", { maximumFractionDigits: 6 });

export function Portfolio() {
  const tracked = useStore((s) => s.tracked);
  const [rows, setRows] = useState<Record<string, Row>>({});
  const [loadedAt, setLoadedAt] = useState<number | null>(null);

  useEffect(() => {
    let live = true;
    Promise.all(
      tracked.map(async (t): Promise<Row> => {
        try {
          if (t.kind === "controller") {
            const c = await readController(t.network, t.address as Address);
            return { t, controller: c, queue: await readQueue(t.network, t.address as Address, c.grace) };
          }
          return { t, account: await readAccount(t.network, t.address as Address, t.kind) };
        } catch (e) {
          return { t, error: (e as Error).message.split("\n")[0] };
        }
      }),
    ).then((all) => {
      if (!live) return;
      setRows(Object.fromEntries(all.map((r) => [r.t.network + r.t.address, r])));
      setLoadedAt(Date.now());
    });
    return () => {
      live = false;
    };
  }, [tracked]);

  if (!tracked.length)
    return (
      <Panel title="Nothing tracked yet">
        <p className="text-paper-dim">Create or track an account or a controller, and it shows up here with its balance and anything pending.</p>
        <div className="mt-4 flex gap-2">
          <ButtonLink href="/console/accounts">Go to accounts</ButtonLink>
          <ButtonLink href="/console/controllers" variant="line">
            Go to controllers
          </ButtonLink>
        </div>
      </Panel>
    );

  const list = Object.values(rows);
  const byNet = (n: string) => list.filter((r) => r.t.network === n).reduce((s, r) => s + (r.account?.balance ?? r.controller?.balance ?? BigInt(0)), BigInt(0));
  const pending = list.flatMap((r) => {
    const out: { what: string; when: number; href: string }[] = [];
    const href = r.t.kind === "controller" ? `/console/controllers/${r.t.address}?network=${r.t.network}` : `/console/accounts/${r.t.address}?network=${r.t.network}`;
    if (r.account?.pendingLimitEta) out.push({ what: `Daily limit raise to ${eth(r.account.pendingLimit)} ETH`, when: r.account.pendingLimitEta, href });
    if (r.account?.recoveryEta) out.push({ what: "Guardian recovery to a new key", when: r.account.recoveryEta, href });
    for (const q of r.queue ?? []) if (q.status === "waiting" || q.status === "ready") out.push({ what: describeCall(q.target, q.data, q.value, r.t.address as Address), when: q.eta, href });
    return out;
  });
  const exportRows = list.map((r) => ({
    network: r.t.network,
    kind: r.t.kind,
    address: r.t.address,
    balanceEth: formatEther(r.account?.balance ?? r.controller?.balance ?? BigInt(0)),
    nonce: (r.account?.nonce ?? r.controller?.nonce ?? "").toString(),
    dailyLimitEth: r.account ? formatEther(r.account.dailyLimit) : "",
    leftTodayEth: r.account ? formatEther(r.account.remainingToday) : "",
    delay: r.controller ? r.controller.delay : "",
    pending: pending.filter((p) => p.href.includes(r.t.address)).length,
    error: r.error ?? "",
  }));

  return (
    <div className="space-y-6">
      <div className="grid gap-6 border-y border-line py-6 sm:grid-cols-4">
        <Stat value={`${eth(byNet("mainnet"))} ETH`} label="Held on mainnet" />
        <Stat value={`${eth(byNet("testnet"))} ETH`} label="Held on testnet" />
        <Stat value={tracked.length} label="Contracts tracked" />
        <Stat value={pending.length} label="Pending changes" tone={pending.length ? "amber" : undefined} />
      </div>

      <Panel title="Pending" note="Raises, recoveries and queued admin changes">
        {pending.length === 0 ? (
          <p className="text-paper-dim">{loadedAt ? "Nothing pending." : "Reading…"}</p>
        ) : (
          <ul className="divide-y divide-line">
            {pending
              .sort((a, b) => a.when - b.when)
              .map((p, i) => (
                <li key={i} className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <Link href={p.href} className="hover:underline">
                    {p.what}
                  </Link>
                  <span className="text-sm text-paper-dim">{loadedAt && p.when * 1000 <= loadedAt ? "ready now" : `from ${new Date(p.when * 1000).toLocaleString()}`}</span>
                </li>
              ))}
          </ul>
        )}
      </Panel>

      <Panel
        title="Holdings"
        note={
          <span className="flex gap-3">
            <button className="hover:underline" onClick={() => download("latch-portfolio.csv", toCsv(exportRows), "text/csv")}>
              CSV
            </button>
            <button className="hover:underline" onClick={() => download("latch-portfolio.json", JSON.stringify(exportRows, null, 2), "application/json")}>
              JSON
            </button>
          </span>
        }
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="text-left text-paper-dim">
                <th className="py-2 font-normal">Contract</th>
                <th className="py-2 font-normal">Kind</th>
                <th className="py-2 text-right font-normal">Balance</th>
                <th className="py-2 text-right font-normal">Limit or delay</th>
              </tr>
            </thead>
            <tbody>
              {tracked.map((t) => {
                const r = rows[t.network + t.address];
                return (
                  <tr key={t.network + t.address} className="border-t border-line">
                    <td className="py-3">
                      <Link href={t.kind === "controller" ? `/console/controllers/${t.address}?network=${t.network}` : `/console/accounts/${t.address}?network=${t.network}`} className="hover:underline">
                        <Hex value={t.address} />
                      </Link>{" "}
                      <Mark tone="muted">{t.network}</Mark>
                    </td>
                    <td className="py-3">{t.kind}</td>
                    <td className="py-3 text-right font-mono">{r?.error ? <span className="text-signal">error</span> : r ? `${eth(r.account?.balance ?? r.controller?.balance ?? BigInt(0))} ETH` : "…"}</td>
                    <td className="py-3 text-right">
                      {r?.account ? (r.account.dailyLimit === BigInt(0) ? "no limit" : `${eth(r.account.remainingToday)} / ${eth(r.account.dailyLimit)} ETH today`) : r?.controller ? formatDelay(r.controller.delay) : ""}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {list.some((r) => r.error) && (
          <div className="mt-3">
            <Note tone="warn">Some contracts could not be read. The RPC may be busy, or the contract is on the other network.</Note>
          </div>
        )}
      </Panel>
    </div>
  );
}
