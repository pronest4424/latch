"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, ButtonLink } from "@/components/ui";

export function ReportActions({ address, network }: { address: string; network: "mainnet" | "testnet" }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function reinspect() {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/inspections", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ address, network }) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error ?? `HTTP ${res.status}`);
      router.push(`/console/inspections/${d.id}`);
      router.refresh();
      setMsg("Inspected again. Reports less than a minute apart are reused.");
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        variant="line"
        size="sm"
        onClick={async () => {
          await navigator.clipboard.writeText(window.location.href);
          setCopied(true);
          setTimeout(() => setCopied(false), 1400);
        }}
      >
        {copied ? "Link copied" : "Copy link"}
      </Button>
      <Button variant="line" size="sm" onClick={reinspect} disabled={busy}>
        {busy ? "Reading the chain…" : "Re-inspect"}
      </Button>
      <ButtonLink variant="solid" size="sm" href={`/console/workspaces?address=${address}&network=${network}`}>
        Make a workspace from this
      </ButtonLink>
      <p aria-live="polite" className="w-full text-sm text-paper-dim empty:hidden">
        {msg}
      </p>
    </div>
  );
}
