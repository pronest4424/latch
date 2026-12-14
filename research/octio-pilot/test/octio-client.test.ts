// Offline tests for the Octio client against a local mock server (no key, no network, nothing charged).
//   npx tsx research/octio-pilot/test/octio-client.test.ts
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { OctioClient, type CacheEntry } from "../../../src/lib/exposure/octio-client";

type Handler = (req: IncomingMessage, res: ServerResponse) => void;
let handler: Handler = () => {};
const seen: { auth?: string; idem?: string; maxCost?: string; url?: string; pay?: string }[] = [];
const server = createServer((req, res) => {
  seen.push({ auth: req.headers.authorization, idem: req.headers["idempotency-key"] as string, maxCost: req.headers["max-cost"] as string, url: req.url, pay: req.headers["payment-signature"] as string });
  handler(req, res);
});
const json = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(JSON.stringify(body));
};
const DATA = {
  chain: "robinhood", chain_id: 4663, address: "0x74B9c929081ed09b071d8183420A925fF63FD9Ee", address_type: "eoa", exposed: true, confidence: "certain",
  reasons: [{ code: "sent_transaction", detail: "This account has sent 16 transactions on Robinhood Chain." }],
  balance: { symbol: "ETH", decimals: 18, amount: "0.000299578698", amount_raw: "299578698000000" }, summary: "Exposed.", as_of: "2026-12-14T13:30:19.420Z", partial: false, stale: false,
};
const A = "0x74B9c929081ed09b071d8183420A925fF63FD9Ee";
let fails = 0;
const ok = (c: boolean, m: string) => { console.log(c ? "PASS" : "FAIL", m); if (!c) fails++; };

async function main() {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const mem = new Map<string, CacheEntry>();
  let calls = 0;
  const mk = (extra: Partial<ConstructorParameters<typeof OctioClient>[0]> = {}) =>
    new OctioClient({ apiKey: "oct_live_TEST", baseUrl, sleep: async () => {}, cache: { get: (k) => mem.get(k) ?? null, set: (k, e) => void mem.set(k, e) }, budget: { remainingToday: () => 10 - calls, record: () => void calls++ }, ...extra });

  handler = (_q, res) => json(res, 200, { data: DATA, meta: { charged: "0.003", call_id: "c1" } });
  let r = await mk().checkExposure(A, "robinhood");
  ok(r.exposed === true && r.confidence === "certain" && r.charged === "0.003" && r.balance === "0.000299578698 ETH" && r.reasons[0].startsWith("sent_transaction:"), "200 {data, meta} normalised");
  ok(seen.at(-1)!.auth === "Bearer oct_live_TEST" && !!seen.at(-1)!.idem && seen.at(-1)!.maxCost === "0.003" && !seen.at(-1)!.pay, "Bearer, Idempotency-Key, Max-Cost sent; no PAYMENT-SIGNATURE");
  ok(seen.at(-1)!.url === `/v1/chain/key-exposure?address=${A}&chain=robinhood`, "URL and query");

  const n = seen.length;
  r = await mk().checkExposure(A.toLowerCase(), "robinhood");
  ok(r.fromCache === true && seen.length === n, "second check within 24 h served from cache, no call");

  mem.clear();
  handler = (_q, res) => json(res, 200, DATA);
  r = await mk().checkExposure(A, "robinhood");
  ok(r.exposed === true && r.charged === undefined, "bare data object accepted");

  mem.clear();
  let k = 0;
  handler = (_q, res) => (k++ < 2 ? json(res, 502, { error: { code: "UPSTREAM_ERROR", message: "x" } }) : json(res, 200, { data: DATA, meta: { charged: "0.003" } }));
  const before = seen.length;
  r = await mk().checkExposure(A, "robinhood");
  const idems = seen.slice(before).map((s) => s.idem);
  ok(r.exposed === true && idems.length === 3 && new Set(idems).size === 1, "502 retried with the same Idempotency-Key, then succeeds");

  mem.clear();
  k = 0;
  handler = (_q, res) => (k++ === 0 ? json(res, 429, { error: { code: "RATE_LIMITED" } }, { "retry-after": "2" }) : json(res, 200, DATA));
  r = await mk().checkExposure(A, "robinhood");
  ok(r.exposed === true, "429 waits Retry-After and retries");

  mem.clear();
  k = 0;
  handler = (_q, res) => (k++, json(res, 402, { error: { code: "KEY_DAILY_CAP_REACHED", message: "cap" } }));
  const e402 = await mk().checkExposure(A, "robinhood").catch((e) => e);
  ok(e402.code === "KEY_DAILY_CAP_REACHED" && k === 1, "402 stops at once, no retry");

  handler = (_q, res) => json(res, 503, { error: { code: "ENDPOINT_PAUSED" } });
  const e503 = await mk().checkExposure(A, "base").catch((e) => e);
  ok(e503.status === 503, "503 gives up after max retries");

  const nk = seen.length;
  const eNoKey = await mk({ apiKey: "" }).checkExposure(A, "robinhood").catch((e) => e);
  ok(eNoKey.code === "NO_KEY" && seen.length === nk, "no key: refuses, makes no call (no x402 path)");
  const eBad = await mk().checkExposure("0x1234", "robinhood").catch((e) => e);
  ok(eBad.code === "BAD_ADDRESS" && seen.length === nk, "malformed address refused locally");
  calls = 10;
  mem.clear();
  const eBudget = await mk().checkExposure(A, "robinhood").catch((e) => e);
  ok(eBudget.code === "LOCAL_BUDGET" && seen.length === nk, "local daily budget stops calls");
  calls = 0;
  handler = (_q, res) => json(res, 200, { data: { ...DATA, exposed: "maybe" } });
  const eShape = await mk().checkExposure("bc1p5d7rjq7g6rdk2yhzks9smlaqtedr4dekq08ge8ztwac72sfr9rusxg3297", "bitcoin").catch((e) => e);
  ok(eShape.code === "BAD_RESPONSE", "response without a valid exposed value is rejected");
  server.close();
  console.log(fails ? `${fails} failed` : "all passed");
  process.exit(fails ? 1 : 0);
}
main();
