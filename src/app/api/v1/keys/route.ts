import { formatUnits } from "viem";
import { getSession } from "@/lib/server/auth";
import { ApiError, createApiKey, listApiKeys, type ApiKeyRow } from "@/lib/server/api-v1/payments";
import { rateLimit } from "@/lib/server/rate-limit";

export const dynamic = "force-dynamic";

const pub = (k: ApiKeyRow) => ({
  id: k.id,
  prefix: k.prefix,
  label: k.label,
  balance_usdg: formatUnits(BigInt(k.balance), 6),
  daily_cap_usdg: formatUnits(BigInt(k.daily_cap), 6),
  spent_today_usdg: formatUnits(k.spent_day === new Date().toISOString().slice(0, 10) ? BigInt(k.spent_today) : BigInt(0), 6),
  created_at: k.created_at,
  revoked_at: k.revoked_at,
});

/** The signed-in wallet's API keys (never the secrets). */
export function GET(req: Request) {
  const s = getSession(req);
  if (!s) return Response.json({ error: "Sign in with your wallet first." }, { status: 401 });
  return Response.json({ wallet: s.wallet, keys: listApiKeys(s.wallet).map(pub) });
}

/** Create a key: { label }. The key is shown once. */
export async function POST(req: Request) {
  const limited = rateLimit(req, "api-keys", 10, 60 * 60_000);
  if (limited) return limited;
  const s = getSession(req);
  if (!s) return Response.json({ error: "Sign in with your wallet first." }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { label?: unknown };
  try {
    const { key, row } = createApiKey(s.wallet, typeof body.label === "string" ? body.label : "");
    return Response.json({ key, key_note: "Shown once. Store it server-side; send it as Authorization: Bearer <key>.", ...pub(row) }, { status: 201 });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: e instanceof ApiError ? e.status : 500 });
  }
}
