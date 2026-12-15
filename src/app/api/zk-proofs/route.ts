import { createJob, proverConfigured, ZkProofError } from "@/lib/server/zk-proofs";
import { rateLimit } from "@/lib/server/rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Whether this server can start proofs (the console greys the button out when it cannot). */
export function GET() {
  return Response.json({ enabled: proverConfigured(), provingMinutes: 40 });
}

/** Request a proof: { network, account, calls: [{target, value, data}], deadline, signature }. */
export async function POST(req: Request) {
  const limited = rateLimit(req, "zk-proof", 5, 60 * 60_000);
  if (limited) return limited;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  try {
    return Response.json(await createJob(body), { status: 201 });
  } catch (e) {
    const status = e instanceof ZkProofError ? e.status : 502;
    return Response.json({ error: (e as Error).message.split("\n")[0] }, { status });
  }
}
