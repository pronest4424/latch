"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { decodeFunctionData, encodeFunctionData, formatEther, isAddress, isHex, keccak256, parseAbi, parseEther, stringToBytes, type Address, type Hex } from "viem";
import { ACTION, controllerDigest, fingerprint } from "@/lib/latch/digest";
import { CHAINS, explorer, type NetworkName } from "@/lib/latch/chains";
import { adminCall, controllerAbi, encodeControllerCancel, encodeControllerExecute, selfCall } from "@/lib/latch/abi";
import { formatDelay } from "@/lib/inspect/inspect";
import { actions, useStore } from "@/lib/client/store";
import { publicClient, relay, useWallet } from "@/lib/client/wallet";
import { download, readActivity, readController, readControllerV2, readKind, readQueue, toCsv, type ControllerState, type ControllerV2State, type QueuedOp } from "@/lib/client/latch-read";
import { Button, Copy, Field, Input, Mark, Note, Panel, Select, Stat, cx } from "@/components/ui";
import { BreakGlassPanel, ColdKeyPanel } from "./break-glass";
import { CallRows, emptyRow, rowToCall, type Row } from "./call-builder";
import { queueChange } from "./controller-queue";
import { usePQAction } from "./use-pq-action";

const KNOWN = parseAbi([
  "function transferOwnership(address newOwner)",
  "function acceptOwnership()",
  "function grantRole(bytes32 role, address account)",
  "function revokeRole(bytes32 role, address account)",
  "function renounceRole(bytes32 role, address account)",
  "function upgradeAndCall(address proxy, address implementation, bytes data)",
  "function upgradeToAndCall(address implementation, bytes data)",
  "function setDelay(uint64 newDelay)",
  "function rotateKey(bytes newPk)",
  "function pause()",
  "function unpause()",
  "function setColdKey(bytes newColdPk)",
]);

export function describeCall(target: Address, data: Hex, value: bigint, self: Address) {
  if (data === "0x") return `Send ${formatEther(value)} ETH to ${target.slice(0, 10)}…`;
  try {
    const d = decodeFunctionData({ abi: KNOWN, data });
    const on = target.toLowerCase() === self.toLowerCase() ? "this controller" : `${target.slice(0, 10)}…`;
    const args = (d.args ?? []).map((a) => (typeof a === "string" && a.length > 42 ? `${a.slice(0, 10)}…` : String(a)));
    if (d.functionName === "setDelay") return `Change this controller's delay to ${formatDelay(Number(d.args![0]))}`;
    if (d.functionName === "setColdKey") {
      const pk = d.args![0] as Hex;
      return pk === "0x" ? "Turn off this controller's break-glass pause (clear the cold key)" : `Set this controller's break-glass cold key to ${fingerprint(keccak256(pk)).split(" ").slice(0, 4).join(" ")}…`;
    }
    if (d.functionName === "rotateKey") return `Rotate this controller's key to ${fingerprint(keccak256(d.args![0] as Hex)).split(" ").slice(0, 4).join(" ")}…`;
    return `${d.functionName}(${args.join(", ")}) on ${on}`;
  } catch {
    return `Call ${data.slice(0, 10)} on ${target.slice(0, 10)}…${value ? ` with ${formatEther(value)} ETH` : ""}`;
  }
}

const KINDS = [
  ["transfer", "Transfer ownership of a contract"],
  ["accept", "Accept ownership (two-step Ownable)"],
  ["grant", "Grant a role"],
  ["revoke", "Revoke a role"],
  ["upgrade", "Upgrade a proxy through its ProxyAdmin"],
  ["eth", "Send ETH from the controller"],
  ["custom", "Any call"],
  ["delay", "Change this controller's delay"],
  ["rotate", "Rotate this controller's key"],
] as const;
type Kind = (typeof KINDS)[number][0];

