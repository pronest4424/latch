"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { encodeAbiParameters, encodeFunctionData, erc20Abi, formatEther, isAddress, keccak256, parseEther, zeroAddress, type Address, type Hex } from "viem";
import { accountDigest, erc1271Digest, fingerprint, type Call } from "@/lib/latch/digest";
import { CHAINS, explorer, type NetworkName } from "@/lib/latch/chains";
import { accountAbi, encodeAccountExecute, encodeHybridExecute, encodeZkExecuteWithProof, hybridAbi, selfCall } from "@/lib/latch/abi";
import { formatDelay } from "@/lib/inspect/inspect";
import { useStore, actions } from "@/lib/client/store";
import { publicClient, relay, useWallet } from "@/lib/client/wallet";
import { download, readAccount, readActivity, readKind, toCsv, type AccountKind, type AccountState, type ActivityRow } from "@/lib/client/latch-read";
import { deployments } from "@/lib/deployments";
import { Button, Copy, Field, Input, Mark, Note, Panel, Select, Stat, cx } from "@/components/ui";
import { CallRows, emptyRow, rowToCall, type Row } from "./call-builder";
import { usePQAction } from "./use-pq-action";
import { UnlockSign } from "./unlock-sign";

const TABS = ["Pay or call", "Policy", "Recovery", "ZK proofs", "Sign for apps", "Move out", "Activity"] as const;
type Tab = (typeof TABS)[number];

const eth = (w: bigint) => Number(formatEther(w)).toLocaleString("en-US", { maximumFractionDigits: 6 });
const when = (t: number) => new Date(t * 1000).toLocaleString();
/** Read at render for enabling buttons; the page re-reads state after every action. */
const nowSec = () => Math.floor(Date.now() / 1000);

export function AccountDetail({ address, network: initialNetwork }: { address: Address; network: NetworkName }) {
  const storeNet = useStore((s) => s.network);
  const network = initialNetwork ?? storeNet;
  const keys = useStore((s) => s.keys);
  const tracked = useStore((s) => s.tracked);
  const [kind, setKind] = useState<AccountKind | null | "none">(null);
  const [state, setState] = useState<AccountState | null>(null);
  const [err, setErr] = useState("");
  const [tab, setTab] = useState<Tab>("Pay or call");

  const reload = useCallback(async () => {
    try {
      const k = await readKind(network, address);
      if (k !== "account" && k !== "hybrid" && k !== "zk") {
        setKind("none");
        return;
      }
      setKind(k);
      setState(await readAccount(network, address, k));
      setErr("");
    } catch (e) {
      setErr((e as Error).message.split("\n")[0]);
    }
  }, [network, address]);

  useEffect(() => {
    // Fetches from the chain; state is set after the awaits, not synchronously.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload();
  }, [reload]);

  const mlKey = state ? keys.find((k) => k.keyId.toLowerCase() === state.keyHash.toLowerCase()) : undefined;
  const slhKey = state?.slhPublicKey ? keys.find((k) => k.publicKey.toLowerCase() === state.slhPublicKey!.toLowerCase()) : undefined;
  const signKeys = kind === "hybrid" ? [mlKey, slhKey].filter(Boolean) : [mlKey].filter(Boolean);
  const canSign = kind === "hybrid" ? !!mlKey && !!slhKey : !!mlKey;
  const isTracked = tracked.some((t) => t.address.toLowerCase() === address.toLowerCase() && t.network === network);

  if (kind === "none")
    return (
      <Note tone="error">
        No Latch account at {address} on {network}. Check the network (top right) or the address.
      </Note>
    );
  if (err) return <Note tone="error">Could not read the account: {err}</Note>;
  if (!state || !kind) return <p className="text-paper-dim">Reading the account from {network}…</p>;

  const ctx = { network, address, kind, state, keys: signKeys as NonNullable<(typeof signKeys)[number]>[], canSign, reload };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Mark tone="pq">{kind === "hybrid" ? "Hybrid: ML-DSA-44 + SLH-DSA-SHA2-128s" : kind === "zk" ? "ML-DSA-44 · ZK account" : "ML-DSA-44"}</Mark>
        {kind === "zk" && <Mark tone={state.proofsEnabled ? "ok" : "muted"}>{state.proofsEnabled ? "proofs on" : "proofs off"}</Mark>}
        <Mark tone="muted">{network}</Mark>
        <a className="hex text-sm underline decoration-line-strong underline-offset-4" href={explorer(network, "address", address)} target="_blank" rel="noreferrer">
          {address}
        </a>
        <Copy text={address} />
        <Link className="text-sm text-paper-dim underline-offset-4 hover:underline" href={`/status/${kind}/${address}?network=${network}`}>
          Public status page
        </Link>
        {!isTracked && (
          <Button size="sm" variant="line" onClick={() => actions.track({ address, kind, network, keyId: mlKey?.keyId })}>
            Track
          </Button>
        )}
      </div>

      <div className="grid gap-6 border-y border-line py-6 sm:grid-cols-2 lg:grid-cols-4">
        <Stat value={`${eth(state.balance)} ETH`} label="Balance" />
        <Stat
          value={state.dailyLimit === BigInt(0) ? "No limit" : `${eth(state.remainingToday)} ETH`}
          label={state.dailyLimit === BigInt(0) ? "Daily ETH limit" : `left today of ${eth(state.dailyLimit)} ETH`}
        />
        <Stat value={state.nonce.toString()} label="Signed operations so far (nonce)" />
        <Stat value={state.guardian === zeroAddress ? "None" : `${formatDelay(state.recoveryDelay)}`} label={state.guardian === zeroAddress ? "Guardian" : "Guardian recovery delay"} />
      </div>

      <div className="grid gap-2 text-sm">
        <div>
          <span className="text-paper-dim">ML-DSA key words: </span>
          {fingerprint(state.keyHash)} {mlKey ? <Mark tone="ok">in this browser</Mark> : <Mark tone="ecdsa">not in this browser</Mark>}
        </div>
        {state.slhPublicKey && (
          <div>
            <span className="text-paper-dim">SLH-DSA key words: </span>
            {fingerprint(keccak256(state.slhPublicKey))} {slhKey ? <Mark tone="ok">in this browser</Mark> : <Mark tone="ecdsa">not in this browser</Mark>}
          </div>
        )}
        {state.pendingLimitEta > 0 && (
          <Note tone="warn">
            Pending daily limit raise to {eth(state.pendingLimit)} ETH, can be applied from {when(state.pendingLimitEta)}.
          </Note>
        )}
        {state.recoveryEta > 0 && (
          <Note tone="warn">
            A guardian recovery to a new key ({fingerprint(state.pendingRecoveryKeyHash)}) can run from {when(state.recoveryEta)}. If you did not ask for it, veto it on the Recovery tab.
          </Note>
        )}
        {!canSign && <Note tone="info">You can watch this account, but to sign for it import its key{kind === "hybrid" ? "s" : ""} on the Keys page.</Note>}
      </div>

      <div role="tablist" aria-label="Account actions" className="flex overflow-x-auto border-b border-line [scrollbar-width:none]">
        {TABS.filter((t) => t !== "ZK proofs" || kind === "zk").map((t) => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={cx("relative h-11 shrink-0 px-4 text-sm", tab === t ? "text-paper after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:bg-sodium" : "text-paper-dim hover:text-paper")}
          >
            {t}
          </button>
        ))}
      </div>
      <div role="tabpanel">
        {tab === "Pay or call" && <PayOrCall {...ctx} />}
        {tab === "Policy" && <Policy {...ctx} />}
        {tab === "Recovery" && <Recovery {...ctx} />}
        {tab === "ZK proofs" && kind === "zk" && <ZkProofs {...ctx} />}
        {tab === "Sign for apps" && <Erc1271 {...ctx} />}
        {tab === "Move out" && <MoveOut {...ctx} />}
        {tab === "Activity" && <Activity network={network} address={address} kind={kind} />}
      </div>
    </div>
  );
}

