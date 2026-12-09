"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { isAddress } from "viem";
import { Button, Field, Input, Note, Panel, Select } from "@/components/ui";
import { useStore } from "@/lib/client/store";
import { STATUSES, type Workspace } from "@/lib/plan";
import { StatusMark } from "./status-track";
import { ago } from "./recent-inspections";
import { wsFetch } from "./ws-api";

export function WorkspacesList({ initialAddress = "", initialNetwork = "mainnet" }: { initialAddress?: string; initialNetwork?: "mainnet" | "testnet" }) {
  const router = useRouter();
  const token = useStore((s) => s.workspaceToken);
  const [rows, setRows] = useState<Workspace[] | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [address, setAddress] = useState(initialAddress);
  const [network, setNetwork] = useState<"mainnet" | "testnet">(initialNetwork);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    wsFetch<Workspace[]>("/api/workspaces")
      .then(setRows)
      .catch((e: Error) => setLoadErr(e.message));
  }, []);

  useEffect(() => {
    if (!token) return;
    load();
  }, [token, load]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!isAddress(address.trim())) return setError("That is not an address: 0x followed by 40 hex characters.");
    setBusy(true);
    setError(null);
    try {
      const d = await wsFetch<{ workspace: Workspace }>("/api/workspaces", {
        method: "POST",
        body: JSON.stringify({ name: name.trim() || `Contract ${address.trim().slice(0, 8)}`, network, address: address.trim() }),
      });
      router.push(`/console/workspaces/${d.workspace.id}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
      <Panel title="Your workspaces" note="Private to this browser">
        {loadErr ? (
          <Note tone="error">{loadErr}</Note>
        ) : !rows ? (
          <p className="text-paper-dim">Loading…</p>
        ) : rows.length === 0 ? (
          <div className="text-paper-dim">
            <p>No workspaces in this browser yet.</p>
            <p className="mt-2 text-sm">
              A workspace keeps one contract&apos;s latest inspection, its migration plan and where you are in it. Start one on the right.
            </p>
          </div>
        ) : (
          <>
            <ul className="divide-y divide-line border-y border-line">
              {rows.map((w) => (
                <li key={w.id}>
                  <Link href={`/console/workspaces/${w.id}`} className="grid gap-1 py-3 hover:bg-white/5 sm:grid-cols-[1fr_auto] sm:items-center sm:gap-4">
                    <span className="min-w-0">
                      <span className="block font-semibold">{w.name}</span>
                      <span className="hex text-paper-dim">
                        {w.address.slice(0, 10)}…{w.address.slice(-6)}
                      </span>
                      <span className="ml-2 text-xs text-paper-dim">{w.network}</span>
                    </span>
                    <span className="flex items-center gap-3">
                      <StatusMark status={w.status} />
                      <span className="text-xs text-paper-dim tabular-nums">{ago(w.updatedAt)}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-sm text-paper-dim">
              {STATUSES.map((s) => `${rows.filter((r) => r.status === s.key).length} ${s.label.toLowerCase()}`).join(", ")}
            </p>
          </>
        )}
      </Panel>
      <Panel title="New workspace">
        <form onSubmit={create} className="space-y-4">
          <Field label="Name" hint="Only this browser sees it.">
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Vault admin" />
          </Field>
          <Field label="Contract or wallet address">
            <Input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="0x…" className="font-mono" spellCheck={false} required />
          </Field>
          <Field label="Network">
            <Select value={network} onChange={(e) => setNetwork(e.target.value as "mainnet" | "testnet")}>
              <option value="mainnet">Robinhood Chain mainnet (4663)</option>
              <option value="testnet">Robinhood Chain testnet (46630)</option>
            </Select>
          </Field>
          <Button type="submit" disabled={busy || !token}>
            {busy ? "Inspecting…" : "Create and inspect"}
          </Button>
          <div aria-live="polite">{error && <Note tone="error">{error}</Note>}</div>
          <p className="text-xs text-paper-dim">
            Workspaces are tied to an anonymous id kept in this browser&apos;s storage. Clearing site data loses access to them; the server keeps only a hash
            of the id.
          </p>
        </form>
      </Panel>
    </div>
  );
}
