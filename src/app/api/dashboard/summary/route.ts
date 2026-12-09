import { getDb } from "@/lib/server/db";
import { ownerOf, workspaceCounts } from "@/lib/server/workspaces";

export const dynamic = "force-dynamic";

/** Public totals, plus this browser's workspaces by status when x-latch-owner is sent. */
export function GET(req: Request) {
  const db = getDb();
  const t = db
    .prepare("SELECT COUNT(*) AS inspections, COALESCE(SUM(ecdsa_paths), 0) AS ecdsaKeys, COUNT(DISTINCT network || address) AS addresses FROM inspections")
    .get() as { inspections: number; ecdsaKeys: number; addresses: number };
  const owner = ownerOf(req);
  const byStatus = owner ? workspaceCounts(owner) : null;
  return Response.json({
    inspections: Number(t.inspections),
    addressesInspected: Number(t.addresses),
    ecdsaKeysFound: Number(t.ecdsaKeys),
    workspaces: byStatus ? Object.values(byStatus).reduce((a, b) => a + b, 0) : null,
    workspacesByStatus: byStatus,
  });
}
