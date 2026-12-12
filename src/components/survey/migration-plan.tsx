"use client";
import { useState } from "react";
import { isAddress } from "viem";
import { Button, Copy, Field, Hex, Input, Mark, Note, Panel } from "@/components/ui";
import type { MigrationPlan, StepSimulation } from "@/lib/inspect/migration";
import { explorer, type NetworkName } from "@/lib/latch/chains";
import { cx } from "./cx";

const OWNER_KIND: Record<MigrationPlan["newOwnerKind"], string> = {
  "latch-controller": "Latch controller",
  "latch-account": "Latch account",
  "latch-hybrid": "Latch hybrid account",
  safe: "Safe",
  contract: "Other contract",
  eoa: "Wallet key (ECDSA)",
};

/** Enter the new owner; get the calls that hand each admin power over, with an optional eth_call dry run. */
export function MigrationPlanPanel({ target, network, suggested }: { target: string; network: NetworkName; suggested?: string }) {
  const [newOwner, setNewOwner] = useState(suggested ?? "");
  const [simulate, setSimulate] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [result, setResult] = useState<{ plan: MigrationPlan; simulation: StepSimulation[] | null } | null>(null);

  async function run(e: React.FormEvent) {
    e.preventDefault();
    const owner = newOwner.trim();
    if (!isAddress(owner, { strict: false })) return setErr("That is not an address: 0x followed by 40 hex characters.");
    setBusy(true);
    setErr("");
    try {
      const res = await fetch("/api/migration-plan", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ network, target, newOwner: owner, simulate }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error ?? `HTTP ${res.status}`);
      setResult(d);
    } catch (e) {
      setResult(null);
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const sim = (key: string) => result?.simulation?.find((s) => s.key === key);

  return (
    <Panel title="Migration plan" note="Read from the chain; you sign and send" className="mt-6" id="migration">
      <p className="max-w-3xl text-sm text-paper-dim">
        Give the address that should take over, normally your Latch controller on {network}. The plan reads who holds each admin power right now and encodes
        the calls that hand it over. Nothing is signed or sent here.
      </p>
      <form onSubmit={run} className="mt-3 flex flex-wrap items-end gap-3">
        <Field label="New owner" className="min-w-0 flex-1 basis-72">
          <Input className="font-mono text-sm" placeholder="0x… your Latch controller" value={newOwner} onChange={(e) => setNewOwner(e.target.value.trim())} />
        </Field>
        <label className="flex h-11 items-center gap-2 text-sm">
          <input type="checkbox" className="accent-[var(--sodium)]" checked={simulate} onChange={(e) => setSimulate(e.target.checked)} />
          Simulate each call
        </label>
        <Button type="submit" disabled={busy || !newOwner}>
          {busy ? "Reading the chain…" : "Make the plan"}
        </Button>
      </form>
      {err && (
        <div className="mt-3" aria-live="polite">
          <Note tone="error">{err}</Note>
        </div>
      )}
      {result && (
        <div className="mt-5 space-y-4" aria-live="polite">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-paper-dim">New owner</span>
            <Hex value={result.plan.newOwner} chars={6} href={explorer(network, "address", result.plan.newOwner)} />
            <Mark tone={result.plan.newOwnerKind === "latch-controller" ? "pq" : result.plan.newOwnerKind.startsWith("latch-") ? "ok" : "ecdsa"}>
              {OWNER_KIND[result.plan.newOwnerKind]}
            </Mark>
            <span className="text-paper-dim">· block {result.plan.block}</span>
          </div>
          <p>{result.plan.summary}</p>
          {result.plan.warnings.map((w) => (
            <Note key={w} tone="warn">
              {w}
            </Note>
          ))}
          {result.plan.steps.length > 0 && (
            <ol className="border-l border-line-strong">
              {result.plan.steps.map((s, i) => {
                const r = sim(s.key);
                return (
                  <li key={s.key} className="relative pb-5 pl-6 last:pb-0">
                    <span aria-hidden className={cx("absolute -left-[7px] top-1 h-3.5 w-3.5 border bg-prussian-deep", s.followUp ? "border-line-strong" : "border-paper")} />
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm text-paper-dim tabular-nums">{i + 1}.</span>
                      <h3 className="font-mono text-sm font-semibold break-words">{s.title}</h3>
                      <Mark tone={s.followUp ? "muted" : "pq"}>{s.followUp ? "Follow-up" : "Handover"}</Mark>
                      {r && (r.ok === true ? <Mark tone="ok">Simulation passes</Mark> : r.ok === false ? <Mark tone="critical">Simulation reverts</Mark> : <Mark tone="muted">Not simulated</Mark>)}
                    </div>
                    <p className="mt-1 text-sm text-paper-dim">{s.detail}</p>
                    <div className="mt-2 grid gap-x-3 gap-y-0.5 border border-line p-2 text-sm sm:grid-cols-[auto_1fr]">
                      <span className="text-paper-dim">From</span>
                      {s.from ? <Hex value={s.from} href={explorer(network, "address", s.from)} /> : <span className="text-paper-dim">a current holder (not listed on-chain)</span>}
                      <span className="text-paper-dim">To</span>
                      <Hex value={s.to} href={explorer(network, "address", s.to)} />
                      <span className="text-paper-dim">Data</span>
                      <span className="flex min-w-0 items-baseline gap-3">
                        <span className="hex min-w-0 break-all">{s.data}</span>
                        <Copy text={s.data} />
                      </span>
                    </div>
                    {r && <p className={cx("mt-1 text-xs", r.ok === false ? "text-signal" : "text-paper-dim")}>{r.note}</p>}
                    {s.commands?.map((c) => (
                      <div key={c} className="mt-2 flex items-start gap-3 border border-line bg-prussian-ink/60 px-3 py-2">
                        <code className="hex min-w-0 flex-1 break-all text-paper">{c}</code>
                        <Copy text={c} />
                      </div>
                    ))}
                  </li>
                );
              })}
            </ol>
          )}
          {result.simulation && (
            <p className="text-sm text-paper-dim">
              The simulation is advisory. Each call runs alone with eth_call from its sender against block {result.plan.block}; it does not run the steps in order, and
              a pass is not a guarantee. Rehearse the whole move on testnet, then re-inspect.
            </p>
          )}
        </div>
      )}
    </Panel>
  );
}
