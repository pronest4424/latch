"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { isAddress, type Address } from "viem";
import { Button, Copy, Field, Hex, Input, Mark, Note, Panel, Select } from "@/components/ui";
import { useStore } from "@/lib/client/store";
import { explorer, type NetworkName } from "@/lib/latch/chains";
import { WATCH_EVENT_NAMES, WATCH_EVENTS } from "@/lib/latch/watch-events";
import { api, WalletSignInPanel } from "./wallet-session";

type DeliveryStatus = "pending" | "retry" | "delivered" | "dead";
type Subscription = {
  id: string;
  network: NetworkName;
  address: Address;
  active: boolean;
  events: string[];
  webhook: { origin: string; hint: string } | null;
  telegram: { chatId: string } | null;
  createdAt: string;
  updatedAt: string;
  deliveries: { pending: number; delivered: number; failed: number };
};
type RecentEvent = {
  eventId: number;
  subscriptionId: string;
  network: NetworkName;
  address: Address;
  event: string;
  args: Record<string, unknown>;
  blockNumber: number;
  txHash: `0x${string}`;
  observedAt: string;
  deliveries: { channel: "webhook" | "telegram"; status: DeliveryStatus; attempts: number; lastError: string | null; deliveredAt: string | null; nextAttemptAt: string | null }[];
};
type Data = { wallet: Address; telegram: boolean; limits: { subscriptionsPerWallet: number }; subscriptions: Subscription[]; recent: RecentEvent[] };
type InboxItem = { id: number; receivedAt: string; sentAt: string; deliveryId: string; subscriptionId: string; payload: Record<string, unknown> };
type Inbox = { id: string; url: string; createdAt: string; items: InboxItem[] };
type InboxData = { limits: { perWallet: number; keepItems: number; keepDays: number }; inboxes: Inbox[] };

const when = (iso: string | null) => (iso ? new Date(iso).toISOString().replace("T", " ").slice(0, 16) + " UTC" : "");
const clock = (iso: string | null | undefined) => (iso ? new Date(iso).toISOString().slice(11, 19) + " UTC" : "");

// One line per event name (accounts and controllers both emit "Executed").
const EVENT_CHOICES = WATCH_EVENT_NAMES.map((name) => {
  const all = WATCH_EVENTS.filter((e) => e.name === name);
  return { name, about: all.map((e) => e.about).join(" Or: "), emitters: [...new Set(all.flatMap((e) => e.emitters))].join(", ") };
});

export function WatchtowerPanel() {
  const [data, setData] = useState<Data | null>(null);
  const [signedOut, setSignedOut] = useState(false);
  const [loadErr, setLoadErr] = useState("");
  const [inboxes, setInboxes] = useState<InboxData | null>(null);

  const refreshInboxes = useCallback(async () => {
    const r = await api<InboxData>("/api/watchtower/inboxes").catch(() => null);
    if (r?.status === 200) setInboxes(r.body);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const r = await api<Data>("/api/watchtower/subscriptions");
      if (r.status === 401) {
        setSignedOut(true);
        setData(null);
      } else if (r.status !== 200) {
        throw new Error(r.body.error ?? `HTTP ${r.status}`);
      } else {
        setSignedOut(false);
        setData(r.body);
        void refreshInboxes();
      }
      setLoadErr("");
    } catch (e) {
      setLoadErr((e as Error).message);
    }
  }, [refreshInboxes]);

  useEffect(() => {
    const t = setTimeout(refresh, 0);
    return () => clearTimeout(t);
  }, [refresh]);

  // Delivery status changes on the server every 30 s; follow it while the page is open.
  useEffect(() => {
    if (!data) return;
    const t = setInterval(() => document.visibilityState === "visible" && refresh(), 30_000);
    return () => clearInterval(t);
  }, [data, refresh]);

  // A test inbox shows alerts as they arrive: check it every 3 s while the page is in view.
  const hasInbox = !!inboxes?.inboxes.length;
  useEffect(() => {
    if (!data || !hasInbox) return;
    const t = setInterval(() => document.visibilityState === "visible" && refreshInboxes(), 3_000);
    return () => clearInterval(t);
  }, [data, hasInbox, refreshInboxes]);

  if (loadErr) return <Note tone="error">Could not load the watchtower: {loadErr}</Note>;
  if (!data && !signedOut) return <p className="text-paper-dim">Loading…</p>;

  if (!data)
    return (
      <div className="grid gap-6 lg:grid-cols-2">
        <WalletSignInPanel session={null} onChange={refresh} hint="Subscriptions belong to the wallet you sign in with." />
        <HowItWorks />
      </div>
    );

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_400px]">
      <div className="min-w-0 space-y-6">
        <Subscriptions data={data} onChange={refresh} />
        <TestInbox data={inboxes} onChange={refreshInboxes} />
        <Recent data={data} />
      </div>
      {/* On a phone the sign-in and the form come first; on wide screens they sit on the right. */}
      <div className="order-first min-w-0 space-y-6 lg:order-none">
        <WalletSignInPanel session={{ wallet: data.wallet }} onChange={refresh} />
        <CreateForm data={data} onDone={refresh} inboxUrl={inboxes?.inboxes[0]?.url ?? null} />
      </div>
    </div>
  );
}

