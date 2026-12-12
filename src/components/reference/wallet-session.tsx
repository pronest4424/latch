"use client";
// Wallet sign-in (EIP-4361) for the console features that belong to a wallet: credits, monitors and the watchtower.
// One session cookie covers all of them. The signature proves control of the address and nothing else.
import { useState, type ReactNode } from "react";
import { createWalletClient, custom, type Address } from "viem";
import { createSiweMessage } from "viem/siwe";
import { Button, Note, Panel } from "@/components/ui";
import { WalletButton } from "@/components/wallet-button";
import { useWallet } from "@/lib/client/wallet";

export async function api<T>(path: string, init?: RequestInit): Promise<{ status: number; body: T & { error?: string } }> {
  const r = await fetch(path, { ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
  const body = (await r.json().catch(() => ({}))) as T & { error?: string };
  return { status: r.status, body };
}

export function WalletSignInPanel({ session, onChange, hint }: { session: { wallet: Address } | null; onChange: () => Promise<void> | void; hint?: ReactNode }) {
  const w = useWallet();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  async function signIn() {
    if (!w.active || !w.account) return;
    setBusy(true);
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
        statement: "Sign in to Latch. This only proves you control this wallet. It cannot move funds or authorise Latch operations.",
      });
      const wc = createWalletClient({ account: w.account, transport: custom(w.active.provider) });
      const signature = await wc.signMessage({ account: w.account, message });
      const r = await api<{ wallet: Address }>("/api/credits/auth/verify", { method: "POST", body: JSON.stringify({ message, signature }) });
      if (r.status !== 200) throw new Error(r.body.error ?? "Sign-in failed.");
      setMsg({ tone: "ok", text: "Signed in." });
      await onChange();
    } catch (e) {
      setMsg({ tone: "error", text: (e as Error & { shortMessage?: string }).shortMessage ?? (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    await api("/api/credits/auth/logout", { method: "POST" });
    setMsg(null);
    await onChange();
  }

  const mismatch = session && w.account && session.wallet.toLowerCase() !== w.account.toLowerCase();

  return (
    <Panel title="Wallet sign-in" note="EIP-4361 message, no transaction, no gas">
      {session ? (
        <div className="space-y-3">
          <p className="text-sm">
            Signed in as <span className="hex break-all">{session.wallet}</span>
          </p>
          {mismatch && <Note tone="warn">Your wallet now shows another account. Sign out and sign in again to use it.</Note>}
          <Button variant="line" size="sm" onClick={signOut}>
            Sign out
          </Button>
        </div>
      ) : !w.account ? (
        <div className="space-y-3">
          <p className="text-sm text-paper-dim">Connect a browser wallet, then sign a short message to prove you control it. {hint}</p>
          <WalletButton />
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-paper-dim">
            Sign a message with <span className="hex">{w.account}</span>. It cannot move funds.
          </p>
          <Button onClick={signIn} disabled={busy}>
            {busy ? "Waiting for the wallet…" : "Sign in with this wallet"}
          </Button>
        </div>
      )}
      {msg && (
        <div className="mt-3" aria-live="polite">
          <Note tone={msg.tone}>{msg.text}</Note>
        </div>
      )}
    </Panel>
  );
}
