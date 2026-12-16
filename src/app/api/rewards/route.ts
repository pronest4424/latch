import { claimsFor } from "@/lib/server/rewards";
import { rateLimit } from "@/lib/server/rate-limit";

export const dynamic = "force-dynamic";

/** GET ?account=0x… → the weeks with an amount for that address, their proofs and whether each can be claimed. */
export async function GET(req: Request) {
  const limited = rateLimit(req, "rewards", 60, 10 * 60_000);
  if (limited) return limited;
  const account = new URL(req.url).searchParams.get("account") ?? "";
  try {
    return Response.json(await claimsFor(account));
  } catch (e) {
    return Response.json({ error: (e as Error).message.split("\n")[0] }, { status: 400 });
  }
}
