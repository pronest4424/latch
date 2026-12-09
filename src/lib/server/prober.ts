import "server-only";
// System status prober. Every 30 s it checks the API database, the public MCP endpoint, the inspector engine, both
// Robinhood Chain RPCs and the bytecode of every deployed Latch contract, and writes one row per service into the
// `probes` table. Only the last 60 rows per service are kept (30 minutes at the normal interval).
import { createPublicClient, http, type Address } from "viem";
import { getDb } from "./db";
import { probeNetwork } from "./network";
import { inspect } from "../inspect/inspect";
import { deployments } from "../deployments";
import { CHAINS, rpcUrl, type NetworkName } from "../latch/chains";

export const PROBE_INTERVAL_S = 30;
export const SLOTS = 60;
const SLOW_MS = 3000;
const INSPECT_TARGET = "0x000000000000000000000000000000000000dEaD";

export type ProbeStatus = "ok" | "degraded" | "down" | "none";
export type ServiceGroup = "core" | "rpc" | "contracts";
export type ContractCheck = { name: string; address: Address; live: boolean; bytes: number; latencyMs: number | null; error?: string };

export const SERVICES: { id: string; name: string; group: ServiceGroup; description: string }[] = [
  { id: "api", name: "API and database", group: "core", description: "The site's API answers and its database runs SELECT 1." },
  { id: "mcp", name: "Public MCP server", group: "core", description: "POST tools/list to /api/mcp returns the tool list." },
  { id: "inspector", name: "Inspector engine", group: "core", description: "The authority inspector reads a known address on mainnet." },
  { id: "rpc-mainnet", name: "Robinhood Chain mainnet RPC", group: "rpc", description: "Chain id, block number and gas price from the mainnet RPC." },
  { id: "rpc-testnet", name: "Robinhood Chain testnet RPC", group: "rpc", description: "Chain id, block number and gas price from the testnet RPC." },
  { id: "contracts-mainnet", name: "Latch contracts on mainnet", group: "contracts", description: "eth_getCode for every contract in the mainnet deployment record." },
  { id: "contracts-testnet", name: "Latch contracts on testnet", group: "contracts", description: "eth_getCode for every contract in the testnet deployment record." },
];

type Result = { service: string; status: ProbeStatus; latencyMs: number | null; meta: Record<string, unknown> };

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e)).split("\n")[0].slice(0, 200);

function timeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${what} timed out after ${ms} ms`)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

const speed = (ms: number): ProbeStatus => (ms > SLOW_MS ? "degraded" : "ok");

async function probeApi(): Promise<Result> {
  const t0 = performance.now();
  try {
    const row = getDb().prepare("SELECT 1 AS one").get() as { one: number } | undefined;
    const ms = Math.round(performance.now() - t0);
    return { service: "api", status: row?.one === 1 ? speed(ms) : "down", latencyMs: ms, meta: {} };
  } catch (e) {
    return { service: "api", status: "down", latencyMs: null, meta: { error: msg(e) } };
  }
}

async function probeMcp(port: string): Promise<Result> {
  const t0 = performance.now();
  try {
    const res = await timeout(
      fetch(`http://127.0.0.1:${port}/api/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
        cache: "no-store",
      }),
      10_000,
      "MCP tools/list",
    );
    const ms = Math.round(performance.now() - t0);
    const body = (await res.json().catch(() => null)) as { result?: { tools?: unknown[] } } | null;
    const tools = body?.result?.tools?.length ?? 0;
    if (!res.ok || tools === 0) return { service: "mcp", status: "down", latencyMs: ms, meta: { error: `HTTP ${res.status}, ${tools} tools` } };
    return { service: "mcp", status: speed(ms), latencyMs: ms, meta: { tools } };
  } catch (e) {
    return { service: "mcp", status: "down", latencyMs: null, meta: { error: msg(e) } };
  }
}

async function probeInspector(): Promise<Result> {
  const t0 = performance.now();
  try {
    const r = await timeout(inspect("mainnet", INSPECT_TARGET), 15_000, "Inspection");
    const ms = Math.round(performance.now() - t0);
    return { service: "inspector", status: ms > SLOW_MS * 2 ? "degraded" : "ok", latencyMs: ms, meta: { network: "mainnet", block: String(r.block) } };
  } catch (e) {
    return { service: "inspector", status: "down", latencyMs: null, meta: { error: msg(e) } };
  }
}

async function probeRpc(network: NetworkName): Promise<Result> {
  const s = await probeNetwork(network);
  const status: ProbeStatus = !s.reachable ? "down" : speed(s.latencyMs ?? 0);
  return {
    service: `rpc-${network}`,
    status,
    latencyMs: s.reachable ? s.latencyMs : null,
    meta: { chainId: s.chainId, reportedChainId: s.reportedChainId, block: s.blockNumber, gasGwei: s.gasPriceGwei, error: s.error },
  };
}

