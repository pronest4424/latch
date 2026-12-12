"use client";
// LatchSafeGuard in the console: read a Safe and its guard, deploy a guard bound to the Safe, show how to install it,
// and co-sign (and optionally execute) a Safe transaction with the guard's ML-DSA-44 key.
import Link from "next/link";
import { useEffect, useState } from "react";
import { encodeDeployData, encodeFunctionData, formatEther, getAddress, isAddress, isHex, parseEther, zeroAddress, type Address, type Hex } from "viem";
import { latchSafeGuardAbi, latchSafeGuardBytecode } from "@/contracts/abis";
import { deployments } from "@/lib/deployments";
import { fingerprint, safeGuardDigest, safeGuardSuffix, safeTxHash as computeSafeTxHash } from "@/lib/latch/digest";
import { CHAINS, explorer, type NetworkName } from "@/lib/latch/chains";
import type { Keyfile } from "@/lib/latch/keyfile";
import { verifyDigest } from "@/lib/latch/pq";
import { evidence } from "@/lib/evidence";
import { useStore, type StoredKey } from "@/lib/client/store";
import { readGuard, readSafe, readSafeTxHash, safeAbi, type GuardInfo, type SafeState } from "@/lib/client/safe-read";
import { deploy, publicClient, relay, useWallet } from "@/lib/client/wallet";
import { Button, Copy, Field, Hex as HexText, Input, Mark, Note, Panel, Select, Textarea } from "@/components/ui";
import { CostEstimate } from "./create-form";
import { KeyfileSource } from "./keyfile-source";
import { UnlockSign } from "./unlock-sign";

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