type Ctx = {
  network: NetworkName;
  address: Address;
  kind: AccountKind;
  state: AccountState;
  keys: { keyId: string; scheme: "ml-dsa-44" | "slh-dsa-sha2-128s"; publicKey: Hex }[] & Parameters<ReturnType<typeof usePQAction>["start"]>[0]["keys"];
  canSign: boolean;
  reload: () => Promise<void>;
};

/** Signs and relays execute(calls) for this account. */
function useExecute(c: Ctx) {
  const pq = usePQAction();
  async function run(calls: Call[], summary: string) {
    const nonce = (await publicClient(c.network).readContract({ address: c.address, abi: accountAbi, functionName: "nonce" })) as bigint;
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 30 * 60);
    const digest = accountDigest({ chainId: CHAINS[c.network].id, account: c.address, nonce, deadline, calls });
    pq.start({
      network: c.network,
      summary,
      digest,
      keys: c.keys,
      buildTx: (sigs) => ({
        to: c.address,
        data: c.kind === "hybrid" ? encodeHybridExecute(calls, deadline, sigs[0], sigs[1]) : encodeAccountExecute(calls, deadline, sigs[0]),
      }),
      onDone: () => void c.reload(),
    });
  }
  return { run, ui: pq.ui, busy: pq.busy };
}

function PayOrCall(c: Ctx) {
  const [rows, setRows] = useState<Row[]>([emptyRow("eth")]);
  const [err, setErr] = useState("");
  const ex = useExecute(c);
  return (
    <Panel title="Pay or call" note="All calls run in one transaction, in order; if one fails, none happen. Signatures are valid for 30 minutes.">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setErr("");
          try {
            const calls = await Promise.all(rows.map((r) => rowToCall(c.network, r)));
            const total = calls.reduce((n, x) => n + x.value, BigInt(0));
            if (c.state.dailyLimit > BigInt(0) && total > c.state.remainingToday)
              return setErr(`This sends ${eth(total)} ETH but only ${eth(c.state.remainingToday)} ETH is left under today's limit.`);
            await ex.run(calls, `${calls.length} call${calls.length === 1 ? "" : "s"}, ${eth(total)} ETH in total, from ${c.address.slice(0, 8)}…`);
          } catch (e2) {
            setErr((e2 as Error).message);
          }
        }}
      >
        <CallRows rows={rows} setRows={setRows} />
        <Button type="submit" className="mt-5" disabled={!c.canSign || ex.busy}>
          Sign and send
        </Button>
        {err && (
          <div className="mt-3">
            <Note tone="error">{err}</Note>
          </div>
        )}
      </form>
      {ex.ui}
    </Panel>
  );
}

