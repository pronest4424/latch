"use client";
// Shared bits for create forms: key pickers, salt, predicted address, cost estimate, track-existing.
import Link from "next/link";
import { useEffect, useState } from "react";
import { formatEther, isAddress, toHex, type Address, type Hex } from "viem";
import { fingerprint } from "@/lib/latch/digest";
import { SCHEMES, type Scheme } from "@/lib/latch/pq";
import type { NetworkName } from "@/lib/latch/chains";
import { actions, useStore, type TrackedKind } from "@/lib/client/store";
import { publicClient } from "@/lib/client/wallet";
import { readKind } from "@/lib/client/latch-read";
import { Button, Field, Input, Note, Panel, Select } from "@/components/ui";

export function KeyPicker({ scheme, value, onChange, label }: { scheme: Scheme; value: string; onChange: (keyId: string) => void; label: string }) {
  const keys = useStore((s) => s.keys).filter((k) => k.scheme === scheme);
  useEffect(() => {
    if (!value && keys[0]) onChange(keys[0].keyId);
  }, [value, keys, onChange]);
  if (!keys.length)
    return (
      <Field label={label}>
        <Note tone="warn">
          No {SCHEMES[scheme].label} key in this browser.{" "}
          <Link href="/console/keys" className="underline">
            Generate or import one
          </Link>
          .
        </Note>
      </Field>
    );
  const k = keys.find((x) => x.keyId === value);
  return (
    <Field label={label} hint={k ? `Key words: ${fingerprint(k.keyId)}` : undefined}>
      <Select value={value} onChange={(e) => onChange(e.target.value)}>
        {keys.map((x) => (
          <option key={x.keyId} value={x.keyId}>
            {(x.label || "Unnamed") + " · " + x.keyId.slice(0, 10) + "…"}
          </option>
        ))}
      </Select>
    </Field>
  );
}

export const randomSalt = () => toHex(crypto.getRandomValues(new Uint8Array(32)));

export function usePrediction(network: NetworkName, read: (() => Promise<Address>) | null, deps: unknown[]) {
  // Each result remembers the inputs it was computed for. While a new prediction is in flight the old address is not
  // returned, so a deploy button cannot track or link the address of the previous settings.
  const key = JSON.stringify(deps, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
  const [res, setRes] = useState<{ key: string; addr: Address | null; err: string; exists: boolean }>({ key: "", addr: null, err: "", exists: false });
  useEffect(() => {
    let live = true;
    if (!read) return;
    read()
      .then(async (a) => {
        if (!live) return;
        setRes({ key, addr: a, err: "", exists: false });
        const code = await publicClient(network).getCode({ address: a });
        if (live) setRes({ key, addr: a, err: "", exists: !!code && code !== "0x" });
      })
      .catch((e: Error & { shortMessage?: string }) => live && setRes({ key, addr: null, err: e.shortMessage ?? e.message, exists: false }));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  if (!read || res.key !== key) return { addr: null, err: "", exists: false };
  return { addr: res.addr, err: res.err, exists: res.exists };
}

export function CostEstimate({ network, gas }: { network: NetworkName; gas: number | null }) {
  const [price, setPrice] = useState<bigint | null>(null);
  useEffect(() => {
    publicClient(network)
      .getGasPrice()
      .then(setPrice)
      .catch(() => setPrice(null));
  }, [network]);
  if (!gas) return null;
  return (
    <p className="text-sm text-paper-dim">
      About {(gas / 1e6).toFixed(1)}M gas (measured in tests)
      {price ? `, roughly ${Number(formatEther(BigInt(gas) * price)).toPrecision(2)} ETH at today's gas price before the L1 data fee` : ""}. Paid once, by your wallet.
    </p>
  );
}

export function TrackExisting({ kinds, title }: { kinds: TrackedKind[]; title: string }) {
  const network = useStore((s) => s.network);
  const keys = useStore((s) => s.keys);
  const [addr, setAddr] = useState("");
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Panel title={title} note={`on ${network}`}>
      <form
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!isAddress(addr.trim())) return setMsg({ tone: "error", text: "That is not an address." });
          setBusy(true);
          const a = addr.trim() as Address;
          const kind = await readKind(network, a);
          setBusy(false);
          if (!kind || !kinds.includes(kind)) {
            return setMsg({ tone: "error", text: kind ? `That is a Latch ${kind}, not what this page manages.` : `No Latch contract at that address on ${network}.` });
          }
          let keyId: string | undefined;
          try {
            const pk = (await publicClient(network).readContract({
              address: a,
              abi: [{ type: "function", name: "keyHash", stateMutability: "view", inputs: [], outputs: [{ type: "bytes32" }] }],
              functionName: "keyHash",
            })) as Hex;
            keyId = keys.find((k) => k.keyId.toLowerCase() === pk.toLowerCase())?.keyId;
          } catch {}
          actions.track({ address: a, kind, network, keyId });
          setAddr("");
          setMsg({ tone: "ok", text: keyId ? "Tracked. Its key is in this browser." : "Tracked. Its key is not in this browser, so you can watch it but not sign for it." });
        }}
      >
        <label className="sr-only" htmlFor={`track-${title}`}>
          Address
        </label>
        <Input id={`track-${title}`} value={addr} onChange={(e) => setAddr(e.target.value)} placeholder="0x…" className="font-mono text-sm" />
        <Button type="submit" variant="line" className="h-11 shrink-0" disabled={busy}>
          {busy ? "Checking…" : "Track"}
        </Button>
      </form>
      <div className="mt-3" aria-live="polite">
        {msg && <Note tone={msg.tone}>{msg.text}</Note>}
      </div>
    </Panel>
  );
}
