import { isHex } from "viem";
import { getSession } from "@/lib/server/auth";
import { creditsConfig, openQuote, verifyPayment } from "@/lib/server/credits";
import { rateLimit } from "@/lib/server/rate-limit";

export const dynamic = "force-dynamic";

/** Checks the ERC-20 transfer for a quote and credits it once. Poll while it returns 202 (waiting for confirmations). */
export async function POST(req: Request) {
  const cfg = creditsConfig();
  if (!cfg.enabled) return Response.json({ error: cfg.reason }, { status: 409 });
  const s = getSession(req);
  if (!s) return Response.json({ error: "Sign in with your wallet first." }, { status: 401 });
  const limited = rateLimit(req, "credit-payment", 120, 10 * 60_000);
  if (limited) return limited;
  const body = (await req.json().catch(() => null)) as { txHash?: unknown; quote?: unknown } | null;
  if (typeof body?.txHash !== "string" || !isHex(body.txHash) || body.txHash.length !== 66)
    return Response.json({ error: "txHash must be a 32-byte transaction hash." }, { status: 400 });
  const quote = typeof body.quote === "string" ? openQuote(body.quote) : null;
  if (!quote) return Response.json({ error: "Send the quote token you paid for." }, { status: 400 });
  try {
    const r = await verifyPayment(s.wallet, body.txHash, quote);
    const status = r.status === "pending" ? 202 : r.status === "rejected" ? 422 : 200;
    return Response.json(r, { status });
  } catch (e) {
    return Response.json({ error: `Could not read the chain: ${(e as Error).message.split("\n")[0]}` }, { status: 502 });
  }
}