function Policy(c: Ctx) {
  const keys = useStore((s) => s.keys);
  const [limit, setLimit] = useState(formatEther(c.state.dailyLimit));
  const [guardian, setGuardian] = useState(c.state.guardian === zeroAddress ? "" : c.state.guardian);
  const [days, setDays] = useState(String(Math.max(1, Math.round(c.state.recoveryDelay / 86400)) || 7));
  const [newKey, setNewKey] = useState("");
  const [newSlh, setNewSlh] = useState("");
  const ex = useExecute(c);
  const self = (data: Hex): Call[] => [{ target: c.address, value: BigInt(0), data }];
  const raising = (() => {
    try {
      const v = parseEther(limit || "0");
      return c.state.dailyLimit !== BigInt(0) && (v === BigInt(0) || v > c.state.dailyLimit);
    } catch {
      return false;
    }
  })();

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Panel title="Daily ETH limit">
        <Field label="New limit in ETH (0 = no limit)" hint={raising ? "This is a raise: it waits one day, then anyone can apply it." : "Lowering takes effect at once."}>
          <Input value={limit} onChange={(e) => setLimit(e.target.value)} inputMode="decimal" />
        </Field>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button disabled={!c.canSign || ex.busy} onClick={() => ex.run(self(selfCall.setDailyLimit(parseEther(limit || "0"))), `Set the daily limit to ${limit || 0} ETH`)}>
            Sign the change
          </Button>
          {c.state.pendingLimitEta > 0 && (
            <>
              <Button
                variant="line"
                disabled={nowSec() < c.state.pendingLimitEta}
                onClick={async () => {
                  await relay(c.network, { to: c.address, data: encodeFunctionData({ abi: accountAbi, functionName: "applyDailyLimit" }) });
                  await c.reload();
                }}
              >
                Apply the pending raise
              </Button>
              <Button variant="ghost" disabled={!c.canSign || ex.busy} onClick={() => ex.run(self(selfCall.cancelDailyLimit()), "Cancel the pending limit raise")}>
                Cancel the raise
              </Button>
            </>
          )}
        </div>
      </Panel>

      <Panel title="Guardian">
        <p className="mb-3 text-sm text-paper-dim">
          The guardian can start a key recovery if you lose your key. It runs only after the delay, and you can veto it with your key. Changing the guardian clears any pending recovery.
        </p>
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_7rem]">
          <Field label="Guardian address (empty to remove)">
            <Input value={guardian} onChange={(e) => setGuardian(e.target.value)} className="font-mono text-sm" aria-invalid={!!guardian && !isAddress(guardian)} />
          </Field>
          <Field label="Delay, days">
            <Input value={days} onChange={(e) => setDays(e.target.value)} inputMode="numeric" disabled={!guardian} />
          </Field>
        </div>
        <Button
          className="mt-3"
          disabled={!c.canSign || ex.busy || (!!guardian && !isAddress(guardian))}
          onClick={() =>
            ex.run(
              self(selfCall.setGuardian((guardian || zeroAddress) as Address, BigInt(guardian ? Number(days) * 86400 : 0))),
              guardian ? `Set guardian ${guardian.slice(0, 10)}… with a ${days}-day delay` : "Remove the guardian",
            )
          }
        >
          Sign the change
        </Button>
      </Panel>

      <Panel title="Rotate to a new key" className="lg:col-span-2">
        <p className="mb-3 text-sm text-paper-dim">Signed by the current key. After this, only the new key works; old signatures stop verifying.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="New ML-DSA-44 key">
            <Select value={newKey} onChange={(e) => setNewKey(e.target.value)}>
              <option value="">Choose a key from this browser</option>
              {keys
                .filter((k) => k.scheme === "ml-dsa-44" && k.keyId.toLowerCase() !== c.state.keyHash.toLowerCase())
                .map((k) => (
                  <option key={k.keyId} value={k.keyId}>
                    {(k.label || "Unnamed") + " · " + k.keyId.slice(0, 10) + "…"}
                  </option>
                ))}
            </Select>
          </Field>
          {c.kind === "hybrid" && (
            <Field label="New SLH-DSA key">
              <Select value={newSlh} onChange={(e) => setNewSlh(e.target.value)}>
                <option value="">Choose a key from this browser</option>
                {keys
                  .filter((k) => k.scheme === "slh-dsa-sha2-128s")
                  .map((k) => (
                    <option key={k.keyId} value={k.keyId}>
                      {(k.label || "Unnamed") + " · " + k.keyId.slice(0, 10) + "…"}
                    </option>
                  ))}
              </Select>
            </Field>
          )}
        </div>
        <Button
          className="mt-3"
          disabled={!c.canSign || ex.busy || !newKey || (c.kind === "hybrid" && !newSlh)}
          onClick={() => {
            const k = keys.find((x) => x.keyId === newKey)!;
            const s = keys.find((x) => x.keyId === newSlh);
            const data = c.kind === "hybrid" ? selfCall.rotateKeys(k.publicKey, s!.publicKey) : selfCall.rotateKey(k.publicKey);
            void ex.run(self(data), `Rotate to key ${fingerprint(k.keyId).split(" ").slice(0, 4).join(" ")}…`).then(() => {
              actions.track({ address: c.address, kind: c.kind, network: c.network, keyId: k.keyId });
            });
          }}
        >
          Sign the rotation
        </Button>
      </Panel>
      <div className="lg:col-span-2">{ex.ui}</div>
    </div>
  );
}

