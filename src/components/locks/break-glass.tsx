"use client";
// LatchControllerV2: the cold key (set, rotate, turn off through the normal queue) and the break-glass pause (signed
// by the cold key, relayed by the connected wallet, runs at once and can only call pause()).
import { useState } from "react";
import { isAddress, parseAbi, type Address, type Hex } from "viem";
import { latchControllerV2Abi } from "@/contracts/abis";
import { breakGlassDigest, fingerprint } from "@/lib/latch/digest";
import { CHAINS, explorer, type NetworkName } from "@/lib/latch/chains";
import { encodeBreakGlassPause, encodeSetColdKey } from "@/lib/latch/abi";
import type { Keyfile } from "@/lib/latch/keyfile";
import { formatDelay } from "@/lib/inspect/inspect";
import type { ControllerState, ControllerV2State } from "@/lib/client/latch-read";
import type { StoredKey } from "@/lib/client/store";
import { publicClient } from "@/lib/client/wallet";
import { Button, Field, Input, Mark, Note, Panel } from "@/components/ui";
import { queueChange } from "./controller-queue";
import { KeyfileSource } from "./keyfile-source";
import { usePQAction } from "./use-pq-action";

const PAUSE = "0x8456cb59" as Hex;
const pausedAbi = parseAbi(["function paused() view returns (bool)"]);

export function ColdKeyPanel({
  address,
  network,
  state,
  v2,
  mainKey,
  reload,
}: {
  address: Address;
  network: NetworkName;
  state: ControllerState;
  v2: ControllerV2State;
  mainKey?: StoredKey;
  reload: () => Promise<void>;
}) {
  const [mode, setMode] = useState<"set" | "off">("set");
  const [cold, setCold] = useState<Keyfile | null>(null);
  const [err, setErr] = useState("");
  const pq = usePQAction();

  async function submit() {
    setErr("");
    if (mode === "set" && !cold) return setErr("Choose the cold key first.");
    if (mode === "set" && cold && v2.coldKeyOn && cold.keyId.toLowerCase() === v2.coldKeyHash.toLowerCase()) return setErr("That key is already the cold key.");
    const data = encodeSetColdKey(mode === "off" ? "0x" : cold!.publicKey);
    const words = cold ? fingerprint(cold.keyId).split(" ").slice(0, 4).join(" ") : "";
    try {
      await queueChange(pq.start, {
        network,
        controller: address,
        key: mainKey,
        op: { target: address, value: BigInt(0), data },
        summary: mode === "off" ? "Queue: turn off break-glass pause (clear the cold key)" : `Queue: set the break-glass cold key to ${words}…`,
        onDone: () => void reload(),
      });
    } catch (e) {
      setErr((e as Error).message.split("\n")[0]);
    }
  }

  return (
    <Panel title="Break-glass cold key" note={`a queued change, waits ${formatDelay(state.delay)}`}>
      <div className="space-y-4">
        <p className="text-sm text-paper-dim">
          The cold key is a second ML-DSA-44 key that can call <code className="font-mono">pause()</code> on a contract this controller is allowed to
          pause, at once, and nothing else. Make it a separate keyfile and keep it offline: it is not a copy of the main key. Setting, rotating and
          turning it off are queued like any other change, signed by the main key.
        </p>
        <p className="text-sm">
          <span className="text-paper-dim">Now: </span>
          {v2.coldKeyOn ? (
            <>
              <Mark tone="pq">on</Mark> {fingerprint(v2.coldKeyHash)} <span className="hex text-paper-dim">({v2.coldKeyHash.slice(0, 10)}…)</span>
            </>
          ) : (
            <Mark tone="muted">off, no cold key</Mark>
          )}
        </p>
        {v2.coldKeyOn && (
          <fieldset className="flex flex-wrap gap-2 text-sm">
            <legend className="sr-only">Change</legend>
            {(
              [
                ["set", "Rotate to another key"],
                ["off", "Turn off"],
              ] as const
            ).map(([m, label]) => (
              <label key={m} className={`cursor-pointer border px-3 py-1.5 ${mode === m ? "border-paper bg-paper text-prussian-ink" : "border-line-strong"}`}>
                <input type="radio" name="coldmode" className="sr-only" checked={mode === m} onChange={() => setMode(m)} />
                {label}
              </label>
            ))}
          </fieldset>
        )}
        {mode === "set" && (
          <KeyfileSource
            value={cold}
            onChange={setCold}
            label="Cold key (only its public key is used here)"
            hint="Load the cold keyfile from disk to keep it out of this browser's storage."
            exclude={{ keyId: state.keyHash, reason: "That is this controller's main key. The cold key must be a different keyfile; the contract refuses the main key (ColdKeyIsHotKey)." }}
          />
        )}
        <Button onClick={() => void submit()} disabled={!mainKey || pq.busy || (mode === "set" && !cold)}>
          {mode === "off" ? "Sign with the main key and queue turning it off" : "Sign with the main key and queue"}
        </Button>
        {!mainKey && <p className="text-sm text-paper-dim">This controller&rsquo;s main key is not in this browser, so it cannot queue a change here.</p>}
        {err && <Note tone="error">{err}</Note>}
        <p className="text-xs text-paper-dim">After the delay, run it from the queue above. The controller then emits ColdKeySet.</p>
      </div>
      {pq.ui}
    </Panel>
  );
}

type TargetCheck = { hasCode: boolean; pauseCall: { ok: boolean; note: string }; paused: boolean | null };

