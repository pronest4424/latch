import { jobInput } from "@/lib/server/zk-proofs";

export const dynamic = "force-dynamic";

/** For the prover workflow: the public key, digest and ML-DSA-44 signature to prove. */
export async function GET(_req: Request, ctx: RouteContext<"/api/zk-proofs/[id]/input">) {
  const { id } = await ctx.params;
  if (!/^[A-Za-z0-9_-]{8,40}$/.test(id)) return Response.json({ error: "Bad job id." }, { status: 400 });
  const input = jobInput(id);
  return input ? Response.json(input) : Response.json({ error: "No pending job with that id." }, { status: 404 });
}
