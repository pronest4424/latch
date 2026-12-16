import "server-only";
// Payments for the paid API (/api/v1). Three ways a call can be covered, checked in this order:
//   1. An API key (Authorization: Bearer lk_...): free calls per key per UTC day, then its prepaid USDG balance.
//   2. x402 v2, scheme "exact" on Robinhood Chain (eip155:4663): the client signs an EIP-3009
//      transferWithAuthorization for USDG to the revenue wallet (header PAYMENT-SIGNATURE). The server verifies it
//      before running the endpoint and settles it on-chain only after a successful response
//      (verify -> resource -> settle -> respond), so a failed call is never charged.
//   3. The free tier: API_FREE_CALLS calls per client IP per UTC day.
// Until REVENUE_WALLET, X402_SETTLER_KEY and the endpoint's PRICE_USDG_* are all set, every call is free (rate limited).
// Keys are stored as SHA-256 hashes; the settler key and session secret never leave the server.
import { createHash, randomBytes } from "node:crypto";
import {
  createPublicClient,
  createWalletClient,
  decodeEventLog,
  getAddress,
  http,
  isAddress,
  isHex,
  parseAbi,
  parseSignature,
  parseUnits,
  verifyTypedData,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { CHAINS, rpcUrl } from "../../latch/chains";
import { getDb } from "../db";
import { clientIp } from "../rate-limit";

export const CHAIN_ID = 4663;
export const NETWORK_CAIP2 = `eip155:${CHAIN_ID}`;
export const USDG = getAddress("0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168");
export const USDG_DECIMALS = 6;
/** EIP-712 domain of USDG on Robinhood Chain (matches its DOMAIN_SEPARATOR on-chain). */
export const USDG_DOMAIN = { name: "Global Dollar", version: "1", chainId: CHAIN_ID, verifyingContract: USDG } as const;
const MAX_TIMEOUT_S = 300;
const TOPUP_CONFIRMATIONS = 12;

export const ENDPOINTS = ["authority", "exposure-score", "migration-plan", "badge", "watch"] as const;
export type Endpoint = (typeof ENDPOINTS)[number];

const usdg = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function authorizationState(address authorizer, bytes32 nonce) view returns (bool)",
  "function transferWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, uint8 v, bytes32 r, bytes32 s)",
  "event Transfer(address indexed from, address indexed to, uint256 value)",
]);
const TRANSFER_TYPES = {
  TransferWithAuthorization: [
    { name: "from", type: "address" },
    { name: "to", type: "address" },
    { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" },
    { name: "validBefore", type: "uint256" },
    { name: "nonce", type: "bytes32" },
  ],
} as const;

const chain = () => createPublicClient({ chain: CHAINS.mainnet, transport: http(rpcUrl("mainnet"), { timeout: 20_000, retryCount: 2 }) });

// ------------------------------------------------------------------ config

function envKey(e: Endpoint) {
  return `PRICE_USDG_${e.toUpperCase().replace(/-/g, "_")}`;
}

/** Price of one call in USDG base units, or null when no price is set (the endpoint is then free). */
export function priceOf(e: Endpoint): bigint | null {
  const raw = process.env[envKey(e)]?.trim();
  if (!raw) return null;
  try {
    const v = parseUnits(raw, USDG_DECIMALS);
    return v > BigInt(0) ? v : null;
  } catch {
    return null;
  }
}

export function revenueWallet(): Address | null {
  const r = process.env.REVENUE_WALLET?.trim();
  return r && isAddress(r) ? getAddress(r) : null;
}

function settler() {
  const k = process.env.X402_SETTLER_KEY?.trim();
  if (!k || !isHex(k) || k.length !== 66) return null;
  return privateKeyToAccount(k as Hex);
}

export function freeCallsPerDay(): number {
  const n = Number(process.env.API_FREE_CALLS ?? 3);
  return Number.isInteger(n) && n >= 0 ? n : 3;
}

export type PaymentsStatus = { enabled: boolean; reason: string | null; payTo: Address | null; settler: Address | null };

/** Whether calls can be paid at all. The settler only pays gas; it must not be the revenue wallet. */
export function paymentsStatus(): PaymentsStatus {
  const payTo = revenueWallet();
  const s = settler();
  let reason: string | null = null;
  if (!payTo) reason = "No revenue wallet (REVENUE_WALLET) is configured.";
  else if (!s) reason = "No settlement wallet (X402_SETTLER_KEY) is configured.";
  else if (getAddress(s.address) === payTo) reason = "The settlement wallet must not be the revenue wallet.";
  return { enabled: !reason, reason, payTo, settler: s ? getAddress(s.address) : null };
}

/** The x402 PaymentRequirements for one endpoint, or null when it is free. */
export function requirementsFor(e: Endpoint) {
  const st = paymentsStatus();
  const amount = priceOf(e);
  if (!st.enabled || amount == null) return null;
  return {
    scheme: "exact",
    network: NETWORK_CAIP2,
    amount: amount.toString(),
    asset: USDG,
    payTo: st.payTo!,
    maxTimeoutSeconds: MAX_TIMEOUT_S,
    extra: { name: USDG_DOMAIN.name, version: USDG_DOMAIN.version, assetTransferMethod: "eip3009" },
  };
}

// ------------------------------------------------------------------ storage

function db() {
  const d = getDb();
  d.exec(`CREATE TABLE IF NOT EXISTS api_usage (
    identity TEXT NOT NULL, day TEXT NOT NULL, calls INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (identity, day));
  CREATE TABLE IF NOT EXISTS api_payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT, endpoint TEXT NOT NULL, method TEXT NOT NULL, payer TEXT NOT NULL,
    amount TEXT NOT NULL, tx TEXT, key_id TEXT, created_at TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS api_payments_at ON api_payments(created_at);
  CREATE TABLE IF NOT EXISTS api_keys (
    id TEXT PRIMARY KEY, wallet TEXT NOT NULL, key_hash TEXT NOT NULL UNIQUE, prefix TEXT NOT NULL, label TEXT NOT NULL DEFAULT '',
    balance TEXT NOT NULL DEFAULT '0', daily_cap TEXT NOT NULL, spent_day TEXT, spent_today TEXT NOT NULL DEFAULT '0',
    created_at TEXT NOT NULL, revoked_at TEXT);
  CREATE INDEX IF NOT EXISTS api_keys_wallet ON api_keys(wallet);
  CREATE TABLE IF NOT EXISTS api_topups (
    tx TEXT PRIMARY KEY, key_id TEXT NOT NULL, wallet TEXT NOT NULL, amount TEXT NOT NULL, created_at TEXT NOT NULL);`);
  return d;
}

const today = () => new Date().toISOString().slice(0, 10);

function usedToday(identity: string): number {
  const r = db().prepare("SELECT calls FROM api_usage WHERE identity = ? AND day = ?").get(identity, today()) as { calls: number } | undefined;
  return r?.calls ?? 0;
}

function countCall(identity: string) {
  db().prepare("INSERT INTO api_usage (identity, day, calls) VALUES (?, ?, 1) ON CONFLICT(identity, day) DO UPDATE SET calls = calls + 1").run(identity, today());
}

function recordPayment(p: { endpoint: Endpoint; method: "x402" | "key"; payer: string; amount: bigint; tx?: string | null; keyId?: string | null }) {
  db()
    .prepare("INSERT INTO api_payments (endpoint, method, payer, amount, tx, key_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(p.endpoint, p.method, p.payer, p.amount.toString(), p.tx ?? null, p.keyId ?? null, new Date().toISOString());
}

// ------------------------------------------------------------------ API keys (option B)

export type ApiKeyRow = { id: string; wallet: string; prefix: string; label: string; balance: string; daily_cap: string; spent_day: string | null; spent_today: string; created_at: string; revoked_at: string | null };

const hashKey = (k: string) => createHash("sha256").update(k).digest("hex");

export function defaultDailyCap(): bigint {
  try {
    return parseUnits(process.env.API_KEY_DAILY_CAP_USDG?.trim() || "5", USDG_DECIMALS);
  } catch {
    return parseUnits("5", USDG_DECIMALS);
  }
}

/** A new key for a signed-in wallet. The secret is returned once and only its hash is stored. */
export function createApiKey(wallet: Address, label: string): { key: string; row: ApiKeyRow } {
  const d = db();
  const n = (d.prepare("SELECT COUNT(*) AS n FROM api_keys WHERE wallet = ? AND revoked_at IS NULL").get(wallet) as { n: number }).n;
  if (n >= 5) throw new ApiError("At most 5 active keys per wallet. Revoke one first.", 403);
  const key = `lk_live_${randomBytes(24).toString("base64url")}`;
  const id = randomBytes(8).toString("base64url");
  d.prepare("INSERT INTO api_keys (id, wallet, key_hash, prefix, label, daily_cap, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
    id,
    wallet,
    hashKey(key),
    key.slice(0, 12),
    label.slice(0, 60),
    defaultDailyCap().toString(),
    new Date().toISOString(),
  );
  return { key, row: d.prepare("SELECT * FROM api_keys WHERE id = ?").get(id) as ApiKeyRow };
}

export function listApiKeys(wallet: Address): ApiKeyRow[] {
  return db().prepare("SELECT * FROM api_keys WHERE wallet = ? ORDER BY created_at DESC").all(wallet) as ApiKeyRow[];
}

export function revokeApiKey(wallet: Address, id: string): boolean {
  return db().prepare("UPDATE api_keys SET revoked_at = ? WHERE id = ? AND wallet = ? AND revoked_at IS NULL").run(new Date().toISOString(), id, wallet).changes > 0;
}

/** New secret for an existing key (same id, balance and cap), for a leaked key. The old secret stops working at once. */
export function rotateApiKey(wallet: Address, id: string): { key: string; row: ApiKeyRow } | null {
  const key = `lk_live_${randomBytes(24).toString("base64url")}`;
  const ok = db().prepare("UPDATE api_keys SET key_hash = ?, prefix = ? WHERE id = ? AND wallet = ? AND revoked_at IS NULL").run(hashKey(key), key.slice(0, 12), id, wallet).changes > 0;
  return ok ? { key, row: db().prepare("SELECT * FROM api_keys WHERE id = ?").get(id) as ApiKeyRow } : null;
}

export function setDailyCap(wallet: Address, id: string, cap: bigint): boolean {
  return db().prepare("UPDATE api_keys SET daily_cap = ? WHERE id = ? AND wallet = ? AND revoked_at IS NULL").run(cap.toString(), id, wallet).changes > 0;
}

function keyByHeader(req: Request): ApiKeyRow | null {
  const auth = req.headers.get("authorization") ?? "";
  const m = /^Bearer\s+(lk_live_[A-Za-z0-9_-]{20,64})$/.exec(auth.trim());
  if (!m) return null;
  return (db().prepare("SELECT * FROM api_keys WHERE key_hash = ? AND revoked_at IS NULL").get(hashKey(m[1])) as ApiKeyRow | undefined) ?? null;
}

/** Credits a key with a USDG transfer from its wallet to the revenue wallet, checked on-chain. Each tx counts once. */
export async function topUp(wallet: Address, keyId: string, txHash: string): Promise<ApiKeyRow> {
  const payTo = revenueWallet();
  if (!payTo) throw new ApiError("Top-ups are not open: no revenue wallet is configured.", 503);
  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) throw new ApiError("tx_hash must be a transaction hash.");
  const d = db();
  const key = d.prepare("SELECT * FROM api_keys WHERE id = ? AND wallet = ? AND revoked_at IS NULL").get(keyId, wallet) as ApiKeyRow | undefined;
  if (!key) throw new ApiError("No such key for this wallet.", 404);
  if (d.prepare("SELECT 1 FROM api_topups WHERE tx = ?").get(txHash.toLowerCase())) throw new ApiError("This transaction was already credited.", 409);
  const c = chain();
  const [receipt, head] = await Promise.all([c.getTransactionReceipt({ hash: txHash as Hex }), c.getBlockNumber()]);
  if (receipt.status !== "success") throw new ApiError("That transaction failed.");
  if (head - receipt.blockNumber < BigInt(TOPUP_CONFIRMATIONS)) throw new ApiError(`Wait for ${TOPUP_CONFIRMATIONS} confirmations, then try again.`, 425);
  let amount = BigInt(0);
  for (const log of receipt.logs) {
    if (getAddress(log.address) !== USDG) continue;
    try {
      const ev = decodeEventLog({ abi: usdg, data: log.data, topics: log.topics as [Hex, ...Hex[]], eventName: "Transfer" });
      if (getAddress(ev.args.from) === wallet && getAddress(ev.args.to) === payTo) amount += ev.args.value;
    } catch {}
  }
  if (amount === BigInt(0)) throw new ApiError("No USDG transfer from your signed-in wallet to the revenue wallet in that transaction.");
  d.exec("BEGIN");
  try {
    d.prepare("INSERT INTO api_topups (tx, key_id, wallet, amount, created_at) VALUES (?, ?, ?, ?, ?)").run(txHash.toLowerCase(), keyId, wallet, amount.toString(), new Date().toISOString());
    d.prepare("UPDATE api_keys SET balance = ? WHERE id = ?").run((BigInt(key.balance) + amount).toString(), keyId);
    d.exec("COMMIT");
  } catch (e) {
    d.exec("ROLLBACK");
    throw e;
  }
  return d.prepare("SELECT * FROM api_keys WHERE id = ?").get(keyId) as ApiKeyRow;
}

// ------------------------------------------------------------------ x402

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status = 400,
    readonly code?: string,
  ) {
    super(message);
  }
}

