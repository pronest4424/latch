import { getSession } from "@/lib/server/auth";
import { revokeApiKey } from "@/lib/server/api-v1/payments";

export const dynamic = "force-dynamic";

/** Revoke a key: { id }. Its remaining prepaid balance stays recorded on the revoked key. */
export async function POST(req: Request) {
  const s = getSession(req);
  if (!s) return Response.json({ error: "Sign in with your wallet first." }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { id?: unknown };
  return revokeApiKey(s.wallet, String(body.id ?? "")) ? Response.json({ ok: true }) : Response.json({ error: "No such active key." }, { status: 404 });
}
