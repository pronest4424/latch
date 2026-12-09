import "server-only";
// Daily re-inspection of watched addresses. Raises an alert when the number of ECDSA keys in control, or the
// risk score, goes up. With credits on, each check costs 1 credit (at most one charge per monitor per day).
import { randomBytes } from "node:crypto";
import { getAddress, type Address } from "viem";
import { runInspection } from "./inspections";
import { getDb, logActivity } from "./db";
import { FREE_LIMITS, PAID_LIMITS, creditsConfig, getMonitor, publicMonitor, spend, type MonitorRow } from "./credits";

const DAY = 24 * 3600_000;
const TICK = 15 * 60_000;

/** ECDSA keys recorded by the newest stored inspection at or before `at`. */
function previousEcdsa(network: string, address: string, at: string | null): number | null {
  if (!at) return null;
  const r = getDb()
    .prepare("SELECT ecdsa_paths AS n FROM inspections WHERE network = ? AND address = ? AND created_at <= ? ORDER BY created_at DESC LIMIT 1")
    .get(network, address, at) as { n: number } | undefined;
  return r ? r.n : null;
}

export type CheckOutcome = { ok: boolean; charged: boolean; alert: string | null; error?: string };

export async function checkMonitor(m: MonitorRow): Promise<CheckOutcome> {
  const db = getDb();
  const cfg = creditsConfig();
  const wallet = getAddress(m.wallet) as Address;
  const day = new Date().toISOString().slice(0, 10);
  const ref = `monitor:${m.id}:${day}`;
  let charged = false;
  if (cfg.enabled) {
    const already = db.prepare("SELECT 1 FROM credit_ledger WHERE ref = ?").get(ref);
    if (!already) {
      if (!spend(wallet, 1, `monitor check ${m.address.slice(0, 10)}…`, ref)) {
        const alert = `${day}: check skipped, no credits left. Buy credits to resume.`;
        db.prepare("UPDATE monitors SET alert = ?, last_checked_at = ? WHERE id = ?").run(alert, new Date().toISOString(), m.id);
        return { ok: false, charged: false, alert, error: "No credits left." };
      }
      charged = true;
    }
  }
  try {
    const prevEcdsa = previousEcdsa(m.network, m.address, m.last_checked_at);
    const r = await runInspection(m.network === "testnet" ? "testnet" : "mainnet", m.address);
    const ecdsa = r.nodes.filter((n) => n.kind === "eoa").length;
    const rises: string[] = [];
    if (prevEcdsa !== null && ecdsa > prevEcdsa) rises.push(`ECDSA keys in control rose from ${prevEcdsa} to ${ecdsa}`);
    if (m.last_score !== null && r.score > m.last_score) rises.push(`risk score rose from ${m.last_score} to ${r.score}`);
    const alert = rises.length ? `${day}: ${rises.join("; ")}. Report ${r.id}.` : m.alert;
    db.prepare("UPDATE monitors SET last_score = ?, last_summary = ?, last_checked_at = ?, alert = ? WHERE id = ?").run(r.score, r.summary, r.checkedAt, alert, m.id);
    if (rises.length) logActivity("monitor", `Monitor alert for ${m.address.slice(0, 10)}…: ${rises.join("; ")}`, r.id);
    return { ok: true, charged, alert: rises.length ? alert : null };
  } catch (e) {
    const msg = (e as Error).message.split("\n")[0];
    // The check was not delivered, so the day's charge is withdrawn and a retry can charge again.
    if (charged) db.prepare("DELETE FROM credit_ledger WHERE ref = ?").run(ref);
    db.prepare("UPDATE monitors SET last_checked_at = ? WHERE id = ?").run(new Date().toISOString(), m.id);
    return { ok: false, charged: false, alert: null, error: `Could not read the chain: ${msg}` };
  }
}

export type CreateResult = { ok: true; monitor: ReturnType<typeof publicMonitor>; check: CheckOutcome } | { ok: false; status: number; error: string };

export async function createMonitor(wallet: Address, address: string): Promise<CreateResult> {
  const db = getDb();
  const cfg = creditsConfig();
  const addr = getAddress(address);
  const mine = db.prepare("SELECT id, address FROM monitors WHERE wallet = ?").all(wallet) as { id: string; address: string }[];
  if (mine.some((x) => x.address === addr)) return { ok: false, status: 409, error: "You already watch this address." };
  const limit = cfg.enabled ? PAID_LIMITS.monitors : FREE_LIMITS.monitors;
  if (mine.length >= limit) return { ok: false, status: 403, error: cfg.enabled ? `At most ${limit} monitors per wallet.` : `Free monitors are limited to ${limit} per wallet. Remove one first.` };
  const id = randomBytes(6).toString("base64url");
  db.prepare("INSERT INTO monitors (id, wallet, network, address, created_at) VALUES (?, ?, 'mainnet', ?, ?)").run(id, wallet, addr, new Date().toISOString());
  const check = await checkMonitor(getMonitor(id)!);
  return { ok: true, monitor: publicMonitor(getMonitor(id)!), check };
}

export function deleteMonitor(wallet: Address, id: string): boolean {
  return Number(getDb().prepare("DELETE FROM monitors WHERE id = ? AND wallet = ?").run(id, wallet).changes) > 0;
}

/** One pass over monitors not checked in the last 24 hours. */
export async function runDueMonitors(max = 25) {
  const due = getDb()
    .prepare("SELECT * FROM monitors WHERE last_checked_at IS NULL OR last_checked_at < ? ORDER BY last_checked_at LIMIT ?")
    .all(new Date(Date.now() - DAY).toISOString(), max) as MonitorRow[];
  let checked = 0;
  for (const m of due) {
    await checkMonitor(m).catch(() => null);
    checked++;
  }
  return checked;
}

const g = globalThis as unknown as { __latchMonitors?: { timer: ReturnType<typeof setInterval>; running: boolean } };

/** Starts the daily monitor loop once per process. Safe to call more than once. */
export function startMonitors() {
  if (g.__latchMonitors) return;
  const state = { timer: null as unknown as ReturnType<typeof setInterval>, running: false };
  const tick = async () => {
    if (state.running) return;
    state.running = true;
    try {
      await runDueMonitors();
    } catch (e) {
      console.error("monitors", (e as Error).message);
    } finally {
      state.running = false;
    }
  };
  state.timer = setInterval(tick, TICK);
  state.timer.unref?.();
  const first = setTimeout(tick, 30_000);
  first.unref?.();
  g.__latchMonitors = state;
}
