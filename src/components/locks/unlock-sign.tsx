"use client";
// Unlock a stored keyfile with its password, sign one digest, wipe the secret key. The person confirms the ten words first.
import { useEffect, useRef, useState } from "react";
import type { Hex } from "viem";
import { fingerprint } from "@/lib/latch/digest";
import { unlockKeyfile } from "@/lib/latch/keyfile";
import { SCHEMES, signDigest } from "@/lib/latch/pq";
import type { StoredKey } from "@/lib/client/store";
import { Button, Input, Note } from "@/components/ui";

export type SignRequest = { key: StoredKey; digest: Hex; summary: string };

export function UnlockSign({ req, onSigned, onCancel }: { req: SignRequest; onSigned: (sig: Hex) => void; onCancel: () => void }) {
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = dialog.current;
    if (d && !d.open) d.showModal();
  }, []);

  async function sign() {
    setBusy(true);
    setErr("");
    try {
      const { secretKey } = await unlockKeyfile(req.key, pw);
      // Let the "Signing…" state paint before SLH-DSA's ~1 s of work.
      await new Promise((r) => setTimeout(r, 20));
      const sig = signDigest(req.key.scheme, req.digest, secretKey);
      secretKey.fill(0);
      setPw("");
      onSigned(sig);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      className="m-auto w-[min(560px,calc(100vw-24px))] border border-line-strong bg-prussian-ink p-0 text-paper backdrop:bg-black/60"
      aria-labelledby="sign-title"
    >
      <form
        method="dialog"
        className="p-5"
        onSubmit={(e) => {
          e.preventDefault();
          void sign();
        }}
      >
        <h2 id="sign-title" className="wide text-lg font-semibold">
          Sign with {SCHEMES[req.key.scheme].label}
        </h2>
        <p className="mt-1 text-sm text-paper-dim">{req.summary}</p>
        <div className="mt-4 border border-line p-3">
          <div className="text-xs text-paper-dim">Ten words of what you are signing</div>
          <div className="mt-1 text-lg font-semibold">{fingerprint(req.digest)}</div>
          <div className="hex mt-1 text-xs text-paper-dim">{req.digest}</div>
        </div>
        <p className="mt-3 text-xs text-paper-dim">
          Signing on another device? Run <code className="font-mono">latchkit fingerprint {req.digest.slice(0, 10)}…</code> there and check the words match.
        </p>
        <label className="mt-4 block text-sm text-paper-dim" htmlFor="kpw">
          Password for {req.key.label || req.key.keyId.slice(0, 12) + "…"}
        </label>
        <Input id="kpw" type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus className="mt-1" />
        {err && (
          <div className="mt-3">
            <Note tone="error">{err}</Note>
          </div>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy || pw.length === 0}>
            {busy ? "Signing…" : "Words match, sign"}
          </Button>
        </div>
      </form>
    </dialog>
  );
}