function HowItWorks() {
  return (
    <Panel title="What the watchtower sends" tone="deep">
      <ul className="list-disc space-y-1.5 pl-5 text-sm marker:text-paper-dim">
        <li>An alert when a contract you watch emits a Latch event: a queued or executed change, a key rotation, a recovery, a break-glass pause, a Safe guard co-signature.</li>
        <li>To a webhook (https, signed with a secret only you get) and, where the server has a bot, to a Telegram chat.</li>
        <li>From the moment you subscribe. The server reads the chain every 30 seconds and retries a failed alert up to 8 times.</li>
        <li>No receiver yet? After signing in, make a test inbox: a webhook URL on this site that shows each alert as it arrives.</li>
        <li>Free, up to 10 subscriptions per signed-in wallet.</li>
      </ul>
      <p className="mt-3 text-sm text-paper-dim">
        Read more in <Link className="underline underline-offset-4" href="/docs/watchtower">the watchtower guide</Link>.
      </p>
    </Panel>
  );
}

function channelLine(s: Subscription) {
  const parts: string[] = [];
  if (s.webhook) parts.push(`Webhook ${s.webhook.origin}${s.webhook.hint}`);
  if (s.telegram) parts.push(`Telegram ${s.telegram.chatId}`);
  return parts.join(" · ");
}

