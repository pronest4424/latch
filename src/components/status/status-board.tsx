"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Hex, Mark, Panel, cx } from "@/components/ui";
import type { SystemStatus } from "@/lib/server/prober";
import { explorer } from "@/lib/latch/chains";
import { DEFAULT_NETWORK } from "@/lib/client/store";

type Service = SystemStatus["services"][number];
type SlotT = Service["slots"][number];
type Status = NonNullable<Service["status"]>;

const fmtInt = new Intl.NumberFormat("en-US");
const utc = (iso: string | null) => (iso ? `${iso.slice(0, 10)} ${iso.slice(11, 19)} UTC` : "never");
const timeUtc = (iso: string) => `${iso.slice(11, 19)} UTC`;

const LABEL: Record<Status, string> = { ok: "Operational", degraded: "Degraded", down: "Outage", none: "Not deployed" };

function StatusMark({ status }: { status: Service["status"] }) {
  if (!status) return <Mark tone="muted">No data</Mark>;
  if (status === "ok") return <Mark tone="ok">Operational</Mark>;
  if (status === "degraded") return <Mark tone="muted">Degraded</Mark>;
  if (status === "down") return <Mark tone="critical">Outage</Mark>;
  return <Mark tone="muted">Not deployed</Mark>;
}

function slotClass(s: SlotT) {
  if (!s) return "bg-white/10";
  if (s.status === "ok") return "bg-frost";
  if (s.status === "degraded") return "bg-[repeating-linear-gradient(135deg,var(--frost)_0_2px,transparent_2px_4px)] outline outline-1 -outline-offset-1 outline-frost/70";
  if (s.status === "down") return "bg-signal";
  return "outline outline-1 -outline-offset-1 outline-dashed outline-line-strong";
}

function describe(s: SlotT) {
  if (!s) return "No probe recorded in this slot";
  return `${utc(s.at)}: ${LABEL[s.status]}${s.latencyMs != null ? `, ${fmtInt.format(s.latencyMs)} ms` : ""}`;
}

function UptimeBar({ service }: { service: Service }) {
  const [idx, setIdx] = useState<number | null>(null);
  const [focused, setFocused] = useState(false);
  const last = service.slots.length - 1;
  const cur = idx ?? last;
  const show = idx !== null;

  return (
    <div className="relative">
      <div
        tabIndex={0}
        role="group"
        aria-label={`${service.name}: last ${service.slots.length} probes. Use the arrow keys to read each one.`}
        onFocus={() => {
          setFocused(true);
          setIdx(last);
        }}
        onBlur={() => {
          setFocused(false);
          setIdx(null);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") {
            e.preventDefault();
            setIdx((i) => Math.max(0, (i ?? last) - 1));
          } else if (e.key === "ArrowRight") {
            e.preventDefault();
            setIdx((i) => Math.min(last, (i ?? last) + 1));
          } else if (e.key === "Home") setIdx(0);
          else if (e.key === "End") setIdx(last);
        }}
        onMouseLeave={() => !focused && setIdx(null)}
        className="flex h-8 items-stretch gap-[2px]"
      >
        {service.slots.map((s, i) => (
          <span
            key={i}
            onMouseEnter={() => setIdx(i)}
            className={cx("min-w-0 flex-1", slotClass(s), show && i === cur && "ring-2 ring-paper ring-offset-1 ring-offset-prussian")}
          />
        ))}
      </div>
      {show && (
        <div
          className="pointer-events-none absolute -top-2 z-10 -translate-y-full whitespace-nowrap border border-line-strong bg-prussian-ink px-2 py-1 text-xs"
          style={{ left: `clamp(0px, calc(${(cur / Math.max(1, last)) * 100}% - 90px), calc(100% - 190px))` }}
        >
          {describe(service.slots[cur])}
        </div>
      )}
      <p className="sr-only" aria-live="polite">
        {show && focused ? describe(service.slots[cur]) : ""}
      </p>
      <div className="mt-1 flex justify-between text-xs text-paper-dim">
        <span>{service.slots.find(Boolean) ? timeUtc(service.slots.find(Boolean)!.at) : "No data yet"}</span>
        <span>now</span>
      </div>
    </div>
  );
}

function chips(s: Service): string[] {
  const m = s.meta as Record<string, unknown>;
  const out: string[] = [];
  if (s.group === "rpc") {
    if (m.reportedChainId != null) out.push(`chain ${m.reportedChainId}`);
    if (m.block) out.push(`block ${fmtInt.format(Number(m.block))}`);
    if (m.gasGwei) out.push(`gas ${m.gasGwei} gwei`);
  }
  if (s.id === "mcp" && m.tools) out.push(`${m.tools} tools`);
  if (s.id === "inspector" && m.block) out.push(`read at block ${fmtInt.format(Number(m.block))}`);
  if (s.group === "contracts") out.push(Number(m.total) ? `${m.live}/${m.total} with bytecode` : "nothing deployed yet");
  if (s.latencyMs != null) out.push(`${fmtInt.format(s.latencyMs)} ms`);
  return out;
}

