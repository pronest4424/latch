import { submitProof, ZkProofError } from "@/lib/server/zk-proofs";
import { rateLimit } from "@/lib/server/rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** For the prover workflow: { proof, vkey, proveSeconds }. Accepted only if the account's verifier accepts the proof. */
export async function POST(req: Request, ctx: RouteContext<"/api/zk-proofs/[id]/result">) {
  const limited = rateLimit(req, "zk-proof-result", 30, 60 * 60_000);
  if (limited) return limited;
  const { id } = await ctx.params;
  if (!/^[A-Za-z0-9_-]{8,40}$/.test(id)) return Response.json({ error: "Bad job id." }, { status: 400 });
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  try {
    return Response.json(await submitProof(id, body));
  } catch (e) {
    const status = e instanceof ZkProofError ? e.status : 502;
    return Response.json({ error: (e as Error).message.split("\n")[0] }, { status });
  }
}
