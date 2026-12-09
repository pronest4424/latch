import { readiness } from "@/lib/readiness";

export async function GET(_req: Request, ctx: RouteContext<"/api/chains/[id]">) {
  const { id } = await ctx.params;
  const c = readiness().chains.find((x) => x.id === id);
  return c ? Response.json(c) : Response.json({ error: "No chain with that id." }, { status: 404 });
}
