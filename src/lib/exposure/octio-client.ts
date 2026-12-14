// Octio key-exposure client (technical pilot, not a dependency). GET https://www.octio.xyz/v1/chain/key-exposure
//
// Rules this module enforces:
// - It only ever calls with `Authorization: Bearer <OCTIO_API_KEY>` (server-side). With no key it refuses to call:
//   without a key Octio falls back to x402 pay-per-call, which needs a wallet signature; this client never signs,
//   never sends PAYMENT-SIGNATURE or X-Octio-Topup-Max, and never sends the key anywhere but www.octio.xyz.
// - Every logical check has its own Idempotency-Key, reused across its retries, and a Max-Cost cap.
// - 402 (caps, price above Max-Cost): stop, not charged. 429: wait Retry-After, retry. 502/503: not charged, retry
//   with backoff. At most 3 retries.
// - A cache (injected) keeps answers for 24 h, so the same address is never paid for twice in a day.
// - Responses are data: strings are shortened, nothing in them is followed or executed.
import { randomUUID } from "node:crypto";
import type { ExposureChain, ExposureOpinion, ExposureProvider } from "./types";
import { validAddress } from "./types";

export const OCTIO_ORIGIN = "https://www.octio.xyz";
export const CACHE_TTL_MS = 24 * 3600_000;

export type CacheEntry = { opinion: ExposureOpinion; storedAt: number };
export interface OctioCache {
  get(key: string): Promise<CacheEntry | null> | CacheEntry | null;
  set(key: string, entry: CacheEntry): Promise<void> | void;
}

/** Optional spend guard: how many paid calls are still allowed today, and a hook to count one. */
export interface OctioBudget {
  remainingToday(): Promise<number> | number;
  record(charged: string): Promise<void> | void;
}

export class OctioError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly code: string | null,
    readonly charged = false,
  ) {
    super(message);
    this.name = "OctioError";
  }
}

export type OctioClientOptions = {
  apiKey: string | null | undefined;
  cache?: OctioCache;
  budget?: OctioBudget;
  /** Most a single call may charge, in CREDIT (Max-Cost header). The endpoint costs 0.003. */
  maxCost?: string;
  timeoutMs?: number;
  maxRetries?: number;
  /** Tests only: point at a local mock. Production always uses OCTIO_ORIGIN. */
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
};

const clip = (s: unknown, n = 400) => (typeof s === "string" ? s.slice(0, n) : "");
const isTrueFalseUnknown = (v: unknown): v is true | false | "unknown" => v === true || v === false || v === "unknown";

type RawData = {
  chain?: string;
  address?: string;
  address_type?: string;
  exposed?: unknown;
  confidence?: unknown;
  reasons?: { code?: string; detail?: string }[];
  balance?: { amount?: string; symbol?: string } | null;
  summary?: string;
  as_of?: string;
  partial?: boolean;
  stale?: boolean;
};

/** Turn an Octio response body into the normalised opinion. Accepts both `{data, meta}` and a bare data object. */
export function normaliseOctio(body: unknown, address: string, chain: ExposureChain, latencyMs: number): ExposureOpinion {
  const b = (body ?? {}) as { data?: RawData; meta?: { charged?: string } } & RawData;
  const d: RawData = b.data && typeof b.data === "object" ? b.data : b;
  if (!isTrueFalseUnknown(d.exposed)) throw new OctioError("Octio answered without an `exposed` field.", 200, "BAD_RESPONSE");
  const reasons = Array.isArray(d.reasons) ? d.reasons.slice(0, 12).map((r) => `${clip(r?.code, 60)}: ${clip(r?.detail)}`) : [];
  if (d.partial) reasons.push("partial: the transfer index could not be read for this answer (not charged)");
  if (d.stale) reasons.push("stale: an older cached answer was served because the source failed (not charged)");
  const bal = d.balance && typeof d.balance === "object" && d.balance.amount ? `${clip(d.balance.amount, 40)} ${clip(d.balance.symbol, 8)}` : undefined;
  return {
    address,
    chain,
    exposed: d.exposed,
    confidence: typeof d.confidence === "string" || typeof d.confidence === "number" ? d.confidence : "unknown",
    reasons,
    balance: bal,
    source: "octio",
    checkedAt: typeof d.as_of === "string" ? d.as_of : new Date().toISOString(),
    addressType: clip(d.address_type, 40) || undefined,
    summary: clip(d.summary) || undefined,
    charged: typeof b.meta?.charged === "string" ? clip(b.meta.charged, 20) : undefined,
    latencyMs,
  };
}

