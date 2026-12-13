import "server-only";
// Watchtower test inbox: a webhook URL on this site that a signed-in wallet can point its subscriptions at, to see
// real alerts arrive (and their exact JSON) before running its own receiver.
//
// The receiver accepts a POST only when it carries a valid x-latch-signature made with the secret of one of the
// inbox owner's own subscriptions whose webhook URL is this inbox, and a timestamp within five minutes. Anything
// else is refused and nothing is stored, so an inbox URL cannot be used to store arbitrary data. Each inbox keeps
// its newest 50 alerts for 7 days.
import { randomBytes, timingSafeEqual } from "node:crypto";
import type { Address } from "viem";
import { getDb } from "./db";
import { signWebhook } from "./watchtower";

export const INBOX_LIMITS = { perWallet: 3, keepItems: 50, keepDays: 7, maxBody: 16 * 1024, maxSkewSeconds: 300 } as const;

export type InboxItem = {
  id: number;
  receivedAt: string;
  sentAt: string;
  deliveryId: string;
  subscriptionId: string;
  /** The delivered JSON, parsed. Signature checked before it was stored. */
  payload: Record<string, unknown>;
};
export type PublicInbox = { id: string; url: string; createdAt: string; items: InboxItem[] };

const db = () => getDb();
const nowIso = () => new Date().toISOString();
const ID = /^[A-Za-z0-9_-]{16,32}$/;

/** The public origin alerts are sent to: the site (NEXT_PUBLIC_APP_URL) when it is https, else the request's own. */
export function inboxOrigin(req: Request): string | null {
  for (const raw of [process.env.NEXT_PUBLIC_APP_URL, new URL(req.url).origin]) {
    try {
      const u = new URL(String(raw ?? ""));
      if (u.protocol === "https:" && !u.port) return u.origin;
    } catch {}
  }
  return null;
}

export function inboxPath(id: string) {
  return `/api/watchtower/inbox/${id}`;
}

function prune() {
  const cutoff = new Date(Date.now() - INBOX_LIMITS.keepDays * 24 * 3600_000).toISOString();
  db().prepare("DELETE FROM watchtower_inbox_items WHERE received_at < ?").run(cutoff);
}

function items(inboxId: string, limit = 20): InboxItem[] {
  const rows = db()
    .prepare("SELECT id, received_at, sent_at, delivery_id, subscription_id, body FROM watchtower_inbox_items WHERE inbox_id = ? ORDER BY id DESC LIMIT ?")
    .all(inboxId, limit) as { id: number; received_at: string; sent_at: string; delivery_id: string; subscription_id: string; body: string }[];
  return rows.map((r) => {
    let payload: Record<string, unknown> = {};
    try {
      payload = JSON.parse(r.body);
    } catch {}
    return { id: Number(r.id), receivedAt: r.received_at, sentAt: r.sent_at, deliveryId: r.delivery_id, subscriptionId: r.subscription_id, payload };
  });
}

export function listInboxes(wallet: Address, origin: string | null): PublicInbox[] {
  prune();
  const rows = db().prepare("SELECT id, created_at FROM watchtower_inboxes WHERE wallet = ? ORDER BY created_at ASC").all(wallet) as { id: string; created_at: string }[];
  return rows.map((r) => ({ id: r.id, url: origin ? `${origin}${inboxPath(r.id)}` : inboxPath(r.id), createdAt: r.created_at, items: items(r.id) }));
}

export function createInbox(wallet: Address, origin: string | null): { ok: true; inbox: PublicInbox } | { ok: false; status: number; error: string } {
  if (!origin) return { ok: false, status: 400, error: "A test inbox needs the site on a public https address." };
  const n = (db().prepare("SELECT COUNT(*) AS n FROM watchtower_inboxes WHERE wallet = ?").get(wallet) as { n: number }).n;
  if (Number(n) >= INBOX_LIMITS.perWallet) return { ok: false, status: 403, error: `At most ${INBOX_LIMITS.perWallet} test inboxes per wallet. Remove one first.` };
  const id = randomBytes(18).toString("base64url");
  const at = nowIso();
  db().prepare("INSERT INTO watchtower_inboxes (id, wallet, created_at) VALUES (?, ?, ?)").run(id, wallet, at);
  return { ok: true, inbox: { id, url: `${origin}${inboxPath(id)}`, createdAt: at, items: [] } };
}

