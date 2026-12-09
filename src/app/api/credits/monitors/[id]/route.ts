import { getSession } from "@/lib/server/auth";
import { getMonitor, publicMonitor } from "@/lib/server/credits";
import { checkMonitor, deleteMonitor } from "@/lib/server/monitors";
import { rateLimit } from "@/lib/server/rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Check one of your monitors now. */
export async function POST(req: Request, ctx: RouteContext<"/api/credits/monitors/[id]">) {
  const s = getSession(req);
  if (!s) return Response.json({ error: "Sign in with your wallet first." }, { status: 401 });
  const { id } = await ctx.params;
  const m = getMonitor(id);
  if (!m || m.wallet !== s.wallet) return Response.json({ error: "No such monitor." }, { status: 404 });
  const limited = rateLimit(req, "monitor-check", 20, 10 * 60_000);
  if (limited) return limited;
  const check = await checkMonitor(m);
  return Response.json({ monitor: publicMonitor(getMonitor(id)!), check }, { status: check.ok ? 200 : check.error === "No credits left." ? 402 : 502 });
}

export async function DELETE(req: Request, ctx: RouteContext<"/api/credits/monitors/[id]">) {
  const s = getSession(req);
  if (!s) return Response.json({ error: "Sign in with your wallet first." }, { status: 401 });
  const { id } = await ctx.params;
  if (!deleteMonitor(s.wallet, id)) return Response.json({ error: "No such monitor." }, { status: 404 });
  return Response.json({ ok: true });
}