type Authorization = { from: Address; to: Address; value: string; validAfter: string; validBefore: string; nonce: Hex };
type PaymentPayload = { x402Version: number; accepted: Record<string, unknown>; payload: { signature: Hex; authorization: Authorization } };

const b64json = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64");

function parsePayment(header: string): PaymentPayload {
  let p: PaymentPayload;
  try {
    p = JSON.parse(Buffer.from(header, "base64").toString("utf8")) as PaymentPayload;
  } catch {
    throw new ApiError("PAYMENT-SIGNATURE is not base64 JSON.", 400, "invalid_payload");
  }
  if (p?.x402Version !== 2) throw new ApiError("Only x402Version 2 is supported.", 400, "invalid_x402_version");
  const a = p.payload?.authorization;
  if (!a || !isHex(p.payload.signature) || !isAddress(a.from) || !isAddress(a.to) || !isHex(a.nonce) || a.nonce.length !== 66)
    throw new ApiError("Malformed exact-scheme payload.", 400, "invalid_payload");
  for (const k of ["value", "validAfter", "validBefore"] as const) if (!/^\d{1,78}$/.test(String(a[k]))) throw new ApiError(`authorization.${k} must be an integer string.`, 400, "invalid_payload");
  return p;
}

/** Verifies an x402 payment for `e` without moving funds. Throws ApiError with an x402 error code on failure. */
async function verifyX402(e: Endpoint, header: string) {
  const req = requirementsFor(e);
  if (!req) throw new ApiError("This endpoint does not take payment right now.", 400, "invalid_payment_requirements");
  const p = parsePayment(header);
  const acc = p.accepted ?? {};
  if (acc.scheme !== "exact") throw new ApiError("Only the exact scheme is accepted.", 402, "unsupported_scheme");
  if (acc.network !== NETWORK_CAIP2) throw new ApiError(`Pay on ${NETWORK_CAIP2}.`, 402, "invalid_network");
  if (typeof acc.asset !== "string" || getAddress(acc.asset) !== USDG) throw new ApiError("Pay in USDG.", 402, "invalid_payment_requirements");
  const a = p.payload.authorization;
  if (getAddress(a.to) !== req.payTo) throw new ApiError("The payment goes to the wrong address.", 402, "invalid_exact_evm_payload_recipient_mismatch");
  if (BigInt(a.value) !== BigInt(req.amount)) throw new ApiError(`The amount must be exactly ${req.amount} (USDG base units).`, 402, "invalid_exact_evm_payload_authorization_value_mismatch");
  const now = BigInt(Math.floor(Date.now() / 1000));
  if (BigInt(a.validAfter) > now) throw new ApiError("The authorization is not valid yet.", 402, "invalid_exact_evm_payload_authorization_valid_after");
  if (BigInt(a.validBefore) <= now + BigInt(10)) throw new ApiError("The authorization has expired.", 402, "invalid_exact_evm_payload_authorization_valid_before");
  const message = { from: getAddress(a.from), to: getAddress(a.to), value: BigInt(a.value), validAfter: BigInt(a.validAfter), validBefore: BigInt(a.validBefore), nonce: a.nonce };
  const ok = await verifyTypedData({ address: message.from, domain: USDG_DOMAIN, types: TRANSFER_TYPES, primaryType: "TransferWithAuthorization", message, signature: p.payload.signature }).catch(() => false);
  if (!ok) throw new ApiError("The signature does not match the authorization.", 402, "invalid_exact_evm_payload_signature");
  const c = chain();
  const [balance, used] = await Promise.all([
    c.readContract({ address: USDG, abi: usdg, functionName: "balanceOf", args: [message.from] }),
    c.readContract({ address: USDG, abi: usdg, functionName: "authorizationState", args: [message.from, message.nonce] }),
  ]);
  if (used) throw new ApiError("This authorization was already used.", 402, "invalid_transaction_state");
  if (balance < message.value) throw new ApiError("The payer does not hold enough USDG.", 402, "insufficient_funds");
  const sig = parseSignature(p.payload.signature);
  const args = [message.from, message.to, message.value, message.validAfter, message.validBefore, message.nonce, Number(sig.v ?? BigInt(27 + (sig.yParity ?? 0))), sig.r, sig.s] as const;
  const s = settler()!;
  await c.simulateContract({ address: USDG, abi: usdg, functionName: "transferWithAuthorization", args, account: s.address }).catch((err) => {
    throw new ApiError(`The transfer would fail: ${(err as Error).message.split("\n")[0]}`, 402, "invalid_transaction_state");
  });
  return { payer: message.from, amount: message.value, args };
}