export class OctioClient implements ExposureProvider {
  readonly source = "octio" as const;
  private readonly o: Required<Pick<OctioClientOptions, "maxCost" | "timeoutMs" | "maxRetries" | "baseUrl">> & OctioClientOptions;

  constructor(opts: OctioClientOptions) {
    this.o = { maxCost: "0.003", timeoutMs: 20_000, maxRetries: 3, baseUrl: OCTIO_ORIGIN, ...opts };
  }

  get configured() {
    return !!this.o.apiKey?.trim();
  }

  supports(chain: ExposureChain) {
    return chain === "robinhood" || chain === "base" || chain === "bitcoin";
  }

  private sleep(ms: number) {
    return this.o.sleep ? this.o.sleep(ms) : new Promise<void>((r) => setTimeout(r, ms));
  }

  /** The cache key: chain + address (EVM lower-cased). */
  static cacheKey(address: string, chain: ExposureChain) {
    return `${chain}:${chain === "bitcoin" ? address : address.toLowerCase()}`;
  }

  async check(address: string, chain: ExposureChain): Promise<ExposureOpinion> {
    return this.checkExposure(address, chain);
  }

  async checkExposure(address: string, chain: ExposureChain): Promise<ExposureOpinion> {
    const key = this.o.apiKey?.trim();
    if (!key) throw new OctioError("OCTIO_API_KEY is not set; Octio is skipped (no call without a key).", null, "NO_KEY");
    if (!validAddress(address, chain)) throw new OctioError(`Not a ${chain} address: ${address.slice(0, 100)}`, null, "BAD_ADDRESS");

    const ck = OctioClient.cacheKey(address, chain);
    const hit = this.o.cache ? await this.o.cache.get(ck) : null;
    if (hit && Date.now() - hit.storedAt < CACHE_TTL_MS) return { ...hit.opinion, fromCache: true, charged: "0", latencyMs: 0 };

    if (this.o.budget && (await this.o.budget.remainingToday()) <= 0)
      throw new OctioError("Today's Octio call budget is used up; Latch's own check still runs.", null, "LOCAL_BUDGET");

    const url = new URL("/v1/chain/key-exposure", this.o.baseUrl);
    url.searchParams.set("address", address);
    url.searchParams.set("chain", chain);
    const idem = randomUUID();
    const doFetch = this.o.fetchImpl ?? fetch;

    let lastErr: OctioError | null = null;
    for (let attempt = 0; attempt <= this.o.maxRetries; attempt++) {
      const t0 = Date.now();
      let res: Response;
      try {
        res = await doFetch(url, {
          method: "GET",
          headers: { authorization: `Bearer ${key}`, "idempotency-key": idem, "max-cost": this.o.maxCost, accept: "application/json", "user-agent": "latch-exposure/1" },
          redirect: "error",
          signal: AbortSignal.timeout(this.o.timeoutMs),
        });
      } catch (e) {
        lastErr = new OctioError(`Octio did not answer: ${(e as Error).name === "TimeoutError" ? "timeout" : "network error"}`, null, "NETWORK");
        if (attempt < this.o.maxRetries) await this.sleep(1000 * 2 ** attempt);
        continue;
      }
      const latencyMs = Date.now() - t0;
      const body = await res.json().catch(() => null);
      if (res.ok) {
        const op = normaliseOctio(body, address, chain, latencyMs);
        if (this.o.budget) await this.o.budget.record(op.charged ?? "0.003");
        if (this.o.cache) await this.o.cache.set(ck, { opinion: op, storedAt: Date.now() });
        return op;
      }
      const err = (body as { error?: { code?: string; message?: string } } | null)?.error;
      const code = clip(err?.code, 60) || null;
      const msg = `Octio ${res.status}${code ? ` ${code}` : ""}${err?.message ? `: ${clip(err.message, 200)}` : ""}`;
      lastErr = new OctioError(msg, res.status, code);
      if (res.status === 429) {
        const wait = Math.min(60, Math.max(1, Number(res.headers.get("retry-after")) || 2 ** attempt));
        if (attempt < this.o.maxRetries) await this.sleep(wait * 1000);
        continue;
      }
      if (res.status === 502 || res.status === 503) {
        if (attempt < this.o.maxRetries) await this.sleep(1000 * 2 ** attempt);
        continue;
      }
      // 400, 401, 402 (caps or price above Max-Cost, not charged), 404, 409: retrying does not help.
      throw lastErr;
    }
    throw lastErr ?? new OctioError("Octio: retries exhausted", null, "RETRIES");
  }
}
