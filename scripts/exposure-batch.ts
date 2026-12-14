// Batch key-exposure check: Latch's own check and, when OCTIO_API_KEY is set, Octio's, for a CSV of addresses.
//
//   npx tsx --env-file=.env.local scripts/exposure-batch.ts --input research/octio-pilot/addresses.csv \
//       [--out research/octio-pilot/results] [--limit 450] [--latch-only]
//
// Input CSV: label,address,chain   (chain: robinhood | base | bitcoin)
// Output:    <out>/exposure-<YYYY-MM-DD>.json and .csv
//
// Spend guards: a local JSON cache (<out>/../.cache/octio-cache.json, git-ignored) so an address is never paid for
// twice within 24 h, a daily call budget (--limit, default 450, below the pilot key's ~500/day), one call at a time
// with a pause between calls, and Max-Cost on each call. The key is read from the environment and never printed.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { LatchNativeProvider } from "../src/lib/exposure/latch-native";
import { OctioClient, type CacheEntry } from "../src/lib/exposure/octio-client";
import { compareOpinions, EXPOSURE_CHAINS, type ExposureChain, type ExposureOpinion } from "../src/lib/exposure/types";

const arg = (n: string, d?: string) => (process.argv.includes(n) ? process.argv[process.argv.indexOf(n) + 1] : d);
const input = arg("--input");
if (!input) throw new Error("usage: exposure-batch.ts --input addresses.csv [--out dir] [--limit 450] [--latch-only]");
const out = resolve(arg("--out", "research/octio-pilot/results")!);
const limit = Number(arg("--limit", "450"));
const latchOnly = process.argv.includes("--latch-only");
const pauseMs = Number(arg("--pause-ms", "600"));
const today = new Date().toISOString().slice(0, 10);

// ---- local cache + usage ledger (JSON file)
const cacheFile = join(dirname(out), ".cache", "octio-cache.json");
type Store = { entries: Record<string, CacheEntry>; usage: Record<string, { calls: number; charged: string }> };
const store: Store = existsSync(cacheFile) ? JSON.parse(readFileSync(cacheFile, "utf8")) : { entries: {}, usage: {} };
const save = () => {
  mkdirSync(dirname(cacheFile), { recursive: true });
  writeFileSync(cacheFile, JSON.stringify(store, null, 1));
};

const octio = new OctioClient({
  apiKey: latchOnly ? null : process.env.OCTIO_API_KEY,
  maxCost: process.env.OCTIO_MAX_COST?.trim() || "0.003",
  cache: {
    get: (k) => store.entries[k] ?? null,
    set: (k, e) => {
      store.entries[k] = e;
      save();
    },
  },
  budget: {
    remainingToday: () => limit - (store.usage[today]?.calls ?? 0),
    record: (charged) => {
      const u = (store.usage[today] ??= { calls: 0, charged: "0" });
      u.calls++;
      u.charged = (Number(u.charged) + Number(charged || 0)).toFixed(6);
      save();
    },
  },
});
const latch = new LatchNativeProvider();

// ---- input
type Row = { label: string; address: string; chain: ExposureChain };
const rows: Row[] = readFileSync(input, "utf8")
  .split(/\r?\n/)
  .map((l) => l.trim())
  .filter((l) => l && !l.startsWith("#"))
  .map((l) => l.split(",").map((x) => x.trim()))
  .filter(([label, address, chain]) => label !== "label" && address && chain)
  .map(([label, address, chain]) => {
    if (!EXPOSURE_CHAINS.includes(chain as ExposureChain)) throw new Error(`Unknown chain "${chain}" for ${label}`);
    return { label, address, chain: chain as ExposureChain };
  });

type Result = {
  label: string;
  address: string;
  chain: ExposureChain;
  latch: ExposureOpinion | { error: string };
  octio: ExposureOpinion | { error: string; code?: string | null } | null;
  agreement: string | null;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);

async function main() {
  console.log(`${rows.length} addresses; Octio ${latchOnly ? "off (--latch-only)" : octio.configured ? "on" : "off (OCTIO_API_KEY not set)"}; budget today ${limit - (store.usage[today]?.calls ?? 0)} calls`);
  const results: Result[] = [];
  let octioStopped = false;
  for (const [i, r] of rows.entries()) {
    const l = await latch.check(r.address, r.chain).catch((e) => ({ error: msg(e) }));
    let o: Result["octio"] = null;
    if (octio.configured && !octioStopped) {
      o = await octio.checkExposure(r.address, r.chain).catch((e) => ({ error: msg(e), code: (e as { code?: string }).code ?? null }));
      if (o && "fromCache" in o && !o.fromCache) await sleep(pauseMs);
    }
    const agreement = "exposed" in l && o && "exposed" in o ? compareOpinions(l, o) : null;
    results.push({ ...r, latch: l, octio: o, agreement });
    const show = (x: Result["latch"] | Result["octio"]) => (!x ? "-" : "error" in x ? `error` : String(x.exposed));
    console.log(`${String(i + 1).padStart(3)}/${rows.length} ${r.chain.padEnd(9)} ${r.label.slice(0, 28).padEnd(28)} latch=${show(l).padEnd(7)} octio=${show(o).padEnd(7)} ${agreement ?? ""}`);
    if (o && "code" in o && (o.code === "LOCAL_BUDGET" || o.code === "DAILY_CAP_REACHED" || o.code === "KEY_DAILY_CAP_REACHED" || o.code === "INSUFFICIENT_BALANCE")) {
      octioStopped = true;
      console.log("stopping Octio calls for this run:", o.code);
    }
  }

  mkdirSync(out, { recursive: true });
  const base = join(out, `exposure-${today}`);
  const usage = store.usage[today] ?? { calls: 0, charged: "0" };
  writeFileSync(`${base}.json`, JSON.stringify({ ranAt: new Date().toISOString(), input, octioEnabled: octio.configured, usageToday: usage, results }, null, 2));
  const csvCell = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const header = ["label", "address", "chain", "latch_exposed", "latch_confidence", "latch_reasons", "octio_exposed", "octio_confidence", "octio_reasons", "octio_balance", "octio_address_type", "octio_latency_ms", "octio_from_cache", "octio_error", "agreement"];
  const lines = results.map((x) => {
    const l = x.latch as Partial<ExposureOpinion> & { error?: string };
    const o = (x.octio ?? {}) as Partial<ExposureOpinion> & { error?: string };
    return [x.label, x.address, x.chain, l.exposed ?? "", l.confidence ?? "", (l.reasons ?? [l.error ?? ""]).join(" | "), o.exposed ?? "", o.confidence ?? "", (o.reasons ?? []).join(" | "), o.balance ?? "", o.addressType ?? "", o.latencyMs ?? "", o.fromCache ?? "", o.error ?? "", x.agreement ?? ""]
      .map(csvCell)
      .join(",");
  });
  writeFileSync(`${base}.csv`, [header.join(","), ...lines].join("\n") + "\n");
  console.log(`wrote ${base}.json and .csv; Octio paid calls today ${usage.calls}, charged ${usage.charged} CREDIT`);
}

main().catch((e) => {
  console.error(msg(e));
  process.exit(1);
});
