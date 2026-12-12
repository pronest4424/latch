import "server-only";
// Watchtower: alerts for events on Latch contracts a signed-in wallet subscribes to.
//
// One indexer per network reads eth_getLogs for every watched address, in block windows behind a few confirmations,
// and records each matching log once (deduplicated on network, transaction and log index). Recording a log also
// queues one delivery per channel of every active subscription that wants that event. A second step sends the
// queue: a webhook POST signed with the subscription's own secret, or a Telegram message from the site's bot.
// Failed sends retry with exponential backoff, up to 8 attempts. Delivery is at least once: a receiver should use
// the x-latch-delivery header to drop repeats.
//
// Both steps run from the backend's in-process job loop (startWatchtower, every 30 s) and from
// POST /api/watchtower/tick. Runs never overlap within the process.
import { createHmac, randomBytes } from "node:crypto";
import { createPublicClient, decodeEventLog, fallback, getAddress, http, isAddress, type Address, type Hex, type Log } from "viem";
import { CHAINS, explorer, rpcUrls, type NetworkName } from "@/lib/latch/chains";
import { WATCH_EVENT_NAMES, watchEventByTopic, WATCH_EVENTS } from "@/lib/latch/watch-events";
import { getDb } from "./db";
import { checkWebhookHost, parseWebhookUrl, postPublic } from "./public-url";

export const WATCHTOWER_LIMITS = { subscriptionsPerWallet: 10 } as const;
export const TICK_MS = 30_000;

/** Blocks behind the head before a log is read. Robinhood Chain makes a block about every 0.1 s. */
const CONFIRMATIONS = BigInt(20);
/** Blocks per eth_getLogs call (the official RPC allows 100,000). */
const WINDOW = BigInt(10_000);
const MAX_WINDOWS_PER_TICK = 20;
const ADDRESSES_PER_QUERY = 100;
const MAX_ATTEMPTS = 8;
const BASE_BACKOFF_MS = 15_000;
const LEASE_MS = 60_000;
const DRAIN_BUDGET_MS = 20_000;
const KEEP_DAYS = 30;

const NETWORKS: NetworkName[] = ["mainnet", "testnet"];
const TELEGRAM_CHAT = /^(-?\d{1,20}|@[A-Za-z][A-Za-z0-9_]{4,31})$/;

type WebhookChannel = { kind: "webhook"; url: string; secret: string };
type TelegramChannel = { kind: "telegram"; chatId: string };
type Channel = WebhookChannel | TelegramChannel;

type SubscriptionRow = {
  id: string;
  wallet: string;
  network: string;
  address: string;
  channels: string;
  event_mask: string;
  active: number;
  created_at: string;
  updated_at: string;
};

type DeliveryStatus = "pending" | "retry" | "delivered" | "dead";

export type PublicSubscription = {
  id: string;
  network: NetworkName;
  address: Address;
  active: boolean;
  /** Event names this subscription wants; empty means every event in the catalog. */
  events: string[];
  /** The webhook's origin and a short hint of its path. The full URL and the signing secret are never returned. */
  webhook: { origin: string; hint: string } | null;
  telegram: { chatId: string } | null;
  createdAt: string;
  updatedAt: string;
  deliveries: { pending: number; delivered: number; failed: number };
};

export type RecentEvent = {
  eventId: number;
  subscriptionId: string;
  network: NetworkName;
  address: Address;
  event: string;
  args: Record<string, unknown>;
  blockNumber: number;
  txHash: Hex;
  logIndex: number;
  observedAt: string;
  deliveries: { channel: "webhook" | "telegram"; status: DeliveryStatus; attempts: number; lastError: string | null; deliveredAt: string | null; nextAttemptAt: string | null }[];
};

const db = () => getDb();
const nowIso = () => new Date().toISOString();
const asNetwork = (v: string): NetworkName => (v === "testnet" ? "testnet" : "mainnet");
const firstLine = (e: unknown) => (e instanceof Error ? e.message : String(e)).split("\n")[0].slice(0, 300);

export function telegramConfigured() {
  return !!process.env.TELEGRAM_BOT_TOKEN?.trim();
}

function rpc(network: NetworkName) {
  return createPublicClient({ chain: CHAINS[network], transport: fallback(rpcUrls(network).map((u) => http(u, { timeout: 15_000, retryCount: 1 }))) });
}

