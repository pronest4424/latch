"use client";
// API keys for the paid API (/api/v1): create, top up with USDG, cap, rotate, revoke. The key is shown once; the
// server keeps only its hash. Top-ups are USDG transfers from the signed-in wallet to the public revenue wallet.
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { encodeFunctionData, erc20Abi, parseUnits, type Address, type Hex } from "viem";
import { Button, Copy, Field, Input, Mark, Note, Panel } from "@/components/ui";
import { relay, useWallet } from "@/lib/client/wallet";
import { explorer } from "@/lib/latch/chains";
import { WalletSignInPanel, api } from "./wallet-session";

const USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168" as Address;

type Key = { id: string; prefix: string; label: string; balance_usdg: string; daily_cap_usdg: string; spent_today_usdg: string; created_at: string; revoked_at: string | null };
type Index = {
  payments: { enabled: boolean; reason: string | null; x402: { pay_to: Address | null }; free_calls_per_day: number; api_keys: { default_daily_cap_usdg: string } };
  endpoints: { name: string; method: string; path: string; price_usdg: string | null; free: boolean }[];
};

export function ApiKeysPanel() {
  const wallet = useWallet();
  const [session, setSession] = useState<{ wallet: Address } | null>(null);
  const [keys, setKeys] = useState<Key[]>([]);
  const [index, setIndex] = useState<Index | null>(null);
  const [fresh, setFresh] = useState<{ id: string; key: string } | null>(null);
  const [label, setLabel] = useState("");
  const [msg, setMsg] = useState<{ tone: "ok" | "error" | "info"; text: React.ReactNode } | null>(null);

  const load = useCallback(async () => {
    const [k, i] = await Promise.all([api<{ wallet: Address; keys: Key[] }>("/api/v1/keys"), api<Index>("/api/v1")]);
    setIndex(i.body);
    if (k.status === 200) {
      setSession({ wallet: k.body.wallet });
      setKeys(k.body.keys);
    } else {
      setSession(null);
      setKeys([]);
    }
  }, []);
  useEffect(() => {
    // Reads after the await; nothing is set synchronously.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  async function create() {
    setMsg(null);
    const r = await api<{ id: string; key: string }>("/api/v1/keys", { method: "POST", body: JSON.stringify({ label }) });
    if (r.status !== 201) return setMsg({ tone: "error", text: r.body.error ?? "Could not create the key." });
    setFresh({ id: r.body.id, key: r.body.key });
    setLabel("");
    await load();
  }

  async function post(path: string, body: unknown, done: string) {
    setMsg(null);
    const r = await api<{ key?: string; id?: string }>(path, { method: "POST", body: JSON.stringify(body) });
    if (r.status !== 200) return setMsg({ tone: "error", text: r.body.error ?? "That did not work." });
    if (r.body.key && r.body.id) setFresh({ id: r.body.id, key: r.body.key });
    setMsg({ tone: "ok", text: done });
    await load();
  }

  async function topUp(k: Key, amount: string) {
    const payTo = index?.payments.x402.pay_to;
    if (!payTo) return setMsg({ tone: "error", text: "Top-ups are not open yet: no revenue wallet is configured." });
    if (!wallet.account || wallet.account.toLowerCase() !== session?.wallet.toLowerCase())
      return setMsg({ tone: "error", text: "Connect the same wallet you signed in with: the top-up must come from it." });
    let value: bigint;
    try {
      value = parseUnits(amount, 6);
    } catch {
      return setMsg({ tone: "error", text: "Enter an amount like 5 or 2.5." });
    }
    try {
      setMsg({ tone: "info", text: "Simulating, then asking your wallet…" });
      const { hash } = await relay("mainnet", { to: USDG, data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [payTo, value] }) });
      const link = (
        <a className="underline" href={explorer("mainnet", "tx", hash)} target="_blank" rel="noreferrer">
          transfer
        </a>
      );
      for (let i = 0; i < 40; i++) {
        setMsg({ tone: "info", text: <>Sent ({link}). Waiting for 12 confirmations before crediting the key…</> });
        const r = await api<{ balance_usdg: string }>("/api/v1/keys/topup", { method: "POST", body: JSON.stringify({ key_id: k.id, tx_hash: hash as Hex }) });
        if (r.status === 200) {
          setMsg({ tone: "ok", text: <>Credited ({link}). Balance: {r.body.balance_usdg} USDG.</> });
          return void (await load());
        }
        if (r.status !== 425) return setMsg({ tone: "error", text: <>{r.body.error} ({link})</> });
        await new Promise((res) => setTimeout(res, 5000));
      }
      setMsg({ tone: "error", text: <>Still not confirmed. Try the top-up again later with the same {link}.</> });
    } catch (e) {
      setMsg({ tone: "error", text: (e as Error).message.split("\n")[0] });
    }
  }

  const st = index?.payments;
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="space-y-6">
        <Panel title="Paid API" note={st?.enabled ? "payments on" : "free for now"}>
          <div className="space-y-3 text-sm">
            <p className="text-paper-dim">
              Five endpoints with the inspector&apos;s answers for any contract on Robinhood Chain. Pay per call with x402 (USDG, no account), or with a key and a
              prepaid balance. Charged only when a call succeeds. <Link className="underline" href="/docs/paid-api">Docs</Link> ·{" "}
              <a className="underline" href="/api/v1/openapi.json">OpenAPI</a>
            </p>
            {st && !st.enabled && <Note tone="info">Payments are not switched on yet, so every endpoint is free (rate limited).</Note>}
            <table className="w-full text-left">
              <tbody>
                {index?.endpoints.map((e) => (
                  <tr key={e.name} className="border-b border-line last:border-0">
                    <td className="py-1.5 font-mono text-xs">
                      {e.method} {e.path}
                    </td>
                    <td className="py-1.5 text-right">{e.free ? <Mark tone="muted">free</Mark> : `${e.price_usdg} USDG`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {st && <p className="text-paper-dim">Free tier: {st.free_calls_per_day} call{st.free_calls_per_day === 1 ? "" : "s"} per day.</p>}
            {st?.x402.pay_to && (
              <p className="text-paper-dim">
                Revenue wallet:{" "}
                <a className="hex underline" href={explorer("mainnet", "address", st.x402.pay_to)} target="_blank" rel="noreferrer">
                  {st.x402.pay_to}
                </a>
              </p>
            )}
          </div>
        </Panel>
        {!session && <WalletSignInPanel session={session} onChange={load} hint="Keys belong to a wallet. Sign in with the wallet that will top them up." />}
      </div>

      <div className="space-y-6">
        {session && (
          <Panel title="Your API keys" note={session.wallet.slice(0, 8) + "…"}>
            <div className="space-y-4 text-sm">
              <div className="flex gap-2">
                <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Label, e.g. dashboard" aria-label="Key label" />
                <Button onClick={create}>New key</Button>
              </div>
              {fresh && (
                <Note tone="ok">
                  <div className="font-semibold">Copy this key now: it is not shown again.</div>
                  <div className="mt-1 flex items-center gap-2">
                    <code className="break-all font-mono text-xs">{fresh.key}</code>
                    <Copy text={fresh.key} />
                  </div>
                  <div className="mt-1 text-paper-dim">Send it as Authorization: Bearer &lt;key&gt;. Keep it on a server, never in a web page.</div>
                </Note>
              )}
              {keys.length === 0 && <p className="text-paper-dim">No keys yet.</p>}
              <ul className="divide-y divide-line">
                {keys.map((k) => (
                  <KeyRow key={k.id} k={k} onTopUp={topUp} onPost={post} />
                ))}
              </ul>
              <div aria-live="polite">{msg && <Note tone={msg.tone}>{msg.text}</Note>}</div>
            </div>
          </Panel>
        )}
      </div>
    </div>
  );
}

function KeyRow({ k, onTopUp, onPost }: { k: Key; onTopUp: (k: Key, amount: string) => void; onPost: (path: string, body: unknown, done: string) => void }) {
  const [amount, setAmount] = useState("5");
  const [cap, setCap] = useState(k.daily_cap_usdg);
  const revoked = !!k.revoked_at;
  return (
    <li className="space-y-2 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="font-mono">{k.prefix}…</span> {k.label && <span className="text-paper-dim">· {k.label}</span>} {revoked && <Mark tone="muted">revoked</Mark>}
        </div>
        <div className="text-right">
          <div className="font-mono">{k.balance_usdg} USDG</div>
          <div className="text-xs text-paper-dim">
            {k.spent_today_usdg} of {k.daily_cap_usdg} spent today
          </div>
        </div>
      </div>
      {!revoked && (
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label="Top up (USDG)">
            <div className="flex gap-2">
              <Input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" />
              <Button variant="line" onClick={() => onTopUp(k, amount)}>
                Send
              </Button>
            </div>
          </Field>
          <Field label="Daily cap (USDG)">
            <div className="flex gap-2">
              <Input value={cap} onChange={(e) => setCap(e.target.value)} inputMode="decimal" />
              <Button variant="line" onClick={() => onPost("/api/v1/keys/cap", { id: k.id, daily_cap_usdg: cap }, "Daily cap saved.")}>
                Save
              </Button>
            </div>
          </Field>
          <div className="flex gap-2 sm:col-span-2">
            <Button size="sm" variant="ghost" onClick={() => onPost("/api/v1/keys/rotate", { id: k.id }, "New secret issued; the old one no longer works.")}>
              Rotate secret
            </Button>
            <Button size="sm" variant="ghost" onClick={() => onPost("/api/v1/keys/revoke", { id: k.id }, "Key revoked.")}>
              Revoke
            </Button>
          </div>
        </div>
      )}
    </li>
  );
}
