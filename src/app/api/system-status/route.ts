// Public system status: the last 60 probes of every service, derived uptime and incidents.
// When the background prober has not run recently (development, a fresh boot), one probe runs on demand.
import { ensureFresh, systemStatus } from "@/lib/server/prober";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET(req: Request) {
  await ensureFresh(new URL(req.url).port || undefined);
  return Response.json(systemStatus(), { headers: { "cache-control": "no-store" } });
}
