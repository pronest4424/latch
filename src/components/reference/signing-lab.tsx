"use client";
import { useEffect, useMemo, useState } from "react";
import { stringToHex, type Address, type Hex } from "viem";
import { Button, Copy, Field, Input, Mark, Note, Panel, Select, Textarea, cx } from "@/components/ui";
import { CHAINS, explorer } from "@/lib/latch/chains";
import { CONTEXT, fingerprint } from "@/lib/latch/digest";
import { deployments } from "@/lib/deployments";
import { useStore } from "@/lib/client/store";
import { publicClient } from "@/lib/client/wallet";
import { LAB_SCHEMES, digestOf, flipBit, keyIdOf, tamper, tamperFields, type LabOp, type LabScheme, type TamperField } from "./lab-core";
import { pq } from "./pq-client";
import { verifierAbi } from "./chain-abi";
import { Chip, Tabs } from "./tabs";

type Key = { scheme: LabScheme; publicKey: Hex; secretKey: Uint8Array; ms: number };
type Signed = { scheme: LabScheme; op: LabOp; digest: Hex; signature: Hex; publicKey: Hex; ms: number };
type LogEntry = { n: number; at: string; check: string; expect: boolean; got: boolean | null; ms?: number; detail?: string };

const EXAMPLE_ACCOUNT = "0x1a7c000000000000000000000000000000000001";
const EXAMPLE_TARGET = "0x00000000000000000000000000000000000beef0";
const EXAMPLE_CONTROLLER = "0x1a7c0000000000000000000000000000000000c0";

const TAMPER_LABEL: Record<TamperField, string> = {
  value: "Value",
  nonce: "Nonce",
  chainId: "Chain id",
  target: "Target",
  data: "Data",
  deadline: "Deadline",
  action: "Action",
};

const fmtMs = (ms: number) => (ms < 10 ? `${ms.toFixed(1)} ms` : `${Math.round(ms).toLocaleString("en-US")} ms`);

