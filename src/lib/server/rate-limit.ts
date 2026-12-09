import "server-only";
// Fixed-window limiter per client IP, in memory (one instance on Railway).
const hits = new Map<string, { n: number; reset: number }>();

export function clientIp(req: Request) {
  return req.headers.get("x-forwarded-for")?.split(",")[0].trim() || req.headers.get("x-real-ip") || "local";
}

export function rateLimit(req: Request, bucket: string, max: number, windowMs: number): Response | null {
  const key = `${bucket}:${clientIp(req)}`;
  const now = Date.now();
  const h = hits.get(key);
  if (!h || h.reset < now) {
    hits.set(key, { n: 1, reset: now + windowMs });
    if (hits.size > 5000) for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
    return null;
  }
  h.n++;
  if (h.n > max) {
    const retry = Math.ceil((h.reset - now) / 1000);
    return Response.json({ error: `Too many requests. Try again in ${retry} s.` }, { status: 429, headers: { "retry-after": String(retry) } });
  }
  return null;
}