function Recovery(c: Ctx) {
  const wallet = useWallet();
  const keys = useStore((s) => s.keys);
  const [newKey, setNewKey] = useState("");
  const [newSlh, setNewSlh] = useState("");
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const ex = useExecute(c);
  const isGuardian = wallet.account && c.state.guardian !== zeroAddress && wallet.account.toLowerCase() === c.state.guardian.toLowerCase();

  if (c.state.guardian === zeroAddress)
    return <Note>This account has no guardian, so there is no recovery path. Add one on the Policy tab if you want a way back after losing the key.</Note>;

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <Panel title="1. Guardian proposes a new key">
        <p className="mb-3 text-sm text-paper-dim">
          Connect the guardian wallet ({c.state.guardian.slice(0, 8)}…). It proposes a new key; nothing changes for {formatDelay(c.state.recoveryDelay)}.
        </p>
        <Select value={newKey} onChange={(e) => setNewKey(e.target.value)} aria-label="New ML-DSA key">
          <option value="">New ML-DSA key from this browser</option>
          {keys
            .filter((k) => k.scheme === "ml-dsa-44")
            .map((k) => (
              <option key={k.keyId} value={k.keyId}>
                {(k.label || "Unnamed") + " · " + k.keyId.slice(0, 10)}
              </option>
            ))}
        </Select>
        {c.kind === "hybrid" && (
          <Select className="mt-2" value={newSlh} onChange={(e) => setNewSlh(e.target.value)} aria-label="New SLH-DSA key">
            <option value="">New SLH-DSA key from this browser</option>
            {keys
              .filter((k) => k.scheme === "slh-dsa-sha2-128s")
              .map((k) => (
                <option key={k.keyId} value={k.keyId}>
                  {(k.label || "Unnamed") + " · " + k.keyId.slice(0, 10)}
                </option>
              ))}
          </Select>
        )}
        <Button
          className="mt-3"
          disabled={!isGuardian || !newKey || (c.kind === "hybrid" && !newSlh)}
          onClick={async () => {
            try {
              const k = keys.find((x) => x.keyId === newKey)!;
              const s = keys.find((x) => x.keyId === newSlh);
              const data =
                c.kind === "hybrid"
                  ? encodeFunctionData({ abi: hybridAbi, functionName: "initiateRecovery", args: [k.publicKey, s!.publicKey] })
                  : encodeFunctionData({ abi: accountAbi, functionName: "initiateRecovery", args: [k.publicKey] });
              await relay(c.network, { to: c.address, data });
              setMsg({ tone: "ok", text: "Recovery started. It can be executed after the delay." });
              await c.reload();
            } catch (e) {
              setMsg({ tone: "error", text: (e as Error).message.split("\n")[0] });
            }
          }}
        >
          Propose (guardian wallet)
        </Button>
        {!isGuardian && <p className="mt-2 text-xs text-paper-dim">Connect the guardian wallet to use this.</p>}
      </Panel>
      <Panel title="2. Anyone finishes it">
        <p className="mb-3 text-sm text-paper-dim">{c.state.recoveryEta ? `Ready from ${when(c.state.recoveryEta)}.` : "No recovery is pending."}</p>
        <Button
          variant="line"
          disabled={!c.state.recoveryEta || nowSec() < c.state.recoveryEta}
          onClick={async () => {
            try {
              await relay(c.network, { to: c.address, data: encodeFunctionData({ abi: accountAbi, functionName: "executeRecovery" }) });
              setMsg({ tone: "ok", text: "Recovery executed: the new key is now in charge." });
              await c.reload();
            } catch (e) {
              setMsg({ tone: "error", text: (e as Error).message.split("\n")[0] });
            }
          }}
        >
          Execute recovery
        </Button>
      </Panel>
      <Panel title="Veto (current key)">
        <p className="mb-3 text-sm text-paper-dim">Did not ask for this? Your current key can cancel a pending recovery at any time before it runs.</p>
        <Button
          variant="amber"
          disabled={!c.state.recoveryEta || !c.canSign || ex.busy}
          onClick={() => ex.run([{ target: c.address, value: BigInt(0), data: selfCall.cancelRecovery() }], "Veto the pending guardian recovery")}
        >
          Sign the veto
        </Button>
      </Panel>
      <div className="lg:col-span-3" aria-live="polite">
        {msg && <Note tone={msg.tone}>{msg.text}</Note>}
        {ex.ui}
      </div>
    </div>
  );
}

