"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { encodeFunctionData, type Address, type Hex } from "viem";
import { latchControllerV2FactoryAbi } from "@/contracts/abis";
import { controllerFactoryAbi } from "@/lib/latch/abi";
import { deployments } from "@/lib/deployments";
import { evidence } from "@/lib/evidence";
import { formatDelay } from "@/lib/inspect/inspect";
import { actions, useStore } from "@/lib/client/store";
import { publicClient, relay, useWallet } from "@/lib/client/wallet";
import { readController, type ControllerState } from "@/lib/client/latch-read";
import { Button, Field, Hex as HexText, Input, Mark, Note, Panel } from "@/components/ui";
import { CostEstimate, KeyPicker, TrackExisting, randomSalt, usePrediction } from "./create-form";

const PRESETS = [3600, 6 * 3600, 86400, 2 * 86400, 3 * 86400, 7 * 86400, 14 * 86400, 30 * 86400];

export function ControllersHome() {
  return (
    <div className="space-y-6">
      <Lifecycle />
      <div className="grid gap-6 lg:grid-cols-2">
        <CreateController />
        <div className="space-y-6">
          <YourControllers />
          <TrackExisting kinds={["controller"]} title="Track an existing controller" />
        </div>
      </div>
    </div>
  );
}

function Lifecycle() {
  const steps = [
    ["Deploy", "Create a controller with your ML-DSA key and a public delay."],
    ["Adopt", "Make it the owner, ProxyAdmin owner or DEFAULT_ADMIN_ROLE of your contract. This is the last thing the old ECDSA key signs."],
    ["Queue", "Sign a change with your post-quantum key. It is published on-chain with its full calldata."],
    ["Wait", "Nothing can run until the delay passes. Anyone can read the change; you can cancel it."],
    ["Execute", "After the delay, anyone can run it, within 14 days."],
  ];
  return (
    <ol className="grid gap-px border border-line bg-line sm:grid-cols-5">
      {steps.map(([t, d], i) => (
        <li key={t} className="bg-prussian-deep p-4">
          <span className="display text-3xl text-paper/40">{i + 1}</span>
          <h2 className="wide mt-1 font-semibold">{t}</h2>
          <p className="mt-1 text-sm text-paper-dim">{d}</p>
        </li>
      ))}
    </ol>
  );
}