const roleHex = (s: string): Hex => (s.trim() === "" || s.trim() === "DEFAULT_ADMIN_ROLE" ? `0x${"00".repeat(32)}` : isHex(s.trim()) && s.trim().length === 66 ? (s.trim() as Hex) : keccak256(stringToBytes(s.trim())));

export function ControllerDetail({ address, network: n0 }: { address: Address; network?: NetworkName }) {
  const storeNet = useStore((s) => s.network);
  const network = n0 ?? storeNet;
  const keys = useStore((s) => s.keys);
  const tracked = useStore((s) => s.tracked);
  const [state, setState] = useState<ControllerState | null>(null);
  const [v2, setV2] = useState<ControllerV2State | null>(null);
  const [ops, setOps] = useState<QueuedOp[] | null>(null);
  const [err, setErr] = useState("");
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));

  const reload = useCallback(async () => {
    try {
      if ((await readKind(network, address)) !== "controller") return setErr(`No Latch controller at this address on ${network}.`);
      const [s, b] = await Promise.all([readController(network, address), readControllerV2(network, address)]);
      setState(s);
      setV2(b);
      setOps(await readQueue(network, address, s.grace));
    } catch (e) {
      setErr((e as Error).message.split("\n")[0]);
    }
  }, [network, address]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async chain read, state set after awaits
    void reload();
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(t);
  }, [reload]);

  const key = state ? keys.find((k) => k.keyId.toLowerCase() === state.keyHash.toLowerCase()) : undefined;
  const pq = usePQAction();

  if (err) return <Note tone="error">{err}</Note>;
  if (!state) return <p className="text-paper-dim">Reading the controller from {network}…</p>;

  async function cancel(op: QueuedOp) {
    const nonce = (await publicClient(network).readContract({ address, abi: controllerAbi, functionName: "nonce" })) as bigint;
    const digest = controllerDigest({ chainId: CHAINS[network].id, controller: address, nonce, action: ACTION.CANCEL, opId: op.opId });
    pq.start({ network, summary: `Cancel: ${describeCall(op.target, op.data, op.value, address)}`, digest, keys: key ? [key] : [], buildTx: ([sig]) => ({ to: address, data: encodeControllerCancel(op.opId, sig) }), onDone: () => void reload() });
  }

  const tracking = tracked.some((t) => t.address.toLowerCase() === address.toLowerCase() && t.network === network);
  const live = (ops ?? []).map((o) => ({ ...o, status: o.status === "waiting" && now >= o.eta ? ("ready" as const) : o.status }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Mark tone="pq">ML-DSA-44 controller</Mark>
        {v2 && <Mark tone="ok">v2, break-glass pause</Mark>}
        <Mark tone="muted">{network}</Mark>
        <a className="hex text-sm underline decoration-line-strong underline-offset-4" href={explorer(network, "address", address)} target="_blank" rel="noreferrer">
          {address}
        </a>
        <Copy text={address} />
        <Link className="text-sm text-paper-dim underline-offset-4 hover:underline" href={`/status/controller/${address}?network=${network}`}>
          Public status page
        </Link>
        {!tracking && (
          <Button size="sm" variant="line" onClick={() => actions.track({ address, kind: "controller", network, keyId: key?.keyId })}>
            Track
          </Button>
        )}
      </div>
      <div className="grid gap-6 border-y border-line py-6 sm:grid-cols-3">
        <Stat value={formatDelay(state.delay)} label="Public delay before a change can run" />
        <Stat value={live.filter((o) => o.status === "waiting" || o.status === "ready").length} label="Changes waiting or ready" tone={live.some((o) => o.status === "waiting") ? "amber" : undefined} />
        <Stat value={state.nonce.toString()} label="Signed queues and cancels (nonce)" />
      </div>
      <p className="text-sm">
        <span className="text-paper-dim">Key words: </span>
        {fingerprint(state.keyHash)} {key ? <Mark tone="ok">in this browser</Mark> : <Mark tone="ecdsa">not in this browser</Mark>}
      </p>
      {v2 && (
        <p className="text-sm">
          <span className="text-paper-dim">Break-glass cold key: </span>
          {v2.coldKeyOn ? (
            <>
              {fingerprint(v2.coldKeyHash)} <span className="hex text-paper-dim">({v2.coldKeyHash.slice(0, 10)}…)</span>
            </>
          ) : (
            "off"
          )}
          <span className="text-paper-dim"> · break-glass nonce </span>
          <span className="tabular-nums">{v2.breakGlassNonce.toString()}</span>
        </p>
      )}

      <Queue address={address} network={network} ops={live} now={now} onCancel={cancel} canSign={!!key} reload={reload} />
      {pq.ui}
      <div className="grid gap-6 lg:grid-cols-2">
        <NewChange address={address} network={network} state={state} keyId={key?.keyId} reload={reload} />
        <Adopt address={address} network={network} />
      </div>
      {v2 && (
        <div className="grid gap-6 lg:grid-cols-2">
          <ColdKeyPanel address={address} network={network} state={state} v2={v2} mainKey={key} reload={reload} />
          <BreakGlassPanel address={address} network={network} v2={v2} reload={reload} />
        </div>
      )}
      <ControllerActivity address={address} network={network} />
    </div>
  );
}

