import { getJob } from "@/lib/server/zk-proofs";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: RouteContext<"/api/zk-proofs/[id]">) {
  const { id } = await ctx.params;
  if (!/^[A-Za-z0-9_-]{8,40}$/.test(id)) return Response.json({ error: "Bad job id." }, { status: 400 });
  const job = await getJob(id);
  return job ? Response.json(job) : Response.json({ error: "No such job." }, { status: 404 });
}