async function settleX402(args: readonly [Address, Address, bigint, bigint, bigint, Hex, number, Hex, Hex]): Promise<Hex> {
  const account = settler()!;
  const wallet = createWalletClient({ account, chain: CHAINS.mainnet, transport: http(rpcUrl("mainnet"), { timeout: 20_000 }) });
  const hash = await wallet.writeContract({ address: USDG, abi: usdg, functionName: "transferWithAuthorization", args });
  const receipt = await chain().waitForTransactionReceipt({ hash, timeout: 60_000 });
  if (receipt.status !== "success") throw new ApiError("The settlement transaction reverted.", 402, "unexpected_settle_error");
  return hash;
}

// ------------------------------------------------------------------ the gate

export type Charge = {
  /** How this call is covered, echoed in the response. */
  mode: "free" | "free-tier" | "key" | "x402";
  /** Wallet behind the call when known (API key owner or x402 payer). */
  wallet: Address | null;
  /** Called after the endpoint succeeded; returns extra response headers. Never called on failure. */
  commit: () => Promise<Record<string, string>>;
  freeLeft?: number;
};

export function paymentRequired(e: Endpoint, url: string, error: string, extraHeaders: Record<string, string> = {}): Response {
  const req = requirementsFor(e);
  const body = {
    x402Version: 2,
    error,
    resource: { url, description: `Latch API: ${e}`, mimeType: "application/json", serviceName: "Latch API" },
    accepts: req ? [req] : [],
  };
  return Response.json(
    { error, payment: { x402: body, api_key: "Or send Authorization: Bearer <key> with a prepaid balance (see /docs/paid-api)." } },
    { status: 402, headers: { "PAYMENT-REQUIRED": b64json(body), ...extraHeaders } },
  );
}

