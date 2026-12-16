import { exposureScore } from "@/lib/server/api-v1/endpoints";
import { preflight, serve } from "@/lib/server/api-v1/serve";

export const dynamic = "force-dynamic";
export const maxDuration = 90;

export const OPTIONS = preflight;

export function GET(req: Request) {
  return serve(req, "exposure-score", exposureScore);
}
