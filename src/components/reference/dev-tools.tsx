"use client";
import { useMemo, useState } from "react";
import {
  decodeFunctionData,
  getAddress,
  isAddress,
  isHex,
  stringToBytes,
  type Abi,
  type Address,
  type Hex,
} from "viem";
import { Button, Copy, Field, Input, Mark, Note, Panel, Select, Textarea } from "@/components/ui";
import { CHAINS, explorer, type NetworkName } from "@/lib/latch/chains";
import { ACTION, CONTEXT, accountDigest, callsHash, controllerDigest, erc1271Digest, fingerprint, opId, type Call } from "@/lib/latch/digest";
import { accountAbi, controllerAbi, hybridAbi } from "@/lib/latch/abi";
import { useStore } from "@/lib/client/store";
import { publicClient } from "@/lib/client/wallet";
import { LAB_SCHEMES, schemeFromSigLength, type LabScheme } from "./lab-core";
import { commonAbi, selfCallAbi } from "./chain-abi";
import { pq } from "./pq-client";
import { Tabs } from "./tabs";

type Tool = "digest" | "decode" | "verify";

export function DevTools() {
  const [tool, setTool] = useState<Tool>("digest");
  return (
    <div>
      <Tabs<Tool>
        label="Tool"
        value={tool}
        onChange={setTool}
        items={[
          { value: "digest", label: "Digest calculator" },
          { value: "decode", label: "Calldata decoder" },
          { value: "verify", label: "Signature verifier" },
        ]}
      />
      <div className="mt-6">
        {tool === "digest" && <DigestCalculator />}
        {tool === "decode" && <CalldataDecoder />}
        {tool === "verify" && <SignatureVerifier />}
      </div>
    </div>
  );
}

// ---------- shared bits ----------

const bytesLen = (h: string) => (h.length - 2) / 2;
const isBytes32 = (v: string) => isHex(v) && v.length === 66;
const short = (a: string) => `${a.slice(0, 8)}…${a.slice(-6)}`;
const json = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x), 2);

function Result({ digest, extra, command }: { digest: Hex; extra?: [string, string][]; command?: string }) {
  return (
    <div className="space-y-3 border border-line-strong bg-prussian-ink/60 p-4" aria-live="polite">
      <div>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-sm text-paper-dim">Digest</span>
          <Copy text={digest} />
        </div>
        <p className="hex mt-1">{digest}</p>
      </div>
      <div>
        <span className="text-sm text-paper-dim">Fingerprint</span>
        <p className="mt-1 font-semibold">{fingerprint(digest)}</p>
      </div>
      {extra?.map(([k, v]) => (
        <div key={k}>
          <span className="text-sm text-paper-dim">{k}</span>
          <p className="hex mt-1">{v}</p>
        </div>
      ))}
      {command && (
        <div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-sm text-paper-dim">Same digest with latchkit</span>
            <Copy text={command} />
          </div>
          <pre className="hex mt-1 overflow-x-auto whitespace-pre-wrap text-paper-dim">{command}</pre>
        </div>
      )}
    </div>
  );
}

async function readNonce(network: NetworkName, address: Address) {
  const pc = publicClient(network);
  const [code, block] = await Promise.all([pc.getCode({ address }), pc.getBlock()]);
  if (!code || code === "0x") throw new Error(`No contract at ${short(address)} on ${network}.`);
  const nonce = await pc.readContract({ address, abi: accountAbi, functionName: "nonce" }).catch(() => {
    throw new Error(`${short(address)} has no nonce() function. Is it a Latch account or controller?`);
  });
  return { nonce, timestamp: block.timestamp };
}

// ---------- 1. Digest calculator ----------

