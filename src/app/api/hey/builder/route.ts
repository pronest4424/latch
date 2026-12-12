import { isAddress } from "viem";
import { heyBuilderCard } from "@/lib/server/hey";
import { rateLimit } from "@/lib/server/rate-limit";

export const dynamic = "force-dynamic";

// GET /api/hey/builder?address=0x… → { card } from HEY Research Lab's Partner Card (Robinhood Chain mainnet only).
// card is null when HEY has no project for the contract or could not be reached.
export async function GET(req: Request) {
  const limited = rateLimit(req, "hey", 60, 60_000);
  if (limited) return limited;
  const address = new URL(req.url).searchParams.get("address")?.trim() ?? "";
  if (!isAddress(address)) return Response.json({ error: "address must be a 0x contract address" }, { status: 400 });
  const card = await heyBuilderCard(address);
  return Response.json({ card, source: "https://heyresearch.xyz" }, { headers: { "cache-control": "private, max-age=60" } });
}