/** LatchZKAccount: the proof switch. Proving itself happens off the site (see the docs page). */
function ZkProofs(c: Ctx) {
  const wallet = useWallet();
  const ex = useExecute(c);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const on = !!c.state.proofsEnabled;
  const isGuardian = !!wallet.account && c.state.guardian !== zeroAddress && wallet.account.toLowerCase() === c.state.guardian.toLowerCase();
  const vkey = deployments()[c.network]?.zk?.programVKey;
  const run = deployments()[c.network]?.e2eZk;
  const self = (data: Hex): Call[] => [{ target: c.address, value: BigInt(0), data }];
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Panel title="Proof path" note={on ? "on" : "off"}>
        <div className="space-y-3 text-sm">
          <p className="text-paper-dim">
            Besides a signature, this account accepts a 356-byte SP1 Groth16 proof that an ML-DSA-44 signature by its key over the same operation verified
            (<code>executeWithProof</code>). Same digest, same nonce: one signature can be sent either way, never both.
            {run && (
              <>
                {" "}
                On {c.network}, the same transfer cost {run.comparison.proofPathGas.toLocaleString("en-US")} gas with a proof and{" "}
                {run.comparison.signaturePathGas.toLocaleString("en-US")} with the signature.
              </>
            )}
          </p>
          <div>
            <span className="text-paper-dim">Proof verifier: </span>
            {c.state.proofVerifier ? (
              <a className="hex underline decoration-line-strong underline-offset-4" href={explorer(c.network, "address", c.state.proofVerifier)} target="_blank" rel="noreferrer">
                {c.state.proofVerifier}
              </a>
            ) : (
              "unknown"
            )}
          </div>
          {vkey && (
            <div>
              <span className="text-paper-dim">Program vkey: </span>
              <span className="hex break-all">{vkey}</span>
            </div>
          )}
          <Note tone="info">
            A proof takes about 35 minutes to make today, so the proof path suits operations that can wait. Proofs add trust in SP1 and its Groth16 setup.
            The signature path (Pay or call) always works, whatever this switch says.{" "}
            <Link className="underline" href="/docs/latch-zk-account">
              How to make a proof
            </Link>
          </Note>
        </div>
      </Panel>
      <Panel title="Switch">
        <div className="space-y-3 text-sm">
          <p className="text-paper-dim">The owner turns proofs on or off with a signed self-call. The guardian can only turn them off, for example after an SP1 flaw is reported.</p>
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={!c.canSign || ex.busy}
              onClick={() => ex.run(self(selfCall.setProofsEnabled(!on)), on ? "Turn ZK proofs off" : "Turn ZK proofs on")}
            >
              {on ? "Sign: turn proofs off" : "Sign: turn proofs on"}
            </Button>
            {on && c.state.guardian !== zeroAddress && (
              <Button
                variant="line"
                disabled={!isGuardian}
                onClick={async () => {
                  try {
                    await relay(c.network, { to: c.address, data: selfCall.disableProofs() });
                    setMsg({ tone: "ok", text: "Proofs are off. Only the owner's key can turn them back on." });
                    await c.reload();
                  } catch (e) {
                    setMsg({ tone: "error", text: (e as Error).message.split("\n")[0] });
                  }
                }}
              >
                Turn off (guardian wallet)
              </Button>
            )}
          </div>
          {on && c.state.guardian !== zeroAddress && !isGuardian && (
            <p className="text-paper-dim">Connect the guardian wallet ({c.state.guardian.slice(0, 8)}…) to use its switch.</p>
          )}
          <div aria-live="polite">{msg && <Note tone={msg.tone}>{msg.text}</Note>}</div>
        </div>
        {ex.ui}
      </Panel>
      {on && <PayWithProof {...c} />}
    </div>
  );
}

type ZkJob = {
  id: string;
  calls: { target: Address; value: string; data: Hex }[];
  deadline: number;
  nonce: string;
  digest: Hex;
  status: "queued" | "proving" | "ready" | "failed";
  proof: Hex | null;
  proveSeconds: number | null;
  error: string | null;
  createdAt: string;
};

const jobKey = (network: NetworkName, address: Address) => `latch.zkjob.${network}.${address.toLowerCase()}`;

