import { isHex } from "viem";
import { verifySignIn } from "@/lib/server/auth";
import { rateLimit } from "@/lib/server/rate-limit";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const limited = rateLimit(req, "siwe-verify", 20, 10 * 60_000);
  if (limited) return limited;
  const body = (await req.json().catch(() => null)) as { message?: unknown; signature?: unknown } | null;
  if (typeof body?.message !== "string" || body.message.length > 4000 || typeof body.signature !== "string" || !isHex(body.signature))
    return Response.json({ error: "Send {message, signature} from your wallet." }, { status: 400 });
  const r = await verifySignIn(req, body.message, body.signature);
  if (!r.ok) return Response.json({ error: r.error }, { status: 401 });
  const headers = new Headers();
  for (const c of r.setCookie) headers.append("set-cookie", c);
  return Response.json({ wallet: r.wallet }, { headers });
}
