"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { createWalletClient, custom, encodeFunctionData, formatUnits, isHex, parseAbi, type Address, type Hex } from "viem";
import { createSiweMessage } from "viem/siwe";
import { Button, Field, Input, Mark, Note, Panel, Textarea } from "@/components/ui";
import { WalletButton } from "@/components/wallet-button";
import { explorer } from "@/lib/latch/chains";
import { relay, useWallet } from "@/lib/client/wallet";

type Monitor = { id: string; network: string; address: string; score: number | null; summary: string | null; lastCheckedAt: string | null; alert: string | null; createdAt: string };
type State = {
  enabled: boolean;
  reason: string | null;
  token: { symbol: string; address: Address | null };
  treasury: Address | null;
  terms: { tokensPerCredit: string; discountedTokensPerCredit: string; discountPercent: number; discountMinHolding: string; confirmations: number; quoteMinutes: number };
  limits: { bulk: number; monitors: number };
  free: boolean;
  session: { wallet: Address } | null;
  balance: number | null;
  ledger: { delta: number; reason: string; createdAt: string }[];
  monitors: Monitor[];
};
type Quote = { id: string; credits: number; amount: string; tokensPerCredit: string; discounted: boolean; balance: string; decimals: number; token: Address; treasury: Address; expiresAt: number };
type BulkRow = { address: string; ok: boolean; id?: string; score?: number; ecdsaKeys?: number; summary?: string; error?: string };

const PENDING_KEY = "latch:credits:pending";
const n = (v: string | number) => Number(v).toLocaleString("en-US");
const when = (iso: string | null) => (iso ? new Date(iso).toISOString().replace("T", " ").slice(0, 16) + " UTC" : "not yet");
const erc20 = parseAbi(["function transfer(address to, uint256 amount) returns (bool)"]);

