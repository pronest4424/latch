"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { isAddress } from "viem";
import { Button, Field, Input, Note, cx } from "@/components/ui";

type Net = "mainnet" | "testnet";

export function InspectorForm({ initialAddress = "", initialNetwork = "mainnet" }: { initialAddress?: string; initialNetwork?: Net }) {
  const router = useRouter();
  const [address, setAddress] = useState(initialAddress);
  const [network, setNetwork] = useState<Net>(initialNetwork);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ran = useRef(false);

  async function run(addr: string, net: Net) {
    const a = addr.trim();
    if (!isAddress(a)) {
      setError("That is not an address: 0x followed by 40 hex characters.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/inspections", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ address: a, network: net }) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error ?? `HTTP ${res.status}`);
      router.push(`/console/inspections/${d.id}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  useEffect(() => {
    if (ran.current || !initialAddress || !isAddress(initialAddress.trim())) return;
    ran.current = true;
    // Auto-run once when the page is opened with ?address=
    void run(initialAddress, initialNetwork);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void run(address, network);
      }}
      className="space-y-4"
    >
      <Field label="Contract or wallet address">
        <Input
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          placeholder="0x…"
          spellCheck={false}
          autoComplete="off"
          inputMode="text"
          className="font-mono"
          required
        />
      </Field>
      <fieldset>
        <legend className="mb-1 text-sm font-medium text-paper-dim">Network</legend>
        <div className="inline-flex border border-line-strong" role="radiogroup">
          {(["mainnet", "testnet"] as const).map((n) => (
            <label key={n} className={cx("cursor-pointer px-4 py-2 text-sm has-focus-visible:outline-2 has-focus-visible:outline-sodium", network === n ? "bg-paper text-prussian-ink" : "text-paper-dim hover:text-paper")}>
              <input type="radio" name="network" value={n} checked={network === n} onChange={() => setNetwork(n)} className="sr-only" />
              {n === "mainnet" ? "Mainnet 4663" : "Testnet 46630"}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={busy}>
          {busy ? "Reading the chain…" : "Inspect"}
        </Button>
        <span className="text-sm text-paper-dim">Takes 3 to 20 seconds; every value comes from live RPC reads.</span>
      </div>
      <div aria-live="polite">{error && <Note tone="error">{error}</Note>}</div>
    </form>
  );
}