export function SigningLab() {
  const network = useStore((s) => s.network);
  const chainId = String(CHAINS[network].id);
  const [scheme, setScheme] = useState<LabScheme>("ml-dsa-44");
  const [key, setKey] = useState<Key | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const [mode, setMode] = useState<"account" | "controller">("account");
  const [account, setAccount] = useState<Extract<LabOp, { kind: "account" }>>({
    kind: "account",
    chainId,
    account: EXAMPLE_ACCOUNT,
    nonce: "0",
    deadline: "",
    calls: [{ target: EXAMPLE_TARGET, value: "1000000000000000", data: "0x" }],
  });
  const [controller, setController] = useState<Extract<LabOp, { kind: "controller" }>>({
    kind: "controller",
    chainId,
    controller: EXAMPLE_CONTROLLER,
    nonce: "0",
    action: "queue",
    target: EXAMPLE_TARGET,
    value: "0",
    data: "0xf2fde38b0000000000000000000000001a7c0000000000000000000000000000000000c0",
    salt: "0x" + "00".repeat(31) + "01",
  });
  const [signed, setSigned] = useState<Signed | null>(null);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [flipAt, setFlipAt] = useState(0);
  const [lastTamper, setLastTamper] = useState<{ field: TamperField; change: string; digest: Hex } | null>(null);

  // Deadline needs the clock, which only exists in the browser; chain id follows the console's network.
  useEffect(() => {
    const t = setTimeout(() => setAccount((a) => (a.deadline ? a : { ...a, deadline: String(Math.floor(Date.now() / 1000) + 3600) })), 0);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    const t = setTimeout(() => {
      setAccount((a) => ({ ...a, chainId }));
      setController((c) => ({ ...c, chainId }));
    }, 0);
    return () => clearTimeout(t);
  }, [chainId]);

  const op: LabOp = mode === "account" ? account : controller;
  const live = useMemo(() => {
    try {
      const d = digestOf(op);
      return { digest: d, words: fingerprint(d), error: "" };
    } catch (e) {
      return { digest: null, words: "", error: (e as Error).message };
    }
  }, [op]);

  const facts = LAB_SCHEMES[scheme];
  const dep = deployments()[network]?.contracts ?? {};
  const verifierFor = (s: LabScheme): Address | null =>
    s === "ml-dsa-44" ? (dep.MLDSA44Verifier?.address ?? null) : s === "slh-dsa-sha2-128s" ? (dep.SLHDSASha2128sVerifier?.address ?? null) : null;

  const addLog = (e: Omit<LogEntry, "n" | "at">) =>
    setLog((l) => [{ ...e, n: (l[0]?.n ?? 0) + 1, at: new Date().toLocaleTimeString("en-GB") }, ...l].slice(0, 40));

  async function run(label: string, fn: () => Promise<void>) {
    setErr("");
    setBusy(label);
    try {
      await fn();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const generate = () =>
    run("keygen", async () => {
      const { result, ms } = await pq.keygen(scheme);
      setKey({ scheme, publicKey: result.publicKey, secretKey: result.secretKey, ms });
      setSigned(null);
      setLastTamper(null);
    });

  const sign = () =>
    run("sign", async () => {
      if (!key || !live.digest) return;
      const { result, ms } = await pq.sign(key.scheme, live.digest, key.secretKey);
      setSigned({ scheme: key.scheme, op: structuredClone(op), digest: live.digest, signature: result.signature, publicKey: key.publicKey, ms });
      setFlipAt(0);
      setLastTamper(null);
      addLog({ check: `Signed with ${LAB_SCHEMES[key.scheme].label}`, expect: true, got: null, ms, detail: `${(result.signature.length - 2) / 2} byte signature` });
    });

  const verifyOriginal = () =>
    run("verify", async () => {
      if (!signed) return;
      const { result, ms } = await pq.verify(signed.scheme, signed.digest, signed.signature, signed.publicKey);
      addLog({ check: "Verify the signed operation in this tab", expect: true, got: result.valid, ms });
    });

  const verifyTampered = (field: TamperField) =>
    run("tamper", async () => {
      if (!signed) return;
      const t = tamper(signed.op, field);
      const d = digestOf(t.op);
      setLastTamper({ field, change: t.change, digest: d });
      const { result, ms } = await pq.verify(signed.scheme, d, signed.signature, signed.publicKey);
      addLog({ check: `Tampered ${TAMPER_LABEL[field].toLowerCase()}: ${t.change}`, expect: false, got: result.valid, ms, detail: `new digest ${d.slice(0, 14)}…` });
    });

  const verifyFlipped = () =>
    run("flip", async () => {
      if (!signed) return;
      const bad = flipBit(signed.signature, flipAt);
      const { result, ms } = await pq.verify(signed.scheme, signed.digest, bad, signed.publicKey);
      addLog({ check: `Flipped bit 0 of signature byte ${flipAt}`, expect: false, got: result.valid, ms });
    });

  const verifyOnChain = (flipped: boolean) =>
    run("onchain", async () => {
      if (!signed) return;
      const v = verifierFor(signed.scheme);
      if (!v) return;
      const sig = flipped ? flipBit(signed.signature, flipAt) : signed.signature;
      const t0 = performance.now();
      const ok = await publicClient(network).readContract({
        address: v,
        abi: verifierAbi,
        functionName: "verify",
        args: [signed.publicKey, signed.digest, stringToHex(CONTEXT), sig],
      });
      addLog({
        check: `On-chain verifier on ${network}${flipped ? `, byte ${flipAt} flipped` : ""} (eth_call)`,
        expect: !flipped,
        got: ok,
        ms: performance.now() - t0,
        detail: v,
      });
    });

  const stale = signed && live.digest && signed.digest !== live.digest;
  const sigBytes = signed ? (signed.signature.length - 2) / 2 : 0;
  const onChainVerifier = signed ? verifierFor(signed.scheme) : verifierFor(scheme);

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div className="min-w-0 space-y-6">
        {/* 1. Key */}
        <Panel title="1. Generate a key" note="Made in this tab, held in memory only, gone on reload.">
          <Tabs<LabScheme>
            label="Signature scheme"
            value={scheme}
            onChange={(s) => {
              setScheme(s);
              setErr("");
            }}
            items={(Object.keys(LAB_SCHEMES) as LabScheme[]).map((s) => ({ value: s, label: LAB_SCHEMES[s].label, note: LAB_SCHEMES[s].latch ? undefined : "compare" }))}
          />
          <div className="mt-4">
            {facts.latch ? (
              <p className="text-sm text-paper-dim">
                <Mark tone="pq">Used by Latch</Mark> <span className="ml-1">{facts.standard}, verified on-chain by Latch contracts.</span>
              </p>
            ) : (
              <Note tone="warn">Not used by Latch contracts. Shown only to compare sizes and speed with ML-DSA-44.</Note>
            )}
          </div>
          <dl className="mt-4 grid grid-cols-2 gap-px border border-line bg-line sm:grid-cols-4">
            {[
              ["Public key", `${facts.pk.toLocaleString("en-US")} B`],
              ["Secret key", `${facts.sk.toLocaleString("en-US")} B`],
              ["Signature", `${facts.sig.toLocaleString("en-US")} B`],
              ["NIST category", String(facts.category)],
            ].map(([k, v]) => (
              <div key={k} className="bg-prussian-deep p-3">
                <dt className="text-xs text-paper-dim">{k}</dt>
                <dd className="display mt-1 text-xl tabular-nums">{v}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Button onClick={generate} disabled={!!busy}>
              {busy === "keygen" ? "Generating…" : key ? `New ${facts.label} key` : `Generate ${facts.label} key`}
            </Button>
            {key && (
              <span className="text-sm text-paper-dim" aria-live="polite">
                {LAB_SCHEMES[key.scheme].label} key in {fmtMs(key.ms)} (measured in this browser)
              </span>
            )}
          </div>
          {key && (
            <div className="mt-4 space-y-2 border-t border-line pt-3 text-sm">
              <div className="flex flex-wrap items-baseline gap-x-3">
                <span className="text-paper-dim">Key id</span>
                <span className="hex">{keyIdOf(key.publicKey)}</span>
              </div>
              <div className="flex flex-wrap items-baseline gap-x-3">
                <span className="text-paper-dim">Public key</span>
                <span className="hex">{`${key.publicKey.slice(0, 34)}…`}</span>
                <span className="text-paper-dim">({((key.publicKey.length - 2) / 2).toLocaleString("en-US")} bytes)</span>
                <Copy text={key.publicKey} />
              </div>
              <p className="text-xs text-paper-dim">The secret key is never shown, stored or sent anywhere.</p>
            </div>
          )}
        </Panel>

        {/* 2. Operation */}
        <Panel title="2. Describe the operation" note="The digest below is exactly what a Latch contract recomputes on-chain.">
          <Tabs
            label="Operation kind"
            value={mode}
            onChange={setMode}
            items={[
              { value: "account", label: "Smart account execute" },
              { value: "controller", label: "Controller queue or cancel" },
            ]}
          />
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {mode === "account" ? (
              <>
                <Field label="Chain id">
                  <Input inputMode="numeric" value={account.chainId} onChange={(e) => setAccount({ ...account, chainId: e.target.value })} />
                </Field>
                <Field label="Account address">
                  <Input className="font-mono text-sm" value={account.account} onChange={(e) => setAccount({ ...account, account: e.target.value })} />
                </Field>
                <Field label="Nonce">
                  <Input inputMode="numeric" value={account.nonce} onChange={(e) => setAccount({ ...account, nonce: e.target.value })} />
                </Field>
                <Field label="Deadline (unix seconds)" hint={account.deadline && /^\d+$/.test(account.deadline) ? new Date(Number(account.deadline) * 1000).toISOString().replace(".000Z", " UTC").replace("T", " ") : undefined}>
                  <Input inputMode="numeric" value={account.deadline} onChange={(e) => setAccount({ ...account, deadline: e.target.value })} />
                </Field>
                <div className="sm:col-span-2">
                  <div className="mb-1 flex items-center justify-between">
                    <span className="text-sm font-medium text-paper-dim">Calls, run in order</span>
                    <Button
                      size="sm"
                      variant="line"
                      onClick={() => setAccount({ ...account, calls: [...account.calls, { target: EXAMPLE_TARGET, value: "0", data: "0x" }] })}
                      disabled={account.calls.length >= 8}
                    >
                      Add call
                    </Button>
                  </div>
                  <ol className="space-y-3">
                    {account.calls.map((c, i) => (
                      <li key={i} className="border border-line p-3">
                        <div className="mb-2 flex items-center justify-between text-sm">
                          <span className="text-paper-dim">Call {i + 1}</span>
                          {account.calls.length > 1 && (
                            <button type="button" className="text-paper-dim underline-offset-4 hover:text-paper hover:underline" onClick={() => setAccount({ ...account, calls: account.calls.filter((_, j) => j !== i) })}>
                              Remove
                            </button>
                          )}
                        </div>
                        <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
                          <Field label="Target">
                            <Input className="font-mono text-sm" value={c.target} onChange={(e) => setAccount({ ...account, calls: account.calls.map((x, j) => (j === i ? { ...x, target: e.target.value } : x)) })} />
                          </Field>
                          <Field label="Value (wei)">
                            <Input inputMode="numeric" value={c.value} onChange={(e) => setAccount({ ...account, calls: account.calls.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)) })} />
                          </Field>
                          <Field label="Data (hex)" className="sm:col-span-2">
                            <Textarea rows={2} value={c.data} onChange={(e) => setAccount({ ...account, calls: account.calls.map((x, j) => (j === i ? { ...x, data: e.target.value } : x)) })} />
                          </Field>
                        </div>
                      </li>
                    ))}
                  </ol>
                </div>
              </>
            ) : (
              <>
                <Field label="Chain id">
                  <Input inputMode="numeric" value={controller.chainId} onChange={(e) => setController({ ...controller, chainId: e.target.value })} />
                </Field>
                <Field label="Controller address">
                  <Input className="font-mono text-sm" value={controller.controller} onChange={(e) => setController({ ...controller, controller: e.target.value })} />
                </Field>
                <Field label="Nonce">
                  <Input inputMode="numeric" value={controller.nonce} onChange={(e) => setController({ ...controller, nonce: e.target.value })} />
                </Field>
                <Field label="Action">
                  <Select value={controller.action} onChange={(e) => setController({ ...controller, action: e.target.value as "queue" | "cancel" })}>
                    <option value="queue">Queue (1)</option>
                    <option value="cancel">Cancel (2)</option>
                  </Select>
                </Field>
                <Field label="Target">
                  <Input className="font-mono text-sm" value={controller.target} onChange={(e) => setController({ ...controller, target: e.target.value })} />
                </Field>
                <Field label="Value (wei)">
                  <Input inputMode="numeric" value={controller.value} onChange={(e) => setController({ ...controller, value: e.target.value })} />
                </Field>
                <Field label="Data (hex)" className="sm:col-span-2">
                  <Textarea rows={2} value={controller.data} onChange={(e) => setController({ ...controller, data: e.target.value })} />
                </Field>
                <Field label="Salt (bytes32)" className="sm:col-span-2">
                  <Input className="font-mono text-sm" value={controller.salt} onChange={(e) => setController({ ...controller, salt: e.target.value })} />
                </Field>
              </>
            )}
          </div>
          <div className="mt-4 border border-line-strong bg-prussian-ink/60 p-3" aria-live="polite">
            {live.digest ? (
              <>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="text-sm text-paper-dim">Digest</span>
                  <Copy text={live.digest} />
                </div>
                <p className="hex mt-1 text-paper">{live.digest}</p>
                <p className="mt-3 text-sm text-paper-dim">Ten-word fingerprint, compare it on the device that signs</p>
                <p className="mt-1 font-semibold">{live.words}</p>
              </>
            ) : (
              <p className="text-sm text-sodium">Fix this to see the digest: {live.error}</p>
            )}
          </div>
          <p className="mt-2 text-xs text-paper-dim">Example addresses are placeholders, not deployed contracts.</p>
        </Panel>

        {/* 3. Sign */}
        <Panel title="3. Sign" note={`FIPS pure mode, context "${CONTEXT}", message = the 32-byte digest.`}>
          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={sign} disabled={!key || !live.digest || !!busy}>
              {busy === "sign" ? "Signing…" : key ? `Sign with ${LAB_SCHEMES[key.scheme].label}` : "Sign"}
            </Button>
            {!key && <span className="text-sm text-paper-dim">Generate a key first.</span>}
            {busy === "sign" && key?.scheme === "slh-dsa-sha2-128s" && <span className="text-sm text-paper-dim">SLH-DSA signing takes about a second. It runs in a worker, so the page stays usable.</span>}
          </div>
          {signed && (
            <div className="mt-4 space-y-2 text-sm" aria-live="polite">
              <p>
                <Mark tone="pq">{LAB_SCHEMES[signed.scheme].label}</Mark> <span className="ml-2 tabular-nums">{sigBytes.toLocaleString("en-US")} byte signature in {fmtMs(signed.ms)}</span>
              </p>
              <div className="flex flex-wrap items-baseline gap-x-3">
                <span className="hex">{`${signed.signature.slice(0, 50)}…${signed.signature.slice(-8)}`}</span>
                <Copy text={signed.signature} label="Copy signature" />
              </div>
              {stale && <Note tone="warn">The operation changed after signing. The signature still covers the earlier digest; checks below use that one.</Note>}
            </div>
          )}
        </Panel>

        {/* 4. Verify */}
        <Panel title="4. Verify and try to break it">
          {!signed ? (
            <p className="text-sm text-paper-dim">Sign an operation to unlock the checks.</p>
          ) : (
            <div className="space-y-5">
              <div className="flex flex-wrap gap-3">
                <Button onClick={verifyOriginal} disabled={!!busy}>
                  Verify in this tab
                </Button>
              </div>
              <div>
                <h3 className="text-sm font-semibold">Change one field, recompute the digest, verify the same signature</h3>
                <p className="mt-1 text-sm text-paper-dim">Each should fail: the signature only covers the exact operation.</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {tamperFields(signed.op).map((f) => (
                    <Chip key={f} onClick={() => verifyTampered(f)} disabled={!!busy} active={lastTamper?.field === f}>
                      {TAMPER_LABEL[f]}
                    </Chip>
                  ))}
                </div>
                {lastTamper && (
                  <p className="mt-2 text-xs text-paper-dim">
                    {lastTamper.change}. Digest now <span className="hex">{lastTamper.digest.slice(0, 18)}…</span>
                  </p>
                )}
              </div>
              <div>
                <h3 className="text-sm font-semibold">Flip one bit of the signature</h3>
                <div className="mt-2 grid items-end gap-3 sm:grid-cols-[1fr_auto]">
                  <label className="block">
                    <span className="mb-1 block text-sm text-paper-dim">
                      Byte index <span className="tabular-nums text-paper">{flipAt}</span> of {sigBytes - 1}
                    </span>
                    <input type="range" min={0} max={sigBytes - 1} value={flipAt} onChange={(e) => setFlipAt(Number(e.target.value))} className="w-full accent-[var(--sodium)]" />
                  </label>
                  <Button variant="line" onClick={verifyFlipped} disabled={!!busy}>
                    Flip and verify
                  </Button>
                </div>
              </div>
              <div className="border-t border-line pt-4">
                <h3 className="text-sm font-semibold">Verify with the on-chain verifier ({network})</h3>
                {!LAB_SCHEMES[signed.scheme].latch ? (
                  <p className="mt-1 text-sm text-paper-dim">{LAB_SCHEMES[signed.scheme].label} has no Latch verifier. Switch to ML-DSA-44 or SLH-DSA-SHA2-128s.</p>
                ) : onChainVerifier ? (
                  <>
                    <p className="mt-1 text-sm text-paper-dim">
                      A read-only eth_call to{" "}
                      <a className="hex underline underline-offset-4" href={explorer(network, "address", onChainVerifier)} target="_blank" rel="noreferrer">
                        {onChainVerifier.slice(0, 10)}…{onChainVerifier.slice(-6)}
                      </a>
                      . Nothing is sent and no gas is paid.
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <Button variant="line" size="sm" onClick={() => verifyOnChain(false)} disabled={!!busy}>
                        {busy === "onchain" ? "Calling…" : "Verify on-chain"}
                      </Button>
                      <Button variant="line" size="sm" onClick={() => verifyOnChain(true)} disabled={!!busy}>
                        On-chain with byte {flipAt} flipped
                      </Button>
                    </div>
                  </>
                ) : (
                  <p className="mt-1 text-sm text-paper-dim">
                    The {LAB_SCHEMES[signed.scheme].label} verifier is not deployed on {network} yet, so this check is off. Switch network in the header if it is live on the other one.
                  </p>
                )}
              </div>
            </div>
          )}
          {err && (
            <div className="mt-4">
              <Note tone="error">{err}</Note>
            </div>
          )}
        </Panel>
      </div>

      <aside className="min-w-0 lg:sticky lg:top-32 lg:self-start">
        <Panel title="Verification log" note={log.length ? <button type="button" className="underline-offset-4 hover:underline" onClick={() => setLog([])}>Clear</button> : undefined} tone="deep">
          {log.length === 0 ? (
            <p className="text-sm text-paper-dim">Results appear here, newest first.</p>
          ) : (
            <ol className="space-y-3" aria-live="polite">
              {log.map((e) => {
                const pass = e.got === null ? null : e.got === e.expect;
                return (
                  <li key={e.n} className="border-b border-line pb-3 last:border-0 last:pb-0">
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-sm">{e.check}</span>
                      {e.got === null ? (
                        <Mark tone="muted">done</Mark>
                      ) : (
                        <Mark tone={e.got ? "ok" : pass ? "pq" : "critical"}>{e.got ? "valid" : "rejected"}</Mark>
                      )}
                    </div>
                    <div className={cx("mt-1 text-xs", pass === false ? "text-signal" : "text-paper-dim")}>
                      {e.at}
                      {e.ms !== undefined && `, ${fmtMs(e.ms)}`}
                      {pass === true && ", as expected"}
                      {pass === false && ", unexpected"}
                    </div>
                    {e.detail && <div className="hex mt-1 text-xs text-paper-dim">{e.detail}</div>}
                  </li>
                );
              })}
            </ol>
          )}
        </Panel>
        <p className="mt-3 text-xs text-paper-dim">
          Timings are from this browser and device. Context bytes: <span className="hex">{stringToHex(CONTEXT)}</span>
        </p>
      </aside>
    </div>
  );
}
