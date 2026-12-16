import { getSession } from "@/lib/server/auth";
import { rotateApiKey } from "@/lib/server/api-v1/payments";

export const dynamic = "force-dynamic";

/** New secret for a key: { id }. Same id, balance and cap; the old secret stops working. Shown once. */
export async function POST(req: Request) {
  const s = getSession(req);
  if (!s) return Response.json({ error: "Sign in with your wallet first." }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { id?: unknown };
  const r = rotateApiKey(s.wallet, String(body.id ?? ""));
  return r ? Response.json({ id: r.row.id, key: r.key, prefix: r.row.prefix, key_note: "Shown once." }) : Response.json({ error: "No such active key." }, { status: 404 });
}
