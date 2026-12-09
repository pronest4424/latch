import { networkStatus } from "@/lib/server/network";

export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json(await networkStatus());
}