function DigestCalculator() {
  const network = useStore((s) => s.network);
  const [kind, setKind] = useState<"account" | "controller" | "erc1271">("account");
  const [chainId, setChainId] = useState("");
  const [address, setAddress] = useState("");
  const [nonce, setNonce] = useState("0");
  const [deadline, setDeadline] = useState("");
  const [calls, setCalls] = useState('[\n  { "target": "0x00000000000000000000000000000000000beef0", "value": "0", "data": "0x" }\n]');
  const [action, setAction] = useState<"queue" | "cancel">("queue");
  const [byOp, setByOp] = useState(false);
  const [op, setOp] = useState("");
  const [target, setTarget] = useState("");
  const [value, setValue] = useState("0");
  const [data, setData] = useState("0x");
  const [salt, setSalt] = useState("0x" + "00".repeat(32));
  const [hash, setHash] = useState("");
  const [loading, setLoading] = useState(false);
  const [loadMsg, setLoadMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const cid = chainId || String(CHAINS[network].id);

  const out = useMemo(() => {
    try {
      if (!/^\d+$/.test(cid)) throw new Error("Chain id must be a number.");
      if (!isAddress(address)) throw new Error(kind === "controller" ? "Enter the controller address." : "Enter the account address.");
      const a = getAddress(address);
      if (kind === "erc1271") {
        if (!isBytes32(hash)) throw new Error("Hash must be 32 bytes (0x + 64 hex).");
        const d = erc1271Digest({ chainId: BigInt(cid), account: a, hash: hash as Hex });
        return { digest: d, extra: [] as [string, string][], command: `latchkit digest erc1271 --chain ${cid} --account ${a} --hash ${hash}` };
      }
      if (!/^\d+$/.test(nonce)) throw new Error("Nonce must be a whole number.");
      if (kind === "account") {
        if (!/^\d+$/.test(deadline)) throw new Error("Deadline must be unix seconds.");
        let parsed: unknown;
        try {
          parsed = JSON.parse(calls);
        } catch {
          throw new Error('Calls must be JSON: [{"target":"0x…","value":"0","data":"0x…"}]');
        }
        if (!Array.isArray(parsed) || parsed.length === 0) throw new Error("Calls must be a non-empty JSON array.");
        const cs: Call[] = parsed.map((c: { target?: string; value?: string | number; data?: string }, i) => {
          if (!c.target || !isAddress(c.target)) throw new Error(`Call ${i + 1}: target is not an address.`);
          if (!/^\d+$/.test(String(c.value ?? "0"))) throw new Error(`Call ${i + 1}: value must be wei as a whole number.`);
          const dt = c.data ?? "0x";
          if (!isHex(dt) || dt.length % 2) throw new Error(`Call ${i + 1}: data must be hex with whole bytes.`);
          return { target: getAddress(c.target), value: BigInt(c.value ?? 0), data: dt as Hex };
        });
        const d = accountDigest({ chainId: BigInt(cid), account: a, nonce: BigInt(nonce), deadline: BigInt(deadline), calls: cs });
        return {
          digest: d,
          extra: [["callsHash", callsHash(cs)]] as [string, string][],
          command: `latchkit digest account --chain ${cid} --account ${a} --nonce ${nonce} --deadline ${deadline} --calls calls.json`,
        };
      }
      let id: Hex;
      let cmd: string;
      if (byOp) {
        if (!isBytes32(op)) throw new Error("opId must be 32 bytes.");
        id = op as Hex;
        cmd = `--op ${op}`;
      } else {
        if (!isAddress(target)) throw new Error("Target must be an address.");
        if (!/^\d+$/.test(value)) throw new Error("Value must be wei as a whole number.");
        if (!isHex(data) || data.length % 2) throw new Error("Data must be hex with whole bytes.");
        if (!isBytes32(salt)) throw new Error("Salt must be 32 bytes.");
        id = opId({ target: getAddress(target), value: BigInt(value), data: data as Hex, salt: salt as Hex });
        cmd = `--target ${getAddress(target)} --value ${value} --data ${data} --salt ${salt}`;
      }
      const d = controllerDigest({ chainId: BigInt(cid), controller: a, nonce: BigInt(nonce), action: action === "cancel" ? ACTION.CANCEL : ACTION.QUEUE, opId: id });
      return { digest: d, extra: [["opId", id]] as [string, string][], command: `latchkit digest controller --chain ${cid} --controller ${a} --nonce ${nonce} --action ${action} ${cmd}` };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [kind, cid, address, nonce, deadline, calls, action, byOp, op, target, value, data, salt, hash]);

  async function load() {
    setLoadMsg(null);
    if (!isAddress(address)) return setLoadMsg({ tone: "error", text: "Enter an address first." });
    setLoading(true);
    try {
      const r = await readNonce(network, getAddress(address));
      setChainId(String(CHAINS[network].id));
      setNonce(r.nonce.toString());
      setDeadline(String(Number(r.timestamp) + 3600));
      setLoadMsg({ tone: "ok", text: `Read from ${network}: nonce ${r.nonce}, deadline set to chain time + 1 hour.` });
    } catch (e) {
      setLoadMsg({ tone: "error", text: (e as Error).message.split("\n")[0] });
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <Panel title="Inputs" note="Field order and tags follow docs/spec.md.">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Digest kind">
            <Select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
              <option value="account">Account execute</option>
              <option value="controller">Controller queue or cancel</option>
              <option value="erc1271">ERC-1271 message</option>
            </Select>
          </Field>
          <Field label="Chain id" hint={`Default: ${network} (${CHAINS[network].id})`}>
            <Input inputMode="numeric" placeholder={String(CHAINS[network].id)} value={chainId} onChange={(e) => setChainId(e.target.value)} />
          </Field>
          <Field label={kind === "controller" ? "Controller address" : "Account address"} className="sm:col-span-2">
            <div className="flex gap-2">
              <Input className="font-mono text-sm" placeholder="0x…" value={address} onChange={(e) => setAddress(e.target.value.trim())} />
              {kind !== "erc1271" && (
                <Button type="button" variant="line" onClick={load} disabled={loading} className="shrink-0">
                  {loading ? "Reading…" : "Load from chain"}
                </Button>
              )}
            </div>
          </Field>
          {loadMsg && (
            <div className="sm:col-span-2" aria-live="polite">
              <Note tone={loadMsg.tone}>{loadMsg.text}</Note>
            </div>
          )}
          {kind !== "erc1271" && (
            <Field label="Nonce">
              <Input inputMode="numeric" value={nonce} onChange={(e) => setNonce(e.target.value.trim())} />
            </Field>
          )}
          {kind === "account" && (
            <>
              <Field label="Deadline (unix seconds)">
                <Input inputMode="numeric" value={deadline} onChange={(e) => setDeadline(e.target.value.trim())} />
              </Field>
              <Field label="Calls (JSON, same as the CLI's calls.json)" className="sm:col-span-2">
                <Textarea rows={6} value={calls} onChange={(e) => setCalls(e.target.value)} />
              </Field>
            </>
          )}
          {kind === "controller" && (
            <>
              <Field label="Action">
                <Select value={action} onChange={(e) => setAction(e.target.value as "queue" | "cancel")}>
                  <option value="queue">Queue (1)</option>
                  <option value="cancel">Cancel (2)</option>
                </Select>
              </Field>
              <label className="flex items-center gap-2 self-end pb-3 text-sm sm:col-span-2">
                <input type="checkbox" checked={byOp} onChange={(e) => setByOp(e.target.checked)} />I already have the opId
              </label>
              {byOp ? (
                <Field label="opId" className="sm:col-span-2">
                  <Input className="font-mono text-sm" value={op} onChange={(e) => setOp(e.target.value.trim())} />
                </Field>
              ) : (
                <>
                  <Field label="Target" className="sm:col-span-2">
                    <Input className="font-mono text-sm" value={target} onChange={(e) => setTarget(e.target.value.trim())} />
                  </Field>
                  <Field label="Value (wei)">
                    <Input inputMode="numeric" value={value} onChange={(e) => setValue(e.target.value.trim())} />
                  </Field>
                  <Field label="Salt (bytes32)">
                    <Input className="font-mono text-sm" value={salt} onChange={(e) => setSalt(e.target.value.trim())} />
                  </Field>
                  <Field label="Data (hex)" className="sm:col-span-2">
                    <Textarea rows={3} value={data} onChange={(e) => setData(e.target.value.trim())} />
                  </Field>
                </>
              )}
            </>
          )}
          {kind === "erc1271" && (
            <Field label="Hash being signed (bytes32)" className="sm:col-span-2">
              <Input className="font-mono text-sm" value={hash} onChange={(e) => setHash(e.target.value.trim())} />
            </Field>
          )}
        </div>
      </Panel>
      <div>
        {"digest" in out && out.digest ? (
          <Result digest={out.digest} extra={out.extra} command={out.command} />
        ) : (
          <Note>{"error" in out ? out.error : ""}</Note>
        )}
      </div>
    </div>
  );
}

// ---------- 2. Calldata decoder ----------

const LATCH_ABI = [...accountAbi, ...hybridAbi, ...controllerAbi] as unknown as Abi;
const INNER_ABI = [...selfCallAbi, ...commonAbi, ...accountAbi, ...hybridAbi, ...controllerAbi] as unknown as Abi;

type Decoded = {
  kind: "account" | "hybrid" | "queue" | "cancel" | "controller-execute" | "other";
  fn: string;
  args: readonly unknown[];
  to?: Address;
  tx?: { hash: Hex; from: Address; block: bigint | null };
};

function tryDecode(abi: Abi, data: Hex) {
  try {
    return decodeFunctionData({ abi, data });
  } catch {
    return null;
  }
}

function describeInner(data: Hex, self: boolean) {
  if (data === "0x") return { label: "plain value transfer", args: null as string | null };
  const d = tryDecode(INNER_ABI, data);
  if (!d) return { label: `unknown function ${data.slice(0, 10)}`, args: null };
  return { label: `${self ? "self-call " : ""}${d.functionName}`, args: json(d.args ?? []) };
}

function CalldataDecoder() {
  const network = useStore((s) => s.network);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [dec, setDec] = useState<Decoded | null>(null);
  const [account, setAccount] = useState("");
  const [chainId, setChainId] = useState("");
  const [nonce, setNonce] = useState("");
  const [pk, setPk] = useState("");
  const [slhPk, setSlhPk] = useState("");
  const [check, setCheck] = useState<{ label: string; valid: boolean }[] | null>(null);
  const cid = chainId || String(CHAINS[network].id);

  async function decode() {
    setErr("");
    setDec(null);
    setCheck(null);
    const v = input.trim();
    if (!isHex(v)) return setErr("Paste 0x-prefixed calldata or a transaction hash.");
    setBusy(true);
    try {
      let data = v as Hex;
      let to: Address | undefined;
      let tx: Decoded["tx"];
      if (v.length === 66) {
        const t = await publicClient(network)
          .getTransaction({ hash: v as Hex })
          .catch(() => {
            throw new Error(`No transaction ${short(v)} on ${network}. Switch network in the header if it is on the other one.`);
          });
        data = t.input;
        to = t.to ?? undefined;
        tx = { hash: t.hash, from: t.from, block: t.blockNumber };
      }
      const d = tryDecode(LATCH_ABI, data);
      if (!d) {
        const other = tryDecode(INNER_ABI, data);
        if (!other) throw new Error(`Selector ${data.slice(0, 10)} is not a Latch execute, queue or cancel.`);
        setDec({ kind: "other", fn: other.functionName, args: other.args ?? [], to, tx });
      } else {
        const args = d.args ?? [];
        const kind: Decoded["kind"] =
          d.functionName === "execute" ? (args.length === 4 && Array.isArray(args[0]) ? "hybrid" : args.length === 3 ? "account" : "controller-execute") : d.functionName === "queue" ? "queue" : "cancel";
        setDec({ kind, fn: d.functionName, args, to, tx });
      }
      if (to) setAccount(to);
    } catch (e) {
      setErr((e as Error).message.split("\n")[0]);
    } finally {
      setBusy(false);
    }
  }

  const calls = useMemo(
    () => (dec && (dec.kind === "account" || dec.kind === "hybrid") ? (dec.args[0] as readonly { target: Address; value: bigint; data: Hex }[]) : []),
    [dec],
  );
  const sigs: Hex[] = !dec
    ? []
    : dec.kind === "account"
      ? [dec.args[2] as Hex]
      : dec.kind === "hybrid"
        ? [dec.args[2] as Hex, dec.args[3] as Hex]
        : dec.kind === "queue"
          ? [dec.args[4] as Hex]
          : dec.kind === "cancel"
            ? [dec.args[1] as Hex]
            : [];

  const rebuilt = useMemo(() => {
    if (!dec || !isAddress(account) || !/^\d+$/.test(nonce) || !/^\d+$/.test(cid)) return null;
    try {
      if (dec.kind === "account" || dec.kind === "hybrid")
        return accountDigest({ chainId: BigInt(cid), account: getAddress(account), nonce: BigInt(nonce), deadline: dec.args[1] as bigint, calls: calls.map((c) => ({ ...c })) });
      if (dec.kind === "queue") {
        const [target, value, data, salt] = dec.args as [Address, bigint, Hex, Hex];
        return controllerDigest({ chainId: BigInt(cid), controller: getAddress(account), nonce: BigInt(nonce), action: ACTION.QUEUE, opId: opId({ target, value, data, salt }) });
      }
      if (dec.kind === "cancel") return controllerDigest({ chainId: BigInt(cid), controller: getAddress(account), nonce: BigInt(nonce), action: ACTION.CANCEL, opId: dec.args[0] as Hex });
    } catch {
      return null;
    }
    return null;
  }, [dec, account, nonce, cid, calls]);

  async function readState() {
    setErr("");
    if (!isAddress(account)) return setErr("Enter the account or controller address.");
    setBusy(true);
    try {
      const pc = publicClient(network);
      const a = getAddress(account);
      const n = await pc.readContract({ address: a, abi: accountAbi, functionName: "nonce" });
      // A mined execute already used its nonce, so the signed one is the current value minus one.
      setNonce((dec?.tx?.block != null && n > BigInt(0) ? n - BigInt(1) : n).toString());
      setChainId(String(CHAINS[network].id));
      if (dec?.kind === "account" || dec?.kind === "hybrid") {
        setPk(await pc.readContract({ address: a, abi: accountAbi, functionName: "publicKey" }));
        if (dec.kind === "hybrid") setSlhPk(await pc.readContract({ address: a, abi: hybridAbi, functionName: "slhPublicKey" }));
      }
    } catch (e) {
      setErr(`Could not read ${short(account)} on ${network}: ${(e as Error).message.split("\n")[0]}`);
    } finally {
      setBusy(false);
    }
  }

  async function verifySigs() {
    if (!rebuilt || !dec) return;
    setBusy(true);
    setErr("");
    try {
      const out: { label: string; valid: boolean }[] = [];
      for (let i = 0; i < sigs.length; i++) {
        const s = schemeFromSigLength(bytesLen(sigs[i]));
        const key = dec.kind === "hybrid" && i === 1 ? slhPk : pk;
        if (!s) {
          out.push({ label: `Signature ${i + 1}: unknown length ${bytesLen(sigs[i])} B`, valid: false });
          continue;
        }
        if (!isHex(key)) {
          out.push({ label: `${LAB_SCHEMES[s].label}: public key missing`, valid: false });
          continue;
        }
        const { result } = await pq.verify(s, rebuilt, sigs[i], key as Hex);
        out.push({ label: `${LAB_SCHEMES[s].label} signature over the rebuilt digest`, valid: result.valid });
      }
      setCheck(out);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const kindLabel: Record<Decoded["kind"], string> = {
    account: "LatchAccount.execute (ML-DSA)",
    hybrid: "LatchHybridAccount.execute (ML-DSA + SLH-DSA)",
    queue: "LatchController.queue",
    cancel: "LatchController.cancel",
    "controller-execute": "LatchController.execute (after the delay, no signature)",
    other: "Not a Latch entry point",
  };

  return (
    <div className="space-y-6">
      <Panel title="Calldata or transaction hash" note={`Transaction hashes are read from ${network}.`}>
        <Field label="Input">
          <Textarea rows={4} placeholder="0x… calldata, or a 32-byte transaction hash" value={input} onChange={(e) => setInput(e.target.value)} />
        </Field>
        <div className="mt-3 flex flex-wrap gap-3">
          <Button onClick={decode} disabled={busy || !input.trim()}>
            {busy ? "Working…" : "Decode"}
          </Button>
        </div>
        {err && (
          <div className="mt-3">
            <Note tone="error">{err}</Note>
          </div>
        )}
      </Panel>

      {dec && (
        <Panel title={kindLabel[dec.kind]} note={dec.tx ? <a className="underline underline-offset-4" href={explorer(network, "tx", dec.tx.hash)} target="_blank" rel="noreferrer">Open the transaction</a> : undefined}>
          <div className="space-y-4" aria-live="polite">
            {dec.tx && (
              <dl className="grid gap-2 text-sm sm:grid-cols-3">
                <div>
                  <dt className="text-paper-dim">To</dt>
                  <dd className="hex">{dec.to ?? "contract creation"}</dd>
                </div>
                <div>
                  <dt className="text-paper-dim">Relayed by (pays gas only)</dt>
                  <dd className="hex">{dec.tx.from}</dd>
                </div>
                <div>
                  <dt className="text-paper-dim">Block</dt>
                  <dd className="tabular-nums">{dec.tx.block?.toString() ?? "pending"}</dd>
                </div>
              </dl>
            )}
            {(dec.kind === "account" || dec.kind === "hybrid") && (
              <>
                <p className="text-sm">
                  Deadline <span className="tabular-nums">{String(dec.args[1])}</span>{" "}
                  <span className="text-paper-dim">({new Date(Number(dec.args[1]) * 1000).toISOString().replace("T", " ").replace(".000Z", " UTC")})</span>
                </p>
                <ol className="space-y-2">
                  {calls.map((c, i) => {
                    const owner = dec.to ?? (isAddress(account) ? account : "");
                    const self = !!owner && c.target.toLowerCase() === owner.toLowerCase();
                    const inner = describeInner(c.data, self);
                    return (
                      <li key={i} className="border border-line p-3 text-sm">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-paper-dim">Call {i + 1}</span>
                          {self && <Mark tone="pq">self-call</Mark>}
                          <span className="font-semibold">{inner.label}</span>
                        </div>
                        <div className="mt-1 grid gap-1 sm:grid-cols-2">
                          <span>
                            <span className="text-paper-dim">Target </span>
                            <span className="hex">{c.target}</span>
                          </span>
                          <span>
                            <span className="text-paper-dim">Value </span>
                            <span className="tabular-nums">{c.value.toString()} wei</span>
                          </span>
                        </div>
                        {inner.args && <pre className="hex mt-2 overflow-x-auto text-paper-dim">{inner.args}</pre>}
                      </li>
                    );
                  })}
                </ol>
              </>
            )}
            {dec.kind !== "account" && dec.kind !== "hybrid" && <pre className="hex overflow-x-auto text-sm text-paper-dim">{json({ function: dec.fn, args: dec.args })}</pre>}
            {sigs.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {sigs.map((s, i) => {
                  const sc = schemeFromSigLength(bytesLen(s));
                  return (
                    <Mark key={i} tone={sc ? "pq" : "critical"}>
                      {sc ? LAB_SCHEMES[sc].label : "Unknown scheme"}, {bytesLen(s).toLocaleString("en-US")} B
                    </Mark>
                  );
                })}
              </div>
            )}
          </div>
        </Panel>
      )}

      {dec && rebuildable(dec.kind) && (
        <Panel title="Rebuild the signed digest" note="Give the chain, the contract and the nonce the signature was made for.">
          <div className="grid gap-3 sm:grid-cols-[1fr_2fr_1fr]">
            <Field label="Chain id">
              <Input inputMode="numeric" placeholder={String(CHAINS[network].id)} value={chainId} onChange={(e) => setChainId(e.target.value.trim())} />
            </Field>
            <Field label={dec.kind === "queue" || dec.kind === "cancel" ? "Controller" : "Account"}>
              <Input className="font-mono text-sm" value={account} onChange={(e) => setAccount(e.target.value.trim())} />
            </Field>
            <Field label="Nonce">
              <Input inputMode="numeric" value={nonce} onChange={(e) => setNonce(e.target.value.trim())} />
            </Field>
          </div>
          <div className="mt-3 flex flex-wrap gap-3">
            <Button variant="line" size="sm" onClick={readState} disabled={busy}>
              Read nonce{dec.kind === "account" || dec.kind === "hybrid" ? " and public key" : ""} from {network}
            </Button>
          </div>
          {rebuilt && (
            <div className="mt-4 space-y-4">
              <Result digest={rebuilt} />
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={dec.kind === "hybrid" ? "ML-DSA-44 public key" : "Public key"}>
                  <Textarea rows={3} value={pk} onChange={(e) => setPk(e.target.value.trim())} />
                </Field>
                {dec.kind === "hybrid" && (
                  <Field label="SLH-DSA public key (bytes32)">
                    <Textarea rows={3} value={slhPk} onChange={(e) => setSlhPk(e.target.value.trim())} />
                  </Field>
                )}
              </div>
              <Button size="sm" onClick={verifySigs} disabled={busy || !pk}>
                Check the signature{sigs.length > 1 ? "s" : ""}
              </Button>
              {check && (
                <ul className="space-y-1 text-sm" aria-live="polite">
                  {check.map((c, i) => (
                    <li key={i} className="flex items-center gap-2">
                      <Mark tone={c.valid ? "ok" : "critical"}>{c.valid ? "valid" : "rejected"}</Mark>
                      {c.label}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </Panel>
      )}
    </div>
  );
}

const rebuildable = (k: Decoded["kind"]) => k === "account" || k === "hybrid" || k === "queue" || k === "cancel";

// ---------- 3. Signature verifier ----------

function SignatureVerifier() {
  const [scheme, setScheme] = useState<LabScheme>("ml-dsa-44");
  const [pk, setPk] = useState("");
  const [msgMode, setMsgMode] = useState<"digest" | "raw">("digest");
  const [msg, setMsg] = useState("");
  const [sig, setSig] = useState("");
  const [ctxMode, setCtxMode] = useState<"latch" | "empty" | "custom">("latch");
  const [ctxText, setCtxText] = useState("");
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<{ valid: boolean; ms: number } | { error: string } | null>(null);

  const detected = isHex(sig) && sig.length % 2 === 0 ? schemeFromSigLength(bytesLen(sig)) : null;

  async function run() {
    setRes(null);
    const facts = LAB_SCHEMES[scheme];
    if (!isHex(pk)) return setRes({ error: "Public key must be hex." });
    if (bytesLen(pk) !== facts.pk) return setRes({ error: `${facts.label} public keys are ${facts.pk} bytes; this one is ${bytesLen(pk)}.` });
    if (!isHex(msg) || msg.length % 2) return setRes({ error: "Message must be hex with whole bytes." });
    if (msgMode === "digest" && bytesLen(msg) !== 32) return setRes({ error: "A Latch digest is 32 bytes. Switch to arbitrary message for other lengths." });
    if (!isHex(sig)) return setRes({ error: "Signature must be hex." });
    if (bytesLen(sig) !== facts.sig) return setRes({ error: `${facts.label} signatures are ${facts.sig} bytes; this one is ${bytesLen(sig)}.` });
    const context = ctxMode === "latch" ? stringToBytes(CONTEXT) : ctxMode === "empty" ? new Uint8Array() : stringToBytes(ctxText);
    if (context.length > 255) return setRes({ error: "Context can be at most 255 bytes." });
    setBusy(true);
    try {
      const { result, ms } = await pq.verify(scheme, msg as Hex, sig as Hex, pk as Hex, context);
      setRes({ valid: result.valid, ms });
    } catch (e) {
      setRes({ error: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel title="Check a signature" note="FIPS 204/205 pure mode. Runs in this browser.">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Scheme">
          <Select value={scheme} onChange={(e) => setScheme(e.target.value as LabScheme)}>
            {(Object.keys(LAB_SCHEMES) as LabScheme[]).map((s) => (
              <option key={s} value={s}>
                {LAB_SCHEMES[s].label}
                {LAB_SCHEMES[s].latch ? "" : " (not used by Latch)"}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Context string" hint={ctxMode === "latch" ? `Latch signs with "${CONTEXT}" (8 bytes).` : ctxMode === "empty" ? "Zero-length context." : undefined}>
          <Select value={ctxMode} onChange={(e) => setCtxMode(e.target.value as typeof ctxMode)}>
            <option value="latch">{CONTEXT}</option>
            <option value="empty">Empty</option>
            <option value="custom">Custom text</option>
          </Select>
        </Field>
        {ctxMode === "custom" && (
          <Field label="Custom context (ASCII)" className="sm:col-span-2">
            <Input value={ctxText} onChange={(e) => setCtxText(e.target.value)} />
          </Field>
        )}
        <Field label={`Public key (${LAB_SCHEMES[scheme].pk.toLocaleString("en-US")} bytes)`} className="sm:col-span-2">
          <Textarea rows={3} value={pk} onChange={(e) => setPk(e.target.value.trim())} />
        </Field>
        <Field label="Message type">
          <Select value={msgMode} onChange={(e) => setMsgMode(e.target.value as "digest" | "raw")}>
            <option value="digest">Latch digest (32 bytes)</option>
            <option value="raw">Arbitrary message (hex)</option>
          </Select>
        </Field>
        <Field label="Message (hex)">
          <Input className="font-mono text-sm" value={msg} onChange={(e) => setMsg(e.target.value.trim())} />
        </Field>
        <Field
          label={`Signature (${LAB_SCHEMES[scheme].sig.toLocaleString("en-US")} bytes)`}
          className="sm:col-span-2"
          hint={detected && detected !== scheme ? `The length matches ${LAB_SCHEMES[detected].label}.` : undefined}
        >
          <Textarea rows={4} value={sig} onChange={(e) => setSig(e.target.value.trim())} />
        </Field>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button onClick={run} disabled={busy}>
          {busy ? "Verifying…" : "Verify"}
        </Button>
        {detected && detected !== scheme && (
          <Button variant="line" size="sm" onClick={() => setScheme(detected)}>
            Use {LAB_SCHEMES[detected].label}
          </Button>
        )}
      </div>
      <div className="mt-4" aria-live="polite">
        {res && "error" in res && <Note tone="error">{res.error}</Note>}
        {res && "valid" in res && (
          <Note tone={res.valid ? "ok" : "error"}>
            {res.valid ? "Valid." : "Rejected."} {LAB_SCHEMES[scheme].label}, context {ctxMode === "latch" ? CONTEXT : ctxMode === "empty" ? "empty" : `"${ctxText}"`}, {res.ms.toFixed(1)} ms in this browser.
          </Note>
        )}
      </div>
      <p className="mt-3 text-xs text-paper-dim">The signed bytes are 0x00, the context length, the context, then the message (FIPS pure mode).</p>
    </Panel>
  );
}