async function probeContracts(network: NetworkName): Promise<Result> {
  const entries = Object.entries(deployments()[network]?.contracts ?? {}).filter(([, c]) => c?.address) as [string, { address: Address }][];
  if (entries.length === 0) return { service: `contracts-${network}`, status: "none", latencyMs: null, meta: { live: 0, total: 0, contracts: [] } };
  const client = createPublicClient({ chain: CHAINS[network], transport: http(rpcUrl(network), { timeout: 8000, retryCount: 0 }) });
  const t0 = performance.now();
  const checks: ContractCheck[] = await Promise.all(
    entries.map(async ([name, c]) => {
      const t = performance.now();
      try {
        const code = await client.getCode({ address: c.address });
        const bytes = code ? (code.length - 2) / 2 : 0;
        return { name, address: c.address, live: bytes > 0, bytes, latencyMs: Math.round(performance.now() - t) };
      } catch (e) {
        return { name, address: c.address, live: false, bytes: 0, latencyMs: null, error: msg(e) };
      }
    }),
  );
  const live = checks.filter((c) => c.live).length;
  const ms = Math.round(performance.now() - t0);
  const status: ProbeStatus = live === entries.length ? speed(ms) : live === 0 ? "down" : "degraded";
  return { service: `contracts-${network}`, status, latencyMs: ms, meta: { live, total: entries.length, contracts: checks } };
}

let inflight: Promise<void> | null = null;

