// Read-only tour of the Latch API v1 in production: every line printed is a live response from the site.
// Sends nothing, pays nothing and needs no key (while prices are unset every call is free).
//
//   npx tsx scripts/demo/api-v1.ts [--site https://www.latchlabs.tech]
const args = process.argv.slice(2);
const site = (args.includes("--site") ? args[args.indexOf("--site") + 1] : undefined) ?? "https://www.latchlabs.tech";
const USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";
const CONTROLLER = "0x45807aCc0965B18e59EB3B25876eAEE6bF6d5833"; // LatchController from the mainnet e2e (contracts/deployments/e2e-4663.json)

const C = { dim: "\x1b[2m", b: "\x1b[1m", g: "\x1b[32m", r: "\x1b[31m", y: "\x1b[33m", c: "\x1b[36m", x: "\x1b[0m" };
const short = (h: string, n = 4) => `${h.slice(0, 2 + n)}…${h.slice(-n)}`;
const row = (k: string, v: string, note = "") => console.log(`  ${C.dim}${k.padEnd(12)}${C.x} ${v}${note ? `  ${C.dim}${note}${C.x}` : ""}`);
const n = (x: string | number) => Number(x).toLocaleString("en-US");

async function get(path: string) {
  const res = await fetch(`${site}/api/v1${path}`);
  return { status: res.status, body: (await res.json()) as Record<string, any> };
}
function call(i: number, path: string, status: number) {
  const ok = status < 400;
  console.log(`${C.y}${i}${C.x}  ${C.b}GET ${path.replace(/0x[0-9a-fA-F]{40}/g, (a) => short(a))}${C.x}  ${ok ? C.g : C.r}${status}${C.x}`);
}

async function main() {
  console.log(`${C.b}Latch API v1, live from ${site.replace("https://", "")} · Robinhood Chain mainnet (4663)${C.x}\n`);

  const idx = await get("");
  call(1, "/api/v1", idx.status);
  row("endpoints", idx.body.endpoints.map((e: { name: string }) => e.name).join(", "));
  row("payments", `x402 ${idx.body.payments.x402.asset_symbol} on ${idx.body.payments.x402.network} · or an API key`, idx.body.payments.charged);
  row("prices", idx.body.payments.enabled ? "set" : "not set yet: every call is free");

  const a = await get(`/authority?address=${USDG}`);
  call(2, `/authority?address=${USDG}`, a.status);
  row("contract", `${a.body.label} · ${a.body.upgradeable ? "upgradeable proxy" : "not upgradeable"}`);
  const holder = a.body.holders[0];
  row("can upgrade", `${short(a.body.who_can.upgrade[0])}  ${holder ? holder.label : ""}`);
  row("read at", `block ${n(a.body.block_number)}`, a.body.checked_at);

  const e = await get(`/exposure-score?address=${USDG}`);
  call(3, `/exposure-score?address=${USDG}`, e.status);
  row("score", `${e.body.score}  complete: ${e.body.complete ? C.g : C.y}${e.body.complete}${C.x}`);
  row("summary", e.body.summary);
  row("disclaimer", e.body.disclaimer);

  const b = await get(`/badge?address=${CONTROLLER}`);
  call(4, `/badge?address=${CONTROLLER}`, b.status);
  row("pq_ready", `${b.body.pq_ready ? C.g : C.r}${b.body.pq_ready}${C.x}`, "a Latch controller: ML-DSA-44, timelocked");
  row("ecdsa keys", String(b.body.ecdsa_keys_in_control));

  const bad = await get(`/exposure-score?address=0x1234`);
  call(5, "/exposure-score?address=0x1234", bad.status);
  row("error", bad.body.error ?? JSON.stringify(bad.body).slice(0, 80));
  row("charged", `${C.g}nothing${C.x}`, "only a successful answer is charged");

  console.log(`\n${C.b}=> facts with the block they were read at. Docs: ${site.replace("https://", "")}/docs/paid-api${C.x}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
