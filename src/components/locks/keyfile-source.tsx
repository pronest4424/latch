"use client";
// Pick an ML-DSA-44 key: one kept in this browser, or a latchkey file loaded from disk for this page only. A file
// loaded here is never written to browser storage, which suits keys meant to live offline (a cold key, a guard key).
import { useState, type ReactNode } from "react";
import type { Hex } from "viem";
import { fingerprint } from "@/lib/latch/digest";
import { parseKeyfile, type Keyfile } from "@/lib/latch/keyfile";
import { useStore } from "@/lib/client/store";
import { Field, Mark, Note, Select } from "@/components/ui";

const FILE = "__file__";

export function KeyfileSource({
  value,
  onChange,
  label,
  hint,
  exclude,
  expect,
}: {
  value: Keyfile | null;
  onChange: (k: Keyfile | null) => void;
  label: string;
  hint?: ReactNode;
  /** Refuse this key (for example the controller's own main key). */
  exclude?: { keyId: Hex; reason: string };
  /** Only this key fits (for example the guard's key); others are refused. */
  expect?: { keyId: Hex; reason: string };
}) {
  const keys = useStore((s) => s.keys).filter((k) => k.scheme === "ml-dsa-44");
  const [choice, setChoice] = useState("");
  const [err, setErr] = useState("");

  function pick(k: Keyfile | null) {
    setErr("");
    if (k && exclude && k.keyId.toLowerCase() === exclude.keyId.toLowerCase()) {
      setErr(exclude.reason);
      return onChange(null);
    }
    if (k && expect && k.keyId.toLowerCase() !== expect.keyId.toLowerCase()) {
      setErr(expect.reason);
      return onChange(null);
    }
    onChange(k);
  }

  return (
    <Field label={label} hint={hint}>
      <Select
        value={choice}
        onChange={(e) => {
          const v = e.target.value;
          setChoice(v);
          if (v === FILE || v === "") return pick(null);
          pick(keys.find((k) => k.keyId === v) ?? null);
        }}
      >
        <option value="">Choose a key</option>
        {keys.map((k) => (
          <option key={k.keyId} value={k.keyId}>
            {(k.label || "Unnamed") + " · " + k.keyId.slice(0, 10) + "… (this browser)"}
          </option>
        ))}
        <option value={FILE}>Load a keyfile from disk (kept in this tab only)</option>
      </Select>
      {choice === FILE && (
        <input
          type="file"
          accept=".json,application/json"
          aria-label="Keyfile"
          className="mt-2 block w-full text-sm text-paper-dim file:mr-3 file:border file:border-line-strong file:bg-transparent file:px-3 file:py-1.5 file:text-paper"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return pick(null);
            try {
              const kf = parseKeyfile(await f.text());
              if (kf.scheme !== "ml-dsa-44") throw new Error("This is not an ML-DSA-44 keyfile.");
              pick(kf);
            } catch (x) {
              setErr((x as Error).message);
              onChange(null);
            }
          }}
        />
      )}
      {value && (
        <span className="mt-2 flex flex-wrap items-center gap-2 text-sm text-paper">
          <Mark tone="pq">ML-DSA-44</Mark>
          <span>{fingerprint(value.keyId)}</span>
          {choice === FILE && <Mark tone="muted">not stored</Mark>}
        </span>
      )}
      {err && (
        <span className="mt-2 block">
          <Note tone="error">{err}</Note>
        </span>
      )}
    </Field>
  );
}
