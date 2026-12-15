"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { encodeFunctionData, formatEther, isAddress, parseEther, zeroAddress, type Address, type Hex } from "viem";
import { accountFactoryAbi, hybridFactoryAbi, zkAccountFactoryAbi } from "@/lib/latch/abi";
import { deployments } from "@/lib/deployments";
import { evidence } from "@/lib/evidence";
import { actions, useStore } from "@/lib/client/store";
import { publicClient, relay, useWallet } from "@/lib/client/wallet";
import { readAccount, type AccountKind, type AccountState } from "@/lib/client/latch-read";
import { Button, Field, Hex as HexText, Input, Mark, Note, Panel } from "@/components/ui";
import { CostEstimate, KeyPicker, TrackExisting, randomSalt, usePrediction } from "./create-form";

export function AccountsHome() {
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <CreateAccount />
      <div className="space-y-6">
        <YourAccounts />
        <TrackExisting kinds={["account", "hybrid", "zk"]} title="Track an existing account" />
        <Panel title="What happens next">
          <ol className="list-decimal space-y-2 pl-5 text-sm text-paper-dim">
            <li>Send ETH or tokens to the account address. Anyone can deposit.</li>
            <li>Open the account and make a payment or contract call. You sign it with your post-quantum key in this browser.</li>
            <li>Your wallet relays the signed call and pays gas. It cannot change the call.</li>
            <li>Point the owner or admin of your contracts at the account, or use a timelocked controller for admin powers.</li>
          </ol>
        </Panel>
      </div>
    </div>
  );
}