/** Sign an operation here, let the Latch prover (GitHub Actions) make the proof, then send it with any wallet. */
function PayWithProof(c: Ctx) {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [rows, setRows] = useState<Row[]>([emptyRow("eth")]);
  const [hours, setHours] = useState("24");
  const [signing, setSigning] = useState<{ calls: Call[]; deadline: bigint; digest: Hex; nonce: bigint } | null>(null);
  const [job, setJob] = useState<ZkJob | null>(null);
  const [err, setErr] = useState("");
  const [sent, setSent] = useState<Hex | null>(null);
  const [sending, setSending] = useState(false);
  const key = jobKey(c.network, c.address);

  useEffect(() => {
    fetch("/api/zk-proofs")
      .then((r) => r.json())
      .then((j: { enabled?: boolean }) => setEnabled(!!j.enabled))
      .catch(() => setEnabled(false));
    const saved = typeof window !== "undefined" ? window.localStorage.getItem(key) : null;
    if (saved) void poll(saved);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  async function poll(id: string) {
    const r = await fetch(`/api/zk-proofs/${id}`).catch(() => null);
    if (!r || !r.ok) return;
    const j = (await r.json()) as ZkJob;
    // A proof for a nonce the account has already used is of no further use.
    if (j.status !== "failed" && BigInt(j.nonce) < c.state.nonce) {
      window.localStorage.removeItem(key);
      return setJob(null);
    }
    setJob(j);
  }

  useEffect(() => {
    if (!job || (job.status !== "queued" && job.status !== "proving")) return;
    const t = setInterval(() => void poll(job.id), 30_000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job?.id, job?.status]);

  async function prepare() {
    setErr("");
    try {
      const calls = await Promise.all(rows.map((r) => rowToCall(c.network, r)));
      const nonce = (await publicClient(c.network).readContract({ address: c.address, abi: accountAbi, functionName: "nonce" })) as bigint;
      const deadline = BigInt(Math.floor(Date.now() / 1000) + Number(hours) * 3600);
      const digest = accountDigest({ chainId: CHAINS[c.network].id, account: c.address, nonce, deadline, calls });
      setSigning({ calls, deadline, digest, nonce });
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  async function submit(sig: Hex) {
    const s = signing!;
    setSigning(null);
    setErr("");
    const res = await fetch("/api/zk-proofs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        network: c.network,
        account: c.address,
        calls: s.calls.map((x) => ({ target: x.target, value: x.value.toString(), data: x.data })),
        deadline: Number(s.deadline),
        signature: sig,
      }),
    }).catch((e) => ({ ok: false, json: async () => ({ error: (e as Error).message }) }) as Response);
    const j = (await res.json()) as ZkJob & { error?: string };
    if (!res.ok) return setErr(j.error ?? "The server refused the request.");
    window.localStorage.setItem(key, j.id);
    setJob(j);
  }

  async function send() {
    if (!job?.proof) return;
    setSending(true);
    setErr("");
    try {
      const calls = job.calls.map((x) => ({ target: x.target, value: BigInt(x.value), data: x.data }));
      const { hash } = await relay(c.network, { to: c.address, data: encodeZkExecuteWithProof(calls, BigInt(job.deadline), job.proof) });
      setSent(hash);
      window.localStorage.removeItem(key);
      await c.reload();
    } catch (e) {
      setErr((e as Error).message.split("\n")[0]);
    } finally {
      setSending(false);
    }
  }

  const minutes = job ? Math.round((Date.now() - Date.parse(job.createdAt)) / 60_000) : 0;
  return (
    <Panel title="Pay with a proof" note="beta" className="lg:col-span-2">
      <div className="space-y-4 text-sm">
        <p className="text-paper-dim">
          Build the calls and sign them with this account&apos;s key, as for Pay or call. Nothing is sent yet: the Latch prover makes the proof on GitHub Actions
          (about 40 minutes, one proof at a time), and when it is ready any wallet can send it with <code>executeWithProof</code>.
        </p>
        <Note tone="warn">
          The prover runs in public CI, so your signed operation is public while it is proved. Anyone who sees it can only run exactly that operation,
          never anything else. Do not sign another operation for this account until this one has run: the nonce would move and the proof would expire.
        </Note>
        {enabled === false && <Note tone="info">Proving from the console is not switched on on this server yet. You can still make a proof with the workflow in the repository.</Note>}

        {!job && (
          <>
            <CallRows rows={rows} setRows={setRows} />
            <Field label="Valid for" hint="The proof must be sent before this. Leave room for proving and a queue.">
              <Select value={hours} onChange={(e) => setHours(e.target.value)} aria-label="Valid for">
                <option value="6">6 hours</option>
                <option value="24">24 hours</option>
                <option value="72">3 days</option>
                <option value="168">7 days</option>
              </Select>
            </Field>
            <Button disabled={!c.canSign || !enabled || !!signing} onClick={prepare}>
              Sign and request a proof
            </Button>
          </>
        )}

        {job && (
          <div className="space-y-2 border-t border-line pt-4">
            <div>
              <span className="text-paper-dim">Request </span>
              <span className="hex">{job.id}</span> · nonce {job.nonce} · {job.calls.length} call{job.calls.length === 1 ? "" : "s"} · valid until {when(job.deadline)}
            </div>
            <div>
              <span className="text-paper-dim">Digest words: </span>
              {fingerprint(job.digest)}
            </div>
            {job.status === "queued" && <Note tone="info">Waiting for the prover ({minutes} min). This page checks every 30 seconds.</Note>}
            {job.status === "proving" && <Note tone="info">Proving ({minutes} min so far, usually about 40). This page checks every 30 seconds.</Note>}
            {job.status === "failed" && <Note tone="error">The proof failed: {job.error ?? "unknown error"}. Nothing was sent; you can request again.</Note>}
            {job.status === "ready" && !sent && (
              <>
                <Note tone="ok">
                  Proof ready ({job.proof ? (job.proof.length - 2) / 2 : 0} bytes{job.proveSeconds ? `, ${Math.round(job.proveSeconds / 60)} min` : ""}), checked against
                  this account&apos;s proof verifier on-chain.
                </Note>
                <Button onClick={send} disabled={sending}>
                  {sending ? "Sending…" : "Send with proof (your wallet pays gas)"}
                </Button>
              </>
            )}
            {sent && (
              <Note tone="ok">
                Sent with the proof.{" "}
                <a className="underline" href={explorer(c.network, "tx", sent)} target="_blank" rel="noreferrer">
                  View the transaction
                </a>
              </Note>
            )}
            {(job.status === "failed" || sent) && (
              <Button
                variant="ghost"
                onClick={() => {
                  window.localStorage.removeItem(key);
                  setJob(null);
                  setSent(null);
                }}
              >
                New request
              </Button>
            )}
          </div>
        )}
        {err && <Note tone="error">{err}</Note>}
      </div>
      {signing && c.keys[0] && (
        <UnlockSign
          req={{ key: c.keys[0], digest: signing.digest, summary: `Proof request: ${signing.calls.length} call${signing.calls.length === 1 ? "" : "s"} from ${c.address.slice(0, 8)}…, nonce ${signing.nonce}` }}
          onSigned={(sig) => void submit(sig)}
          onCancel={() => setSigning(null)}
        />
      )}
    </Panel>
  );
}

function Erc1271(c: Ctx) {
  const [hash, setHash] = useState("");
  const [sig, setSig] = useState<Hex | null>(null);
  const [result, setResult] = useState<string>("");
  const [step, setStep] = useState(0);
  const [sigs, setSigs] = useState<Hex[]>([]);
  const valid = /^0x[0-9a-fA-F]{64}$/.test(hash);
  const digest = valid ? erc1271Digest({ chainId: CHAINS[c.network].id, account: c.address, hash: hash as Hex }) : null;
  const signing = step > 0 && digest;

  return (
    <Panel title="Sign for apps (ERC-1271)" note="Off-chain signatures that contracts verify with isValidSignature">
      <Field label="Hash the app asks you to sign (bytes32)">
        <Input value={hash} onChange={(e) => setHash(e.target.value.trim())} className="font-mono text-sm" placeholder="0x…64 hex" />
      </Field>
      <Button className="mt-3" disabled={!valid || !c.canSign} onClick={() => (setSig(null), setSigs([]), setResult(""), setStep(1))}>
        Sign
      </Button>
      {signing && (
        <UnlockSign
          key={step}
          req={{ key: c.keys[step - 1] as never, digest: digest!, summary: `ERC-1271 signature for ${hash.slice(0, 12)}…` }}
          onCancel={() => setStep(0)}
          onSigned={async (s) => {
            const all = [...sigs, s];
            if (all.length < c.keys.length) {
              setSigs(all);
              setStep(step + 1);
              return;
            }
            setStep(0);
            const final = c.kind === "hybrid" ? encodeAbiParameters([{ type: "bytes" }, { type: "bytes" }], [all[0], all[1]]) : all[0];
            setSig(final);
            const r = (await publicClient(c.network)
              .readContract({ address: c.address, abi: accountAbi, functionName: "isValidSignature", args: [hash as Hex, final] })
              .catch(() => "0x")) as Hex;
            setResult(r === "0x1626ba7e" ? "The account returns 0x1626ba7e: valid." : `The account returned ${r}: not valid.`);
          }}
        />
      )}
      {sig && (
        <div className="mt-4 space-y-2 text-sm">
          <Note tone={result.includes("valid.") && !result.includes("not") ? "ok" : "error"}>{result}</Note>
          <div className="flex items-center justify-between">
            <span className="text-paper-dim">Signature ({(sig.length - 2) / 2} bytes)</span>
            <Copy text={sig} />
          </div>
          <div className="hex max-h-24 overflow-y-auto border border-line p-2 text-xs">{sig}</div>
        </div>
      )}
      <p className="mt-3 text-xs text-paper-dim">ML-DSA signs keccak256(tag, chain id, this account, hash), so the signature cannot be replayed on another account or chain.</p>
    </Panel>
  );
}

function MoveOut(c: Ctx) {
  const [to, setTo] = useState("");
  const [tokens, setTokens] = useState("");
  const [owned, setOwned] = useState("");
  const [err, setErr] = useState("");
  const ex = useExecute(c);
  const list = (s: string) =>
    s
      .split(/[\s,]+/)
      .map((x) => x.trim())
      .filter(Boolean);

  return (
    <Panel title="Move everything out" note="One batch: ETH, tokens and Ownable contracts to a destination">
      <div className="space-y-3">
        <Field label="Destination" hint="Prefer another Latch account or controller. Sending to an ordinary wallet puts these assets back behind ECDSA.">
          <Input value={to} onChange={(e) => setTo(e.target.value)} className="font-mono text-sm" aria-invalid={!!to && !isAddress(to)} />
        </Field>
        <Field label="Token addresses (ERC-20), whole balance of each">
          <Input value={tokens} onChange={(e) => setTokens(e.target.value)} className="font-mono text-sm" placeholder="0x…, 0x…" />
        </Field>
        <Field label="Contracts this account owns (Ownable), ownership moves too">
          <Input value={owned} onChange={(e) => setOwned(e.target.value)} className="font-mono text-sm" placeholder="0x…, 0x…" />
        </Field>
        <Button
          disabled={!c.canSign || ex.busy || !isAddress(to)}
          onClick={async () => {
            setErr("");
            try {
              const pc = publicClient(c.network);
              const dest = to as Address;
              const kind = await readKind(c.network, dest);
              const code = await pc.getCode({ address: dest });
              if (!kind && (!code || code === "0x") && !confirm("The destination is an ordinary wallet (ECDSA). Continue anyway?")) return;
              const calls: Call[] = [];
              for (const t of list(tokens)) {
                if (!isAddress(t)) throw new Error(`${t} is not an address`);
                const bal = (await pc.readContract({ address: t, abi: erc20Abi, functionName: "balanceOf", args: [c.address] })) as bigint;
                if (bal > BigInt(0)) calls.push({ target: t, value: BigInt(0), data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [dest, bal] }) });
              }
              for (const o of list(owned)) {
                if (!isAddress(o)) throw new Error(`${o} is not an address`);
                calls.push({
                  target: o,
                  value: BigInt(0),
                  data: encodeFunctionData({
                    abi: [{ type: "function", name: "transferOwnership", stateMutability: "nonpayable", inputs: [{ type: "address" }], outputs: [] }],
                    functionName: "transferOwnership",
                    args: [dest],
                  }),
                });
              }
              const balance = await pc.getBalance({ address: c.address });
              const ethOut = c.state.dailyLimit > BigInt(0) && balance > c.state.remainingToday ? c.state.remainingToday : balance;
              if (ethOut > BigInt(0)) calls.push({ target: dest, value: ethOut, data: "0x" });
              if (!calls.length) throw new Error("Nothing to move.");
              if (ethOut < balance) setErr(`The daily limit caps this batch at ${eth(ethOut)} ETH; run it again tomorrow for the rest.`);
              await ex.run(calls, `Move ${eth(ethOut)} ETH, ${list(tokens).length} token(s) and ${list(owned).length} ownership(s) to ${dest.slice(0, 10)}…`);
            } catch (e) {
              setErr((e as Error).message);
            }
          }}
        >
          Build and sign the batch
        </Button>
        {err && <Note tone="warn">{err}</Note>}
      </div>
      {ex.ui}
    </Panel>
  );
}

