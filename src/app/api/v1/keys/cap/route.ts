import { parseUnits } from "viem";
import { getSession } from "@/lib/server/auth";
import { setDailyCap } from "@/lib/server/api-v1/payments";

export const dynamic = "force-dynamic";

/** Set a key's daily spending cap: { id, daily_cap_usdg }. */
export async function POST(req: Request) {
  const s = getSession(req);
  if (!s) return Response.json({ error: "Sign in with your wallet first." }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { id?: unknown; daily_cap_usdg?: unknown };
  let cap: bigint;
  try {
    cap = parseUnits(String(body.daily_cap_usdg ?? ""), 6);
  } catch {
    return Response.json({ error: "daily_cap_usdg must be a number like 2.5." }, { status: 400 });
  }
  if (cap < BigInt(0) || cap > parseUnits("1000", 6)) return Response.json({ error: "Pick a cap between 0 and 1000 USDG." }, { status: 400 });
  return setDailyCap(s.wallet, String(body.id ?? ""), cap) ? Response.json({ ok: true }) : Response.json({ error: "No such active key." }, { status: 404 });
}