export function BreakGlassPanel({ address, network, v2, reload }: { address: Address; network: NetworkName; v2: ControllerV2State; reload: () => Promise<void> }) {
  const [target, setTarget] = useState("");
  const [check, setCheck] = useState<TargetCheck | null>(null);
  const [checking, setChecking] = useState(false);
  const [cold, setCold] = useState<Keyfile | null>(null);
  const [err, setErr] = useState("");
  const pq = usePQAction();
  const t = target.trim();
  const valid = isAddress(t, { strict: false });

  async function look() {
    setErr("");
    setCheck(null);
    if (!valid) return setErr("That is not an address.");
    setChecking(true);
    const pc = publicClient(network);
    try {
      const code = await pc.getCode({ address: t as Address });
      const hasCode = !!code && code !== "0x";
      const pauseCall = await pc
        .call({ account: address, to: t as Address, data: PAUSE })
        .then(() => ({ ok: true, note: "pause() called from this controller succeeds at the current block (eth_call, nothing sent)." }))
        .catch((e: Error & { shortMessage?: string }) => ({ ok: false, note: `pause() called from this controller reverts: ${(e.shortMessage ?? e.message).split("\n")[0]}` }));
      const paused = (await pc.readContract({ address: t as Address, abi: pausedAbi, functionName: "paused" }).catch(() => null)) as boolean | null;
      setCheck({ hasCode, pauseCall, paused });
    } catch (e) {
      setErr((e as Error).message.split("\n")[0]);
    } finally {
      setChecking(false);
    }
  }

  async function pause() {
    setErr("");
    if (!valid) return setErr("That is not an address.");
    if (!cold) return setErr("Load the cold keyfile first.");
    const pc = publicClient(network);
    try {
      const nonce = (await pc.readContract({ address, abi: latchControllerV2Abi, functionName: "breakGlassNonce" })) as bigint;
      const digest = breakGlassDigest({ chainId: CHAINS[network].id, controller: address, nonce, target: t as Address });
      // The controller computes the same digest; a mismatch means a wrong network, address or nonce.
      const onChain = (await pc.readContract({ address, abi: latchControllerV2Abi, functionName: "breakGlassDigest", args: [t as Address] })) as Hex;
      if (onChain.toLowerCase() !== digest.toLowerCase()) throw new Error("The controller computes a different digest for this target. Reload the page and try again.");
      pq.start({
        network,
        summary: `Break-glass pause of ${t.slice(0, 10)}… at break-glass nonce ${nonce}. It only calls pause().`,
        digest,
        keys: [cold as StoredKey],
        buildTx: ([sig]) => ({ to: address, data: encodeBreakGlassPause(t as Address, sig) }),
        onDone: () => {
          void reload();
          void look();
        },
      });
    } catch (e) {
      setErr((e as Error).message.split("\n")[0]);
    }
  }

  return (
    <Panel title="Break-glass pause" note="signed by the cold key, runs at once">
      <div className="space-y-4">
        <Note tone="warn">
          It only pauses. The controller calls <code className="font-mono">pause()</code> on the target, with no arguments and no value. Unpausing, the
          fix and every other change still go through the queue and wait the full delay. Each signature works once, for one target.
        </Note>
        {!v2.coldKeyOn && <Note tone="info">Break-glass is off on this controller: set a cold key first. That is a queued change and takes one delay.</Note>}
        <Field label="Contract to pause" hint="This controller must be its pauser (owner or pauser role).">
          <div className="flex gap-2">
            <Input value={target} onChange={(e) => (setTarget(e.target.value), setCheck(null))} placeholder="0x…" className="font-mono text-sm" />
            <Button type="button" variant="line" className="h-11 shrink-0" onClick={() => void look()} disabled={!valid || checking}>
              {checking ? "Checking…" : "Check"}
            </Button>
          </div>
        </Field>
        {check && (
          <ul className="space-y-1.5 text-sm" aria-live="polite">
            <li className="flex flex-wrap items-center gap-2">
              {check.hasCode ? <Mark tone="ok">has code</Mark> : <Mark tone="critical">no code</Mark>}
              {!check.hasCode && <span className="text-paper-dim">The controller refuses a target without code (BreakGlassNoCode).</span>}
            </li>
            <li className="flex flex-wrap items-center gap-2">
              {check.pauseCall.ok ? <Mark tone="ok">pause() would succeed</Mark> : <Mark tone="critical">pause() would revert</Mark>}
              <span className="text-paper-dim">{check.pauseCall.note} Advisory.</span>
            </li>
            {check.paused !== null && (
              <li className="flex flex-wrap items-center gap-2">
                {check.paused ? <Mark tone="ecdsa">paused now</Mark> : <Mark tone="muted">not paused</Mark>}
                <span className="text-paper-dim">paused() at the current block.</span>
              </li>
            )}
          </ul>
        )}
        <p className="text-sm">
          <span className="text-paper-dim">Next break-glass nonce: </span>
          <span className="tabular-nums">{v2.breakGlassNonce.toString()}</span>
        </p>
        {v2.coldKeyOn && (
          <KeyfileSource
            value={cold}
            onChange={setCold}
            label="Cold keyfile (unlocked with its password when you sign)"
            hint="Load it from disk; it stays in this tab only."
            expect={{ keyId: v2.coldKeyHash, reason: "This is not this controller's cold key." }}
          />
        )}
        <Button variant="amber" onClick={() => void pause()} disabled={!v2.coldKeyOn || !cold || !valid || pq.busy}>
          Sign and pause now
        </Button>
        {err && <Note tone="error">{err}</Note>}
        <p className="text-xs text-paper-dim">
          The signing dialog shows the digest and its ten words. Your wallet then relays <code className="font-mono">breakGlassPause</code> and pays gas;
          it gains no authority.{" "}
          <a className="underline" href={explorer(network, "address", address)} target="_blank" rel="noreferrer">
            Controller in the explorer
          </a>
        </p>
      </div>
      {pq.ui}
    </Panel>
  );
}