/** Decides how a call is covered before it runs. Returns a Response (402/4xx) to send instead, or a Charge. */
export async function gate(req: Request, e: Endpoint): Promise<Response | Charge> {
  const price = priceOf(e);
  const st = paymentsStatus();
  const url = new URL(req.url).pathname;
  const key = keyByHeader(req);
  const hasAuth = !!req.headers.get("authorization");
  if (hasAuth && !key) return Response.json({ error: "Unknown or revoked API key." }, { status: 401 });

  // Payments off or no price for this endpoint: free for everyone (the route's rate limit applies).
  if (!st.enabled || price == null) {
    return { mode: "free", wallet: key ? (getAddress(key.wallet) as Address) : null, commit: async () => ({}) };
  }

  const free = freeCallsPerDay();
  if (key) {
    const ident = `key:${key.id}`;
    if (usedToday(ident) < free) return { mode: "free-tier", wallet: getAddress(key.wallet), freeLeft: free - usedToday(ident) - 1, commit: async () => (countCall(ident), {}) };
    const spent = key.spent_day === today() ? BigInt(key.spent_today) : BigInt(0);
    if (spent + price > BigInt(key.daily_cap)) return paymentRequired(e, url, "This key reached its daily cap. Raise it, or pay this call with x402.");
    if (BigInt(key.balance) < price) return paymentRequired(e, url, "This key's prepaid balance is too low. Top it up, or pay this call with x402.");
    return {
      mode: "key",
      wallet: getAddress(key.wallet),
      commit: async () => {
        const d = db();
        const fresh = d.prepare("SELECT * FROM api_keys WHERE id = ?").get(key.id) as ApiKeyRow;
        const spentNow = fresh.spent_day === today() ? BigInt(fresh.spent_today) : BigInt(0);
        if (BigInt(fresh.balance) < price) throw new ApiError("Balance changed during the call.", 402);
        d.prepare("UPDATE api_keys SET balance = ?, spent_day = ?, spent_today = ? WHERE id = ?").run((BigInt(fresh.balance) - price).toString(), today(), (spentNow + price).toString(), key.id);
        recordPayment({ endpoint: e, method: "key", payer: fresh.wallet, amount: price, keyId: key.id });
        return { "X-Latch-Balance": (BigInt(fresh.balance) - price).toString() };
      },
    };
  }

  const header = req.headers.get("payment-signature");
  if (header) {
    let v: Awaited<ReturnType<typeof verifyX402>>;
    try {
      v = await verifyX402(e, header);
    } catch (err) {
      const ae = err instanceof ApiError ? err : new ApiError((err as Error).message, 402, "unexpected_verify_error");
      const settlement = { success: false, errorReason: ae.code ?? "invalid_payload", errorMessage: ae.message, transaction: "", network: NETWORK_CAIP2 };
      if (ae.status === 400) return Response.json({ error: ae.message, code: ae.code }, { status: 400, headers: { "PAYMENT-RESPONSE": b64json(settlement) } });
      return paymentRequired(e, url, ae.message, { "PAYMENT-RESPONSE": b64json(settlement) });
    }
    return {
      mode: "x402",
      wallet: v.payer,
      commit: async () => {
        const tx = await settleX402(v.args);
        recordPayment({ endpoint: e, method: "x402", payer: v.payer, amount: v.amount, tx });
        return { "PAYMENT-RESPONSE": b64json({ success: true, transaction: tx, network: NETWORK_CAIP2, payer: v.payer, amount: v.amount.toString() }) };
      },
    };
  }

  const ident = `ip:${createHash("sha256").update(clientIp(req)).digest("hex").slice(0, 32)}`;
  const used = usedToday(ident);
  if (used < free) return { mode: "free-tier", wallet: null, freeLeft: free - used - 1, commit: async () => (countCall(ident), {}) };
  return paymentRequired(e, url, `The free tier (${free} calls per day) is used up. Pay this call with x402 or use an API key.`);
}