function ServiceRow({ s }: { s: Service }) {
  const err = (s.meta as { error?: string | null }).error;
  return (
    <li className="py-5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h3 className="font-semibold">{s.name}</h3>
          <p className="text-sm text-paper-dim">{s.description}</p>
        </div>
        <div className="flex items-center gap-3">
          {s.uptimePercent != null && <span className="text-sm tabular-nums text-paper-dim">{s.uptimePercent}% up</span>}
          <StatusMark status={s.status} />
        </div>
      </div>
      {chips(s).length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {chips(s).map((c) => (
            <li key={c} className="border border-line px-1.5 py-0.5 font-mono text-xs text-paper-dim">
              {c}
            </li>
          ))}
        </ul>
      )}
      {err && s.status === "down" && <p className="mt-2 text-sm text-signal">{err}</p>}
      <div className="mt-3">
        <UptimeBar service={s} />
      </div>
    </li>
  );
}

function Legend() {
  const items: [string, SlotT | "none"][] = [
    ["Operational", { at: "", status: "ok", latencyMs: null }],
    ["Degraded (slow or partial)", { at: "", status: "degraded", latencyMs: null }],
    ["Outage", { at: "", status: "down", latencyMs: null }],
    ["No data", null],
    ["Not deployed", { at: "", status: "none", latencyMs: null }],
  ];
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-paper-dim" aria-label="Legend">
      {items.map(([label, s]) => (
        <li key={label} className="flex items-center gap-2">
          <span aria-hidden className={cx("inline-block h-3.5 w-2.5", slotClass(s as SlotT))} />
          {label}
        </li>
      ))}
    </ul>
  );
}

