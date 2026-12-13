import { rateLimit } from "@/lib/server/rate-limit";
import { INBOX_LIMITS, receive } from "@/lib/server/watchtower-inbox";

export const dynamic = "force-dynamic";

/**
 * Test inbox receiver. Accepts a watchtower alert only when x-latch-signature checks out against a subscription
 * of the inbox owner that sends to this URL; anything else is refused and not stored.
 */
export async function POST(req: Request, ctx: RouteContext<"/api/watchtower/inbox/[id]">) {
  const limited = rateLimit(req, "watchtower-inbox-receive", 120, 60_000);
  if (limited) return limited;
  if (Number(req.headers.get("content-length") ?? 0) > INBOX_LIMITS.maxBody) return Response.json({ error: "Body too large." }, { status: 413 });
  const { id } = await ctx.params;
  const r = receive(id, req.headers, await req.text());
  return Response.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });
}
