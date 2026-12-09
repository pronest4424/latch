"use client";
import { useRef, useState } from "react";
import { fingerprint } from "@/lib/latch/digest";
import { createKeyfile, MIN_PASSWORD, parseKeyfile, unlockKeyfile } from "@/lib/latch/keyfile";
import { SCHEMES, type Scheme } from "@/lib/latch/pq";
import { actions, useStore, type StoredKey } from "@/lib/client/store";
import { Button, Field, Hex, Input, Mark, Note, Panel, Select, cx } from "@/components/ui";

const DAY = 86_400_000;

export function keyHealth(k: StoredKey, usedBy: number) {
  const flags: { tone: "ecdsa" | "muted" | "ok"; text: string }[] = [];
  if (!k.backedUpAt) flags.push({ tone: "ecdsa", text: "No backup downloaded" });
  else if (Date.now() - Date.parse(k.backedUpAt) > 90 * DAY) flags.push({ tone: "muted", text: "Backup older than 90 days" });
  if (Date.now() - Date.parse(k.createdAt) > 180 * DAY) flags.push({ tone: "muted", text: "Key older than 180 days" });
  flags.push(usedBy ? { tone: "ok", text: `Used by ${usedBy} contract${usedBy === 1 ? "" : "s"}` } : { tone: "muted", text: "Not used yet" });
  return flags;
}

