import "server-only";
// Workspaces: private to one browser. The browser sends its random workspaceToken in `x-latch-owner`; we store only
// sha256(token), and every query filters on it, so nobody can list or read another browser's rows.
import { createHash, randomBytes } from "node:crypto";
import { getAddress, isAddress } from "viem";
import type { NetworkName } from "../latch/chains";
import { MANUAL_STATUSES, statusAfterInspection, type Workspace, type WorkspaceStatus } from "../plan";
import { getDb, logActivity } from "./db";
import { getInspection, runInspection, type StoredInspection } from "./inspections";

export type { Workspace };


type Row = {
  id: string;
  name: string;
  network: NetworkName;
  address: string;
  status: WorkspaceStatus;
  inspection_id: string | null;
  controller: string | null;
  notes: string;
  created_at: string;
  updated_at: string;
};

const toWs = (r: Row): Workspace => ({
  id: r.id,
  name: r.name,
  network: r.network,
  address: r.address,
  status: r.status,
  inspectionId: r.inspection_id,
  controller: r.controller,
  notes: r.notes,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export class WsError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Reads and hashes the owner header. Returns null when missing or malformed. */
export function ownerOf(req: Request): string | null {
  const t = req.headers.get("x-latch-owner")?.trim() ?? "";
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(t)) return null;
  return createHash("sha256").update(t).digest("hex");
}

export function listWorkspaces(owner: string): Workspace[] {
  return (getDb().prepare("SELECT * FROM workspaces WHERE owner = ? ORDER BY updated_at DESC LIMIT 200").all(owner) as Row[]).map(toWs);
}

export function getWorkspace(owner: string, id: string): Workspace | null {
  const r = getDb().prepare("SELECT * FROM workspaces WHERE owner = ? AND id = ?").get(owner, id) as Row | undefined;
  return r ? toWs(r) : null;
}

export function workspaceCounts(owner: string): Record<WorkspaceStatus, number> {
  const out: Record<WorkspaceStatus, number> = {
    inspected: 0,
    planning: 0,
    "ready-to-migrate": 0,
    "migration-pending": 0,
    enforced: 0,
    "needs-recheck": 0,
  };
  const rows = getDb().prepare("SELECT status, COUNT(*) AS n FROM workspaces WHERE owner = ? GROUP BY status").all(owner) as { status: WorkspaceStatus; n: number }[];
  for (const r of rows) if (r.status in out) out[r.status] = Number(r.n);
  return out;
}

export function parseNetwork(v: unknown): NetworkName | null {
  return v === "mainnet" || v === "testnet" ? v : null;
}

export async function createWorkspace(owner: string, input: { name?: unknown; network?: unknown; address?: unknown }) {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  const network = parseNetwork(input.network);
  const address = typeof input.address === "string" ? input.address.trim() : "";
  if (!name || name.length > 80) throw new WsError(400, "Give the workspace a name (1 to 80 characters).");
  if (!network) throw new WsError(400, "network must be mainnet or testnet.");
  if (!isAddress(address)) throw new WsError(400, "Give a contract or wallet address (0x followed by 40 hex characters).");
  const db = getDb();
  const n = (db.prepare("SELECT COUNT(*) AS n FROM workspaces WHERE owner = ?").get(owner) as { n: number }).n;
  if (Number(n) >= 200) throw new WsError(400, "This browser already has 200 workspaces. Delete some first.");
  let ins: StoredInspection;
  try {
    ins = await runInspection(network, address);
  } catch (e) {
    throw new WsError(502, `Could not read the chain: ${(e as Error).message.split("\n")[0]}`);
  }
  const id = randomBytes(8).toString("base64url");
  const now = new Date().toISOString();
  const status = statusAfterInspection(null, ins);
  db.prepare(
    "INSERT INTO workspaces (id, owner, name, network, address, status, inspection_id, controller, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, '', ?, ?)",
  ).run(id, owner, name, network, getAddress(address), status, ins.id, now, now);
  logActivity("workspace", `A workspace was opened on ${network}`);
  return { workspace: getWorkspace(owner, id)!, inspection: ins };
}

export function updateWorkspace(owner: string, id: string, patch: { name?: unknown; notes?: unknown; status?: unknown; controller?: unknown }) {
  const ws = getWorkspace(owner, id);
  if (!ws) throw new WsError(404, "No workspace with that id in this browser.");
  const next = { ...ws };
  if (patch.name !== undefined) {
    const name = typeof patch.name === "string" ? patch.name.trim() : "";
    if (!name || name.length > 80) throw new WsError(400, "name must be 1 to 80 characters.");
    next.name = name;
  }
  if (patch.notes !== undefined) {
    if (typeof patch.notes !== "string" || patch.notes.length > 4000) throw new WsError(400, "notes must be text of at most 4000 characters.");
    next.notes = patch.notes;
  }
  if (patch.controller !== undefined) {
    if (patch.controller === null || patch.controller === "") next.controller = null;
    else if (typeof patch.controller === "string" && isAddress(patch.controller.trim())) next.controller = getAddress(patch.controller.trim());
    else throw new WsError(400, "controller must be an address or null.");
    if (next.controller && (next.status === "inspected" || next.status === "planning")) next.status = "ready-to-migrate";
  }
  if (patch.status !== undefined) {
    if (!MANUAL_STATUSES.includes(patch.status as WorkspaceStatus))
      throw new WsError(400, `status can be set to ${MANUAL_STATUSES.join(", ")}. Enforced and needs-recheck come from a re-inspection.`);
    next.status = patch.status as WorkspaceStatus;
  }
  next.updatedAt = new Date().toISOString();
  getDb()
    .prepare("UPDATE workspaces SET name = ?, notes = ?, status = ?, controller = ?, updated_at = ? WHERE owner = ? AND id = ?")
    .run(next.name, next.notes, next.status, next.controller, next.updatedAt, owner, id);
  return next;
}

export function deleteWorkspace(owner: string, id: string) {
  const r = getDb().prepare("DELETE FROM workspaces WHERE owner = ? AND id = ?").run(owner, id);
  if (!Number(r.changes)) throw new WsError(404, "No workspace with that id in this browser.");
}

export async function reinspectWorkspace(owner: string, id: string) {
  const ws = getWorkspace(owner, id);
  if (!ws) throw new WsError(404, "No workspace with that id in this browser.");
  let ins: StoredInspection;
  try {
    ins = await runInspection(ws.network, ws.address);
  } catch (e) {
    throw new WsError(502, `Could not read the chain: ${(e as Error).message.split("\n")[0]}`);
  }
  const status = statusAfterInspection(ws.status, ins);
  const now = new Date().toISOString();
  getDb().prepare("UPDATE workspaces SET status = ?, inspection_id = ?, updated_at = ? WHERE owner = ? AND id = ?").run(status, ins.id, now, owner, id);
  if (status !== ws.status && (status === "enforced" || status === "needs-recheck"))
    logActivity("workspace", status === "enforced" ? `A workspace on ${ws.network} reached enforced` : `A workspace on ${ws.network} needs a recheck`);
  return { workspace: { ...ws, status, inspectionId: ins.id, updatedAt: now }, inspection: ins };
}

export function latestInspection(ws: Workspace) {
  return ws.inspectionId ? getInspection(ws.inspectionId) : null;
}

/** Turns a thrown error into a JSON response. */
export function wsErrorResponse(e: unknown) {
  if (e instanceof WsError) return Response.json({ error: e.message }, { status: e.status });
  return Response.json({ error: "Something went wrong." }, { status: 500 });
}

export const NO_OWNER = () =>
  Response.json({ error: "Send this browser's workspace token in the x-latch-owner header (16 to 128 characters: letters, digits, - or _)." }, { status: 401 });