export function SafeGuardHome({ initialSafe = "", network: n0 }: { initialSafe?: string; network?: NetworkName }) {
  const storeNet = useStore((s) => s.network);
  // A link may pin the network (?network=); otherwise the header's choice applies.
  const network = n0 ?? storeNet;
  const [input, setInput] = useState(initialSafe);
  const [safe, setSafe] = useState<SafeState | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [newGuard, setNewGuard] = useState<Address | null>(null);

  async function load(addr = input.trim()) {
    setErr("");
    if (!isAddress(addr, { strict: false })) return setErr("That is not an address.");
    setBusy(true);
    try {
      setSafe(await readSafe(network, getAddress(addr)));
    } catch (e) {
      setSafe(null);
      setErr((e as Error).message.split("\n")[0]);
    } finally {
      setBusy(false);
    }
  }

  // A Safe address in the link loads at once; a network switch reads the same address again.
  useEffect(() => {
    if (!input.trim()) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async chain read, state set after awaits
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [network]);

  return (
    <div className="space-y-6">
      <FreezeWarning />
      <Panel title="Safe" note={`on ${network}`}>
        <form
          className="flex flex-col gap-2 sm:flex-row"
          onSubmit={(e) => {
            e.preventDefault();
            setNewGuard(null);
            void load();
          }}
        >
          <label className="sr-only" htmlFor="safe-addr">
            Safe address
          </label>
          <Input id="safe-addr" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Safe address 0x…" className="font-mono text-sm" />
          <Button type="submit" variant="line" className="h-11 shrink-0" disabled={busy}>
            {busy ? "Reading…" : "Read the Safe"}
          </Button>
        </form>
        {err && (
          <div className="mt-3">
            <Note tone="error">{err}</Note>
          </div>
        )}
        {safe && <SafeSummary safe={safe} network={network} />}
        {!safe && !err && <p className="mt-3 text-sm text-paper-dim">Gnosis Safe v1.3 or v1.4. Only public reads; nothing is signed here until you ask.</p>}
      </Panel>
      {safe && (
        <>
          <div className="grid gap-6 lg:grid-cols-2">
            <DeployGuard safe={safe} network={network} onDeployed={setNewGuard} />
            <InstallGuard safe={safe} network={network} proposed={newGuard} />
          </div>
          <CoSign safe={safe} network={network} onExecuted={() => void load(safe.address)} />
        </>
      )}
    </div>
  );
}

function FreezeWarning() {
  return (
    <Note tone="warn">
      <strong>A guard can freeze a Safe.</strong> Once installed, every Safe transaction needs the guard&rsquo;s ML-DSA-44 co-signature, including the
      one that removes or replaces the guard. If that keyfile or its password is lost, the Safe cannot execute anything again. Keep the keyfile backed up
      offline in more than one place, rehearse the whole flow on testnet first, and remember that modules are not checked by a Safe v1.3 / v1.4 guard.
      Not audited.
    </Note>
  );
}

function GuardLine({ g, safe }: { g: GuardInfo; safe: Address }) {
  if (!g.isLatch) return <Mark tone="ecdsa">another guard, not a Latch guard</Mark>;
  if (g.boundSafe !== safe) return <Mark tone="critical">a Latch guard bound to another Safe ({short(g.boundSafe ?? zeroAddress)})</Mark>;
  return (
    <span className="flex flex-wrap items-center gap-2">
      <Mark tone="pq">LatchSafeGuard, bound to this Safe</Mark>
      <span>key {fingerprint(g.keyHash!)}</span>
      <span className="hex text-paper-dim">({g.keyHash!.slice(0, 10)}…)</span>
    </span>
  );
}

function SafeSummary({ safe, network }: { safe: SafeState; network: NetworkName }) {
  return (
    <div className="mt-4 space-y-3 text-sm">
      <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[160px_1fr]">
        <dt className="text-paper-dim">Safe</dt>
        <dd className="flex flex-wrap items-center gap-2">
          <HexText value={safe.address} chars={8} href={explorer(network, "address", safe.address)} />
          <Mark tone="muted">v{safe.version}</Mark>
        </dd>
        <dt className="text-paper-dim">Owners</dt>
        <dd>
          {safe.threshold} of {safe.owners.length}:{" "}
          {safe.owners.map((o, i) => (
            <span key={o}>
              {i > 0 && ", "}
              <HexText value={o} chars={4} href={explorer(network, "address", o)} />
            </span>
          ))}{" "}
          <span className="text-paper-dim">(ECDSA keys)</span>
        </dd>
        <dt className="text-paper-dim">Nonce</dt>
        <dd className="tabular-nums">{safe.nonce.toString()}</dd>
        <dt className="text-paper-dim">Guard</dt>
        <dd>{safe.guard ? <GuardLine g={safe.guard} safe={safe.address} /> : <Mark tone="muted">none</Mark>}</dd>
        <dt className="text-paper-dim">Modules</dt>
        <dd>
          {safe.modules.length === 0 ? (
            "none"
          ) : (
            <>
              {safe.modules.map((m, i) => (
                <span key={m}>
                  {i > 0 && ", "}
                  <HexText value={m} chars={4} href={explorer(network, "address", m)} />
                </span>
              ))}
              {safe.moreModules && " and more"}
            </>
          )}
        </dd>
      </dl>
      {safe.modules.length > 0 && (
        <Note tone="warn">
          This Safe has modules enabled. A module executes transactions without going through the guard on Safe v1.3 / v1.4, so the ML-DSA co-signature
          does not cover them. Remove modules you do not need before relying on a guard.
        </Note>
      )}
      {safe.guard?.isLatch && safe.guard.boundSafe === safe.address && safe.modules.length === 0 && (
        <p className="text-paper-dim">
          Every transaction of this Safe needs the owners&rsquo; signatures and an ML-DSA-44 co-signature. ECDSA owner keys alone can no longer move
          anything.
        </p>
      )}
    </div>
  );
}

function DeployGuard({ safe, network, onDeployed }: { safe: SafeState; network: NetworkName; onDeployed: (g: Address) => void }) {
  const w = useWallet();
  const d = deployments()[network];
  // The guard ships with the v2 release: offered only where the v2 contracts are deployed.
  const released = !!d?.contracts.LatchControllerV2Factory;
  const verifier = d?.contracts.MLDSA44Verifier?.address;
  const [key, setKey] = useState<Keyfile | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error" | "info"; text: React.ReactNode } | null>(null);

  async function go() {
    if (!key || !verifier) return;
    if (!w.account) return setMsg({ tone: "error", text: "Connect a wallet first (top right). It pays gas only." });
    setBusy(true);
    setMsg({ tone: "info", text: "Simulating, then asking your wallet…" });
    try {
      const data = encodeDeployData({ abi: latchSafeGuardAbi, bytecode: latchSafeGuardBytecode, args: [verifier, safe.address, key.publicKey] });
      const r = await deploy(network, data);
      const g = await readGuard(network, r.address);
      if (!g.isLatch || g.boundSafe !== safe.address || g.keyHash?.toLowerCase() !== key.keyId.toLowerCase()) throw new Error("The new contract does not read back as a guard for this Safe and key.");
      onDeployed(r.address);
      setMsg({
        tone: "ok",
        text: (
          <>
            Guard deployed at <span className="hex break-all">{r.address}</span>.{" "}
            <a className="underline" href={explorer(network, "tx", r.hash)} target="_blank" rel="noreferrer">
              Transaction
            </a>
            . It does nothing until the Safe installs it (next panel).
          </>
        ),
      });
    } catch (e) {
      setMsg({ tone: "error", text: (e as Error).message.split("\n")[0] });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel title="Deploy a guard for this Safe" note={released ? `from your wallet, on ${network}` : undefined}>
      {!released ? (
        <Note tone="info">The Safe guard is not on {network} yet. It is released with the v2 contracts, which are on testnet only for now.</Note>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-paper-dim">
            One guard per Safe. It is bound to <HexText value={safe.address} chars={4} /> and to one ML-DSA-44 public key, both fixed at deployment. To rotate
            the key later, deploy a new guard and switch to it with a co-signed Safe transaction.
          </p>
          <KeyfileSource
            value={key}
            onChange={setKey}
            label="ML-DSA-44 key that will co-sign every Safe transaction (public key only)"
            hint="Use a keyfile you keep offline and backed up. Only its public key goes into the guard."
          />
          <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[120px_1fr]">
            <dt className="text-paper-dim">Verifier</dt>
            <dd>{verifier ? <HexText value={verifier} chars={6} href={explorer(network, "address", verifier)} /> : "not deployed"}</dd>
            <dt className="text-paper-dim">Safe</dt>
            <dd>
              <HexText value={safe.address} chars={6} />
            </dd>
          </dl>
          <Button onClick={() => void go()} disabled={!key || !verifier || busy}>
            {busy ? "Deploying…" : "Deploy guard"}
          </Button>
        </div>
      )}
      <div className="mt-3" aria-live="polite">
        {msg && <Note tone={msg.tone}>{msg.text}</Note>}
      </div>
    </Panel>
  );
}

function InstallGuard({ safe, network, proposed }: { safe: SafeState; network: NetworkName; proposed: Address | null }) {
  const [guard, setGuard] = useState<string>(proposed ?? "");
  const [info, setInfo] = useState<GuardInfo | null>(null);
  const [err, setErr] = useState("");
  // A freshly deployed guard fills the field.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => void (proposed && setGuard(proposed)), [proposed]);
  const g = guard.trim();
  const valid = isAddress(g, { strict: false });
  useEffect(() => {
    let live = true;
    if (!valid) return;
    readGuard(network, getAddress(g))
      .then((i) => live && (setInfo(i), setErr("")))
      .catch((e: Error) => live && setErr(e.message.split("\n")[0]));
    return () => {
      live = false;
    };
  }, [g, valid, network]);
  const data = valid ? encodeFunctionData({ abi: safeAbi, functionName: "setGuard", args: [getAddress(g)] }) : null;
  const fits = valid && info?.isLatch && info.boundSafe === safe.address;
  const current = safe.guard?.address === (valid ? getAddress(g) : null);

  return (
    <Panel title="Install the guard" note="a Safe transaction, from the Safe to itself">
      <div className="space-y-4 text-sm">
        <Field label="Guard address">
          <Input value={guard} onChange={(e) => setGuard(e.target.value)} placeholder="0x… (filled in after a deploy)" className="font-mono text-sm" />
        </Field>
        {valid && info && (
          <p>
            {fits ? <GuardLine g={info} safe={safe.address} /> : <Mark tone="critical">not a Latch guard for this Safe: do not install it</Mark>}
            {current && <span className="ml-2 text-paper-dim">(already installed)</span>}
          </p>
        )}
        {err && <Note tone="error">{err}</Note>}
        {data && fits && !current && (
          <>
            <p className="text-paper-dim">Propose this in the Safe app (for example with the Transaction Builder), signed by the owners as usual:</p>
            <dl className="grid gap-x-3 gap-y-1 border border-line p-2 sm:grid-cols-[auto_1fr]">
              <dt className="text-paper-dim">To</dt>
              <dd>
                <HexText value={safe.address} chars={8} /> <span className="text-paper-dim">(the Safe itself)</span>
              </dd>
              <dt className="text-paper-dim">Value</dt>
              <dd>0</dd>
              <dt className="text-paper-dim">Operation</dt>
              <dd>Call</dd>
              <dt className="text-paper-dim">Data</dt>
              <dd className="flex min-w-0 items-baseline gap-3">
                <span className="hex min-w-0 break-all">{data}</span>
                <Copy text={data} />
              </dd>
            </dl>
            {safe.guard?.isLatch && (
              <Note tone="info">This Safe already has a Latch guard, so this transaction also needs that guard&rsquo;s co-signature (below).</Note>
            )}
            <Note tone="warn">
              From the moment it runs, the Safe needs this guard&rsquo;s ML-DSA-44 co-signature for everything, removing the guard included. Check that you
              can unlock the keyfile with fingerprint {info?.keyHash ? fingerprint(info.keyHash) : ""} before you sign.
            </Note>
          </>
        )}
      </div>
    </Panel>
  );
}

type Prepared = {
  safeTxHash: Hex;
  onChainHash: Hex | null;
  nonce: bigint;
  executor: Address;
  digest: Hex;
  guardDigest: Hex;
  used: boolean;
  tx: { to: Address; value: bigint; data: Hex; operation: 0 | 1 } | null;
};

function CoSign({ safe, network, onExecuted }: { safe: SafeState; network: NetworkName; onExecuted: () => void }) {
  const w = useWallet();
  const guard = safe.guard?.isLatch && safe.guard.boundSafe === safe.address ? safe.guard : null;
  const [mode, setMode] = useState<"fields" | "hash">("fields");
  const [nonce, setNonce] = useState(safe.nonce.toString());
  const [executor, setExecutor] = useState("");
  const [to, setTo] = useState("");
  const [value, setValue] = useState("0");
  const [data, setData] = useState("0x");
  const [operation, setOperation] = useState<0 | 1>(0);
  const [hash, setHash] = useState("");
  const [prep, setPrep] = useState<Prepared | null>(null);
  const [key, setKey] = useState<Keyfile | null>(null);
  const [signing, setSigning] = useState(false);
  const [suffix, setSuffix] = useState<Hex | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- the Safe's nonce after a reload
  useEffect(() => setNonce(safe.nonce.toString()), [safe.nonce]);
  // The executor defaults to the connected wallet until the person types another one.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => void (w.account && !executor && setExecutor(w.account)), [w.account, executor]);

  if (!guard)
    return (
      <Panel title="Co-sign a Safe transaction">
        <p className="text-sm text-paper-dim">This Safe has no Latch guard bound to it, so there is nothing to co-sign. Deploy and install one first.</p>
      </Panel>
    );

  function reset() {
    setPrep(null);
    setSuffix(null);
  }

  async function prepare() {
    setErr("");
    reset();
    setBusy(true);
    try {
      if (!/^\d+$/.test(nonce.trim())) throw new Error("The nonce is a whole number.");
      if (!isAddress(executor.trim(), { strict: false })) throw new Error("The executor is the address that will call execTransaction.");
      const n = BigInt(nonce.trim());
      const ex = getAddress(executor.trim());
      let h: Hex;
      let onChainHash: Hex | null = null;
      let tx: Prepared["tx"] = null;
      if (mode === "fields") {
        if (!isAddress(to.trim(), { strict: false })) throw new Error("To is not an address.");
        if (!isHex(data.trim())) throw new Error("Data must be hex (0x for a plain transfer).");
        tx = { to: getAddress(to.trim()), value: parseEther(value.trim() || "0"), data: data.trim() as Hex, operation };
        h = computeSafeTxHash({ chainId: CHAINS[network].id, safe: safe.address, tx: { ...tx, nonce: n } });
        onChainHash = await readSafeTxHash(network, safe.address, tx, n);
      } else {
        if (!/^0x[0-9a-fA-F]{64}$/.test(hash.trim())) throw new Error("A Safe transaction hash is 0x and 64 hex characters.");
        h = hash.trim().toLowerCase() as Hex;
      }
      const digest = safeGuardDigest({ chainId: CHAINS[network].id, guard: guard!.address, safe: safe.address, safeNonce: n, safeTxHash: h, executor: ex });
      const pc = publicClient(network);
      const [guardDigest, used] = await Promise.all([
        pc.readContract({ address: guard!.address, abi: latchSafeGuardAbi, functionName: "digestFor", args: [h, ex, n] }) as Promise<Hex>,
        pc.readContract({ address: guard!.address, abi: latchSafeGuardAbi, functionName: "isUsed", args: [digest] }) as Promise<boolean>,
      ]);
      setPrep({ safeTxHash: h, onChainHash, nonce: n, executor: ex, digest, guardDigest, used, tx });
    } catch (e) {
      setErr((e as Error).message.split("\n")[0]);
    } finally {
      setBusy(false);
    }
  }

  const hashOk = !prep || !prep.onChainHash || prep.onChainHash.toLowerCase() === prep.safeTxHash.toLowerCase();
  const digestOk = !!prep && prep.guardDigest.toLowerCase() === prep.digest.toLowerCase();
  const canSign = !!prep && hashOk && digestOk && !prep.used && !!key;

  return (
    <Panel title="Co-sign a Safe transaction" note="the guard's ML-DSA-44 key, in this browser">
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Safe nonce" hint={`The Safe is at ${safe.nonce}.`}>
              <Input value={nonce} onChange={(e) => (setNonce(e.target.value), reset())} inputMode="numeric" />
            </Field>
            <Field label="Executor" hint="Who calls execTransaction. Only that address can use the co-signature.">
              <Input value={executor} onChange={(e) => (setExecutor(e.target.value), reset())} placeholder="0x…" className="font-mono text-sm" />
            </Field>
          </div>
          <fieldset className="flex flex-wrap gap-2 text-sm">
            <legend className="mb-1 text-sm font-medium text-paper-dim">The transaction</legend>
            {(
              [
                ["fields", "Its fields"],
                ["hash", "Its Safe transaction hash"],
              ] as const
            ).map(([m, label]) => (
              <label key={m} className={`cursor-pointer border px-3 py-1.5 ${mode === m ? "border-paper bg-paper text-prussian-ink" : "border-line-strong"}`}>
                <input type="radio" name="cosign-mode" className="sr-only" checked={mode === m} onChange={() => (setMode(m), reset())} />
                {label}
              </label>
            ))}
          </fieldset>
          {mode === "fields" ? (
            <div className="space-y-3">
              <Field label="To">
                <Input value={to} onChange={(e) => (setTo(e.target.value), reset())} placeholder="0x…" className="font-mono text-sm" />
              </Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Value in ETH (from the Safe)">
                  <Input value={value} onChange={(e) => (setValue(e.target.value), reset())} inputMode="decimal" />
                </Field>
                <Field label="Operation">
                  <Select value={operation} onChange={(e) => (setOperation(Number(e.target.value) as 0 | 1), reset())}>
                    <option value={0}>Call</option>
                    <option value={1}>Delegate call</option>
                  </Select>
                </Field>
              </div>
              <Field label="Data" hint="0x for a plain ETH transfer. Gas fields are taken as 0, as the Safe app does for most transactions.">
                <Textarea rows={2} value={data} onChange={(e) => (setData(e.target.value), reset())} />
              </Field>
            </div>
          ) : (
            <Field label="Safe transaction hash" hint="As shown in the Safe app. Only co-signing works from a hash; to execute here, give the fields.">
              <Input value={hash} onChange={(e) => (setHash(e.target.value), reset())} placeholder="0x…" className="font-mono text-sm" />
            </Field>
          )}
          <Button variant="line" onClick={() => void prepare()} disabled={busy}>
            {busy ? "Reading…" : "Make the digest"}
          </Button>
          {err && <Note tone="error">{err}</Note>}
        </div>

        <div className="min-w-0 space-y-4">
          {!prep ? (
            <p className="text-sm text-paper-dim">
              The digest binds this chain, the guard, the Safe, the nonce, the Safe transaction hash and the executor. It appears here with its ten words
              before anything is signed.
            </p>
          ) : (
            <div className="space-y-3 text-sm" aria-live="polite">
              <dl className="grid gap-x-3 gap-y-1 sm:grid-cols-[150px_1fr]">
                <dt className="text-paper-dim">Safe tx hash</dt>
                <dd className="hex break-all">{prep.safeTxHash}</dd>
                {prep.onChainHash && (
                  <>
                    <dt className="text-paper-dim">Safe says</dt>
                    <dd>{hashOk ? <Mark tone="ok">same hash (getTransactionHash)</Mark> : <Mark tone="critical">different hash: {short(prep.onChainHash)}</Mark>}</dd>
                  </>
                )}
                <dt className="text-paper-dim">Guard digest</dt>
                <dd className="hex break-all">{prep.digest}</dd>
                <dt className="text-paper-dim">Guard says</dt>
                <dd>{digestOk ? <Mark tone="ok">same digest (digestFor)</Mark> : <Mark tone="critical">different digest</Mark>}</dd>
                <dt className="text-paper-dim">Ten words</dt>
                <dd className="font-semibold">{fingerprint(prep.digest)}</dd>
              </dl>
              {prep.used && <Note tone="error">The guard has already accepted this digest. A Safe nonce is used once; build the next transaction.</Note>}
              <KeyfileSource
                value={key}
                onChange={(k) => (setKey(k), setSuffix(null))}
                label="Guard keyfile (unlocked with its password when you sign)"
                expect={{ keyId: guard.keyHash!, reason: "This key is not the guard's key. The guard would refuse its signature." }}
              />
              <Button onClick={() => setSigning(true)} disabled={!canSign}>
                Sign the digest
              </Button>
              {signing && key && (
                <UnlockSign
                  req={{ key: key as StoredKey, digest: prep.digest, summary: `Co-sign Safe transaction ${short(prep.safeTxHash)} at nonce ${prep.nonce}, executed by ${short(prep.executor)}.` }}
                  onCancel={() => setSigning(false)}
                  onSigned={(sig) => {
                    setSigning(false);
                    if (!verifyDigest("ml-dsa-44", prep.digest, sig, key.publicKey)) return setErr("The signature did not verify against the keyfile's public key.");
                    setSuffix(safeGuardSuffix(sig));
                  }}
                />
              )}
              {suffix && (
                <div className="space-y-2">
                  <div className="text-paper-dim">Co-signature block: append it after the owners&rsquo; signatures</div>
                  <div className="flex items-start gap-3 border border-line bg-prussian-ink/60 px-3 py-2">
                    <code className="hex max-h-28 min-w-0 flex-1 overflow-y-auto break-all text-paper">{suffix}</code>
                    <Copy text={suffix} />
                  </div>
                  <p className="text-xs text-paper-dim">
                    {(suffix.length - 2) / 2} bytes: the 0x20 offset, the length 2420, the signature and 12 bytes of padding. Only {short(prep.executor)} can
                    submit the transaction with it.
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      {suffix && prep?.tx && <Execute safe={safe} network={network} prep={prep as Prepared & { tx: NonNullable<Prepared["tx"]> }} suffix={suffix} onDone={onExecuted} />}
      {suffix && prep && !prep.tx && (
        <p className="mt-4 text-sm text-paper-dim">Co-signed from a hash. Give the transaction&rsquo;s fields to execute it from here, or add the block to the owners&rsquo; signatures yourself.</p>
      )}
      <p className="mt-4 text-xs text-paper-dim">
        Read <Link className="underline" href="/docs/latch-safe-guard">LatchSafeGuard</Link> for the exact digest and the signature layout.
      </p>
    </Panel>
  );
}

function Execute({ safe, network, prep, suffix, onDone }: { safe: SafeState; network: NetworkName; prep: Prepared & { tx: NonNullable<Prepared["tx"]> }; suffix: Hex; onDone: () => void }) {
  const w = useWallet();
  const [self, setSelf] = useState(safe.threshold === 1);
  const [ownerSigs, setOwnerSigs] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error" | "info"; text: React.ReactNode } | null>(null);
  const account = w.account ? getAddress(w.account) : null;
  const isOwner = !!account && safe.owners.includes(account);

  async function run() {
    setMsg(null);
    if (!account) return setMsg({ tone: "error", text: "Connect the executor's wallet first." });
    if (account !== prep.executor) return setMsg({ tone: "error", text: `The co-signature is for executor ${prep.executor}, but the connected wallet is ${account}.` });
    if (prep.nonce !== safe.nonce) return setMsg({ tone: "error", text: `The Safe is at nonce ${safe.nonce}, the co-signature is for nonce ${prep.nonce}. Only the current nonce can execute.` });
    let owners: Hex;
    if (self) {
      if (safe.threshold !== 1) return setMsg({ tone: "error", text: `This Safe needs ${safe.threshold} owner signatures; paste them all instead.` });
      if (!isOwner) return setMsg({ tone: "error", text: "The connected wallet is not an owner of this Safe." });
      // Safe's pre-validated signature: r = owner address, s = 0, v = 1. Valid only when msg.sender is that owner.
      owners = `0x${account.slice(2).toLowerCase().padStart(64, "0")}${"00".repeat(32)}01`;
    } else {
      const s = ownerSigs.trim();
      if (!isHex(s) || (s.length - 2) / 2 < 65 * safe.threshold) return setMsg({ tone: "error", text: `Paste the owners' signatures as one hex string: at least ${safe.threshold} × 65 bytes.` });
      owners = s as Hex;
    }
    const signatures = `${owners}${suffix.slice(2)}` as Hex;
    const data = encodeFunctionData({
      abi: safeAbi,
      functionName: "execTransaction",
      args: [prep.tx.to, prep.tx.value, prep.tx.data, prep.tx.operation, BigInt(0), BigInt(0), BigInt(0), zeroAddress, zeroAddress, signatures],
    });
    setBusy(true);
    setMsg({ tone: "info", text: "Simulating, then asking your wallet…" });
    try {
      const { hash } = await relay(network, { to: safe.address, data });
      setMsg({
        tone: "ok",
        text: (
          <>
            Executed.{" "}
            <a className="underline" href={explorer(network, "tx", hash)} target="_blank" rel="noreferrer">
              View the transaction
            </a>
          </>
        ),
      });
      onDone();
    } catch (e) {
      setMsg({ tone: "error", text: (e as Error).message.split("\n")[0] });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-6 space-y-3 border-t border-line pt-4 text-sm">
      <h3 className="wide font-semibold">Execute (optional)</h3>
      <p className="text-paper-dim">
        Sends <code className="font-mono">execTransaction</code> from the connected wallet with the owners&rsquo; signatures followed by the co-signature
        block. {prep.tx.value > BigInt(0) && `It moves ${formatEther(prep.tx.value)} ETH out of the Safe.`}
      </p>
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-1 accent-[var(--sodium)]" checked={self} disabled={safe.threshold !== 1} onChange={(e) => setSelf(e.target.checked)} />
        <span>
          I am an owner and I execute it myself{" "}
          <span className="text-paper-dim">
            {safe.threshold === 1
              ? "(a pre-validated signature: it counts only when the owner sends the transaction)"
              : `(only for a 1-of-n Safe; this one needs ${safe.threshold})`}
          </span>
        </span>
      </label>
      {!self && (
        <Field label="Owners' signatures" hint="From the Safe app, sorted by owner address, as one hex string.">
          <Textarea rows={3} value={ownerSigs} onChange={(e) => setOwnerSigs(e.target.value)} placeholder="0x…" />
        </Field>
      )}
      <Button onClick={() => void run()} disabled={busy || !w.account}>
        {busy ? "Executing…" : "Execute from the connected wallet"}
      </Button>
      {!w.account && <p className="text-paper-dim">Connect the executor&rsquo;s wallet (top right).</p>}
      <div aria-live="polite">{msg && <Note tone={msg.tone}>{msg.text}</Note>}</div>
      {/* Measured gas of a guarded execTransaction, for scale. */}
      <CostEstimate network={network} gas={evidence().gas.find((g) => g.id === "safeGuard.exec")?.gas ?? null} />
    </div>
  );
}
