import { isAddress } from "viem";
import { checkExposure, EXPOSURE_NETWORKS, findNetwork } from "@/lib/server/exposure";
import { rateLimit } from "@/lib/server/rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** The networks the checker knows. */
export function GET() {
  return Response.json(EXPOSURE_NETWORKS.map(({ id, name, chainId, symbol, explorer, robinhood }) => ({ id, name, chainId, symbol, explorer, robinhood })));
}

export async function POST(req: Request) {
  const limited = rateLimit(req, "exposure", 40, 10 * 60_000);
  if (limited) return limited;
  const body = (await req.json().catch(() => null)) as { address?: unknown; network?: unknown } | null;
  const address = typeof body?.address === "string" ? body.address.trim() : "";
  if (!isAddress(address)) return Response.json({ error: "Give an address (0x followed by 40 hex characters)." }, { status: 400 });
  const net = findNetwork(body?.network ?? "mainnet");
  if (!net) return Response.json({ error: `network must be one of ${EXPOSURE_NETWORKS.map((n) => n.id).join(", ")}.` }, { status: 400 });
  try {
    return Response.json(await checkExposure(net, address));
  } catch (e) {
    return Response.json({ error: `Could not read ${net.name}: ${(e as Error).message.split("\n")[0]}` }, { status: 502 });
  }
}
