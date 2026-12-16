import { OPENAPI } from "@/lib/server/api-v1/openapi";

export const dynamic = "force-static";

export function GET() {
  return Response.json(OPENAPI, { headers: { "Access-Control-Allow-Origin": "*" } });
}
