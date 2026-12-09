import { getSession } from "@/lib/server/auth";
import { PAID_LIMITS, creditsConfig, makeQuote } from "@/lib/server/credits";
import { rateLimit } from "@/lib/server/rate-limit";

export const dynamic = "force-dynamic";

/** A 30-minute price quote that pins the wallet's token balance (for the holder discount). */
export async function POST(req: Request) {
  const cfg = creditsConfig();
  if (!cfg.enabled) return Response.json({ error: cfg.reason }, { status: 409 });
  const s = getSession(req);
  if (!s) return Response.json({ error: "Sign in with your wallet first." }, { status: 401 });
  const limited = rateLimit(req, "credit-quote", 30, 10 * 60_000);
  if (limited) return limited;
  const body = (await req.json().catch(() => null)) as { credits?: unknown } | null;
  const credits = Number(body?.credits);
  if (!Number.isInteger(credits) || credits < 1 || credits > PAID_LIMITS.creditsPerQuote)
    return Response.json({ error: `credits must be a whole number from 1 to ${PAID_LIMITS.creditsPerQuote}.` }, { status: 400 });
  try {
    const { quote, token } = await makeQuote(s.wallet, credits);
    return Response.json({ quote, token });
  } catch (e) {
    return Response.json({ error: `Could not read the token balance: ${(e as Error).message.split("\n")[0]}` }, { status: 502 });
  }
}
