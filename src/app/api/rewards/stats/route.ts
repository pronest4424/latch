import { rewardsStats } from "@/lib/server/rewards";

export const dynamic = "force-dynamic";

/** Public numbers: revenue in, weeks published, amounts claimed. */
export async function GET() {
  try {
    return Response.json(await rewardsStats());
  } catch (e) {
    return Response.json({ error: `Could not read the chain: ${(e as Error).message.split("\n")[0]}` }, { status: 502 });
  }
}
