import { deleteWorkspace, getWorkspace, latestInspection, NO_OWNER, ownerOf, updateWorkspace, wsErrorResponse } from "@/lib/server/workspaces";

export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: RouteContext<"/api/workspaces/[id]">) {
  const owner = ownerOf(req);
  if (!owner) return NO_OWNER();
  const { id } = await ctx.params;
  const ws = getWorkspace(owner, id);
  if (!ws) return Response.json({ error: "No workspace with that id in this browser." }, { status: 404 });
  return Response.json({ workspace: ws, inspection: latestInspection(ws) });
}

export async function PATCH(req: Request, ctx: RouteContext<"/api/workspaces/[id]">) {
  const owner = ownerOf(req);
  if (!owner) return NO_OWNER();
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return Response.json({ error: "Send JSON with any of name, notes, status, controller." }, { status: 400 });
  try {
    return Response.json(updateWorkspace(owner, id, body));
  } catch (e) {
    return wsErrorResponse(e);
  }
}

export async function DELETE(req: Request, ctx: RouteContext<"/api/workspaces/[id]">) {
  const owner = ownerOf(req);
  if (!owner) return NO_OWNER();
  const { id } = await ctx.params;
  try {
    deleteWorkspace(owner, id);
    return Response.json({ deleted: id });
  } catch (e) {
    return wsErrorResponse(e);
  }
}
