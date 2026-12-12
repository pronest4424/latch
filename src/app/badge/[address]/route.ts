import { getAddress, isAddress } from "viem";
import { backendOrigin } from "@/lib/server/backend";
import { badgeForReport, messageBadge, storedReport } from "@/lib/server/badge";
import { runInspection } from "@/lib/server/inspections";
import { rateLimit } from "@/lib/server/rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

// GET /badge/0x….svg[?network=testnet]: an SVG badge from the latest authority report for the address. A report up to
// an hour old is reused; otherwise the address is inspected now (at most 20 fresh inspections per 10 minutes per IP).
const CACHED = "public, max-age=600, s-maxage=600, stale-while-revalidate=1800";

function svg(body: string, status = 200, cacheControl = "no-store") {
  return new Response(body, {
    status,
    headers: {
      "content-type": "image/svg+xml; charset=utf-8",
      "cache-control": cacheControl,
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'",
    },
  });
}

export async function GET(req: Request, ctx: RouteContext<"/badge/[address]">) {
  const { address: raw } = await ctx.params;
  const m = /^(0x[0-9a-fA-F]{40})(?:\.svg)?$/.exec(raw);
  if (!m || !isAddress(m[1], { strict: false })) return svg(messageBadge("not an address"), 404);
  const address = getAddress(m[1]);
  const network = new URL(req.url).searchParams.get("network") === "testnet" ? "testnet" : "mainnet";

  // Front-end-only deployment: reports and chain reads live on the backend, which serves the same route.
  const origin = backendOrigin();
  if (origin) {
    try {
      const res = await fetch(`${origin}/badge/${address}.svg?network=${network}`, { cache: "no-store", signal: AbortSignal.timeout(25_000) });
      const body = await res.text();
      if (!body.startsWith("<svg")) throw new Error(`backend answered ${res.status}`);
      return svg(body, res.status, res.headers.get("cache-control") ?? "no-store");
    } catch {
      return svg(messageBadge("unavailable, try later"));
    }
  }

  try {
    let report = storedReport(network, address);
    if (!report) {
      const limited = rateLimit(req, "badge-inspect", 20, 10 * 60_000);
      if (limited) return svg(messageBadge("busy, try again later"));
      report = await runInspection(network, address);
    }
    return svg(badgeForReport(report), 200, CACHED);
  } catch {
    return svg(messageBadge("could not read the chain"));
  }
}
