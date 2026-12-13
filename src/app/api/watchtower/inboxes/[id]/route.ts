import { getSession } from "@/lib/server/auth";
import { deleteInbox } from "@/lib/server/watchtower-inbox";

export const dynamic = "force-dynamic";

/** Remove one of your test inboxes and the alerts it kept. Subscriptions that send to it then fail to deliver. */
export async function DELETE(req: Request, ctx: RouteContext<"/api/watchtower/inboxes/[id]">) {
  const s = getSession(req);
  if (!s) return Response.json({ error: "Sign in with your wallet first." }, { status: 401 });
  const { id } = await ctx.params;
  if (!deleteInbox(s.wallet, id)) return Response.json({ error: "No such inbox." }, { status: 404 });
  return Response.json({ ok: true });
}