export function downloadKey(k: StoredKey) {
  const { backedUpAt: _b, ...file } = k;
  void _b;
  const blob = new Blob([JSON.stringify(file, null, 2) + "\n"], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${(k.label || k.scheme).replace(/[^a-z0-9-]+/gi, "-")}.latchkey.json`;
  a.click();
  URL.revokeObjectURL(a.href);
  actions.markBackedUp(k.keyId);
}

export function KeysManager() {
  const keys = useStore((s) => s.keys);
  const tracked = useStore((s) => s.tracked);
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
      <div className="space-y-6">
        <Generate />
        <Import />
      </div>
      <Panel title="Keys in this browser" note={`${keys.length} key${keys.length === 1 ? "" : "s"}`}>
        {keys.length === 0 ? (
          <p className="text-paper-dim">No keys yet. Generate one, or import a latchkey file made with the CLI.</p>
        ) : (
          <ul className="divide-y divide-line">
            {keys.map((k) => (
              <KeyRow key={k.keyId} k={k} usedBy={tracked.filter((t) => t.keyId === k.keyId).length} />
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}

function Generate() {
  const [scheme, setScheme] = useState<Scheme>("ml-dsa-44");
  const [label, setLabel] = useState("");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const tooShort = pw.length > 0 && pw.length < MIN_PASSWORD;
  const differ = pw2.length > 0 && pw !== pw2;

  return (
    <Panel title="Generate a key">
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          if (pw.length < MIN_PASSWORD || pw !== pw2) return;
          setBusy(true);
          setMsg(null);
          try {
            const kf = await createKeyfile(scheme, pw, { label: label.trim() || undefined });
            actions.addKey(kf);
            setPw("");
            setPw2("");
            setLabel("");
            setMsg({ tone: "ok", text: "Key created. Download a backup now: without the file and its password the key is gone." });
          } catch (err) {
            setMsg({ tone: "error", text: (err as Error).message });
          } finally {
            setBusy(false);
          }
        }}
      >
        <Field label="Scheme" hint={scheme === "ml-dsa-44" ? "Used by every Latch account and controller." : "The second key of a hybrid account."}>
          <Select value={scheme} onChange={(e) => setScheme(e.target.value as Scheme)}>
            <option value="ml-dsa-44">ML-DSA-44 (FIPS 204)</option>
            <option value="slh-dsa-sha2-128s">SLH-DSA-SHA2-128s (FIPS 205)</option>
          </Select>
        </Field>
        <Field label="Label (optional)">
          <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Treasury admin" maxLength={40} />
        </Field>
        <Field label={`Password (${MIN_PASSWORD}+ characters)`} hint={tooShort ? `${MIN_PASSWORD - pw.length} more characters` : "Encrypts the key in this browser (scrypt + AES-256-GCM)."}>
          <Input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} aria-invalid={tooShort} />
        </Field>
        <Field label="Repeat password" hint={differ ? "Passwords differ" : undefined}>
          <Input type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} aria-invalid={differ} />
        </Field>
        <Button type="submit" disabled={busy || pw.length < MIN_PASSWORD || pw !== pw2}>
          {busy ? "Generating…" : "Generate key"}
        </Button>
        <div aria-live="polite">{msg && <Note tone={msg.tone}>{msg.text}</Note>}</div>
      </form>
    </Panel>
  );
}

function Import() {
  const input = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  return (
    <Panel title="Import a keyfile" note="latchkey/v1, from the CLI or another browser">
      <input
        ref={input}
        type="file"
        accept=".json,application/json"
        className="sr-only"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (!f) return;
          try {
            const kf = parseKeyfile(await f.text());
            actions.addKey({ ...kf, backedUpAt: new Date().toISOString() });
            setMsg({ tone: "ok", text: `Imported ${SCHEMES[kf.scheme].label} key ${kf.keyId.slice(0, 12)}…. It stays encrypted with its original password.` });
          } catch (err) {
            setMsg({ tone: "error", text: (err as Error).message });
          }
        }}
      />
      <Button variant="line" onClick={() => input.current?.click()}>
        Choose a file
      </Button>
      <div className="mt-3" aria-live="polite">
        {msg && <Note tone={msg.tone}>{msg.text}</Note>}
      </div>
    </Panel>
  );
}

function KeyRow({ k, usedBy }: { k: StoredKey; usedBy: number }) {
  const [check, setCheck] = useState<"idle" | "busy" | "ok" | "bad">("idle");
  const [pw, setPw] = useState("");
  const [open, setOpen] = useState(false);
  return (
    <li className="py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <div className="font-semibold">{k.label || "Unnamed key"}</div>
          <div className="text-sm text-paper-dim">
            {SCHEMES[k.scheme].label}, made {new Date(k.createdAt).toLocaleDateString()}
          </div>
        </div>
        <Hex value={k.keyId} />
      </div>
      <p className="mt-2 text-sm">
        <span className="text-paper-dim">Key words: </span>
        {fingerprint(k.keyId)}
      </p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {keyHealth(k, usedBy).map((f) => (
          <Mark key={f.text} tone={f.tone}>
            {f.text}
          </Mark>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" variant="line" onClick={() => downloadKey(k)}>
          Download backup
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          Test password
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="hover:text-signal"
          onClick={() => {
            const warn = k.backedUpAt ? "" : " You have not downloaded a backup: this key will be lost for good.";
            if (confirm(`Delete this key from this browser?${warn}`)) actions.removeKey(k.keyId);
          }}
        >
          Delete
        </Button>
      </div>
      {open && (
        <form
          className="mt-3 flex flex-col gap-2 sm:flex-row"
          onSubmit={async (e) => {
            e.preventDefault();
            setCheck("busy");
            try {
              const { secretKey } = await unlockKeyfile(k, pw);
              secretKey.fill(0);
              setCheck("ok");
            } catch {
              setCheck("bad");
            }
            setPw("");
          }}
        >
          <label className="sr-only" htmlFor={`pw-${k.keyId}`}>
            Password
          </label>
          <Input id={`pw-${k.keyId}`} type="password" value={pw} onChange={(e) => setPw(e.target.value)} className="sm:max-w-xs" />
          <Button size="sm" type="submit" disabled={!pw || check === "busy"} className="h-11">
            {check === "busy" ? "Checking…" : "Check"}
          </Button>
          <span aria-live="polite" className={cx("self-center text-sm", check === "ok" ? "text-frost" : "text-signal")}>
            {check === "ok" ? "Password opens this key." : check === "bad" ? "Wrong password." : ""}
          </span>
        </form>
      )}
    </li>
  );
}
