import "server-only";
import { randomBytes } from "node:crypto";
import { getAddress } from "viem";
import { inspect, type InspectResult } from "../inspect/inspect";
import type { NetworkName } from "../latch/chains";
import { getDb, logActivity } from "./db";
import { addSecondOpinions } from "./exposure-providers";

export type StoredInspection = InspectResult & { id: string };

const ecdsaPaths = (r: InspectResult) => r.nodes.filter((n) => n.kind === "eoa").length;

/**
 * Runs a fresh inspection, unless the same address was inspected in the last minute. `fresh` skips that reuse,
 * for a re-read right after a confirmed handover (the API rate limit still applies).
 */
export async function runInspection(network: NetworkName, address: string, opts: { fresh?: boolean } = {}): Promise<StoredInspection> {
  const db = getDb();
  const addr = getAddress(address);
  const recent = opts.fresh
    ? undefined
    : db
    .prepare("SELECT id, result FROM inspections WHERE network = ? AND address = ? AND created_at > ? ORDER BY created_at DESC LIMIT 1")
    .get(network, addr, new Date(Date.now() - 60_000).toISOString()) as { id: string; result: string } | undefined;
  if (recent) return { ...(JSON.parse(recent.result) as InspectResult), id: recent.id };
  const r = await addSecondOpinions(await inspect(network, addr));
  const id = randomBytes(6).toString("base64url");
  db.prepare("INSERT INTO inspections (id, network, address, score, ecdsa_paths, summary, result, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(
    id, network, addr, r.score, ecdsaPaths(r), r.summary, JSON.stringify(r), r.checkedAt,
  );
  logActivity("inspection", `Inspected ${addr.slice(0, 10)}… on ${network}: ${ecdsaPaths(r)} ECDSA key(s)`, id);
  return { ...r, id };
}

export function getInspection(id: string): StoredInspection | null {
  const row = getDb().prepare("SELECT id, result FROM inspections WHERE id = ?").get(id) as { id: string; result: string } | undefined;
  return row ? { ...(JSON.parse(row.result) as InspectResult), id: row.id } : null;
}

export function recentInspections(limit = 12) {
  return getDb()
    .prepare("SELECT id, network, address, score, ecdsa_paths AS ecdsaPaths, summary, created_at AS createdAt FROM inspections ORDER BY created_at DESC LIMIT ?")
    .all(limit) as { id: string; network: NetworkName; address: string; score: number; ecdsaPaths: number; summary: string; createdAt: string }[];
}
