import { getDb } from "@/lib/server/db";

export const dynamic = "force-dynamic";

// Only public event kinds. Workspace events never carry a name, address or id.
const PUBLIC_KINDS = ["inspection", "workspace", "deployment"];

export function GET(req: Request) {
  const n = Math.min(50, Math.max(1, Number(new URL(req.url).searchParams.get("limit")) || 20));
  const rows = getDb()
    .prepare(`SELECT id, kind, message, ref, created_at AS createdAt FROM activity WHERE kind IN (${PUBLIC_KINDS.map(() => "?").join(",")}) ORDER BY id DESC LIMIT ?`)
    .all(...PUBLIC_KINDS, n) as { id: number; kind: string; message: string; ref: string | null; createdAt: string }[];
  return Response.json(rows.map((r) => ({ ...r, id: Number(r.id), ref: r.kind === "inspection" ? r.ref : null })));
}
