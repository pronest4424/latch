import "server-only";
// Second opinions on key exposure for the authority inspector. EXPOSURE_PROVIDERS="latch" (default) changes nothing.
// With "latch,octio" and OCTIO_API_KEY set on the server, every EOA in a Robinhood Chain mainnet report also gets
// Octio's answer next to Latch's, with disagreements marked. Octio being down, out of credit, slow or unset never
// breaks an inspection: the report is complete without it and says why the second opinion is missing.
//
// Spend guards: a 24 h cache in SQLite (one paid call per address per day at most), a local daily call budget
// (OCTIO_DAILY_CALL_LIMIT, default 400, under the pilot key's own ~500 calls/day), at most OCTIO_MAX_PER_INSPECTION
// (default 8) new calls per inspection, and Max-Cost on every call.
import type { InspectResult } from "../inspect/inspect";
import { OctioClient, type CacheEntry, type OctioBudget, type OctioCache } from "../exposure/octio-client";
import { compareOpinions, parseProviders } from "../exposure/types";
import { getDb } from "./db";

const day = () => new Date().toISOString().slice(0, 10);
const num = (v: string | undefined, d: number) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : d);

export function providersEnabled() {
  return parseProviders(process.env.EXPOSURE_PROVIDERS);
}

const sqliteCache: OctioCache = {
  get(key) {
    const row = getDb().prepare("SELECT opinion, stored_at FROM exposure_cache WHERE cache_key = ?").get(`octio|${key}`) as { opinion: string; stored_at: number } | undefined;
    if (!row) return null;
    try {
      return { opinion: JSON.parse(row.opinion), storedAt: Number(row.stored_at) } as CacheEntry;
    } catch {
      return null;
    }
  },
  set(key, entry) {
    getDb()
      .prepare("INSERT INTO exposure_cache (cache_key, provider, opinion, stored_at) VALUES (?, 'octio', ?, ?) ON CONFLICT(cache_key) DO UPDATE SET opinion = excluded.opinion, stored_at = excluded.stored_at")
      .run(`octio|${key}`, JSON.stringify(entry.opinion), entry.storedAt);
  },
};

const sqliteBudget: OctioBudget = {
  remainingToday() {
    const row = getDb().prepare("SELECT calls FROM exposure_usage WHERE provider = 'octio' AND day = ?").get(day()) as { calls: number } | undefined;
    return num(process.env.OCTIO_DAILY_CALL_LIMIT, 400) - Number(row?.calls ?? 0);
  },
  record(charged) {
    const d = getDb();
    const row = d.prepare("SELECT charged FROM exposure_usage WHERE provider = 'octio' AND day = ?").get(day()) as { charged: string } | undefined;
    const total = (Number(row?.charged ?? 0) + Number(charged || 0)).toFixed(6);
    d.prepare(
      "INSERT INTO exposure_usage (provider, day, calls, charged) VALUES ('octio', ?, 1, ?) ON CONFLICT(provider, day) DO UPDATE SET calls = calls + 1, charged = excluded.charged",
    ).run(day(), total);
  },
};

/** Today's Octio usage, for the operator (never exposes the key). */
export function octioUsageToday() {
  const row = getDb().prepare("SELECT calls, charged FROM exposure_usage WHERE provider = 'octio' AND day = ?").get(day()) as { calls: number; charged: string } | undefined;
  return { day: day(), calls: Number(row?.calls ?? 0), charged: row?.charged ?? "0", limit: num(process.env.OCTIO_DAILY_CALL_LIMIT, 400) };
}

let client: OctioClient | null = null;
function octio() {
  client ??= new OctioClient({ apiKey: process.env.OCTIO_API_KEY, cache: sqliteCache, budget: sqliteBudget, maxCost: process.env.OCTIO_MAX_COST?.trim() || "0.003", timeoutMs: 12_000, maxRetries: 2 });
  return client;
}

/** Adds Octio's opinion to the report's EOA nodes when enabled. Mutates and returns the same result. */
export async function addSecondOpinions(r: InspectResult): Promise<InspectResult> {
  if (!providersEnabled().includes("octio") || r.network !== "mainnet") return r;
  const c = octio();
  const eoas = r.nodes.filter((n) => n.kind === "eoa");
  if (eoas.length === 0) return r;
  if (!c.configured) {
    for (const n of eoas) n.secondOpinion = { source: "octio", error: "Second opinion off: OCTIO_API_KEY is not set on the server." };
    return r;
  }
  const maxNew = num(process.env.OCTIO_MAX_PER_INSPECTION, 8);
  await Promise.all(
    eoas.map(async (n, i) => {
      if (i >= maxNew) {
        n.secondOpinion = { source: "octio", error: `Not checked: at most ${maxNew} addresses per report get a second opinion.` };
        return;
      }
      try {
        const op = await c.checkExposure(n.address, "robinhood");
        const latch = { exposed: n.exposure === "ecdsa-exposed" ? true : n.exposure === "ecdsa-hidden" ? false : ("unknown" as const) };
        n.secondOpinion = {
          source: "octio",
          exposed: op.exposed,
          confidence: op.confidence,
          reasons: op.reasons,
          summary: op.summary,
          balance: op.balance,
          checkedAt: op.checkedAt,
          agreement: compareOpinions(latch, op),
        };
      } catch (e) {
        n.secondOpinion = { source: "octio", error: `Second opinion unavailable: ${(e as Error).message.slice(0, 200)}` };
      }
    }),
  );
  return r;
}