/** Runs every check once and records the results. Concurrent callers share one run. */
export function probeOnce(portHint?: string): Promise<void> {
  if (inflight) return inflight;
  const port = process.env.PORT || portHint || "3000";
  inflight = (async () => {
    const results = await Promise.all([
      probeApi(),
      probeMcp(port),
      probeInspector(),
      probeRpc("mainnet"),
      probeRpc("testnet"),
      probeContracts("mainnet"),
      probeContracts("testnet"),
    ]);
    const db = getDb();
    const at = new Date().toISOString();
    const insert = db.prepare("INSERT INTO probes (service, at, status, latency_ms, meta) VALUES (?, ?, ?, ?, ?)");
    const prune = db.prepare(
      "DELETE FROM probes WHERE service = ? AND rowid NOT IN (SELECT rowid FROM probes WHERE service = ? ORDER BY at DESC LIMIT ?)",
    );
    db.exec("BEGIN");
    try {
      for (const r of results) {
        insert.run(r.service, at, r.status, r.latencyMs, JSON.stringify(r.meta));
        prune.run(r.service, r.service, SLOTS);
      }
      // Rows of services that no longer exist.
      db.prepare(`DELETE FROM probes WHERE service NOT IN (${SERVICES.map(() => "?").join(",")})`).run(...SERVICES.map((s) => s.id));
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  })().finally(() => {
    inflight = null;
  });
  return inflight;
}

const g = globalThis as typeof globalThis & { __latchProber?: ReturnType<typeof setInterval> };

/** Starts the 30 s prober once per process (safe to call again). The timer does not keep the process alive. */
export function startProber() {
  if (g.__latchProber) return;
  const tick = () => void probeOnce().catch((e) => console.error("[prober]", msg(e)));
  g.__latchProber = setInterval(tick, PROBE_INTERVAL_S * 1000);
  g.__latchProber.unref?.();
  // First run shortly after boot, once the HTTP server is listening (the MCP check calls it).
  setTimeout(tick, 5000).unref?.();
}

export function proberRunning() {
  return !!g.__latchProber;
}

// ------------------------------------------------------------------ reading

type Row = { service: string; at: string; status: ProbeStatus; latency_ms: number | null; meta: string | null };
export type Slot = { at: string; status: ProbeStatus; latencyMs: number | null } | null;
export type Incident = {
  service: string;
  name: string;
  active: boolean;
  startedAt: string;
  endedAt: string | null;
  failedProbes: number;
  lastError: string | null;
};

/** Runs one probe now if the last one is older than three intervals (or there is none). */
export async function ensureFresh(portHint?: string) {
  const last = latestProbeAt();
  if (last && Date.now() - Date.parse(last) <= PROBE_INTERVAL_S * 3 * 1000) return;
  try {
    await probeOnce(portHint);
  } catch (e) {
    console.error("[prober] on-demand probe failed", msg(e));
  }
}

export function latestProbeAt(): string | null {
  const r = getDb().prepare("SELECT MAX(at) AS at FROM probes").get() as { at: string | null } | undefined;
  return r?.at ?? null;
}

export function systemStatus() {
  const db = getDb();
  const rowsFor = db.prepare("SELECT service, at, status, latency_ms, meta FROM probes WHERE service = ? ORDER BY at DESC LIMIT ?");
  const parse = (m: string | null) => {
    try {
      return m ? (JSON.parse(m) as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  };

  const incidents: Incident[] = [];
  const services = SERVICES.map((s) => {
    const rows = (rowsFor.all(s.id, SLOTS) as Row[]).reverse(); // oldest first
    const latest = rows.at(-1);
    const measured = rows.filter((r) => r.status !== "none");
    const up = measured.filter((r) => r.status === "ok" || r.status === "degraded").length;
    const slots: Slot[] = Array.from({ length: SLOTS - rows.length }, () => null as Slot).concat(
      rows.map((r) => ({ at: r.at, status: r.status, latencyMs: r.latency_ms })),
    );

    // Incidents: two or more consecutive failed probes.
    let run: Row[] = [];
    const flush = (ended: Row | null) => {
      if (run.length >= 2) {
        incidents.push({
          service: s.id,
          name: s.name,
          active: ended === null,
          startedAt: run[0].at,
          endedAt: ended?.at ?? null,
          failedProbes: run.length,
          lastError: (parse(run.at(-1)!.meta).error as string | undefined) ?? null,
        });
      }
      run = [];
    };
    for (const r of rows) {
      if (r.status === "down") run.push(r);
      else if (run.length) flush(r);
    }
    if (run.length) flush(null);

    return {
      ...s,
      status: (latest?.status ?? null) as ProbeStatus | null,
      checkedAt: latest?.at ?? null,
      latencyMs: latest?.latency_ms ?? null,
      meta: parse(latest?.meta ?? null),
      uptimePercent: measured.length ? Math.round((up / measured.length) * 1000) / 10 : null,
      samples: measured.length,
      slots,
    };
  });

  const measuredServices = services.filter((s) => s.status && s.status !== "none");
  const coreDown = services.some((s) => s.group === "core" && s.status === "down");
  const anyBad = measuredServices.some((s) => s.status === "down" || s.status === "degraded");
  const overall: "operational" | "degraded" | "outage" | "unknown" =
    measuredServices.length === 0 ? "unknown" : coreDown ? "outage" : anyBad ? "degraded" : "operational";

  const counts = { ok: 0, degraded: 0, down: 0, none: 0, noData: 0 };
  for (const s of services) {
    if (!s.status) counts.noData++;
    else counts[s.status]++;
  }
  const all = services.flatMap((s) => s.slots).filter((x): x is NonNullable<Slot> => !!x && x.status !== "none");
  const uptimePercent = all.length ? Math.round((all.filter((x) => x.status !== "down").length / all.length) * 1000) / 10 : null;

  const head = (id: string) => (services.find((s) => s.id === id)?.meta.block as string | null | undefined) ?? null;
  const contractList = (n: NetworkName) => {
    const svc = services.find((s) => s.id === `contracts-${n}`);
    const checked = (svc?.meta.contracts as ContractCheck[] | undefined) ?? [];
    // Always list what the deployment record holds, even before the first probe.
    const rec = Object.entries(deployments()[n]?.contracts ?? {}) as [string, { address: Address }][];
    return rec.map(([name, c]) => {
      const hit = checked.find((x) => x.name === name && x.address.toLowerCase() === c.address.toLowerCase());
      return hit ?? { name, address: c.address, live: false, bytes: 0, latencyMs: null, error: "not checked yet" };
    });
  };
  const contracts = { mainnet: contractList("mainnet"), testnet: contractList("testnet") };
  const first = db.prepare("SELECT MIN(at) AS at FROM probes").get() as { at: string | null };

  return {
    overall,
    checkedAt: latestProbeAt(),
    windowStart: first?.at ?? null,
    probeIntervalSeconds: PROBE_INTERVAL_S,
    proberRunning: proberRunning(),
    summary: {
      counts,
      services: services.length,
      uptimePercent,
      heads: { mainnet: head("rpc-mainnet"), testnet: head("rpc-testnet") },
      contractsLive: {
        mainnet: { live: contracts.mainnet.filter((c) => c.live).length, total: contracts.mainnet.length },
        testnet: { live: contracts.testnet.filter((c) => c.live).length, total: contracts.testnet.length },
      },
    },
    services,
    contracts,
    incidents: incidents.sort((a, b) => b.startedAt.localeCompare(a.startedAt)),
  };
}

export type SystemStatus = ReturnType<typeof systemStatus>;