function Activity({ network, address, kind }: { network: NetworkName; address: Address; kind: AccountKind }) {
  const [rows, setRows] = useState<ActivityRow[] | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    readActivity(network, address, kind)
      .then(setRows)
      .catch((e: Error) => setErr(e.message.split("\n")[0]));
  }, [network, address, kind]);
  const flat = useMemo(
    () => (rows ?? []).map((r) => ({ block: r.block, tx: r.tx, event: r.event, ...Object.fromEntries(Object.entries(r.args).map(([k, v]) => [k, typeof v === "bigint" ? v.toString() : v])) })),
    [rows],
  );
  return (
    <Panel
      title="Activity"
      note={
        rows?.length ? (
          <span className="flex gap-3">
            <button className="underline-offset-4 hover:underline" onClick={() => download(`${address}-activity.csv`, toCsv(flat), "text/csv")}>
              CSV
            </button>
            <button
              className="underline-offset-4 hover:underline"
              onClick={() => download(`${address}-activity.json`, JSON.stringify(flat, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2), "application/json")}
            >
              JSON
            </button>
          </span>
        ) : undefined
      }
    >
      {err && <Note tone="error">{err}</Note>}
      {!rows && !err && <p className="text-paper-dim">Reading events…</p>}
      {rows && rows.length === 0 && <p className="text-paper-dim">No events found in the recent blocks.</p>}
      {rows && rows.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead>
              <tr className="text-left text-paper-dim">
                <th className="py-2 font-normal">Block</th>
                <th className="py-2 font-normal">Event</th>
                <th className="py-2 font-normal">Details</th>
                <th className="py-2 font-normal">Tx</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.tx + r.event + String(r.block)} className="border-t border-line align-top">
                  <td className="py-2 font-mono">{r.block.toString()}</td>
                  <td className="py-2">{r.event}</td>
                  <td className="py-2 text-paper-dim">
                    {Object.entries(r.args)
                      .map(([k, v]) => `${k}: ${typeof v === "bigint" ? (k.toLowerCase().includes("amount") || k === "value" ? `${eth(v)} ETH` : v.toString()) : String(v).slice(0, 18)}`)
                      .join(", ")}
                  </td>
                  <td className="py-2">
                    <a className="hex underline" href={explorer(network, "tx", r.tx)} target="_blank" rel="noreferrer">
                      {r.tx.slice(0, 10)}…
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
