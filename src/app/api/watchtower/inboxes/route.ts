import { getSession } from "@/lib/server/auth";
import { rateLimit } from "@/lib/server/rate-limit";
import { INBOX_LIMITS, createInbox, inboxOrigin, listInboxes } from "@/lib/server/watchtower-inbox";

export const dynamic = "force-dynamic";

/** The signed-in wallet's test inboxes, each with its newest alerts. */
export function GET(req: Request) {
  const s = getSession(req);
  if (!s) return Response.json({ error: "Sign in with your wallet first." }, { status: 401 });
  return Response.json({ limits: INBOX_LIMITS, inboxes: listInboxes(s.wallet, inboxOrigin(req)) }, { headers: { "cache-control": "no-store" } });
}

/** Make a test inbox: a webhook URL on this site that shows the alerts sent to it. */
export function POST(req: Request) {
  const s = getSession(req);
  if (!s) return Response.json({ error: "Sign in with your wallet first." }, { status: 401 });
  const limited = rateLimit(req, "watchtower-inbox-create", 10, 10 * 60_000);
  if (limited) return limited;
  const r = createInbox(s.wallet, inboxOrigin(req));
  if (!r.ok) return Response.json({ error: r.error }, { status: r.status });
  return Response.json({ inbox: r.inbox }, { status: 201, headers: { "cache-control": "no-store" } });
}