function CreateController() {
  const network = useStore((s) => s.network);
  const keys = useStore((s) => s.keys);
  const wallet = useWallet();
  const [keyId, setKeyId] = useState("");
  const [delay, setDelay] = useState(2 * 86400);
  const [salt, setSalt] = useState<Hex>("0x");
  const [version, setVersion] = useState<"v1" | "v2">("v1");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ tone: "ok" | "error" | "info"; text: React.ReactNode } | null>(null);
  // Random salt only on the client, so server and client HTML match.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => setSalt(randomSalt()), []);
  // v2 (break-glass pause) only where its factory is deployed; everywhere else the choice falls back to v1.
  const v2Factory = deployments()[network]?.contracts.LatchControllerV2Factory?.address;
  const v = version === "v2" && v2Factory ? "v2" : "v1";
  const factory = v === "v2" ? v2Factory : deployments()[network]?.contracts.LatchControllerFactory?.address;
  // Both factories have the same create/predict signatures.
  const factoryAbi = v === "v2" ? latchControllerV2FactoryAbi : controllerFactoryAbi;
  const key = keys.find((k) => k.keyId === keyId);
  const ready = !!factory && !!key && salt.length === 66;
  const pred = usePrediction(
    network,
    ready ? () => publicClient(network).readContract({ address: factory!, abi: factoryAbi, functionName: "predict", args: [key!.publicKey, BigInt(delay), salt] }) as Promise<Address> : null,
    [ready, network, factory, keyId, delay, salt],
  );

  return (
    <Panel title="Deploy a controller" note={`on ${network}`}>
      {!factory && (
        <div className="mb-4">
          <Note tone="warn">The controller factory is not deployed on {network} yet. Switch network (top right).</Note>
        </div>
      )}
      <div className="space-y-4">
        <fieldset>
          <legend className="mb-1 text-sm font-medium text-paper-dim">Version</legend>
          <div className="flex flex-wrap gap-2">
            {(
              [
                ["v1", "v1"],
                ["v2", "v2 (break-glass pause)"],
              ] as const
            ).map(([id, text]) => {
              const off = id === "v2" && !v2Factory;
              return (
                <label
                  key={id}
                  className={`border px-3 py-1.5 text-sm ${off ? "cursor-not-allowed border-line text-paper-dim" : "cursor-pointer"} ${v === id ? "border-paper bg-paper text-prussian-ink" : off ? "" : "border-line-strong"}`}
                >
                  <input type="radio" name="version" className="sr-only" disabled={off} checked={v === id} onChange={() => setVersion(id)} />
                  {text}
                  {off && ` · not on ${network} yet`}
                </label>
              );
            })}
          </div>
          <p className="mt-1 text-xs text-paper-dim">
            {v === "v2"
              ? "v2 adds a second, offline ML-DSA-44 key (the cold key) that can pause a protected contract at once and do nothing else. It starts off; you set it later with a queued change."
              : v2Factory
                ? "v1 is the controller as deployed so far: every change waits the delay, including a pause."
                : `The v2 controller (break-glass pause) is not deployed on ${network} yet. v1: every change waits the delay, including a pause.`}
          </p>
        </fieldset>
        <KeyPicker scheme="ml-dsa-44" value={keyId} onChange={setKeyId} label="ML-DSA-44 key that will sign every change" />
        <fieldset>
          <legend className="mb-1 text-sm font-medium text-paper-dim">Public delay before a change can run</legend>
          <div className="flex flex-wrap gap-2">
            {PRESETS.map((p) => (
              <label key={p} className={`cursor-pointer border px-3 py-1.5 text-sm ${delay === p ? "border-paper bg-paper text-prussian-ink" : "border-line-strong"}`}>
                <input type="radio" name="delay" className="sr-only" checked={delay === p} onChange={() => setDelay(p)} />
                {formatDelay(p)}
              </label>
            ))}
          </div>
          <p className="mt-1 text-xs text-paper-dim">Longer gives your users more time to react. Changing it later is itself a queued change.</p>
        </fieldset>
        <Field label="Salt">
          <div className="flex gap-2">
            <Input value={salt} onChange={(e) => setSalt(e.target.value as Hex)} className="font-mono text-xs" />
            <Button type="button" variant="ghost" size="sm" className="h-11" onClick={() => setSalt(randomSalt())}>
              New
            </Button>
          </div>
        </Field>
        <div className="border-t border-line pt-4">
          <div className="text-sm text-paper-dim">Controller address</div>
          <div className="hex mt-1">{pred.addr ?? (ready ? "computing…" : "pick a key")}</div>
          {pred.exists && <p className="mt-1 text-sm text-sodium">Already deployed with these settings. Pick a new salt or track it.</p>}
          <div className="mt-2">
            {/* Gas is measured for the v1 factory only. */}
            <CostEstimate network={network} gas={v === "v1" ? (evidence().gas.find((g) => g.id === "controller.create")?.gas ?? null) : null} />
          </div>
        </div>
        <Button
          disabled={!ready || !pred.addr || pred.exists || busy}
          onClick={async () => {
            if (!wallet.account) return setStatus({ tone: "error", text: "Connect a wallet first. It pays gas only." });
            setBusy(true);
            setStatus({ tone: "info", text: "Simulating, then asking your wallet…" });
            try {
              await relay(network, { to: factory!, data: encodeFunctionData({ abi: factoryAbi, functionName: "create", args: [key!.publicKey, BigInt(delay), salt] }) });
              actions.track({ address: pred.addr!, kind: "controller", network, keyId, label: v === "v2" ? "Controller v2" : "Controller" });
              setStatus({
                tone: "ok",
                text: (
                  <>
                    Controller deployed.{" "}
                    <Link className="underline" href={`/console/controllers/${pred.addr}?network=${network}`}>
                      Open it to adopt a contract
                    </Link>
                  </>
                ),
              });
              setSalt(randomSalt());
            } catch (e) {
              setStatus({ tone: "error", text: (e as Error).message.split("\n")[0] });
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? "Deploying…" : v === "v2" ? "Deploy controller v2" : "Deploy controller"}
        </Button>
        <div aria-live="polite">{status && <Note tone={status.tone}>{status.text}</Note>}</div>
      </div>
    </Panel>
  );
}

function YourControllers() {
  const tracked = useStore((s) => s.tracked).filter((t) => t.kind === "controller");
  const [states, setStates] = useState<Record<string, ControllerState | "error">>({});
  useEffect(() => {
    tracked.forEach((t) =>
      readController(t.network, t.address as Address)
        .then((s) => setStates((x) => ({ ...x, [t.network + t.address]: s })))
        .catch(() => setStates((x) => ({ ...x, [t.network + t.address]: "error" }))),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tracked.length]);
  return (
    <Panel title="Your controllers" note="tracked in this browser">
      {tracked.length === 0 ? (
        <p className="text-paper-dim">None yet.</p>
      ) : (
        <ul className="divide-y divide-line">
          {tracked.map((t) => {
            const s = states[t.network + t.address];
            return (
              <li key={t.network + t.address} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div>
                  <Link className="font-semibold hover:underline" href={`/console/controllers/${t.address}?network=${t.network}`}>
                    <HexText value={t.address} />
                  </Link>
                  <div className="mt-1 flex gap-1.5">
                    <Mark tone="pq">ML-DSA</Mark>
                    <Mark tone="muted">{t.network}</Mark>
                    {!t.keyId && <Mark tone="ecdsa">key not here</Mark>}
                  </div>
                </div>
                <div className="text-sm text-paper-dim">{s === "error" ? "could not read" : s ? `${formatDelay(s.delay)} delay, ${s.nonce} signed` : "reading…"}</div>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}
