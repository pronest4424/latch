import { getInspection } from "@/lib/server/inspections";

export async function GET(_req: Request, ctx: RouteContext<"/api/inspections/[id]">) {
  const { id } = await ctx.params;
  const r = getInspection(id);
  return r ? Response.json(r) : Response.json({ error: "No inspection with that id." }, { status: 404 });
}
