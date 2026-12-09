"use client";
import Link from "next/link";
import { useState } from "react";
import { isAddress } from "viem";
import { Button, Field, Hex, Input, Mark, Note, Select, cx } from "@/components/ui";
import { actions, useStore } from "@/lib/client/store";

type Result = {
  address: string;
  network: string;
  networkName: string;
  chainId: number;
  block: string;
  accountType: "eoa" | "eoa-7702" | "contract" | "unused";
  verdict: "exposed" | "not-yet-exposed" | "depends-on-keys" | "pq-controlled" | "no-key-authority";
  headline: string;
  explanation: string;
  caveats: string[];
  nextStep: { text: string; href?: string };
  balance: string;
  symbol: string;
  txCount: number;
  explorerUrl: string;
  inspectionId?: string;
  checkedAt: string;
};

export const EXPOSURE_NETWORK_OPTIONS = [
  ["mainnet", "Robinhood Chain (4663)"],
  ["testnet", "Robinhood Chain testnet (46630)"],
  ["ethereum", "Ethereum (1)"],
  ["arbitrum", "Arbitrum One (42161)"],
  ["base", "Base (8453)"],
  ["optimism", "OP Mainnet (10)"],
  ["avalanche", "Avalanche C-Chain (43114)"],
] as const;

const VERDICT: Record<Result["verdict"], { word: string; tone: "ecdsa" | "pq" | "muted" | "ok" | "critical" }> = {
  exposed: { word: "Exposed", tone: "ecdsa" },
  "not-yet-exposed": { word: "Not yet exposed", tone: "muted" },
  "depends-on-keys": { word: "Depends on its keys", tone: "ecdsa" },
  "pq-controlled": { word: "Post-quantum controlled", tone: "pq" },
  "no-key-authority": { word: "No key authority", tone: "ok" },
};
const TYPE: Record<Result["accountType"], string> = { eoa: "Wallet (EOA)", "eoa-7702": "Wallet with EIP-7702 delegation", contract: "Contract", unused: "Unused address" };

export function ExposureChecker() {
  const watch = useStore((s) => s.watch);
  const [address, setAddress] = useState("");
  const [network, setNetwork] = useState<string>("mainnet");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [r, setR] = useState<Result | null>(null);

  async function check(e: React.FormEvent) {
    e.preventDefault();
    const a = address.trim();
    if (!isAddress(a)) return setError("That is not an address: 0x followed by 40 hex characters.");
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/exposure", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ address: a, network }) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error ?? `HTTP ${res.status}`);
      setR(d);
    } catch (err) {
      setError((err as Error).message);
      setR(null);
    } finally {
      setBusy(false);
    }
  }

  const watched = r && watch.some((w) => w.kind === "address" && w.id.toLowerCase() === `${r.network}:${r.address}`.toLowerCase());
  const v = r ? VERDICT[r.verdict] : null;

  return (
    <div>
      <form onSubmit={check} className="grid gap-3 md:grid-cols-[1fr_260px_auto] md:items-end">
        <Field label="Address">
          <Input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="0x…" className="font-mono" spellCheck={false} required />
        </Field>
        <Field label="Network">
          <Select value={network} onChange={(e) => setNetwork(e.target.value)}>
            {EXPOSURE_NETWORK_OPTIONS.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        <Button type="submit" disabled={busy}>
          {busy ? "Checking…" : "Check"}
        </Button>
      </form>
      <div aria-live="polite" className="mt-4">
        {error && <Note tone="error">{error}</Note>}
        {r && v && (
          <div className={cx("border p-4", r.verdict === "exposed" || r.verdict === "depends-on-keys" ? "border-sodium" : "border-line-strong")}>
            <div className="flex flex-wrap items-center gap-2">
              <Mark tone={v.tone}>{v.word}</Mark>
              <span className="text-sm text-paper-dim">
                {TYPE[r.accountType]} on {r.networkName}, block {r.block}
              </span>
            </div>
            <h3 className="wide mt-2 text-xl font-semibold">{r.headline}</h3>
            <p className="mt-2 max-w-3xl">{r.explanation}</p>
            <dl className="mt-3 flex flex-wrap gap-x-8 gap-y-2 text-sm">
              <div>
                <dt className="text-paper-dim">Address</dt>
                <dd>
                  <Hex value={r.address} chars={6} href={r.explorerUrl} />
                </dd>
              </div>
              <div>
                <dt className="text-paper-dim">Balance</dt>
                <dd className="tabular-nums">
                  {Number(r.balance).toLocaleString("en-US", { maximumFractionDigits: 6 })} {r.symbol}
                </dd>
              </div>
              <div>
                <dt className="text-paper-dim">Transactions sent</dt>
                <dd className="tabular-nums">{r.txCount}</dd>
              </div>
            </dl>
            {r.caveats.length > 0 && (
              <ul className="mt-3 list-disc space-y-0.5 pl-5 text-sm text-paper-dim">
                {r.caveats.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            )}
            <div className="mt-4 flex flex-wrap items-center gap-3">
              {r.nextStep.href ? (
                <Link href={r.nextStep.href} className="font-semibold underline underline-offset-4">
                  {r.nextStep.text}
                </Link>
              ) : (
                <span className="font-semibold">{r.nextStep.text}</span>
              )}
              <Button
                variant="line"
                size="sm"
                onClick={() =>
                  actions.toggleWatch({
                    kind: "address",
                    id: `${r.network}:${r.address}`,
                    network: r.network === "mainnet" || r.network === "testnet" ? r.network : undefined,
                    note: `${v.word} on ${r.networkName}`,
                  })
                }
              >
                {watched ? "Remove from watchlist" : "Save to watchlist"}
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
