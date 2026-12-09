import { isAddress } from "viem";
import { getSession } from "@/lib/server/auth";
import { listMonitors } from "@/lib/server/credits";
import { createMonitor } from "@/lib/server/monitors";
import { rateLimit } from "@/lib/server/rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export function GET(req: Request) {
  const s = getSession(req);
  if (!s) return Response.json({ error: "Sign in with your wallet first." }, { status: 401 });
  return Response.json(listMonitors(s.wallet));
}

/** Watches a mainnet address: checks it now, then once a day. */
export async function POST(req: Request) {
  const s = getSession(req);
  if (!s) return Response.json({ error: "Sign in with your wallet first." }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { address?: unknown } | null;
  const address = typeof body?.address === "string" ? body.address.trim() : "";
  if (!isAddress(address, { strict: false })) return Response.json({ error: "Give a Robinhood Chain mainnet address (0x + 40 hex)." }, { status: 400 });
  const limited = rateLimit(req, "monitor-create", 20, 10 * 60_000);
  if (limited) return limited;
  const r = await createMonitor(s.wallet, address);
  if (!r.ok) return Response.json({ error: r.error }, { status: r.status });
  return Response.json(r, { status: 201 });
}
