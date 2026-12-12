import { getSession } from "@/lib/server/auth";
import { rateLimit } from "@/lib/server/rate-limit";
import { deleteSubscription, setSubscriptionActive } from "@/lib/server/watchtower";

export const dynamic = "force-dynamic";

/** Pause or resume one of your subscriptions. Body: { active: boolean }. */
export async function PATCH(req: Request, ctx: RouteContext<"/api/watchtower/subscriptions/[id]">) {
  const s = getSession(req);
  if (!s) return Response.json({ error: "Sign in with your wallet first." }, { status: 401 });
  const limited = rateLimit(req, "watchtower-update", 60, 10 * 60_000);
  if (limited) return limited;
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => null)) as { active?: unknown } | null;
  if (typeof body?.active !== "boolean") return Response.json({ error: "Send { active: true } or { active: false }." }, { status: 400 });
  const sub = await setSubscriptionActive(s.wallet, id, body.active);
  if (!sub) return Response.json({ error: "No such subscription." }, { status: 404 });
  return Response.json({ subscription: sub });
}

/** Remove one of your subscriptions and its delivery history. */
export async function DELETE(req: Request, ctx: RouteContext<"/api/watchtower/subscriptions/[id]">) {
  const s = getSession(req);
  if (!s) return Response.json({ error: "Sign in with your wallet first." }, { status: 401 });
  const { id } = await ctx.params;
  if (!deleteSubscription(s.wallet, id)) return Response.json({ error: "No such subscription." }, { status: 404 });
  return Response.json({ ok: true });
}
