import { clearSession } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

export function POST(req: Request) {
  return Response.json({ ok: true }, { headers: { "set-cookie": clearSession(req) } });
}
