import { rateLimit } from "@/lib/server/rate-limit";
import { createWorkspace, listWorkspaces, NO_OWNER, ownerOf, wsErrorResponse } from "@/lib/server/workspaces";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export function GET(req: Request) {
  const owner = ownerOf(req);
  if (!owner) return NO_OWNER();
  return Response.json(listWorkspaces(owner));
}

export async function POST(req: Request) {
  const owner = ownerOf(req);
  if (!owner) return NO_OWNER();
  const limited = rateLimit(req, "workspace-create", 20, 10 * 60_000);
  if (limited) return limited;
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return Response.json({ error: "Send JSON: {name, network, address}." }, { status: 400 });
  try {
    return Response.json(await createWorkspace(owner, body), { status: 201 });
  } catch (e) {
    return wsErrorResponse(e);
  }
}
