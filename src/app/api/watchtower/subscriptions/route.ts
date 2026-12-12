import { getSession } from "@/lib/server/auth";
import { rateLimit } from "@/lib/server/rate-limit";
import { WATCHTOWER_LIMITS, createSubscription, listSubscriptions, recentEvents, telegramConfigured } from "@/lib/server/watchtower";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** The signed-in wallet's subscriptions and the newest events sent to them. */
export function GET(req: Request) {
  const s = getSession(req);
  if (!s) return Response.json({ error: "Sign in with your wallet first." }, { status: 401 });
  return Response.json(
    {
      wallet: s.wallet,
      telegram: telegramConfigured(),
      limits: WATCHTOWER_LIMITS,
      subscriptions: listSubscriptions(s.wallet),
      recent: recentEvents(s.wallet),
    },
    { headers: { "cache-control": "no-store" } },
  );
}

/**
 * Body: { network: "mainnet" | "testnet", address, webhookUrl?, telegramChatId?, events?: string[] }.
 * The answer carries the webhook signing secret once; it is never shown again.
 */
export async function POST(req: Request) {
  const s = getSession(req);
  if (!s) return Response.json({ error: "Sign in with your wallet first." }, { status: 401 });
  const limited = rateLimit(req, "watchtower-create", 20, 10 * 60_000);
  if (limited) return limited;
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return Response.json({ error: "Send a JSON body." }, { status: 400 });
  const r = await createSubscription(s.wallet, body);
  if (!r.ok) return Response.json({ error: r.error }, { status: r.status });
  return Response.json({ subscription: r.subscription, webhookSecret: r.webhookSecret }, { status: 201, headers: { "cache-control": "no-store" } });
}
