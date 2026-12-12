import { isAddress } from "viem";
import { rateLimit } from "@/lib/server/rate-limit";
import { tokenTier } from "@/lib/server/token-tier";

export const dynamic = "force-dynamic";
export const maxDuration = 15;

/** GET /api/token-tier?wallet=0x… → whether that wallet's credit quotes would carry the holder price. */
export async function GET(req: Request) {
  const limited = rateLimit(req, "token-tier", 30, 60_000);
  if (limited) return limited;
  const wallet = new URL(req.url).searchParams.get("wallet")?.trim() ?? "";
  if (!isAddress(wallet, { strict: false })) return Response.json({ error: "wallet must be an address (0x and 40 hex characters)." }, { status: 400 });
  try {
    return Response.json(await tokenTier(wallet), { headers: { "cache-control": "private, max-age=60" } });
  } catch (e) {
    return Response.json({ error: `Could not read the token balance: ${(e as Error).message.split("\n")[0]}` }, { status: 502 });
  }
}