function Subscriptions({ data, onChange }: { data: Data; onChange: () => Promise<void> }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState("");

  async function act(id: string, init: RequestInit) {
    setBusy(id);
    setErr("");
    const r = await api(`/api/watchtower/subscriptions/${id}`, init);
    setBusy(null);
    if (r.status !== 200) setErr(r.body.error ?? `HTTP ${r.status}`);
    await onChange();
  }

  return (
    <Panel title="Your subscriptions" note={`${data.subscriptions.length} of ${data.limits.subscriptionsPerWallet}`}>
      {err && (
        <div className="mb-3">
          <Note tone="error">{err}</Note>
        </div>
      )}
      {data.subscriptions.length === 0 ? (
        <div className="text-paper-dim">
          <p>No subscriptions yet.</p>
          <p className="mt-2 text-sm">Add a Latch account, controller or Safe guard on the right. Alerts start with the next block the watchtower reads.</p>
        </div>
      ) : (
        <ul className="divide-y divide-line border-y border-line">
          {data.subscriptions.map((s) => (
            <li key={s.id} className="py-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex min-w-0 flex-wrap items-center gap-2">
                  <Hex value={s.address} chars={8} href={explorer(s.network, "address", s.address)} />
                  <span className="text-xs text-paper-dim">{s.network}</span>
                  {s.active ? <Mark tone="ok">Active</Mark> : <Mark tone="muted">Paused</Mark>}
                </span>
                <span className="flex gap-3">
                  <button
                    type="button"
                    className="text-paper-dim underline-offset-4 hover:text-paper hover:underline disabled:opacity-45"
                    disabled={busy !== null}
                    onClick={() => act(s.id, { method: "PATCH", body: JSON.stringify({ active: !s.active }) })}
                  >
                    {busy === s.id ? "Saving…" : s.active ? "Pause" : "Resume"}
                  </button>
                  <button
                    type="button"
                    className="text-paper-dim underline-offset-4 hover:text-paper hover:underline disabled:opacity-45"
                    disabled={busy !== null}
                    onClick={() => confirm("Remove this subscription and its delivery history?") && act(s.id, { method: "DELETE" })}
                  >
                    Remove
                  </button>
                </span>
              </div>
              <p className="mt-1 break-all text-paper-dim">{channelLine(s)}</p>
              <p className="mt-1 text-paper-dim">
                {s.events.length ? `Events: ${s.events.join(", ")}` : "All events"} · {s.deliveries.delivered} sent
                {s.deliveries.pending ? `, ${s.deliveries.pending} waiting` : ""}
                {s.deliveries.failed ? `, ${s.deliveries.failed} failed` : ""} · since {when(s.createdAt)}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

const STATUS: Record<DeliveryStatus, { tone: "ok" | "muted" | "ecdsa" | "critical"; word: string }> = {
  delivered: { tone: "ok", word: "Sent" },
  pending: { tone: "muted", word: "Waiting" },
  retry: { tone: "ecdsa", word: "Retrying" },
  dead: { tone: "critical", word: "Failed" },
};

function argText(v: unknown): string {
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return s.length > 26 ? `${s.slice(0, 12)}…${s.slice(-8)}` : s;
}

function Recent({ data }: { data: Data }) {
  return (
    <Panel title="Recent events" note="Newest first, last 30 days">
      {data.recent.length === 0 ? (
        <p className="text-sm text-paper-dim">
          No events yet. They show here once a watched contract emits one, with the status of each alert. The watchtower reads the chain every 30 seconds.
        </p>
      ) : (
        <ul className="divide-y divide-line border-y border-line">
          {data.recent.map((e) => (
            <li key={`${e.eventId}:${e.subscriptionId}`} className="py-3 text-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="flex flex-wrap items-baseline gap-2">
                  <span className="font-semibold">{e.event}</span>
                  <Hex value={e.address} chars={6} href={explorer(e.network, "address", e.address)} />
                  <span className="text-xs text-paper-dim">{e.network}</span>
                </span>
                <a className="hex text-paper-dim underline decoration-line-strong underline-offset-4 hover:text-paper" href={explorer(e.network, "tx", e.txHash)} target="_blank" rel="noreferrer">
                  block {e.blockNumber}
                </a>
              </div>
              {Object.keys(e.args).length > 0 && (
                <p className="mt-1 break-all text-xs text-paper-dim">
                  {Object.entries(e.args)
                    .map(([k, v]) => `${k} ${argText(v)}`)
                    .join(" · ")}
                </p>
              )}
              <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
                {e.deliveries.map((d) => (
                  <li key={d.channel} className="flex flex-wrap items-center gap-2">
                    <span className="text-paper-dim">{d.channel === "webhook" ? "Webhook" : "Telegram"}</span>
                    <Mark tone={STATUS[d.status].tone}>{STATUS[d.status].word}</Mark>
                    <span className="text-xs text-paper-dim">
                      {d.status === "delivered"
                        ? when(d.deliveredAt)
                        : d.status === "dead"
                          ? `${d.attempts} attempt${d.attempts === 1 ? "" : "s"}`
                          : d.nextAttemptAt
                            ? `next try ${when(d.nextAttemptAt)}`
                            : ""}
                    </span>
                    {d.lastError && d.status !== "delivered" && <span className="w-full text-xs text-signal">{d.lastError}</span>}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function CreateForm({ data, onDone, inboxUrl }: { data: Data; onDone: () => Promise<void>; inboxUrl: string | null }) {
  const storeNetwork = useStore((s) => s.network);
  const [network, setNetwork] = useState<NetworkName | "">("");
  const [address, setAddress] = useState("");
  const [webhookUrl, setWebhookUrl] = useState("");
  const [chatId, setChatId] = useState("");
  const [events, setEvents] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [secret, setSecret] = useState<string | null>(null);
  const net = network || storeNetwork;
  const full = data.subscriptions.length >= data.limits.subscriptionsPerWallet;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!isAddress(address.trim(), { strict: false })) return setErr("That is not an address: 0x followed by 40 hex characters.");
    if (!webhookUrl.trim() && !chatId.trim()) return setErr("Give a webhook URL, a Telegram chat id, or both.");
    setBusy(true);
    setErr("");
    setSecret(null);
    const r = await api<{ webhookSecret: string | null }>("/api/watchtower/subscriptions", {
      method: "POST",
      body: JSON.stringify({ network: net, address: address.trim(), webhookUrl: webhookUrl.trim() || undefined, telegramChatId: chatId.trim() || undefined, events }),
    });
    setBusy(false);
    if (r.status !== 201) return setErr(r.body.error ?? `HTTP ${r.status}`);
    setSecret(r.body.webhookSecret);
    setAddress("");
    setWebhookUrl("");
    setChatId("");
    setEvents([]);
    await onDone();
  }

  return (
    <Panel title="Watch a contract">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Network">
          <Select value={net} onChange={(e) => setNetwork(e.target.value as NetworkName)}>
            <option value="testnet">Testnet 46630</option>
            <option value="mainnet">Mainnet 4663</option>
          </Select>
        </Field>
        <Field label="Contract address" hint="A Latch account, hybrid account, controller or Safe guard.">
          <Input className="font-mono text-sm" placeholder="0x…" value={address} onChange={(e) => setAddress(e.target.value.trim())} />
        </Field>
        <Field label="Webhook URL" hint="https on port 443, a public host. Each alert is a signed JSON POST.">
          <Input className="font-mono text-sm" placeholder="https://example.com/hooks/latch" value={webhookUrl} onChange={(e) => setWebhookUrl(e.target.value)} />
        </Field>
        {inboxUrl && webhookUrl !== inboxUrl && (
          <button type="button" className="-mt-2 text-sm text-paper-dim underline underline-offset-4 hover:text-paper" onClick={() => setWebhookUrl(inboxUrl)}>
            Use my test inbox
          </button>
        )}
        <Field
          label="Telegram chat id"
          hint={data.telegram ? "Start a chat with the site's bot first. Groups start with -100." : "Telegram alerts are not set up on this server."}
        >
          <Input className="font-mono text-sm" placeholder="123456789" value={chatId} disabled={!data.telegram} onChange={(e) => setChatId(e.target.value.trim())} />
        </Field>
        <fieldset>
          <legend className="mb-1 text-sm font-medium text-paper-dim">Events</legend>
          <p className="text-sm">{events.length === 0 ? "All events." : `${events.length} selected: ${events.join(", ")}.`}</p>
          <details className="mt-1 text-sm">
            <summary className="cursor-pointer text-paper-dim">Only some events</summary>
            <ul className="mt-2 max-h-72 space-y-2 overflow-y-auto border border-line p-2">
              {EVENT_CHOICES.map((c) => (
                <li key={c.name}>
                  <label className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      className="mt-1 accent-[var(--sodium)]"
                      checked={events.includes(c.name)}
                      onChange={(e) => setEvents((v) => (e.target.checked ? [...v, c.name] : v.filter((x) => x !== c.name)))}
                    />
                    <span>
                      <span className="font-mono">{c.name}</span>
                      <span className="block text-xs text-paper-dim">
                        {c.about} ({c.emitters})
                      </span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </details>
        </fieldset>
        <Button type="submit" disabled={busy || full || !address}>
          {busy ? "Checking the contract…" : "Watch"}
        </Button>
        {full && <p className="text-sm text-paper-dim">You have {data.limits.subscriptionsPerWallet} subscriptions. Remove one to add another.</p>}
      </form>
      {err && (
        <div className="mt-3" aria-live="polite">
          <Note tone="error">{err}</Note>
        </div>
      )}
      {secret && (
        <div className="mt-3 space-y-2" aria-live="polite">
          <Note tone="ok">
            Subscribed. Save the webhook signing secret now: it is shown once. Your endpoint checks it against the x-latch-signature header.
          </Note>
          <div className="flex items-start gap-3 border border-line bg-prussian-ink/60 px-3 py-2">
            <code className="hex min-w-0 flex-1 break-all text-paper">{secret}</code>
            <Copy text={secret} />
          </div>
        </div>
      )}
    </Panel>
  );
}

function TestInbox({ data, onChange }: { data: InboxData | null; onChange: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(t);
  }, []);
  if (!data) return null;

  async function create() {
    setBusy(true);
    setErr("");
    const r = await api("/api/watchtower/inboxes", { method: "POST" });
    setBusy(false);
    if (r.status !== 201) setErr(r.body.error ?? `HTTP ${r.status}`);
    await onChange();
  }
  async function remove(id: string) {
    if (!confirm("Remove this test inbox and the alerts it kept? Subscriptions that send to it will then fail to deliver.")) return;
    await api(`/api/watchtower/inboxes/${id}`, { method: "DELETE" });
    await onChange();
  }

  return (
    <Panel title="Test inbox" note={`Signed alerts only · newest ${data.limits.keepItems}, ${data.limits.keepDays} days`}>
      {data.inboxes.length === 0 ? (
        <div className="space-y-3 text-sm">
          <p className="text-paper-dim">
            No receiver yet? A test inbox is a webhook URL on this site. Point a subscription at it and every alert shows up here as it arrives, with its exact JSON.
            It keeps an alert only when the x-latch-signature matches one of your subscriptions.
          </p>
          <Button variant="line" size="sm" onClick={create} disabled={busy}>
            {busy ? "Making it…" : "Make a test inbox"}
          </Button>
        </div>
      ) : (
        <div className="space-y-5">
          {data.inboxes.map((b) => (
            <div key={b.id} className="space-y-3">
              <div className="flex items-start gap-3 border border-line bg-prussian-ink/60 px-3 py-2">
                <code className="hex min-w-0 flex-1 break-all text-paper">{b.url}</code>
                <Copy text={b.url} />
              </div>
              {b.items.length === 0 ? (
                <p className="text-sm text-paper-dim">Waiting for the first alert. Use this URL as the webhook of a subscription; the watchtower reads the chain every 30 seconds.</p>
              ) : (
                <ul className="divide-y divide-line border-y border-line">
                  {b.items.map((it) => (
                    <InboxRow key={it.id} item={it} fresh={now - Date.parse(it.receivedAt) < 20_000} />
                  ))}
                </ul>
              )}
              <button type="button" className="text-sm text-paper-dim underline-offset-4 hover:text-paper hover:underline" onClick={() => remove(b.id)}>
                Remove this inbox
              </button>
            </div>
          ))}
          {data.inboxes.length < data.limits.perWallet && (
            <Button variant="ghost" size="sm" onClick={create} disabled={busy}>
              {busy ? "Making it…" : "Another test inbox"}
            </Button>
          )}
        </div>
      )}
      {err && (
        <div className="mt-3">
          <Note tone="error">{err}</Note>
        </div>
      )}
    </Panel>
  );
}

function InboxRow({ item, fresh }: { item: InboxItem; fresh: boolean }) {
  const p = item.payload as {
    event?: string;
    network?: NetworkName;
    chainId?: number;
    address?: Address;
    txHash?: string;
    blockNumber?: string;
    explorerUrl?: string;
    observedAt?: string;
    args?: Record<string, unknown>;
  };
  const net = p.network === "mainnet" ? "mainnet" : "testnet";
  return (
    <li className={`py-3 text-sm transition-colors duration-700 ${fresh ? "bg-[var(--sodium)]/10" : ""}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="flex flex-wrap items-baseline gap-2">
          <span className="font-semibold">{p.event ?? "alert"}</span>
          <span className="text-xs text-paper-dim">
            {net} · chain {p.chainId}
          </span>
          {fresh && <Mark tone="pq">Just arrived</Mark>}
        </span>
        <span className="text-paper-dim tabular-nums">received {clock(item.receivedAt)}</span>
      </div>
      <div className="mt-2 grid gap-x-3 gap-y-0.5 sm:grid-cols-[auto_1fr]">
        <span className="text-paper-dim">Contract</span>
        {p.address ? <Hex value={p.address} chars={8} href={explorer(net, "address", p.address)} /> : <span />}
        <span className="text-paper-dim">Transaction</span>
        <span className="flex flex-wrap items-baseline gap-2">
          {p.txHash && <Hex value={p.txHash} chars={8} href={p.explorerUrl ?? explorer(net, "tx", p.txHash)} />}
          <span className="text-paper-dim">block {p.blockNumber}</span>
        </span>
        <span className="text-paper-dim">Signature</span>
        <span className="flex flex-wrap items-center gap-2">
          <Mark tone="ok">Valid</Mark>
          <span className="text-xs text-paper-dim">
            HMAC-SHA256 of the body, delivery {item.deliveryId}, sent {clock(item.sentAt)}
          </span>
        </span>
      </div>
      {p.args && Object.keys(p.args).length > 0 && (
        <p className="mt-1 break-all text-xs text-paper-dim">
          {Object.entries(p.args)
            .map(([k, v]) => `${k} ${argText(v)}`)
            .join(" · ")}
        </p>
      )}
      <details className="mt-1">
        <summary className="cursor-pointer text-xs text-paper-dim">JSON as delivered</summary>
        <pre className="mt-1 max-h-64 overflow-auto border border-line bg-prussian-ink/60 p-2 text-xs">{JSON.stringify(item.payload, null, 2)}</pre>
      </details>
    </li>
  );
}