function CreateAccount() {
  const network = useStore((s) => s.network);
  const keys = useStore((s) => s.keys);
  const params = useSearchParams();
  const wallet = useWallet();
  const [type, setType] = useState<AccountKind>(params.get("hybrid") === "1" ? "hybrid" : params.get("zk") === "1" ? "zk" : "account");
  const [proofsOn, setProofsOn] = useState(true);
  const hybrid = type === "hybrid";
  const [mlId, setMlId] = useState("");
  const [slhId, setSlhId] = useState("");
  const [guardian, setGuardian] = useState("");
  const [recoveryDays, setRecoveryDays] = useState("7");
  const [limitEth, setLimitEth] = useState("0.5");
  const [salt, setSalt] = useState<Hex>("0x");
  const [status, setStatus] = useState<{ tone: "ok" | "error" | "info"; text: React.ReactNode } | null>(null);
  const [busy, setBusy] = useState(false);
  // Random salt only on the client, so server and client HTML match.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => setSalt(randomSalt()), []);

  const dep = deployments()[network]?.contracts;
  const zkFactory = dep?.LatchZKAccountFactory?.address;
  const factory = hybrid ? dep?.LatchHybridFactory?.address : type === "zk" ? zkFactory : dep?.LatchAccountFactory?.address;
  const ml = keys.find((k) => k.keyId === mlId);
  const slh = keys.find((k) => k.keyId === slhId);
  const guardianOk = guardian.trim() === "" || isAddress(guardian.trim());
  const days = Number(recoveryDays);
  const daysOk = guardian.trim() === "" || (Number.isInteger(days) && days >= 1 && days <= 90);
  let limitWei: bigint | null = null;
  try {
    limitWei = limitEth.trim() === "" ? BigInt(0) : parseEther(limitEth.trim());
  } catch {}
  const g = (guardian.trim() || zeroAddress) as Address;
  const delay = BigInt(guardian.trim() ? days * 86400 : 0);
  const ready = !!factory && !!ml && (!hybrid || !!slh) && guardianOk && daysOk && limitWei !== null && salt.length === 66;

  const pred = usePrediction(
    network,
    ready
      ? () =>
          hybrid
            ? publicClient(network).readContract({ address: factory!, abi: hybridFactoryAbi, functionName: "predict", args: [ml!.publicKey, slh!.publicKey as Hex, g, delay, limitWei!, salt] })
            : type === "zk"
              ? publicClient(network).readContract({ address: factory!, abi: zkAccountFactoryAbi, functionName: "predict", args: [ml!.publicKey, g, delay, limitWei!, proofsOn, salt] })
              : publicClient(network).readContract({ address: factory!, abi: accountFactoryAbi, functionName: "predict", args: [ml!.publicKey, g, delay, limitWei!, salt] })
      : null,
    [ready, network, type, proofsOn, factory, mlId, slhId, g, delay.toString(), limitWei?.toString(), salt],
  );

  // A ZK account stores the same key material as an ML-DSA account; its measured create comes from the e2e run.
  const zkCreateGas = deployments()[network]?.e2eZk?.transactions.find((t) => t.label.startsWith("create LatchZKAccount"))?.gasUsed ?? null;
  const createGas =
    type === "zk" ? (zkCreateGas ?? evidence().gas.find((x) => x.id === "account.create")?.gas ?? null) : (evidence().gas.find((x) => x.id === (hybrid ? "hybrid.create" : "account.create"))?.gas ?? null);

  async function create() {
    if (!ready || !pred.addr) return;
    if (!wallet.account) return setStatus({ tone: "error", text: "Connect a wallet first (top right). It pays the one-time gas and gets no power over the account." });
    setBusy(true);
    setStatus({ tone: "info", text: "Simulating, then asking your wallet…" });
    try {
      const data = hybrid
        ? encodeFunctionData({ abi: hybridFactoryAbi, functionName: "create", args: [ml!.publicKey, slh!.publicKey, g, delay, limitWei!, salt] })
        : type === "zk"
          ? encodeFunctionData({ abi: zkAccountFactoryAbi, functionName: "create", args: [ml!.publicKey, g, delay, limitWei!, proofsOn, salt] })
          : encodeFunctionData({ abi: accountFactoryAbi, functionName: "create", args: [ml!.publicKey, g, delay, limitWei!, salt] });
      const { hash, receipt } = await relay(network, { to: factory!, data });
      actions.track({ address: pred.addr, kind: type, network, keyId: ml!.keyId, label: hybrid ? "Hybrid account" : type === "zk" ? "ZK account" : "Account" });
      setStatus({
        tone: "ok",
        text: (
          <>
            Account created in block {receipt.blockNumber.toString()}.{" "}
            <Link className="underline" href={`/console/accounts/${pred.addr}?network=${network}`}>
              Open it
            </Link>{" "}
            <span className="hex">({hash.slice(0, 10)}…)</span>
          </>
        ),
      });
      setSalt(randomSalt());
    } catch (e) {
      setStatus({ tone: "error", text: (e as Error).message.split("\n")[0] });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel title="Create an account" note={`on ${network}`}>
      {!factory && (
        <div className="mb-4">
          <Note tone="warn">
            The Latch factories are not deployed on {network} yet, so accounts cannot be created here. Switch network (top right) or see{" "}
            <Link className="underline" href="/status">
              status
            </Link>
            .
          </Note>
        </div>
      )}
      <div className="space-y-4">
        <fieldset className="flex flex-wrap gap-2" aria-label="Account type">
          {(
            [
              ["account", "ML-DSA account", "One post-quantum signature per call"],
              ["hybrid", "Hybrid account", "ML-DSA and SLH-DSA, both required"],
              ...(zkFactory ? [["zk", "ZK account", "ML-DSA, plus an optional ZK proof path (~8.5x less gas)"]] : []),
            ] as [AccountKind, string, string][]
          ).map(([k, name, note]) => (
            <label key={k} className={`flex-1 cursor-pointer border p-3 ${type === k ? "border-paper bg-white/5" : "border-line-strong"}`}>
              <input type="radio" name="kind" className="sr-only" checked={type === k} onChange={() => setType(k)} />
              <span className="block font-semibold">{name}</span>
              <span className="text-sm text-paper-dim">{note}</span>
            </label>
          ))}
        </fieldset>
        {type === "zk" && (
          <div className="space-y-2">
            <label className="flex items-start gap-3 text-sm">
              <input type="checkbox" className="mt-1" checked={proofsOn} onChange={(e) => setProofsOn(e.target.checked)} />
              <span>
                <span className="font-semibold">Accept ZK proofs from the start.</span>{" "}
                <span className="text-paper-dim">You can switch them later with a signed call; a guardian can only switch them off.</span>
              </span>
            </label>
            <Note tone="info">
              Not audited (internal review only). Making a proof takes about 35 minutes today; the signature path always works.{" "}
              <Link className="underline" href="/docs/latch-zk-account">
                Read first
              </Link>
            </Note>
          </div>
        )}
        <KeyPicker scheme="ml-dsa-44" value={mlId} onChange={setMlId} label="ML-DSA-44 key" />
        {hybrid && <KeyPicker scheme="slh-dsa-sha2-128s" value={slhId} onChange={setSlhId} label="SLH-DSA-SHA2-128s key" />}
        <Field label="Daily ETH limit" hint="Native ETH the account may send per UTC day. 0 = no limit. Raising it later waits a day; lowering is immediate.">
          <Input inputMode="decimal" value={limitEth} onChange={(e) => setLimitEth(e.target.value)} aria-invalid={limitWei === null} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_8rem]">
          <Field label="Guardian (optional)" hint="An address, for example a Safe, that can start a key recovery. You can veto it during the delay.">
            <Input value={guardian} onChange={(e) => setGuardian(e.target.value)} placeholder="0x… or leave empty" className="font-mono text-sm" aria-invalid={!guardianOk} />
          </Field>
          <Field label="Delay (days)" hint="1 to 90">
            <Input inputMode="numeric" value={recoveryDays} onChange={(e) => setRecoveryDays(e.target.value)} disabled={!guardian.trim()} aria-invalid={!daysOk} />
          </Field>
        </div>
        <Field label="Salt" hint="Any 32 bytes; a new random one each time. Together with the key and settings it fixes the address.">
          <div className="flex gap-2">
            <Input value={salt} onChange={(e) => setSalt(e.target.value as Hex)} className="font-mono text-xs" />
            <Button type="button" variant="ghost" size="sm" className="h-11" onClick={() => setSalt(randomSalt())}>
              New
            </Button>
          </div>
        </Field>

        <div className="border-t border-line pt-4">
          <div className="text-sm text-paper-dim">Your account address will be</div>
          <div className="mt-1 hex text-base">{pred.addr ?? (ready ? "computing…" : "fill in the form")}</div>
          {pred.exists && <p className="mt-1 text-sm text-sodium">Already deployed with these exact settings. Pick a new salt, or track it instead.</p>}
          {pred.err && <p className="mt-1 text-sm text-signal">{pred.err}</p>}
          <div className="mt-2">
            <CostEstimate network={network} gas={createGas} />
          </div>
        </div>
        <Button onClick={create} disabled={!ready || !pred.addr || pred.exists || busy}>
          {busy ? "Creating…" : hybrid ? "Create hybrid account" : type === "zk" ? "Create ZK account" : "Create account"}
        </Button>
        <div aria-live="polite">{status && <Note tone={status.tone}>{status.text}</Note>}</div>
      </div>
    </Panel>
  );
}