export function deleteInbox(wallet: Address, id: string): boolean {
  const d = db();
  const r = d.prepare("DELETE FROM watchtower_inboxes WHERE id = ? AND wallet = ?").run(id, wallet);
  if (Number(r.changes) === 0) return false;
  d.prepare("DELETE FROM watchtower_inbox_items WHERE inbox_id = ?").run(id);
  return true;
}

function sameHex(a: string, b: string) {
  const x = Buffer.from(a, "hex");
  const y = Buffer.from(b, "hex");
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}

/** The receiver. Stores the alert only when its signature checks out against one of the owner's subscriptions. */
export function receive(id: string, headers: Headers, body: string): { status: number; body: Record<string, unknown> } {
  const refuse = (status: number, error: string) => ({ status, body: { error } });
  if (!ID.test(id)) return refuse(404, "No such inbox.");
  if (Buffer.byteLength(body) > INBOX_LIMITS.maxBody) return refuse(413, "Body too large.");
  const inbox = db().prepare("SELECT wallet FROM watchtower_inboxes WHERE id = ?").get(id) as { wallet: string } | undefined;
  if (!inbox) return refuse(404, "No such inbox.");

  const ts = headers.get("x-latch-timestamp") ?? "";
  const sig = /^sha256=([0-9a-f]{64})$/.exec(headers.get("x-latch-signature") ?? "")?.[1];
  const deliveryId = headers.get("x-latch-delivery") ?? "";
  if (!/^\d{9,11}$/.test(ts) || !sig || !/^wt_\d{1,15}$/.test(deliveryId)) return refuse(401, "Missing or malformed x-latch-* headers.");
  if (Math.abs(Date.now() / 1000 - Number(ts)) > INBOX_LIMITS.maxSkewSeconds) return refuse(401, "Timestamp too far from now.");

  const subs = db().prepare("SELECT id, channels FROM watchtower_subscriptions WHERE wallet = ?").all(inbox.wallet) as { id: string; channels: string }[];
  let matched: string | null = null;
  for (const s of subs) {
    let channels: { kind?: string; url?: string; secret?: string }[] = [];
    try {
      channels = JSON.parse(s.channels);
    } catch {}
    for (const c of channels) {
      if (c.kind !== "webhook" || !c.url || !c.secret) continue;
      let path = "";
      try {
        path = new URL(c.url).pathname;
      } catch {}
      if (path === inboxPath(id) && sameHex(signWebhook(c.secret, ts, body), sig)) matched = s.id;
    }
    if (matched) break;
  }
  if (!matched) return refuse(401, "Signature does not match a subscription that sends to this inbox.");

  let payload: { subscription?: unknown } | null = null;
  try {
    payload = JSON.parse(body);
  } catch {}
  if (!payload || payload.subscription !== matched) return refuse(400, "The body is not the alert this signature was made for.");

  const d = db();
  d.prepare(
    "INSERT OR IGNORE INTO watchtower_inbox_items (inbox_id, received_at, delivery_id, sent_at, subscription_id, body) VALUES (?, ?, ?, ?, ?, ?)",
  ).run(id, nowIso(), deliveryId, new Date(Number(ts) * 1000).toISOString(), matched, body);
  d.prepare(
    "DELETE FROM watchtower_inbox_items WHERE inbox_id = ? AND id NOT IN (SELECT id FROM watchtower_inbox_items WHERE inbox_id = ? ORDER BY id DESC LIMIT ?)",
  ).run(id, id, INBOX_LIMITS.keepItems);
  return { status: 200, body: { ok: true } };
}
