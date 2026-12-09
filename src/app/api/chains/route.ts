import { readiness } from "@/lib/readiness";

export function GET() {
  return Response.json(readiness());
}
