import { issueNonce, requestHost } from "@/lib/server/auth";
import { rateLimit } from "@/lib/server/rate-limit";

export const dynamic = "force-dynamic";

/** Starts a wallet sign-in: a one-time nonce, also pinned in a short-lived signed cookie. */
export function GET(req: Request) {
  const limited = rateLimit(req, "siwe-nonce", 30, 10 * 60_000);
  if (limited) return limited;
  const { nonce, setCookie } = issueNonce(req);
  return Response.json({ nonce, domain: requestHost(req) }, { headers: { "set-cookie": setCookie, "cache-control": "no-store" } });
}
