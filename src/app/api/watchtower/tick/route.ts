import { createHash, timingSafeEqual } from "node:crypto";
import { rateLimit } from "@/lib/server/rate-limit";
import { watchtowerTick } from "@/lib/server/watchtower";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// One indexer and delivery pass, for an outside cron. The backend also runs it every 30 s on its own (unless
// LATCH_JOBS=off). Off unless WATCHTOWER_TICK_SECRET is set; the caller sends it in x-latch-tick-secret or as
// "Authorization: Bearer <secret>".
const sha = (s: string) => createHash("sha256").update(s).digest();

export async function POST(req: Request) {
  const limited = rateLimit(req, "watchtower-tick", 30, 60_000);
  if (limited) return limited;
  const expected = process.env.WATCHTOWER_TICK_SECRET?.trim() ?? "";
  if (expected.length < 16) return Response.json({ error: "The tick endpoint is off on this server." }, { status: 404 });
  const auth = req.headers.get("authorization") ?? "";
  const got = req.headers.get("x-latch-tick-secret") ?? (auth.startsWith("Bearer ") ? auth.slice(7) : "");
  // Hashing first makes both sides the same length, so the comparison is constant-time.
  if (!timingSafeEqual(sha(got.trim()), sha(expected))) return Response.json({ error: "Missing or wrong tick secret." }, { status: 403 });
  return Response.json(await watchtowerTick(), { headers: { "cache-control": "no-store" } });
}
