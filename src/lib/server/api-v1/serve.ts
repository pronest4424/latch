import "server-only";
// Shared wrapper of every /api/v1 endpoint: rate limit, payment gate, the response envelope (snake_case, checked_at,
// block_number, chain_id, disclaimer), CORS for browser agents, and settlement only after a successful result.
import { getAddress, isAddress } from "viem";
import { CHAINS, type NetworkName } from "../../latch/chains";
import { rateLimit } from "../rate-limit";
import { ApiError, gate, settlementFailed, type Charge, type Endpoint } from "./payments";

export const DISCLAIMER = "Facts, not advice. A low score is not a safety guarantee.";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, payment-signature",
  "Access-Control-Expose-Headers": "PAYMENT-REQUIRED, PAYMENT-RESPONSE, X-Latch-Balance",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

export function preflight() {
  return new Response(null, { status: 204, headers: CORS });
}

const snake = (k: string) => k.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();

/** camelCase keys to snake_case, bigints to strings, addresses already EIP-55 from the inspector. */
export function toSnake(v: unknown): unknown {
  if (typeof v === "bigint") return v.toString();
  if (Array.isArray(v)) return v.map(toSnake);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [snake(k), toSnake(x)]));
  return v;
}

export type Result = { data: Record<string, unknown>; checkedAt: string; block: string | bigint | number; network: NetworkName };
export type Ctx = { req: Request; url: URL; network: NetworkName; charge: Charge };

export function networkParam(v: string | null | undefined): NetworkName {
  if (v == null || v === "" || v === "mainnet" || v === "4663") return "mainnet";
  if (v === "testnet" || v === "46630") return "testnet";
  throw new ApiError('network must be "mainnet" (4663) or "testnet" (46630).');
}

export function addressParam(v: unknown, name = "address") {
  const s = typeof v === "string" ? v.trim() : "";
  if (!isAddress(s, { strict: false })) throw new ApiError(`${name} must be an address (0x and 40 hex characters).`);
  return getAddress(s);
}

const json = (body: unknown, status: number, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { ...CORS, "Cache-Control": "no-store", ...headers } });

export async function serve(req: Request, endpoint: Endpoint, handler: (ctx: Ctx) => Promise<Result>): Promise<Response> {
  const limited = rateLimit(req, `api-v1:${endpoint}`, 60, 10 * 60_000);
  if (limited) return limited;
  const url = new URL(req.url);
  let network: NetworkName;
  try {
    network = networkParam(url.searchParams.get("network"));
  } catch (e) {
    return json({ error: (e as Error).message }, 400);
  }
  const g = await gate(req, endpoint);
  if (g instanceof Response) {
    const h = Object.fromEntries(g.headers.entries());
    return json(await g.json(), g.status, h);
  }
  let r: Result;
  try {
    r = await handler({ req, url, network, charge: g });
  } catch (e) {
    const status = e instanceof ApiError ? e.status : 502;
    const msg = status === 502 ? `Could not read the chain: ${(e as Error).message.split("\n")[0]}` : (e as Error).message;
    return json({ error: msg, disclaimer: DISCLAIMER }, status); // not charged
  }
  let extra: Record<string, string> = {};
  try {
    extra = await g.commit();
  } catch (e) {
    const failed = settlementFailed(endpoint, url.pathname, e);
    return json(await failed.json(), 402, Object.fromEntries(failed.headers.entries()));
  }
  const body = {
    ...(toSnake(r.data) as Record<string, unknown>),
    checked_at: r.checkedAt,
    block_number: String(r.block),
    chain_id: CHAINS[r.network].id,
    network: r.network,
    disclaimer: DISCLAIMER,
    payment: { mode: g.mode, ...(g.freeLeft != null ? { free_calls_left_today: g.freeLeft } : {}) },
  };
  return json(body, 200, extra);
}