/** Settlement failed after the endpoint ran: per x402, answer 402 with a failed PAYMENT-RESPONSE and no data. */
export function settlementFailed(e: Endpoint, url: string, err: unknown): Response {
  const ae = err instanceof ApiError ? err : new ApiError((err as Error).message.split("\n")[0], 402, "unexpected_settle_error");
  return paymentRequired(e, url, `Payment could not be settled: ${ae.message}`, {
    "PAYMENT-RESPONSE": b64json({ success: false, errorReason: ae.code ?? "unexpected_settle_error", errorMessage: ae.message, transaction: "", network: NETWORK_CAIP2 }),
  });
}

/** Public numbers for /rewards/stats: what the API earned, per ISO week. */
export function revenueByWeek(): { week: string; calls: number; amount: string }[] {
  const rows = db().prepare("SELECT amount, created_at FROM api_payments").all() as { amount: string; created_at: string }[];
  const by = new Map<string, { calls: number; amount: bigint }>();
  for (const r of rows) {
    const d = new Date(r.created_at);
    const monday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7)));
    const k = monday.toISOString().slice(0, 10);
    const x = by.get(k) ?? { calls: 0, amount: BigInt(0) };
    x.calls++;
    x.amount += BigInt(r.amount);
    by.set(k, x);
  }
  return [...by.entries()].sort().map(([week, x]) => ({ week, calls: x.calls, amount: x.amount.toString() }));
}
