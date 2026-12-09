import { rateLimit } from "@/lib/server/rate-limit";
import { NO_OWNER, ownerOf, reinspectWorkspace, wsErrorResponse } from "@/lib/server/workspaces";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request, ctx: RouteContext<"/api/workspaces/[id]/inspect">) {
  const owner = ownerOf(req);
  if (!owner) return NO_OWNER();
  const limited = rateLimit(req, "inspect", 30, 10 * 60_000);
  if (limited) return limited;
  const { id } = await ctx.params;
  try {
    return Response.json(await reinspectWorkspace(owner, id));
  } catch (e) {
    return wsErrorResponse(e);
  }
}