async function api<T>(path: string, init?: RequestInit): Promise<{ status: number; body: T & { error?: string } }> {
  const r = await fetch(path, { ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
  const body = (await r.json().catch(() => ({}))) as T & { error?: string };
  return { status: r.status, body };
}

export function CreditsPanel() {
  const w = useWallet();
  const [state, setState] = useState<State | null>(null);
  const [loadErr, setLoadErr] = useState("");
  const [msg, setMsg] = useState<{ tone: "ok" | "error" | "info"; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const r = await api<State>("/api/credits/state");
      if (r.status !== 200) throw new Error(r.body.error ?? `HTTP ${r.status}`);
      setState(r.body);
      setLoadErr("");
    } catch (e) {
      setLoadErr((e as Error).message);
    }
  }, []);
  useEffect(() => {
    const t = setTimeout(refresh, 0);
    return () => clearTimeout(t);
  }, [refresh]);

  async function signIn() {
    if (!w.active || !w.account) return;
    setBusy("signin");
    setMsg(null);
    try {
      const nonce = await api<{ nonce: string }>("/api/credits/auth/nonce");
      if (nonce.status !== 200) throw new Error(nonce.body.error ?? "Could not start sign-in.");
      const chainId = w.chainId === 46630 ? 46630 : 4663;
      const message = createSiweMessage({
        address: w.account,
        chainId,
        domain: window.location.host,
        uri: window.location.origin,
        version: "1",
        nonce: nonce.body.nonce,
        issuedAt: new Date(),
        expirationTime: new Date(Date.now() + 10 * 60_000),
        statement: "Sign in to Latch credits. This only proves you control this wallet. It cannot move funds or authorise Latch operations.",
      });
      const wc = createWalletClient({ account: w.account, transport: custom(w.active.provider) });
      const signature = await wc.signMessage({ account: w.account, message });
      const r = await api<{ wallet: Address }>("/api/credits/auth/verify", { method: "POST", body: JSON.stringify({ message, signature }) });
      if (r.status !== 200) throw new Error(r.body.error ?? "Sign-in failed.");
      setMsg({ tone: "ok", text: "Signed in." });
      await refresh();
    } catch (e) {
      setMsg({ tone: "error", text: (e as Error & { shortMessage?: string }).shortMessage ?? (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  async function signOut() {
    await api("/api/credits/auth/logout", { method: "POST" });
    await refresh();
  }

  if (loadErr) return <Note tone="error">Could not load the credits status: {loadErr}</Note>;
  if (!state) return <p className="text-paper-dim">Loading…</p>;

  const mismatch = state.session && w.account && state.session.wallet.toLowerCase() !== w.account.toLowerCase();

  return (
    <div className="space-y-6">
      {state.enabled ? (
        <Note tone="info">
          Credits pay for extra server work: bulk reports and daily monitors. They are a ledger entry, not a token: they cannot be transferred, earn nothing and are not refunded once paid. Everything else in Latch stays free.
        </Note>
      ) : (
        <Note tone="warn">
          <strong>Paid credits are off.</strong> Nothing here asks for payment. While that is the case, bulk reports (up to {state.limits.bulk} addresses) and up to {state.limits.monitors} daily monitors per signed-in wallet are free.
          {state.token.address ? (
            <>
              {" "}The only {state.token.symbol} token is <span className="hex break-all">{state.token.address}</span> on Robinhood Chain mainnet; any other contract using the name is not ours.
            </>
          ) : null}
        </Note>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="Wallet sign-in" note="EIP-4361 message, no transaction, no gas">
          {state.session ? (
            <div className="space-y-3">
              <p className="text-sm">
                Signed in as <span className="hex">{state.session.wallet}</span>
              </p>
              {mismatch && <Note tone="warn">Your wallet now shows another account. Sign out and sign in again to use it.</Note>}
              <Button variant="line" size="sm" onClick={signOut}>
                Sign out
              </Button>
            </div>
          ) : !w.account ? (
            <div className="space-y-3">
              <p className="text-sm text-paper-dim">Connect a browser wallet, then sign a short message to prove you control it. {state.free ? "Monitors need this; bulk reports do not." : ""}</p>
              <WalletButton />
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-sm text-paper-dim">
                Sign a message with <span className="hex">{w.account}</span>. It cannot move funds.
              </p>
              <Button onClick={signIn} disabled={busy === "signin"}>
                {busy === "signin" ? "Waiting for the wallet…" : "Sign in with this wallet"}
              </Button>
            </div>
          )}
          {msg && (
            <div className="mt-3" aria-live="polite">
              <Note tone={msg.tone}>{msg.text}</Note>
            </div>
          )}
        </Panel>

        {state.enabled ? (
          <BuyCredits state={state} onDone={refresh} />
        ) : (
          <Panel title="Terms, if credits are ever switched on" tone="deep">
            <ul className="list-disc space-y-1.5 pl-5 text-sm marker:text-paper-dim">
              <li>
                {n(state.terms.tokensPerCredit)} tokens buy 1 credit. Holding {n(state.terms.discountMinHolding)} or more gives {state.terms.discountPercent}% off ({n(state.terms.discountedTokensPerCredit)} per credit).
              </li>
              <li>One ERC-20 transfer from your wallet, no approvals. Credited after {state.terms.confirmations} confirmations.</li>
              <li>Bulk report: 1 credit per address, refunded if the inspection fails. Monitor: 1 credit per address per daily check.</li>
              <li>Credits are not a token: no transfers, no yield, no refunds once paid.</li>
            </ul>
            <p className="mt-3 text-sm text-paper-dim">
              Read more in <Link className="underline underline-offset-4" href="/docs/credits">the credits guide</Link>.
            </p>
          </Panel>
        )}
      </div>

      <BulkReport state={state} onDone={refresh} />
      <Monitors state={state} onDone={refresh} />

      {state.enabled && state.session && state.ledger.length > 0 && (
        <Panel title="Credit history">
          <ul className="divide-y divide-line text-sm">
            {state.ledger.map((l, i) => (
              <li key={i} className="flex items-baseline justify-between gap-3 py-2">
                <span>{l.reason}</span>
                <span className="flex shrink-0 gap-3">
                  <span className={l.delta < 0 ? "tabular-nums text-paper-dim" : "tabular-nums text-frost"}>{l.delta > 0 ? `+${l.delta}` : l.delta}</span>
                  <span className="text-paper-dim">{when(l.createdAt)}</span>
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}

function BuyCredits({ state, onDone }: { state: State; onDone: () => Promise<void> }) {
  const w = useWallet();
  const [credits, setCredits] = useState("10");
  const [quote, setQuote] = useState<{ quote: Quote; token: string } | null>(null);
  const [pending, setPending] = useState<{ txHash: Hex; token: string } | null>(null);
  const [recoverHash, setRecoverHash] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: "ok" | "error" | "info"; text: string } | null>(null);
  const [now, setNow] = useState(0);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    const saved = localStorage.getItem(PENDING_KEY);
    const r = setTimeout(() => {
      setNow(Date.now());
      if (saved) {
        try {
          setPending(JSON.parse(saved));
        } catch {}
      }
    }, 0);
    return () => {
      clearInterval(t);
      clearTimeout(r);
    };
  }, []);

  const check = useCallback(
    async (p: { txHash: Hex; token: string }) => {
      const r = await api<{ status: string; confirmations?: number; needed?: number; credits?: number; error?: string }>("/api/credits/payments", {
        method: "POST",
        body: JSON.stringify({ txHash: p.txHash, quote: p.token }),
      });
      if (r.body.status === "pending") {
        setMsg({ tone: "info", text: `Waiting for confirmations: ${r.body.confirmations ?? 0} of ${r.body.needed}. This page checks again every 15 seconds.` });
        return false;
      }
      localStorage.removeItem(PENDING_KEY);
      setPending(null);
      if (r.body.status === "credited") setMsg({ tone: "ok", text: `${r.body.credits} credits added.` });
      else if (r.body.status === "already") setMsg({ tone: "ok", text: "That payment was already credited." });
      else setMsg({ tone: "error", text: r.body.error ?? "Payment not accepted." });
      await onDone();
      return true;
    },
    [onDone],
  );

  useEffect(() => {
    if (!pending || !state.session) return;
    let stop = false;
    const loop = async () => {
      if (stop) return;
      const done = await check(pending).catch(() => false);
      if (!done && !stop) setTimeout(loop, 15_000);
    };
    loop();
    return () => {
      stop = true;
    };
  }, [pending, state.session, check]);

  if (!state.session)
    return (
      <Panel title="Buy credits">
        <p className="text-sm text-paper-dim">Sign in with your wallet to see your balance and buy credits.</p>
      </Panel>
    );

  async function getQuote() {
    setBusy("quote");
    setMsg(null);
    const r = await api<{ quote: Quote; token: string }>("/api/credits/quotes", { method: "POST", body: JSON.stringify({ credits: Number(credits) }) });
    setBusy(null);
    if (r.status !== 200) return setMsg({ tone: "error", text: r.body.error ?? "Could not get a quote." });
    setQuote(r.body);
  }

  async function pay() {
    if (!quote) return;
    setBusy("pay");
    setMsg(null);
    try {
      const data = encodeFunctionData({ abi: erc20, functionName: "transfer", args: [quote.quote.treasury, BigInt(quote.quote.amount)] });
      const { hash } = await relay("mainnet", { to: quote.quote.token, data });
      const p = { txHash: hash, token: quote.token };
      localStorage.setItem(PENDING_KEY, JSON.stringify(p));
      setPending(p);
      setQuote(null);
    } catch (e) {
      setMsg({ tone: "error", text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  const left = quote ? Math.max(0, Math.floor((quote.quote.expiresAt - now) / 1000)) : 0;
  return (
    <Panel title="Credits" note={`Balance ${state.balance ?? 0}`}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Credits to buy" className="w-40">
            <Input inputMode="numeric" value={credits} onChange={(e) => setCredits(e.target.value.replace(/\D/g, ""))} />
          </Field>
          <Button variant="line" onClick={getQuote} disabled={busy !== null || !credits}>
            {busy === "quote" ? "Quoting…" : "Get a quote"}
          </Button>
        </div>
        {quote && (
          <div className="border border-line-strong p-3 text-sm" aria-live="polite">
            <p>
              {quote.quote.credits} credits for{" "}
              <strong className="tabular-nums">
                {n(formatUnits(BigInt(quote.quote.amount), quote.quote.decimals))} {state.token.symbol}
              </strong>{" "}
              ({n(quote.quote.tokensPerCredit)} per credit{quote.quote.discounted ? `, holder discount from your balance of ${n(formatUnits(BigInt(quote.quote.balance), quote.quote.decimals))}` : ""}).
            </p>
            <p className="mt-1 text-paper-dim">
              Valid for {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}. One transfer to <span className="hex">{quote.quote.treasury}</span>.
            </p>
            <div className="mt-3">
              {w.account?.toLowerCase() === state.session.wallet.toLowerCase() ? (
                <Button onClick={pay} disabled={busy !== null || left === 0}>
                  {busy === "pay" ? "Confirm in your wallet…" : "Pay with wallet"}
                </Button>
              ) : (
                <Note tone="warn">Connect the signed-in wallet to pay.</Note>
              )}
            </div>
          </div>
        )}
        {pending && (
          <p className="text-sm">
            Payment{" "}
            <a className="hex underline underline-offset-4" href={explorer("mainnet", "tx", pending.txHash)} target="_blank" rel="noreferrer">
              {pending.txHash.slice(0, 12)}…
            </a>{" "}
            is being checked.
          </p>
        )}
        <details className="text-sm">
          <summary className="cursor-pointer text-paper-dim">Recover a payment by transaction hash</summary>
          <div className="mt-2 flex gap-2">
            <Input className="font-mono text-sm" placeholder="0x… transaction hash" value={recoverHash} onChange={(e) => setRecoverHash(e.target.value.trim())} />
            <Button
              variant="line"
              className="shrink-0"
              disabled={!isHex(recoverHash) || recoverHash.length !== 66 || !(quote || pending)}
              onClick={() => {
                const token = pending?.token ?? quote?.token;
                if (token) check({ txHash: recoverHash as Hex, token });
              }}
            >
              Check
            </Button>
          </div>
          <p className="mt-1 text-xs text-paper-dim">Uses the quote you paid against, kept in this browser until the payment is credited.</p>
        </details>
        {msg && (
          <div aria-live="polite">
            <Note tone={msg.tone}>{msg.text}</Note>
          </div>
        )}
      </div>
    </Panel>
  );
}

function BulkReport({ state, onDone }: { state: State; onDone: () => Promise<void> }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [rows, setRows] = useState<BulkRow[] | null>(null);
  const addrs = text.split(/[\s,]+/).filter(Boolean);
  const needsSession = state.enabled && !state.session;

  async function run() {
    setBusy(true);
    setErr("");
    setRows(null);
    const r = await api<{ results: BulkRow[]; charged: number; refunded: number }>("/api/credits/bulk", { method: "POST", body: JSON.stringify({ addresses: addrs }) });
    setBusy(false);
    if (r.status !== 200) return setErr(r.body.error ?? `HTTP ${r.status}`);
    setRows(r.body.results);
    if (state.enabled) await onDone();
  }

  return (
    <Panel title="Bulk report" note={state.free ? <Mark tone="ok">Free while paid credits are off</Mark> : "1 credit per address, refunded on failure"}>
      <Field label={`Robinhood Chain mainnet addresses, up to ${state.limits.bulk}, one per line`}>
        <Textarea rows={4} placeholder={"0x…\n0x…"} value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button onClick={run} disabled={busy || addrs.length === 0 || addrs.length > state.limits.bulk || needsSession}>
          {busy ? `Inspecting ${addrs.length}…` : `Inspect ${addrs.length || ""} address${addrs.length === 1 ? "" : "es"}`}
        </Button>
        <span className="text-sm text-paper-dim">
          {addrs.length > state.limits.bulk ? `Too many: ${addrs.length} of ${state.limits.bulk}.` : needsSession ? "Sign in first." : state.enabled ? `Costs ${addrs.length} credit${addrs.length === 1 ? "" : "s"}.` : ""}
        </span>
      </div>
      {err && (
        <div className="mt-3">
          <Note tone="error">{err}</Note>
        </div>
      )}
      {rows && (
        <div className="mt-4 overflow-x-auto" aria-live="polite">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="text-paper-dim">
              <tr className="border-b border-line">
                <th className="py-2 pr-3 font-medium">Address</th>
                <th className="py-2 pr-3 text-right font-medium">Score</th>
                <th className="py-2 pr-3 text-right font-medium">ECDSA keys</th>
                <th className="py-2 font-medium">Summary</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.address} className="border-b border-line align-top last:border-0">
                  <td className="py-2 pr-3">
                    {r.id ? (
                      <Link href={`/console/inspections/${r.id}`} className="hex underline decoration-line-strong underline-offset-4 hover:decoration-paper">
                        {r.address.slice(0, 10)}…{r.address.slice(-6)}
                      </Link>
                    ) : (
                      <span className="hex">{r.address.slice(0, 10)}…</span>
                    )}
                  </td>
                  <td className="py-2 pr-3 text-right tabular-nums">{r.score ?? ""}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{r.ecdsaKeys !== undefined && (r.ecdsaKeys > 0 ? <Mark tone="ecdsa">{r.ecdsaKeys}</Mark> : "0")}</td>
                  <td className="py-2">{r.ok ? r.summary : <span className="text-signal">{r.error}</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

function Monitors({ state, onDone }: { state: State; onDone: () => Promise<void> }) {
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState("");

  async function add() {
    setBusy("add");
    setErr("");
    const r = await api("/api/credits/monitors", { method: "POST", body: JSON.stringify({ address }) });
    setBusy(null);
    if (r.status !== 201) return setErr(r.body.error ?? `HTTP ${r.status}`);
    setAddress("");
    await onDone();
  }
  async function act(id: string, method: "POST" | "DELETE") {
    setBusy(id);
    setErr("");
    const r = await api(`/api/credits/monitors/${id}`, { method });
    setBusy(null);
    if (r.status !== 200) setErr(r.body.error ?? `HTTP ${r.status}`);
    await onDone();
  }

  return (
    <Panel title="Daily monitors" note={state.free ? <Mark tone="ok">Free, up to {state.limits.monitors} per wallet</Mark> : "1 credit per address per daily check"}>
      <p className="text-sm text-paper-dim">Re-inspects a mainnet address once a day and raises an alert here when more ECDSA keys gain control or the risk score goes up. Alerts show on this page only.</p>
      {!state.session ? (
        <p className="mt-3 text-sm">Sign in with your wallet to add monitors.</p>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap gap-2">
            <label htmlFor="mon" className="sr-only">
              Address to monitor
            </label>
            <Input id="mon" className="min-w-0 flex-1 font-mono text-sm" placeholder="0x… mainnet address" value={address} onChange={(e) => setAddress(e.target.value.trim())} />
            <Button onClick={add} disabled={busy !== null || !address || state.monitors.length >= state.limits.monitors}>
              {busy === "add" ? "Checking…" : "Watch"}
            </Button>
          </div>
          {err && (
            <div className="mt-3">
              <Note tone="error">{err}</Note>
            </div>
          )}
          {state.monitors.length === 0 ? (
            <p className="mt-4 text-sm text-paper-dim">No monitors yet.</p>
          ) : (
            <ul className="mt-4 divide-y divide-line border-y border-line">
              {state.monitors.map((m) => (
                <li key={m.id} className="py-3 text-sm">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <a className="hex underline decoration-line-strong underline-offset-4" href={explorer("mainnet", "address", m.address)} target="_blank" rel="noreferrer">
                      {m.address}
                    </a>
                    <span className="flex gap-3">
                      <button type="button" className="text-paper-dim underline-offset-4 hover:text-paper hover:underline" disabled={busy !== null} onClick={() => act(m.id, "POST")}>
                        {busy === m.id ? "Checking…" : "Check now"}
                      </button>
                      <button type="button" className="text-paper-dim underline-offset-4 hover:text-paper hover:underline" disabled={busy !== null} onClick={() => act(m.id, "DELETE")}>
                        Remove
                      </button>
                    </span>
                  </div>
                  <p className="mt-1 text-paper-dim">
                    Score {m.score ?? "unknown"}, last checked {when(m.lastCheckedAt)}
                  </p>
                  {m.summary && <p className="mt-1">{m.summary}</p>}
                  {m.alert && (
                    <div className="mt-2">
                      <Note tone="warn">{m.alert}</Note>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Panel>
  );
}
