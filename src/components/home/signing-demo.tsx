"use client";
// Runs real ML-DSA-44 in this tab: keygen, sign a Latch account digest, verify it, then verify the same signature
// against the next nonce (it must fail). Nothing leaves the browser.
import { useState } from "react";
import { bytesToHex, type Hex } from "viem";
import { accountDigest, fingerprint } from "@/lib/latch/digest";
import { keygen, signDigest, verifyDigest } from "@/lib/latch/pq";
import { Button, Mark } from "@/components/ui";

type Run = {
  pk: Hex;
  sig: Hex;
  digest: Hex;
  words: string;
  ok: boolean;
  replayOk: boolean;
  ms: { keygen: number; sign: number; verify: number };
};

const ACCOUNT = "0x00000000000000000000000000000000004c4154" as const; // demo address, not deployed
const CALL = [{ target: "0x000000000000000000000000000000000000dEaD" as const, value: BigInt("250000000000000000"), data: "0x" as Hex }];

export function SigningDemo() {
  const [run, setRun] = useState<Run | null>(null);
  const [busy, setBusy] = useState(false);

  async function go() {
    setBusy(true);
    await new Promise((r) => setTimeout(r, 30));
    const t0 = performance.now();
    const k = keygen("ml-dsa-44", crypto.getRandomValues(new Uint8Array(32)));
    const t1 = performance.now();
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600);
    const digest = accountDigest({ chainId: 46630, account: ACCOUNT, nonce: 7, deadline, calls: CALL });
    const sig = signDigest("ml-dsa-44", digest, k.secretKey);
    const t2 = performance.now();
    const ok = verifyDigest("ml-dsa-44", digest, sig, k.publicKey);
    const t3 = performance.now();
    const next = accountDigest({ chainId: 46630, account: ACCOUNT, nonce: 8, deadline, calls: CALL });
    const replayOk = verifyDigest("ml-dsa-44", next, sig, k.publicKey);
    k.secretKey.fill(0);
    setRun({
      pk: bytesToHex(k.publicKey),
      sig,
      digest,
      words: fingerprint(digest),
      ok,
      replayOk,
      ms: { keygen: t1 - t0, sign: t2 - t1, verify: t3 - t2 },
    });
    setBusy(false);
  }

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
      <div>
        <p className="max-w-md text-paper-dim">
          The button makes a fresh ML-DSA-44 key in this tab, signs the digest of &ldquo;send 0.25 ETH, nonce 7&rdquo; for a Latch account, checks
          it, then checks the same signature against nonce 8. The second check has to fail: that is the replay protection.
        </p>
        <Button className="mt-6" onClick={go} disabled={busy}>
          {busy ? "Signing…" : run ? "Make another key and sign" : "Make a key and sign"}
        </Button>
        <p className="mt-3 text-xs text-paper-dim">Runs @noble/post-quantum in your browser. The key is thrown away afterwards.</p>
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-3 border-t border-line pt-4 text-sm" aria-live="polite">
        <dt className="text-paper-dim">Digest</dt>
        <dd className="hex">{run?.digest ?? "—"}</dd>
        <dt className="text-paper-dim">Ten words</dt>
        <dd>{run?.words ?? "—"}</dd>
        <dt className="text-paper-dim">Public key</dt>
        <dd>{run ? `${(run.pk.length - 2) / 2} bytes, ${run.pk.slice(0, 26)}…` : "1,312 bytes"}</dd>
        <dt className="text-paper-dim">Signature</dt>
        <dd>{run ? `${(run.sig.length - 2) / 2} bytes, ${run.sig.slice(0, 26)}…` : "2,420 bytes"}</dd>
        <dt className="text-paper-dim">Nonce 7</dt>
        <dd>{run ? run.ok ? <Mark tone="pq">valid</Mark> : <Mark tone="critical">invalid</Mark> : "—"}</dd>
        <dt className="text-paper-dim">Same sig, nonce 8</dt>
        <dd>{run ? run.replayOk ? <Mark tone="critical">accepted (bug)</Mark> : <Mark tone="ecdsa">rejected, as it should be</Mark> : "—"}</dd>
        <dt className="text-paper-dim">Time here</dt>
        <dd>{run ? `keygen ${run.ms.keygen.toFixed(0)} ms, sign ${run.ms.sign.toFixed(0)} ms, verify ${run.ms.verify.toFixed(0)} ms` : "—"}</dd>
      </dl>
    </div>
  );
}
