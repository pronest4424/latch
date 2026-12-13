import { isAddress } from "viem";
import { recentInspections, runInspection } from "@/lib/server/inspections";
import { rateLimit } from "@/lib/server/rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export function GET() {
  return Response.json(recentInspections(20));
}

export async function POST(req: Request) {
  const limited = rateLimit(req, "inspect", 30, 10 * 60_000);
  if (limited) return limited;
  const body = (await req.json().catch(() => ({}))) as { address?: string; network?: string; fresh?: boolean };
  const address = (body.address ?? "").trim();
  if (!isAddress(address)) return Response.json({ error: "Give a contract or wallet address (0x followed by 40 hex characters)." }, { status: 400 });
  try {
    return Response.json(await runInspection(body.network === "testnet" ? "testnet" : "mainnet", address, { fresh: body.fresh === true }));
  } catch (e) {
    return Response.json({ error: `Could not read the chain: ${(e as Error).message.split("\n")[0]}` }, { status: 502 });
  }
}