function YourAccounts() {
  const tracked = useStore((s) => s.tracked).filter((t) => t.kind === "account" || t.kind === "hybrid" || t.kind === "zk");
  const [states, setStates] = useState<Record<string, AccountState | "error">>({});
  useEffect(() => {
    tracked.forEach((t) =>
      readAccount(t.network, t.address as Address, t.kind as AccountKind)
        .then((s) => setStates((x) => ({ ...x, [t.network + t.address]: s })))
        .catch(() => setStates((x) => ({ ...x, [t.network + t.address]: "error" }))),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tracked.length]);
  return (
    <Panel title="Your accounts" note="tracked in this browser">
      {tracked.length === 0 ? (
        <p className="text-paper-dim">None yet. Create one, or track an existing account.</p>
      ) : (
        <ul className="divide-y divide-line">
          {tracked.map((t) => {
            const s = states[t.network + t.address];
            return (
              <li key={t.network + t.address} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div>
                  <Link href={`/console/accounts/${t.address}?network=${t.network}`} className="font-semibold hover:underline">
                    <HexText value={t.address} />
                  </Link>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    <Mark tone="pq">{t.kind === "hybrid" ? "hybrid" : t.kind === "zk" ? "ML-DSA · ZK" : "ML-DSA"}</Mark>
                    <Mark tone="muted">{t.network}</Mark>
                    {!t.keyId && <Mark tone="ecdsa">key not here</Mark>}
                  </div>
                </div>
                <div className="text-right text-sm">
                  {s === "error" ? (
                    <span className="text-signal">could not read</span>
                  ) : s ? (
                    <>
                      <div className="font-mono">{Number(formatEther(s.balance)).toLocaleString("en-US", { maximumFractionDigits: 5 })} ETH</div>
                      <div className="text-paper-dim">
                        {s.dailyLimit === BigInt(0) ? "no daily limit" : `${Number(formatEther(s.remainingToday)).toLocaleString("en-US", { maximumFractionDigits: 4 })} ETH left today`}
                      </div>
                    </>
                  ) : (
                    <span className="text-paper-dim">reading…</span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}
