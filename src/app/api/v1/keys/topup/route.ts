import { formatUnits } from "viem";
import { getSession } from "@/lib/server/auth";
import { ApiError, topUp } from "@/lib/server/api-v1/payments";
import { rateLimit } from "@/lib/server/rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** Credit a key: { key_id, tx_hash } of a USDG transfer from the signed-in wallet to the revenue wallet. */
export async function POST(req: Request) {
  const limited = rateLimit(req, "api-topup", 20, 60 * 60_000);
  if (limited) return limited;
  const s = getSession(req);
  if (!s) return Response.json({ error: "Sign in with your wallet first." }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { key_id?: unknown; tx_hash?: unknown };
  try {
    const k = await topUp(s.wallet, String(body.key_id ?? ""), String(body.tx_hash ?? ""));
    return Response.json({ id: k.id, balance_usdg: formatUnits(BigInt(k.balance), 6) });
  } catch (e) {
    return Response.json({ error: (e as Error).message.split("\n")[0] }, { status: e instanceof ApiError ? e.status : 502 });
  }
}