function parseChannels(raw: string): Channel[] {
  try {
    const v = JSON.parse(raw) as Channel[];
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

function parseMask(raw: string): string[] {
  try {
    const v = JSON.parse(raw) as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function webhookHint(url: string): { origin: string; hint: string } {
  try {
    const u = new URL(url);
    const rest = u.pathname + u.search;
    // Paths often carry a token (Discord, Slack), so only the last 4 characters are shown.
    return { origin: u.origin, hint: rest.length > 1 ? `/…${rest.slice(-4)}` : "/" };
  } catch {
    return { origin: "invalid", hint: "" };
  }
}

function toPublic(row: SubscriptionRow, counts?: { pending: number; delivered: number; failed: number }): PublicSubscription {
  const channels = parseChannels(row.channels);
  const wh = channels.find((c): c is WebhookChannel => c.kind === "webhook");
  const tg = channels.find((c): c is TelegramChannel => c.kind === "telegram");
  return {
    id: row.id,
    network: asNetwork(row.network),
    address: getAddress(row.address),
    active: row.active === 1,
    events: parseMask(row.event_mask),
    webhook: wh ? webhookHint(wh.url) : null,
    telegram: tg ? { chatId: tg.chatId } : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deliveries: counts ?? { pending: 0, delivered: 0, failed: 0 },
  };
}

// ------------------------------------------------------------------ subscriptions

export function listSubscriptions(wallet: Address): PublicSubscription[] {
  const rows = db().prepare("SELECT * FROM watchtower_subscriptions WHERE wallet = ? ORDER BY created_at DESC").all(wallet) as SubscriptionRow[];
  const counts = db()
    .prepare(
      `SELECT d.subscription_id AS id,
              SUM(CASE WHEN d.status IN ('pending','retry') THEN 1 ELSE 0 END) AS pending,
              SUM(CASE WHEN d.status = 'delivered' THEN 1 ELSE 0 END) AS delivered,
              SUM(CASE WHEN d.status = 'dead' THEN 1 ELSE 0 END) AS failed
       FROM watchtower_deliveries d JOIN watchtower_subscriptions s ON s.id = d.subscription_id
       WHERE s.wallet = ? GROUP BY d.subscription_id`,
    )
    .all(wallet) as { id: string; pending: number; delivered: number; failed: number }[];
  const byId = new Map(counts.map((c) => [c.id, { pending: Number(c.pending), delivered: Number(c.delivered), failed: Number(c.failed) }]));
  return rows.map((r) => toPublic(r, byId.get(r.id)));
}

function ownSubscription(wallet: Address, id: string): SubscriptionRow | null {
  return (db().prepare("SELECT * FROM watchtower_subscriptions WHERE id = ? AND wallet = ?").get(id, wallet) as SubscriptionRow | undefined) ?? null;
}

export type CreateInput = { network?: unknown; address?: unknown; webhookUrl?: unknown; telegramChatId?: unknown; events?: unknown };
export type CreateResult =
  | { ok: true; subscription: PublicSubscription; webhookSecret: string | null }
  | { ok: false; status: number; error: string };

export async function createSubscription(wallet: Address, input: CreateInput): Promise<CreateResult> {
  const bad = (error: string, status = 400): CreateResult => ({ ok: false, status, error });

  if (input.network !== "mainnet" && input.network !== "testnet") return bad('network must be "mainnet" or "testnet".');
  const network: NetworkName = input.network;
  const rawAddress = typeof input.address === "string" ? input.address.trim() : "";
  if (!isAddress(rawAddress, { strict: false })) return bad("Give the contract address: 0x followed by 40 hex characters.");
  const address = getAddress(rawAddress);

  const channels: Channel[] = [];
  const webhookUrl = typeof input.webhookUrl === "string" ? input.webhookUrl.trim() : "";
  let webhookSecret: string | null = null;
  if (webhookUrl) {
    const parsed = parseWebhookUrl(webhookUrl);
    if (!parsed.ok) return bad(parsed.error);
    const hostProblem = await checkWebhookHost(parsed.url);
    if (hostProblem) return bad(hostProblem);
    webhookSecret = `whsec_${randomBytes(24).toString("base64url")}`;
    channels.push({ kind: "webhook", url: parsed.url.toString(), secret: webhookSecret });
  }
  const chatId = typeof input.telegramChatId === "string" ? input.telegramChatId.trim() : "";
  if (chatId) {
    if (!telegramConfigured()) return bad("Telegram alerts are not set up on this server. Use a webhook instead.");
    if (!TELEGRAM_CHAT.test(chatId)) return bad("A Telegram chat id is a number (groups start with -) or a public @channelname.");
    channels.push({ kind: "telegram", chatId });
  }
  if (channels.length === 0) return bad("Give a webhook URL, a Telegram chat id, or both.");

  let events: string[] = [];
  if (input.events != null) {
    if (!Array.isArray(input.events) || input.events.length > WATCH_EVENT_NAMES.length) return bad("events must be a list of event names.");
    for (const n of input.events) if (typeof n !== "string" || !WATCH_EVENT_NAMES.includes(n)) return bad(`Unknown event: ${String(n).slice(0, 60)}.`);
    events = [...new Set(input.events as string[])];
  }

  const mine = db().prepare("SELECT network, address FROM watchtower_subscriptions WHERE wallet = ?").all(wallet) as { network: string; address: string }[];
  if (mine.some((m) => m.network === network && m.address === address)) return bad(`You already watch this address on ${network}. Remove that subscription first.`, 409);
  if (mine.length >= WATCHTOWER_LIMITS.subscriptionsPerWallet) return bad(`At most ${WATCHTOWER_LIMITS.subscriptionsPerWallet} subscriptions per wallet. Remove one first.`, 403);

  // Only contracts emit events; catch a wallet address or the wrong network before anything is stored.
  let head: bigint;
  try {
    const c = rpc(network);
    const [code, h] = await Promise.all([c.getCode({ address }), c.getBlockNumber()]);
    if (!code || code === "0x") return bad(`There is no contract at this address on ${network}.`);
    head = h;
  } catch (e) {
    return bad(`Could not read the chain: ${firstLine(e)}`, 502);
  }

  const id = randomBytes(9).toString("base64url");
  const at = nowIso();
  db()
    .prepare(
      `INSERT INTO watchtower_subscriptions (id, wallet, network, address, channels, event_mask, active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    )
    .run(id, wallet, network, address, JSON.stringify(channels), JSON.stringify(events), at, at);
  // Events are sent from the block of the subscription on; the indexer does not backfill.
  seedCursor(network, head);
  return { ok: true, subscription: toPublic(ownSubscription(wallet, id)!), webhookSecret };
}

/** Pause or resume. Null when the wallet has no subscription with that id. */
export async function setSubscriptionActive(wallet: Address, id: string, active: boolean): Promise<PublicSubscription | null> {
  const row = ownSubscription(wallet, id);
  if (!row) return null;
  if (active && row.active !== 1) {
    // Resume from the current head, not from wherever the indexer stopped while nothing was watched.
    await rpc(asNetwork(row.network))
      .getBlockNumber()
      .then((head) => seedCursor(asNetwork(row.network), head))
      .catch(() => null);
  }
  db().prepare("UPDATE watchtower_subscriptions SET active = ?, updated_at = ? WHERE id = ? AND wallet = ?").run(active ? 1 : 0, nowIso(), id, wallet);
  return listSubscriptions(wallet).find((s) => s.id === id) ?? null;
}

export function deleteSubscription(wallet: Address, id: string): boolean {
  const d = db();
  if (!ownSubscription(wallet, id)) return false;
  d.exec("BEGIN");
  try {
    d.prepare("DELETE FROM watchtower_deliveries WHERE subscription_id = ?").run(id);
    d.prepare("DELETE FROM watchtower_subscriptions WHERE id = ? AND wallet = ?").run(id, wallet);
    d.exec("COMMIT");
  } catch (e) {
    d.exec("ROLLBACK");
    throw e;
  }
  return true;
}

/** The newest events delivered (or being delivered) to this wallet's subscriptions, with each channel's status. */
export function recentEvents(wallet: Address, limit = 25): RecentEvent[] {
  const rows = db()
    .prepare(
      `SELECT e.id AS eventId, d.subscription_id AS subscriptionId, e.network, e.address, e.event_name AS event, e.args_json AS argsJson,
              e.block_number AS blockNumber, e.tx_hash AS txHash, e.log_index AS logIndex, e.observed_at AS observedAt,
              d.channel_kind AS channel, d.status, d.attempts, d.last_error AS lastError, d.delivered_at AS deliveredAt, d.next_attempt_at AS nextAttemptAt
       FROM watchtower_deliveries d
       JOIN watchtower_events e ON e.id = d.event_id
       JOIN watchtower_subscriptions s ON s.id = d.subscription_id
       WHERE s.wallet = ?
       ORDER BY e.id DESC, d.id ASC
       LIMIT ?`,
    )
    .all(wallet, limit * 2) as {
    eventId: number;
    subscriptionId: string;
    network: string;
    address: string;
    event: string;
    argsJson: string;
    blockNumber: number;
    txHash: Hex;
    logIndex: number;
    observedAt: string;
    channel: "webhook" | "telegram";
    status: DeliveryStatus;
    attempts: number;
    lastError: string | null;
    deliveredAt: string | null;
    nextAttemptAt: string | null;
  }[];
  const out = new Map<string, RecentEvent>();
  for (const r of rows) {
    const key = `${r.eventId}:${r.subscriptionId}`;
    let ev = out.get(key);
    if (!ev) {
      if (out.size >= limit) break;
      let args: Record<string, unknown> = {};
      try {
        args = (JSON.parse(r.argsJson) as { args?: Record<string, unknown> }).args ?? {};
      } catch {}
      ev = {
        eventId: Number(r.eventId),
        subscriptionId: r.subscriptionId,
        network: asNetwork(r.network),
        address: getAddress(r.address),
        event: r.event,
        args,
        blockNumber: Number(r.blockNumber),
        txHash: r.txHash,
        logIndex: Number(r.logIndex),
        observedAt: r.observedAt,
        deliveries: [],
      };
      out.set(key, ev);
    }
    ev.deliveries.push({
      channel: r.channel,
      status: r.status,
      attempts: Number(r.attempts),
      lastError: r.lastError,
      deliveredAt: r.deliveredAt,
      nextAttemptAt: r.status === "pending" || r.status === "retry" ? r.nextAttemptAt : null,
    });
  }
  return [...out.values()];
}

// ------------------------------------------------------------------ indexer

function getCursor(network: NetworkName): bigint | null {
  const r = db().prepare("SELECT last_block AS b FROM watchtower_cursor WHERE network = ?").get(network) as { b: number } | undefined;
  return r ? BigInt(r.b) : null;
}

function setCursor(network: NetworkName, block: bigint) {
  db()
    .prepare(
      `INSERT INTO watchtower_cursor (network, last_block, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(network) DO UPDATE SET last_block = excluded.last_block, updated_at = excluded.updated_at`,
    )
    .run(network, Number(block), nowIso());
}

/** Starts the network's cursor at the head if nothing is being indexed there yet. */
function seedCursor(network: NetworkName, head: bigint) {
  if (getCursor(network) === null) setCursor(network, head > CONFIRMATIONS ? head - CONFIRMATIONS : BigInt(0));
}

function watchedAddresses(network: NetworkName): Address[] {
  const rows = db().prepare("SELECT DISTINCT address FROM watchtower_subscriptions WHERE active = 1 AND network = ?").all(network) as { address: string }[];
  return rows.map((r) => getAddress(r.address));
}

/** bigint → decimal string, recursively, so decoded arguments survive JSON. */
function jsonable(v: unknown): unknown {
  if (typeof v === "bigint") return v.toString();
  if (Array.isArray(v)) return v.map(jsonable);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, jsonable(x)]));
  return v;
}

/** Records one log and queues its deliveries. Runs inside the caller's transaction. */
function recordLog(network: NetworkName, log: Log): boolean {
  if (log.removed || log.blockNumber == null || log.transactionHash == null || log.logIndex == null) return false;
  const ev = watchEventByTopic(log.topics[0]);
  if (!ev) return false;
  let args: Record<string, unknown>;
  try {
    const decoded = decodeEventLog({ abi: [ev.abi], data: log.data, topics: log.topics as [Hex, ...Hex[]], strict: true });
    args = jsonable(decoded.args ?? {}) as Record<string, unknown>;
  } catch {
    return false; // same topic0, different layout: not one of ours
  }
  const address = getAddress(log.address);
  const d = db();
  const ins = d
    .prepare(
      `INSERT INTO watchtower_events (network, address, event_name, block_number, block_hash, tx_hash, log_index, topic0, args_json, observed_at, dedup_key)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(dedup_key) DO NOTHING`,
    )
    .run(
      network,
      address,
      ev.name,
      Number(log.blockNumber),
      log.blockHash ?? "",
      log.transactionHash,
      Number(log.logIndex),
      ev.topic0,
      JSON.stringify({ signature: ev.signature, args }),
      nowIso(),
      `${network}:${log.transactionHash.toLowerCase()}:${Number(log.logIndex)}`,
    );
  if (Number(ins.changes) === 0) return false;
  const eventId = Number(ins.lastInsertRowid);
  const subs = d.prepare("SELECT id, channels, event_mask FROM watchtower_subscriptions WHERE active = 1 AND network = ? AND address = ?").all(network, address) as Pick<
    SubscriptionRow,
    "id" | "channels" | "event_mask"
  >[];
  const enqueue = d.prepare(
    `INSERT INTO watchtower_deliveries (subscription_id, event_id, channel_kind, channel_ref, status, attempts, next_attempt_at, created_at)
     VALUES (?, ?, ?, ?, 'pending', 0, ?, ?) ON CONFLICT DO NOTHING`,
  );
  const at = nowIso();
  for (const s of subs) {
    const mask = parseMask(s.event_mask);
    if (mask.length > 0 && !mask.includes(ev.name)) continue;
    // channel_ref names the channel kind only: a subscription has at most one of each, and URLs stay out of this table.
    for (const ch of parseChannels(s.channels)) enqueue.run(s.id, eventId, ch.kind, ch.kind, at, at);
  }
  return true;
}

export type IndexResult = { network: NetworkName; watched: number; fromBlock: string | null; toBlock: string | null; recorded: number; behind: string | null };

export async function indexNetwork(network: NetworkName): Promise<IndexResult> {
  const addresses = watchedAddresses(network);
  if (addresses.length === 0) {
    // Nothing to watch: forget the position so a later subscription starts at the head, not with a backlog.
    db().prepare("DELETE FROM watchtower_cursor WHERE network = ?").run(network);
    return { network, watched: 0, fromBlock: null, toBlock: null, recorded: 0, behind: null };
  }
  const c = rpc(network);
  const head = await c.getBlockNumber();
  const safe = head - CONFIRMATIONS;
  const stored = getCursor(network);
  if (stored === null) {
    setCursor(network, safe);
    return { network, watched: addresses.length, fromBlock: null, toBlock: safe.toString(), recorded: 0, behind: "0" };
  }
  const start = stored;
  let cursor = stored;
  let recorded = 0;
  const events = WATCH_EVENTS.map((e) => e.abi);
  for (let w = 0; w < MAX_WINDOWS_PER_TICK && cursor < safe; w++) {
    const from = cursor + BigInt(1);
    const to = cursor + WINDOW < safe ? cursor + WINDOW : safe;
    const logs: Log[] = [];
    for (let i = 0; i < addresses.length; i += ADDRESSES_PER_QUERY) {
      logs.push(...((await c.getLogs({ address: addresses.slice(i, i + ADDRESSES_PER_QUERY), events, fromBlock: from, toBlock: to })) as Log[]));
    }
    logs.sort((a, b) => Number((a.blockNumber ?? BigInt(0)) - (b.blockNumber ?? BigInt(0))) || (a.logIndex ?? 0) - (b.logIndex ?? 0));
    const d = db();
    d.exec("BEGIN");
    try {
      for (const log of logs) if (recordLog(network, log)) recorded++;
      setCursor(network, to);
      d.exec("COMMIT");
    } catch (e) {
      d.exec("ROLLBACK");
      throw e;
    }
    cursor = to;
  }
  return {
    network,
    watched: addresses.length,
    fromBlock: start < cursor ? (start + BigInt(1)).toString() : null,
    toBlock: cursor.toString(),
    recorded,
    behind: (safe > cursor ? safe - cursor : BigInt(0)).toString(),
  };
}

// ------------------------------------------------------------------ delivery

type EventRow = {
  network: string;
  address: string;
  event_name: string;
  block_number: number;
  block_hash: string;
  tx_hash: Hex;
  log_index: number;
  args_json: string;
  observed_at: string;
};

function payload(deliveryId: number, subscriptionId: string, ev: EventRow) {
  const network = asNetwork(ev.network);
  let parsed: { signature?: string; args?: Record<string, unknown> } = {};
  try {
    parsed = JSON.parse(ev.args_json);
  } catch {}
  return {
    version: 1,
    id: `wt_${deliveryId}`,
    subscription: subscriptionId,
    network,
    chainId: CHAINS[network].id,
    address: getAddress(ev.address),
    event: ev.event_name,
    signature: parsed.signature ?? null,
    args: parsed.args ?? {},
    blockNumber: String(ev.block_number),
    blockHash: ev.block_hash,
    txHash: ev.tx_hash,
    logIndex: Number(ev.log_index),
    explorerUrl: explorer(network, "tx", ev.tx_hash),
    observedAt: ev.observed_at,
  };
}

/** Signature a receiver checks: hex HMAC-SHA256 of `${timestamp}.${body}` with the subscription's secret. */
export function signWebhook(secret: string, timestamp: string, body: string) {
  return createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
}

async function sendWebhook(ch: WebhookChannel, deliveryId: string, body: string) {
  const parsed = parseWebhookUrl(ch.url);
  if (!parsed.ok) throw new Error(parsed.error);
  const ts = Math.floor(Date.now() / 1000).toString();
  const res = await postPublic(parsed.url, body, {
    "content-type": "application/json",
    "user-agent": "latch-watchtower/1",
    "x-latch-delivery": deliveryId,
    "x-latch-timestamp": ts,
    "x-latch-signature": `sha256=${signWebhook(ch.secret, ts, body)}`,
  });
  if (res.status < 200 || res.status >= 300) throw new Error(`The webhook answered HTTP ${res.status}.`);
}

async function sendTelegram(ch: TelegramChannel, p: ReturnType<typeof payload>) {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!token) throw new Error("Telegram alerts are not set up on this server.");
  const text = [
    `Latch watchtower: ${p.event}`,
    `${CHAINS[p.network].name} (${p.network})`,
    `Contract ${p.address}`,
    `Block ${p.blockNumber}`,
    p.explorerUrl,
  ].join("\n");
  try {
    const res = await postPublic(
      new URL(`https://api.telegram.org/bot${token}/sendMessage`),
      JSON.stringify({ chat_id: ch.chatId, text, link_preview_options: { is_disabled: true } }),
      { "content-type": "application/json" },
    );
    if (res.status < 200 || res.status >= 300) {
      let why = `HTTP ${res.status}`;
      try {
        why = (JSON.parse(res.body) as { description?: string }).description ?? why;
      } catch {}
      throw new Error(`Telegram refused the message: ${why}`);
    }
  } catch (e) {
    // Never let the bot token reach a stored error.
    throw new Error(firstLine(e).split(token).join("[token]"));
  }
}

export type DrainResult = { attempted: number; delivered: number; retrying: number; failed: number };

export async function drainDeliveries(limit = 50): Promise<DrainResult> {
  const d = db();
  const started = Date.now();
  const due = d
    .prepare(
      `SELECT d.id, d.subscription_id, d.event_id, d.channel_kind, d.attempts, s.channels, s.active
       FROM watchtower_deliveries d LEFT JOIN watchtower_subscriptions s ON s.id = d.subscription_id
       WHERE d.status IN ('pending','retry') AND (d.next_attempt_at IS NULL OR d.next_attempt_at <= ?)
       ORDER BY d.id ASC LIMIT ?`,
    )
    .all(nowIso(), limit) as { id: number; subscription_id: string; event_id: number; channel_kind: string; attempts: number; channels: string | null; active: number | null }[];
  const r: DrainResult = { attempted: 0, delivered: 0, retrying: 0, failed: 0 };
  const getEvent = d.prepare("SELECT network, address, event_name, block_number, block_hash, tx_hash, log_index, args_json, observed_at FROM watchtower_events WHERE id = ?");
  const fail = d.prepare("UPDATE watchtower_deliveries SET status = 'dead', last_error = ?, next_attempt_at = NULL WHERE id = ?");

  for (const row of due) {
    if (Date.now() - started > DRAIN_BUDGET_MS) break;
    const id = Number(row.id);
    const ev = getEvent.get(row.event_id) as EventRow | undefined;
    const channel = row.channels ? parseChannels(row.channels).find((c) => c.kind === row.channel_kind) : undefined;
    if (!ev || row.channels === null) {
      fail.run("The subscription or the event no longer exists.", id);
      r.failed++;
      continue;
    }
    if (row.active !== 1) {
      fail.run("The subscription was paused before this could be sent.", id);
      r.failed++;
      continue;
    }
    if (!channel) {
      fail.run("This channel is no longer configured.", id);
      r.failed++;
      continue;
    }
    // Lease the row, so a crash mid-send leads to a retry instead of a stuck row.
    d.prepare("UPDATE watchtower_deliveries SET next_attempt_at = ? WHERE id = ?").run(new Date(Date.now() + LEASE_MS).toISOString(), id);
    r.attempted++;
    const p = payload(id, row.subscription_id, ev);
    try {
      if (channel.kind === "webhook") await sendWebhook(channel, p.id, JSON.stringify(p));
      else await sendTelegram(channel, p);
      d.prepare("UPDATE watchtower_deliveries SET status = 'delivered', attempts = attempts + 1, delivered_at = ?, last_error = NULL, next_attempt_at = NULL WHERE id = ?").run(
        nowIso(),
        id,
      );
      r.delivered++;
    } catch (e) {
      const attempts = Number(row.attempts) + 1;
      const msg = firstLine(e);
      if (attempts >= MAX_ATTEMPTS) {
        d.prepare("UPDATE watchtower_deliveries SET status = 'dead', attempts = ?, last_error = ?, next_attempt_at = NULL WHERE id = ?").run(attempts, msg, id);
        r.failed++;
      } else {
        const next = new Date(Date.now() + BASE_BACKOFF_MS * 2 ** attempts).toISOString();
        d.prepare("UPDATE watchtower_deliveries SET status = 'retry', attempts = ?, last_error = ?, next_attempt_at = ? WHERE id = ?").run(attempts, msg, next, id);
        r.retrying++;
      }
    }
  }
  return r;
}

/** Drops finished deliveries and events older than 30 days. */
function prune() {
  const cutoff = new Date(Date.now() - KEEP_DAYS * 24 * 3600_000).toISOString();
  const d = db();
  d.prepare("DELETE FROM watchtower_deliveries WHERE status IN ('delivered','dead') AND created_at < ?").run(cutoff);
  d.prepare("DELETE FROM watchtower_events WHERE observed_at < ? AND id NOT IN (SELECT event_id FROM watchtower_deliveries)").run(cutoff);
}

// ------------------------------------------------------------------ tick and loop

export type TickResult = {
  at: string;
  networks: Record<NetworkName, IndexResult | { error: string }>;
  deliveries: DrainResult | { error: string };
};

const g = globalThis as unknown as { __latchWatchtower?: { timer: ReturnType<typeof setInterval> }; __latchWatchtowerRun?: Promise<TickResult> | null };

/** Index both networks, then send what is due. Concurrent callers share one run. */
export function watchtowerTick(): Promise<TickResult> {
  if (g.__latchWatchtowerRun) return g.__latchWatchtowerRun;
  const run = (async (): Promise<TickResult> => {
    const networks = {} as TickResult["networks"];
    for (const n of NETWORKS) networks[n] = await indexNetwork(n).catch((e) => ({ error: firstLine(e) }));
    const deliveries = await drainDeliveries().catch((e) => ({ error: firstLine(e) }));
    try {
      prune();
    } catch (e) {
      console.error("[watchtower] prune", firstLine(e));
    }
    return { at: nowIso(), networks, deliveries };
  })().finally(() => {
    g.__latchWatchtowerRun = null;
  });
  g.__latchWatchtowerRun = run;
  return run;
}

/** Starts the 30 s loop once per process (safe to call again). The timer does not keep the process alive. */
export function startWatchtower() {
  if (g.__latchWatchtower) return;
  const tick = () =>
    void watchtowerTick()
      .then((r) => {
        for (const [n, v] of Object.entries(r.networks)) if ("error" in v) console.error(`[watchtower] ${n}: ${v.error}`);
        if ("error" in r.deliveries) console.error(`[watchtower] deliveries: ${r.deliveries.error}`);
      })
      .catch((e) => console.error("[watchtower]", firstLine(e)));
  const timer = setInterval(tick, TICK_MS);
  timer.unref?.();
  setTimeout(tick, 10_000).unref?.();
  g.__latchWatchtower = { timer };
}