function UtcClock() {
  const [now, setNow] = useState<string | null>(null);
  useEffect(() => {
    const tick = () => setNow(new Date().toISOString());
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <time dateTime={now ?? undefined} className="font-mono text-sm tabular-nums text-paper-dim">
      {now ? utc(now) : " "}
    </time>
  );
}

const GROUPS: { id: Service["group"]; title: string }[] = [
  { id: "core", title: "Core platform" },
  { id: "rpc", title: "Robinhood Chain RPCs" },
  { id: "contracts", title: "Latch contracts on-chain" },
];

export function StatusBoard({ initial }: { initial: SystemStatus }) {
  const [data, setData] = useState(initial);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [net, setNet] = useState<"testnet" | "mainnet">(DEFAULT_NETWORK);
  const busy = useRef(false);

  const refresh = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setLoading(true);
    try {
      const r = await fetch("/api/system-status", { cache: "no-store" });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      setData((await r.json()) as SystemStatus);
      setError(null);
    } catch (e) {
      setError(`Could not refresh: ${(e as Error).message}`);
    } finally {
      busy.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const t = setInterval(refresh, data.probeIntervalSeconds * 1000);
    return () => clearInterval(t);
  }, [refresh, data.probeIntervalSeconds]);

  const measured = data.services.filter((s) => s.status && s.status !== "none");
  const up = measured.filter((s) => s.status === "ok" || s.status === "degraded").length;
  const banner =
    data.overall === "operational"
      ? "All systems operational"
      : data.overall === "degraded"
        ? "Some checks are slow or partly failing"
        : data.overall === "outage"
          ? "Part of Latch is down"
          : "No probes recorded yet";
  const cl = data.summary.contractsLive;
  const contracts = data.contracts[net];

  return (
    <div className="space-y-10">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="display text-[2.4rem] sm:text-6xl">System status</h1>
          <p className="mt-3 max-w-xl text-paper-dim">
            Latch checks its own services, both Robinhood Chain RPCs and the bytecode of every deployed contract every{" "}
            {data.probeIntervalSeconds} seconds. This page refreshes on its own.
          </p>
        </div>
        <div className="flex items-center gap-4">
          <UtcClock />
          <Button size="sm" variant="line" onClick={refresh} disabled={loading}>
            {loading ? "Refreshing" : "Refresh"}
          </Button>
        </div>
      </div>

      <section
        aria-live="polite"
        className={cx(
          "border-l-4 px-5 py-5",
          data.overall === "operational" && "border-frost bg-frost/10",
          data.overall === "degraded" && "border-paper-dim bg-white/5",
          data.overall === "outage" && "border-signal bg-signal/10",
          data.overall === "unknown" && "border-line-strong bg-white/5",
        )}
      >
        <h2 className="display text-2xl sm:text-3xl">{banner}</h2>
        <p className="mt-2 text-sm text-paper-dim">
          {up} of {measured.length} measured services up. Last probe {utc(data.checkedAt)}. Window starts {utc(data.windowStart)}.
          {!data.proberRunning && " The background prober is not running in this process; probes run when this page asks for them."}
        </p>
        {error && <p className="mt-2 text-sm text-signal">{error}</p>}
      </section>

      <dl className="grid grid-cols-2 gap-px border border-line-strong bg-line-strong lg:grid-cols-4">
        {[
          ["Observed uptime", data.summary.uptimePercent != null ? `${data.summary.uptimePercent}%` : "No data", "all probes in the window"],
          ["Mainnet head", data.summary.heads.mainnet ? fmtInt.format(Number(data.summary.heads.mainnet)) : "Unreachable", "chain 4663"],
          ["Testnet head", data.summary.heads.testnet ? fmtInt.format(Number(data.summary.heads.testnet)) : "Unreachable", "chain 46630"],
          [
            "Testnet contracts live",
            cl.testnet.total ? `${cl.testnet.live}/${cl.testnet.total}` : "None yet",
            cl.mainnet.total ? `mainnet ${cl.mainnet.live}/${cl.mainnet.total}` : "mainnet: none deployed",
          ],
        ].map(([k, v, n]) => (
          <div key={k} className="min-w-0 bg-prussian-deep p-4 sm:p-5">
            <dt className="text-sm text-paper-dim">{k}</dt>
            <dd className="display mt-2 text-[1.3rem] tabular-nums sm:text-3xl">{v}</dd>
            <dd className="mt-1 text-xs text-paper-dim">{n}</dd>
          </div>
        ))}
      </dl>

      <div className="space-y-3">
        <Legend />
        <p className="text-xs text-paper-dim">Each bar holds the last {data.services[0]?.slots.length ?? 60} probes, oldest on the left. Hover or focus a bar to read a probe.</p>
      </div>

      {GROUPS.map((g) => (
        <Panel key={g.id} title={g.title}>
          <ul className="-my-5 divide-y divide-line">
            {data.services
              .filter((s) => s.group === g.id)
              .map((s) => (
                <ServiceRow key={s.id} s={s} />
              ))}
          </ul>
        </Panel>
      ))}

      <Panel
        title="Deployed contracts: bytecode check"
        note={
          <div role="radiogroup" aria-label="Network" className="flex border border-line-strong">
            {(["testnet", "mainnet"] as const).map((n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={net === n}
                onClick={() => setNet(n)}
                className={cx("px-3 py-1 text-sm capitalize", net === n ? "bg-paper text-prussian-ink" : "text-paper-dim hover:text-paper")}
              >
                {n}
              </button>
            ))}
          </div>
        }
      >
        {contracts.length === 0 ? (
          <p className="text-paper-dim">
            Nothing is deployed on {net} yet: the deployment record is empty, so there is no bytecode to check. See{" "}
            <Link href="/docs/contracts" className="underline underline-offset-4">
              the contracts docs
            </Link>
            .
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] border-collapse text-sm">
              <thead>
                <tr className="text-left text-paper-dim">
                  <th className="border-b border-line py-2 pr-4 font-medium">Contract</th>
                  <th className="border-b border-line py-2 pr-4 font-medium">Address</th>
                  <th className="border-b border-line py-2 pr-4 text-right font-medium">Bytecode</th>
                  <th className="border-b border-line py-2 pr-4 text-right font-medium">Latency</th>
                  <th className="border-b border-line py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {contracts.map((c) => (
                  <tr key={c.name}>
                    <td className="border-b border-line py-2 pr-4">{c.name}</td>
                    <td className="border-b border-line py-2 pr-4">
                      <Hex value={c.address} href={explorer(net, "address", c.address)} />
                    </td>
                    <td className="border-b border-line py-2 pr-4 text-right font-mono">{c.bytes ? `${fmtInt.format(c.bytes)} B` : "none"}</td>
                    <td className="border-b border-line py-2 pr-4 text-right font-mono">{c.latencyMs != null ? `${c.latencyMs} ms` : "n/a"}</td>
                    <td className="border-b border-line py-2">{c.live ? <Mark tone="ok">Live</Mark> : <Mark tone="critical">{c.error ?? "No code"}</Mark>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Panel title="Incidents" note="Two or more failed probes in a row, within the window">
        {data.incidents.length === 0 ? (
          <p className="text-paper-dim">No incidents in the current window.</p>
        ) : (
          <ul className="divide-y divide-line">
            {data.incidents.map((i) => (
              <li key={`${i.service}-${i.startedAt}`} className="flex flex-wrap items-baseline justify-between gap-2 py-3">
                <div>
                  <span className="font-semibold">{i.name}</span>{" "}
                  <span className="text-sm text-paper-dim">
                    {i.failedProbes} failed probes from {utc(i.startedAt)}
                    {i.endedAt ? ` until ${utc(i.endedAt)}` : ""}
                  </span>
                  {i.lastError && <p className="mt-1 text-sm text-paper-dim">{i.lastError}</p>}
                </div>
                {i.active ? <Mark tone="critical">Ongoing</Mark> : <Mark tone="ok">Resolved</Mark>}
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <p className="text-sm text-paper-dim">
        Raw data:{" "}
        <a href="/api/system-status" className="underline underline-offset-4">
          /api/system-status
        </a>
        . To read a single Latch account or controller, open <span className="font-mono text-xs">/status/account/&lt;address&gt;</span> or{" "}
        <span className="font-mono text-xs">/status/controller/&lt;address&gt;</span>.
      </p>
    </div>
  );
}
