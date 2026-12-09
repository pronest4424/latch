import { isLive } from "@/lib/deployments";
import { buildPlan } from "@/lib/plan";
import { getWorkspace, latestInspection, NO_OWNER, ownerOf } from "@/lib/server/workspaces";

export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: RouteContext<"/api/workspaces/[id]/plan">) {
  const owner = ownerOf(req);
  if (!owner) return NO_OWNER();
  const { id } = await ctx.params;
  const ws = getWorkspace(owner, id);
  if (!ws) return Response.json({ error: "No workspace with that id in this browser." }, { status: 404 });
  const ins = latestInspection(ws);
  if (!ins) return Response.json({ error: "This workspace has no inspection yet. Re-inspect it first." }, { status: 409 });
  return Response.json(buildPlan(ins, { controller: ws.controller, status: ws.status, live: isLive(ws.network) }));
}