function Queue({ address, network, ops, now, onCancel, canSign, reload }: { address: Address; network: NetworkName; ops: QueuedOp[]; now: number; onCancel: (o: QueuedOp) => void; canSign: boolean; reload: () => Promise<void> }) {
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const wallet = useWallet();
  const left = (eta: number) => {
    const s = Math.max(0, eta - now);
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    return d ? `${d}d ${h}h ${m}m` : h ? `${h}h ${m}m ${s % 60}s` : `${m}m ${s % 60}s`;
  };
  return (
    <Panel title="Queue" note="Every change, with its calldata, as published on-chain">
      {ops.length === 0 ? (
        <p className="text-paper-dim">Nothing queued yet.</p>
      ) : (
        <ul className="divide-y divide-line">
          {ops.map((o) => (
            <li key={o.opId} className="grid gap-2 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
              <div>
                <div className="font-medium">{describeCall(o.target, o.data, o.value, address)}</div>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-paper-dim">
                  <Mark tone={o.status === "ready" ? "ok" : o.status === "waiting" ? "ecdsa" : "muted"}>{o.status}</Mark>
                  {o.status === "waiting" && <span>runs in {left(o.eta)}</span>}
                  {o.status === "ready" && <span>since {new Date(o.eta * 1000).toLocaleString()}</span>}
                  <span className="hex">op {o.opId.slice(0, 10)}…</span>
                  <a className="underline" href={explorer(network, "tx", o.queuedTx)} target="_blank" rel="noreferrer">
                    queued tx
                  </a>
                </div>
              </div>
              <div className="flex gap-2">
                {o.status === "ready" && (
                  <Button
                    size="sm"
                    disabled={!wallet.account}
                    onClick={async () => {
                      try {
                        await relay(network, { to: address, data: encodeControllerExecute(o.target, o.value, o.data, o.salt), value: o.value });
                        setMsg({ tone: "ok", text: "Executed." });
                        await reload();
                      } catch (e) {
                        setMsg({ tone: "error", text: (e as Error).message.split("\n")[0] });
                      }
                    }}
                  >
                    Execute
                  </Button>
                )}
                {(o.status === "waiting" || o.status === "ready") && (
                  <Button size="sm" variant="ghost" disabled={!canSign} onClick={() => onCancel(o)}>
                    Cancel
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <div aria-live="polite" className="mt-2">
        {msg && <Note tone={msg.tone}>{msg.text}</Note>}
      </div>
    </Panel>
  );
}

function NewChange({ address, network, state, keyId, reload }: { address: Address; network: NetworkName; state: ControllerState; keyId?: string; reload: () => Promise<void> }) {
  const keys = useStore((s) => s.keys);
  const key = keys.find((k) => k.keyId === keyId);
  const [kind, setKind] = useState<Kind>("transfer");
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const [c, setC] = useState("");
  const [d, setD] = useState("0x");
  const [rows, setRows] = useState<Row[]>([emptyRow("fn")]);
  const [err, setErr] = useState("");
  const pq = usePQAction();

  async function build(): Promise<{ target: Address; value: bigint; data: Hex }> {
    const need = (v: string, what: string) => {
      if (!isAddress(v.trim())) throw new Error(`${what} is not an address`);
      return v.trim() as Address;
    };
    switch (kind) {
      case "transfer":
        return { target: need(a, "Contract"), value: BigInt(0), data: adminCall.transferOwnership(need(b, "New owner")) };
      case "accept":
        return { target: need(a, "Contract"), value: BigInt(0), data: adminCall.acceptOwnership() };
      case "grant":
      case "revoke":
        return {
          target: need(a, "Contract"),
          value: BigInt(0),
          data: encodeFunctionData({ abi: KNOWN, functionName: kind === "grant" ? "grantRole" : "revokeRole", args: [roleHex(c), need(b, "Account")] }),
        };
      case "upgrade":
        return { target: need(a, "ProxyAdmin"), value: BigInt(0), data: adminCall.upgradeAndCall(need(b, "Proxy"), need(c, "New implementation"), (isHex(d) ? d : "0x") as Hex) };
      case "eth":
        return { target: need(a, "Recipient"), value: parseEther(b || "0"), data: "0x" };
      case "custom": {
        const call = await rowToCall(network, rows[0]);
        return { target: call.target, value: call.value, data: call.data };
      }
      case "delay": {
        const secs = Math.round(Number(a) * 3600);
        if (!(secs >= 3600 && secs <= 30 * 86400)) throw new Error("Delay must be between 1 hour and 30 days");
        return { target: address, value: BigInt(0), data: selfCall.setDelay(BigInt(secs)) };
      }
      case "rotate": {
        const k = keys.find((x) => x.keyId === a);
        if (!k) throw new Error("Choose the new key");
        return { target: address, value: BigInt(0), data: selfCall.rotateControllerKey(k.publicKey) };
      }
    }
  }

  return (
    <Panel title="Queue a change" note={`waits ${formatDelay(state.delay)} once queued`}>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          setErr("");
          try {
            const op = await build();
            await queueChange(pq.start, { network, controller: address, key, op, summary: `Queue: ${describeCall(op.target, op.data, op.value, address)}`, onDone: () => void reload() });
          } catch (e2) {
            setErr((e2 as Error).message);
          }
        }}
      >
        <Field label="What to change">
          <Select value={kind} onChange={(e) => (setKind(e.target.value as Kind), setA(""), setB(""), setC(""))}>
            {KINDS.map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        {(kind === "transfer" || kind === "accept" || kind === "grant" || kind === "revoke") && (
          <Field label="Contract">
            <Input value={a} onChange={(e) => setA(e.target.value)} className="font-mono text-sm" placeholder="0x…" />
          </Field>
        )}
        {kind === "transfer" && (
          <Field label="New owner" hint="Prefer another Latch controller or account. An ordinary wallet puts the contract back behind ECDSA.">
            <Input value={b} onChange={(e) => setB(e.target.value)} className="font-mono text-sm" />
          </Field>
        )}
        {(kind === "grant" || kind === "revoke") && (
          <>
            <Field label="Role" hint="DEFAULT_ADMIN_ROLE, a role name like MINTER_ROLE (hashed), or a 32-byte hex">
              <Input value={c} onChange={(e) => setC(e.target.value)} placeholder="DEFAULT_ADMIN_ROLE" />
            </Field>
            <Field label="Account">
              <Input value={b} onChange={(e) => setB(e.target.value)} className="font-mono text-sm" />
            </Field>
          </>
        )}
        {kind === "upgrade" && (
          <>
            <Field label="ProxyAdmin (owned by this controller)">
              <Input value={a} onChange={(e) => setA(e.target.value)} className="font-mono text-sm" />
            </Field>
            <Field label="Proxy">
              <Input value={b} onChange={(e) => setB(e.target.value)} className="font-mono text-sm" />
            </Field>
            <Field label="New implementation">
              <Input value={c} onChange={(e) => setC(e.target.value)} className="font-mono text-sm" />
            </Field>
            <Field label="Call after upgrade (optional calldata)">
              <Input value={d} onChange={(e) => setD(e.target.value)} className="font-mono text-sm" />
            </Field>
          </>
        )}
        {kind === "eth" && (
          <>
            <Field label="Recipient">
              <Input value={a} onChange={(e) => setA(e.target.value)} className="font-mono text-sm" />
            </Field>
            <Field label={`Amount in ETH (controller holds ${formatEther(state.balance)} ETH)`}>
              <Input value={b} onChange={(e) => setB(e.target.value)} inputMode="decimal" />
            </Field>
          </>
        )}
        {kind === "custom" && <CallRows rows={rows.slice(0, 1)} setRows={(r) => setRows(r.slice(0, 1))} />}
        {kind === "delay" && (
          <Field label="New delay in hours" hint="1 to 720. The change itself waits the current delay.">
            <Input value={a} onChange={(e) => setA(e.target.value)} inputMode="decimal" />
          </Field>
        )}
        {kind === "rotate" && (
          <Field label="New ML-DSA-44 key" hint="Queued ops signed by the old key stay queued; cancel them if needed.">
            <Select value={a} onChange={(e) => setA(e.target.value)}>
              <option value="">Choose a key from this browser</option>
              {keys
                .filter((k) => k.scheme === "ml-dsa-44" && k.keyId !== keyId)
                .map((k) => (
                  <option key={k.keyId} value={k.keyId}>
                    {(k.label || "Unnamed") + " · " + k.keyId.slice(0, 10)}
                  </option>
                ))}
            </Select>
          </Field>
        )}
        <Button type="submit" disabled={!key || pq.busy}>
          Sign and queue
        </Button>
        {!key && <p className="text-sm text-paper-dim">This controller&rsquo;s key is not in this browser.</p>}
        {err && <Note tone="error">{err}</Note>}
      </form>
      {pq.ui}
    </Panel>
  );
}

function Adopt({ address, network }: { address: Address; network: NetworkName }) {
  const wallet = useWallet();
  const [target, setTarget] = useState("");
  const [info, setInfo] = useState<{ owner?: Address; isAC: boolean } | null>(null);
  const [msg, setMsg] = useState<{ tone: "ok" | "error" | "info"; text: string } | null>(null);
  const ownerAbi = parseAbi(["function owner() view returns (address)", "function supportsInterface(bytes4) view returns (bool)", "function hasRole(bytes32,address) view returns (bool)"]);

  async function look() {
    setMsg(null);
    if (!isAddress(target)) return setMsg({ tone: "error", text: "That is not an address." });
    const pc = publicClient(network);
    const owner = await pc.readContract({ address: target, abi: ownerAbi, functionName: "owner" }).catch(() => undefined);
    const isAC = await pc.readContract({ address: target, abi: ownerAbi, functionName: "supportsInterface", args: ["0x7965db0b"] }).catch(() => false);
    setInfo({ owner, isAC: !!isAC });
    if (owner?.toLowerCase() === address.toLowerCase()) setMsg({ tone: "ok", text: "This controller already owns it." });
  }

  const transferData = adminCall.transferOwnership(address);
  const grantData = adminCall.grantRole(`0x${"00".repeat(32)}`, address);
  const isOwner = info?.owner && wallet.account?.toLowerCase() === info.owner.toLowerCase();

  return (
    <Panel title="Adopt a contract" note="Hand its admin power to this controller">
      <div className="flex flex-col gap-2 sm:flex-row">
        <label className="sr-only" htmlFor="adopt">
          Contract to adopt
        </label>
        <Input id="adopt" value={target} onChange={(e) => setTarget(e.target.value)} className="font-mono text-sm" placeholder="Contract 0x…" />
        <Button variant="line" className="h-11 shrink-0" onClick={() => void look()}>
          Look up
        </Button>
      </div>
      {info && (
        <div className="mt-4 space-y-4 text-sm">
          {info.owner && (
            <div>
              <p>
                Ownable. Current owner <span className="hex">{info.owner}</span>. The owner sends <code className="font-mono">transferOwnership({address.slice(0, 8)}…)</code>:
              </p>
              <div className="mt-2 flex items-center gap-3">
                <span className="hex truncate text-xs text-paper-dim">{transferData}</span>
                <Copy text={transferData} />
              </div>
              {isOwner ? (
                <Button
                  className="mt-2"
                  size="sm"
                  onClick={async () => {
                    try {
                      await relay(network, { to: target as Address, data: transferData });
                      setMsg({ tone: "ok", text: "Ownership moved to the controller. If the contract uses two-step ownership, queue “Accept ownership” here next." });
                    } catch (e) {
                      setMsg({ tone: "error", text: (e as Error).message.split("\n")[0] });
                    }
                  }}
                >
                  Send from the connected owner wallet
                </Button>
              ) : (
                <p className="mt-2 text-xs text-paper-dim">Connect the owner wallet to send it from here, or paste the calldata into your Safe.</p>
              )}
            </div>
          )}
          {info.isAC && (
            <div>
              <p>AccessControl. An admin grants DEFAULT_ADMIN_ROLE to the controller, then every old admin renounces it:</p>
              <div className="mt-2 flex items-center gap-3">
                <span className="hex truncate text-xs text-paper-dim">{grantData}</span>
                <Copy text={grantData} />
              </div>
            </div>
          )}
          {!info.owner && !info.isAC && <Note>No owner() and no AccessControl found. Check the contract with the inspector.</Note>}
          <Link className="underline" href={`/console/inspect?address=${target}&network=${network}`}>
            Re-inspect afterwards to confirm no ECDSA key is left
          </Link>
        </div>
      )}
      <div className="mt-3" aria-live="polite">
        {msg && <Note tone={msg.tone}>{msg.text}</Note>}
      </div>
    </Panel>
  );
}

function ControllerActivity({ address, network }: { address: Address; network: NetworkName }) {
  const [rows, setRows] = useState<Record<string, unknown>[] | null>(null);
  useEffect(() => {
    readActivity(network, address, "controller")
      .then((r) => setRows(r.map((x) => ({ block: x.block.toString(), tx: x.tx, event: x.event, ...Object.fromEntries(Object.entries(x.args).map(([k, v]) => [k, typeof v === "bigint" ? v.toString() : v])) }))))
      .catch(() => setRows([]));
  }, [network, address]);
  const n = useMemo(() => rows?.length ?? 0, [rows]);
  return (
    <Panel
      title="Activity"
      note={
        n ? (
          <span className="flex gap-3">
            <button className="hover:underline" onClick={() => download(`${address}-controller.csv`, toCsv(rows!), "text/csv")}>
              CSV
            </button>
            <button className="hover:underline" onClick={() => download(`${address}-controller.json`, JSON.stringify(rows, null, 2), "application/json")}>
              JSON
            </button>
          </span>
        ) : undefined
      }
    >
      {!rows ? (
        <p className="text-paper-dim">Reading events…</p>
      ) : n === 0 ? (
        <p className="text-paper-dim">No events found.</p>
      ) : (
        <ul className={cx("divide-y divide-line text-sm")}>
          {rows.map((r) => (
            <li key={`${r.tx}${r.event}`} className="flex flex-wrap justify-between gap-2 py-2">
              <span>{String(r.event)}</span>
              <span className="font-mono text-paper-dim">block {String(r.block)}</span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
