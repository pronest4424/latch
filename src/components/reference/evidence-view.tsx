"use client";
import { useEffect, useState } from "react";
import { HeyBuilderCard } from "@/components/survey/hey-card";
import { BRAND } from "@/lib/brand";
import { formatEther } from "viem";
import type { Evidence } from "@/lib/evidence";
import type { Deployment } from "@/lib/deployments";
import { CHAINS, explorer, type NetworkName } from "@/lib/latch/chains";
import { Button, Mark, Note, Panel, Stat, cx } from "@/components/ui";

type CodeCheck = {
  network: NetworkName;
  contract: string;
  address: string;
  codeBytes: number | null;
  live: boolean;
  error: string | null;
};

type SignatureCheck = {
  network: NetworkName;
  scheme: string;
  contract: string;
  address: string;
  digest: string;
  publicKeyBytes: number;
  signatureBytes: number;
  validAccepted: boolean | null;
  tamperedRefused: boolean | null;
  block: string | null;
  latencyMs: number | null;
  error: string | null;
};

const n = (v: number) => v.toLocaleString("en-US");
const eth = (wei: string | bigint) => {
  const v = Number(formatEther(BigInt(wei)));
  return `${v.toLocaleString("en-US", { maximumSignificantDigits: 3 })} ETH`;
};
const short = (h: string, k = 10) => `${h.slice(0, k)}…${h.slice(-6)}`;

function TxLink({ network, hash }: { network: NetworkName; hash: string }) {
  return (
    <a
      className="hex underline decoration-line-strong underline-offset-4 hover:decoration-paper"
      href={explorer(network, "tx", hash)}
      target="_blank"
      rel="noreferrer"
    >
      {short(hash)}
    </a>
  );
}

function AddrLink({ network, address }: { network: NetworkName; address: string }) {
  return (
    <a
      className="hex underline decoration-line-strong underline-offset-4 hover:decoration-paper"
      href={explorer(network, "address", address)}
      target="_blank"
      rel="noreferrer"
    >
      {address}
    </a>
  );
}
function SourceLink({ chainId, address, v }: { chainId: number; address: string; v?: { match: string } }) {
  if (!v) return <span className="text-paper-dim">not verified</span>;
  return (
    <a
      className="whitespace-nowrap underline decoration-line-strong underline-offset-4 hover:decoration-paper"
      href={`https://repo.sourcify.dev/${chainId}/${address}`}
      target="_blank"
      rel="noreferrer"
    >
      Sourcify, {v.match === "exact_match" ? "exact match" : "match"}
    </a>
  );
}

const STAGES: Evidence["releaseStage"][] = ["local", "testnet", "mainnet"];
const STAGE_TEXT: Record<Evidence["releaseStage"], string> = {
  local: "Contracts tested on a local chain only.",
  testnet: "Deployed and exercised on Robinhood Chain testnet.",
  mainnet: "Deployed on Robinhood Chain mainnet.",
};
const EIP170 = 24_576;

/** "signingLibrary" to "Signing library", keeping acronyms. */
function label(key: string) {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .toLowerCase()
    .split(" ");
  const up = new Set(["nist", "evm", "id", "abi", "ml", "slh", "dsa"]);
  return words
    .map((w, i) =>
      up.has(w)
        ? w.toUpperCase()
        : i === 0
          ? w[0].toUpperCase() + w.slice(1)
          : w,
    )
    .join(" ");
}

function when(iso: string | null | undefined) {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toISOString().replace("T", " ").slice(0, 16) + " UTC";
}

export function EvidenceView({
  data,
  manifest,
  sample = false,
}: {
  data: Evidence;
  manifest: Record<NetworkName, Deployment>;
  sample?: boolean;
}) {
  const [checks, setChecks] = useState<{
    at: string;
    results: CodeCheck[];
  } | null>(null);
  const [sigs, setSigs] = useState<{
    checkedAt: string;
    results: SignatureCheck[];
  } | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkErr, setCheckErr] = useState("");
  const rows = (["mainnet", "testnet"] as NetworkName[]).flatMap((network) =>
    Object.entries(manifest[network]?.contracts ?? {}).flatMap(
      ([contract, c]) => (c ? [{ network, contract, ...c }] : []),
    ),
  );

  const check = async () => {
    setChecking(true);
    setCheckErr("");
    try {
      const r = await fetch("/api/evidence?live=1");
      const j = (await r.json()) as {
        codeChecks?: { checkedAt: string; results: CodeCheck[] };
        signatureChecks?: { checkedAt: string; results: SignatureCheck[] };
        error?: string;
      };
      if (!r.ok || !j.codeChecks)
        throw new Error(j.error ?? `HTTP ${r.status}`);
      setChecks({ at: j.codeChecks.checkedAt, results: j.codeChecks.results });
      if (j.signatureChecks) setSigs(j.signatureChecks);
    } catch (e) {
      setCheckErr((e as Error).message);
    } finally {
      setChecking(false);
    }
  };
  useEffect(() => {
    if (sample || rows.length === 0) return;
    const t = setTimeout(check, 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A stage counts as reached only when that network's manifest lists contracts.
  const deployedOn = (s: Evidence["releaseStage"]) =>
    s === "local" || Object.keys(manifest[s as NetworkName]?.contracts ?? {}).length > 0;
  const stage = [...STAGES].reverse().find(deployedOn) ?? "local";
  const live = (["mainnet", "testnet"] as NetworkName[]).filter((k) => deployedOn(k));

  const totals = data.suites.reduce(
    (a, s) => ({ passed: a.passed + s.passed, failed: a.failed + s.failed }),
    { passed: 0, failed: 0 },
  );
  const maxGas = Math.max(1, ...data.gas.map((g) => g.gas));
  const algo = Object.entries(data.algorithm ?? {});
  const compiler = Object.entries(data.compiler ?? {});

  return (
    <div className="space-y-6">
      {!data.audited && (
        <Note tone="warn">
          <strong>Not audited.</strong> No independent security audit has been
          done. Treat these contracts as experimental and only put at risk what
          you can afford to lose.
        </Note>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel
          title="Release stage"
          note={
            when(data.updatedAt)
              ? `Tests run ${when(data.updatedAt)}`
              : "No report generated yet"
          }
        >
          <ol
            className="grid grid-cols-3 gap-px border border-line bg-line"
            aria-label="Release ladder"
          >
            {STAGES.map((s) => {
              const reached = deployedOn(s);
              return (
                <li
                  key={s}
                  aria-current={s === stage ? "step" : undefined}
                  className={cx(
                    "p-3",
                    reached
                      ? "bg-paper text-prussian-ink"
                      : "bg-prussian-deep text-paper-dim",
                  )}
                >
                  <span className="wide block text-sm font-semibold capitalize">
                    {s}
                  </span>
                  <span className="block text-xs">
                    {s === "local" ? "anvil" : reached ? "deployed" : "not yet"}
                  </span>
                </li>
              );
            })}
          </ol>
          <p className="mt-3 text-sm">
            {STAGE_TEXT[stage]}
            {stage === "mainnet" && !deployedOn("testnet") && " The testnet deployment has not been made yet."}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Mark tone={data.audited ? "ok" : "ecdsa"}>
              {data.audited ? "Audited" : "Not audited"}
            </Mark>
            <Mark tone="muted">Not affiliated with Robinhood</Mark>
            {data.suites.length > 0 && (
              <Mark
                tone={totals.failed ? "critical" : "ok"}
              >{`${n(totals.passed)} of ${n(totals.passed + totals.failed)} tests pass`}</Mark>
            )}
          </div>
        </Panel>

        <Panel title="Algorithm">
          {algo.length === 0 ? (
            <p className="text-sm text-paper-dim">
              No algorithm details recorded in this report yet.
            </p>
          ) : (
            <dl className="divide-y divide-line">
              {algo.map(([k, v]) => (
                <div
                  key={k}
                  className="grid gap-1 py-2 sm:grid-cols-[180px_1fr]"
                >
                  <dt className="text-sm text-paper-dim">{label(k)}</dt>
                  <dd className="text-sm">{v}</dd>
                </div>
              ))}
            </dl>
          )}
        </Panel>
      </div>

      <Panel
        title="Deployed contracts"
        note={
          rows.length > 0 && !sample ? (
            <span className="flex items-center gap-3">
              {checks && <span>Bytecode checked {when(checks.at)}</span>}
              <Button
                size="sm"
                variant="line"
                onClick={check}
                disabled={checking}
              >
                {checking ? "Checking…" : "Check bytecode"}
              </Button>
            </span>
          ) : undefined
        }
      >
        {rows.length === 0 ? (
          <p className="text-sm text-paper-dim">
            Nothing is deployed yet on {CHAINS.testnet.name} or{" "}
            {CHAINS.mainnet.name}. Addresses appear here as soon as the
            deployment manifest lists them.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[920px] text-left text-sm">
              <thead className="text-paper-dim">
                <tr className="border-b border-line">
                  <th className="py-2 pr-3 font-medium">Contract</th>
                  <th className="py-2 pr-3 font-medium">Network</th>
                  <th className="py-2 pr-3 font-medium">Address</th>
                  <th className="py-2 pr-3 font-medium">Deploy tx</th>
                  <th className="py-2 pr-3 text-right font-medium">Block</th>
                  <th className="py-2 pr-3 text-right font-medium">Bytecode</th>
                  <th className="py-2 pr-3 font-medium">Source</th>
                  <th className="py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const c = checks?.results.find(
                    (x) =>
                      x.network === r.network &&
                      x.address.toLowerCase() === r.address.toLowerCase(),
                  );
                  return (
                    <tr
                      key={`${r.network}-${r.contract}`}
                      className="border-b border-line last:border-0"
                    >
                      <td className="py-2 pr-3 font-semibold">{r.contract}</td>
                      <td className="py-2 pr-3">{r.network}</td>
                      <td className="py-2 pr-3">
                        <a
                          className="hex underline decoration-line-strong underline-offset-4 hover:decoration-paper"
                          href={explorer(r.network, "address", r.address)}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {r.address}
                        </a>
                      </td>
                      <td className="py-2 pr-3">
                        {r.tx ? <TxLink network={r.network} hash={r.tx} /> : <span className="text-paper-dim">–</span>}
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">
                        {r.block ? n(r.block) : "–"}
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">
                        {c?.codeBytes != null ? `${n(c.codeBytes)} B` : "…"}
                      </td>
                      <td className="py-2 pr-3">
                        <SourceLink
                          chainId={manifest[r.network].chainId}
                          address={r.address}
                          v={manifest[r.network].verified?.[r.address.toLowerCase()]}
                        />
                      </td>
                      <td className="py-2">
                        {!c ? (
                          <Mark tone="muted">
                            {sample
                              ? "example"
                              : checking
                                ? "checking"
                                : "not checked"}
                          </Mark>
                        ) : c.live ? (
                          <Mark tone="ok">code present</Mark>
                        ) : c.error ? (
                          <Mark tone="ecdsa">RPC error</Mark>
                        ) : (
                          <Mark tone="critical">no code</Mark>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {live.map((k) => {
          const d = manifest[k];
          const fees = Object.values(d.contracts).reduce((a, c) => a + BigInt(c?.feeWei ?? 0), BigInt(0));
          return (
            <dl key={k} className="mt-4 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[200px_1fr]">
              <dt className="text-paper-dim">{CHAINS[k].name}</dt>
              <dd>
                chain id {d.chainId}
                {d.deployedAt && `, first contract mined ${when(d.deployedAt)}`}
                {fees > BigInt(0) && `, deploy fees ${eth(fees)}`}
              </dd>
              {d.deployer && (
                <>
                  <dt className="text-paper-dim">Deployer</dt>
                  <dd>
                    <AddrLink network={k} address={d.deployer} /> (holds no role in the contracts: nothing has an owner)
                  </dd>
                </>
              )}
              {Object.entries(d.implementations ?? {}).map(([name, a]) => (
                <div key={name} className="contents">
                  <dt className="text-paper-dim">{name} implementation</dt>
                  <dd>
                    <AddrLink network={k} address={a} /> (made by its factory, locked),{" "}
                    <SourceLink chainId={d.chainId} address={a} v={d.verified?.[a.toLowerCase()]} />
                  </dd>
                </div>
              ))}
            </dl>
          );
        })}
        {checkErr && (
          <div className="mt-3">
            <Note tone="error">Bytecode check failed: {checkErr}</Note>
          </div>
        )}
      </Panel>

      {live.length > 0 && !sample && (
        <Panel
          title="Signatures checked by the deployed verifiers"
          note={sigs ? `Checked ${when(sigs.checkedAt)}` : checking ? "Checking…" : undefined}
        >
          <p className="mb-3 max-w-3xl text-sm text-paper-dim">
            On every check the server makes a new key, signs a new random 32-byte digest with context
            &ldquo;latch/v1&rdquo;, and asks the contract on the chain to verify it with eth_call (no transaction, no
            gas). The valid signature must pass and a copy with one flipped bit must fail.
          </p>
          {!sigs ? (
            <p className="text-sm text-paper-dim">{checking ? "Signing and calling the verifiers…" : "Not checked yet."}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] text-left text-sm">
                <thead className="text-paper-dim">
                  <tr className="border-b border-line">
                    <th className="py-2 pr-3 font-medium">Scheme</th>
                    <th className="py-2 pr-3 font-medium">Network</th>
                    <th className="py-2 pr-3 font-medium">Digest signed</th>
                    <th className="py-2 pr-3 text-right font-medium">Key / signature</th>
                    <th className="py-2 pr-3 font-medium">Valid signature</th>
                    <th className="py-2 pr-3 font-medium">Tampered copy</th>
                    <th className="py-2 text-right font-medium">At block</th>
                  </tr>
                </thead>
                <tbody>
                  {sigs.results.map((r) => (
                    <tr key={`${r.network}-${r.scheme}`} className="border-b border-line last:border-0">
                      <td className="py-2 pr-3 font-semibold">{r.scheme.toUpperCase()}</td>
                      <td className="py-2 pr-3">{r.network}</td>
                      <td className="py-2 pr-3 hex">{short(r.digest)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">
                        {n(r.publicKeyBytes)} / {n(r.signatureBytes)} B
                      </td>
                      <td className="py-2 pr-3">
                        {r.error ? (
                          <Mark tone="ecdsa">RPC error</Mark>
                        ) : r.validAccepted ? (
                          <Mark tone="ok">accepted</Mark>
                        ) : (
                          <Mark tone="critical">refused</Mark>
                        )}
                      </td>
                      <td className="py-2 pr-3">
                        {r.error ? null : r.tamperedRefused ? (
                          <Mark tone="ok">refused</Mark>
                        ) : (
                          <Mark tone="critical">accepted</Mark>
                        )}
                      </td>
                      <td className="py-2 text-right tabular-nums">{r.block ? n(Number(r.block)) : "–"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}

      {live.map((k) => {
        const run = manifest[k].e2e;
        return (
          <Panel
            key={`e2e-${k}`}
            title={`End-to-end run on ${CHAINS[k].name}`}
            note={run ? `Ran ${when(run.ranAt)}` : undefined}
          >
            {!run ? (
              <p className="text-sm text-paper-dim">
                No end-to-end run is recorded for this network yet. It appears here with every transaction hash once
                scripts/e2e-chain.ts has run against it.
              </p>
            ) : (
              <>
                <p className="mb-3 max-w-3xl text-sm text-paper-dim">
                  Real transactions through the SDK: a post-quantum account, a hybrid account and a timelocked controller
                  were created, and a payment ran only with an ML-DSA signature. The relayer{" "}
                  <AddrLink network={k} address={run.relayer} /> paid the gas and holds no authority over them.
                </p>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[720px] text-left text-sm">
                    <thead className="text-paper-dim">
                      <tr className="border-b border-line">
                        <th className="py-2 pr-3 font-medium">Step</th>
                        <th className="py-2 pr-3 font-medium">Transaction</th>
                        <th className="py-2 pr-3 text-right font-medium">Block</th>
                        <th className="py-2 pr-3 text-right font-medium">Gas</th>
                        <th className="py-2 text-right font-medium">Fee</th>
                      </tr>
                    </thead>
                    <tbody>
                      {run.transactions.map((t) => (
                        <tr key={t.hash} className="border-b border-line last:border-0">
                          <td className="py-2 pr-3 font-semibold">{t.label}</td>
                          <td className="py-2 pr-3">
                            <TxLink network={k} hash={t.hash} />
                          </td>
                          <td className="py-2 pr-3 text-right tabular-nums">{n(t.block)}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{n(t.gasUsed)}</td>
                          <td className="py-2 text-right tabular-nums">{eth(t.feeWei)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="mt-2 text-sm text-paper-dim">
                  {run.transactions.length} transactions, {n(run.totals.gas)} gas, {eth(run.totals.feeWei)} in fees.
                </p>
                <h3 className="wide mt-5 mb-2 text-sm font-semibold">Checks in the same run</h3>
                <ul className="divide-y divide-line border-y border-line text-sm">
                  {run.checks.map((c) => (
                    <li key={c.label} className="grid gap-1 py-2 sm:grid-cols-[240px_1fr]">
                      <span className="text-paper-dim">{c.label}</span>
                      <span className="hex break-all">{c.result}</span>
                    </li>
                  ))}
                </ul>
                <dl className="mt-4 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[200px_1fr]">
                  {(
                    [
                      ["Post-quantum account", run.demo.account, "accounts"],
                      ["Hybrid account", run.demo.hybrid, "accounts"],
                      ["Controller (1 h delay)", run.demo.controller, "controllers"],
                    ] as const
                  ).map(([name, a, kind]) => (
                    <div key={a} className="contents">
                      <dt className="text-paper-dim">{name}</dt>
                      <dd>
                        <AddrLink network={k} address={a} />{" "}
                        <a className="whitespace-nowrap underline decoration-line-strong underline-offset-4 hover:decoration-paper" href={`/console/${kind}/${a}?network=${k}`}>
                          live state in the console
                        </a>
                      </dd>
                    </div>
                  ))}
                  <dt className="text-paper-dim">Queued operation</dt>
                  <dd>
                    <span className="hex break-all">{run.demo.queuedOp}</span>
                    {run.demo.executedAt ? (
                      <>
                        , delay ended {when(new Date(run.demo.eta * 1000).toISOString())}, executed{" "}
                        {when(new Date(run.demo.executedAt * 1000).toISOString())}
                      </>
                    ) : (
                      <>
                        , executable by anyone after {when(new Date(run.demo.eta * 1000).toISOString())}
                      </>
                    )}
                  </dd>
                </dl>
              </>
            )}
          </Panel>
        );
      })}

      {live.map((k) => {
        const run = manifest[k].e2eV2;
        if (!run) return null;
        const consoleLink = (name: string, a: string) =>
          /guard/i.test(name) || !/controller|safe/i.test(name)
            ? null
            : /controller/i.test(name)
              ? `/console/controllers/${a}?network=${k}`
              : `/console/safe-guard?safe=${a}&network=${k}`;
        return (
          <Panel key={`e2e-v2-${k}`} title={`v2 end-to-end run on ${CHAINS[k].name}`} note={`Ran ${when(run.ranAt)}`}>
            <p className="mb-3 max-w-3xl text-sm text-paper-dim">
              Real transactions for the v2 contracts: a LatchControllerV2 break-glass pause signed by its cold key, and a Safe transaction co-signed for a
              LatchSafeGuard. The relayer <AddrLink network={k} address={run.relayer} /> paid the gas and holds no authority over them.
            </p>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-left text-sm">
                <thead className="text-paper-dim">
                  <tr className="border-b border-line">
                    <th className="py-2 pr-3 font-medium">Step</th>
                    <th className="py-2 pr-3 font-medium">Transaction</th>
                    <th className="py-2 pr-3 text-right font-medium">Block</th>
                    <th className="py-2 pr-3 text-right font-medium">Gas</th>
                    <th className="py-2 text-right font-medium">Fee</th>
                  </tr>
                </thead>
                <tbody>
                  {run.transactions.map((t) => (
                    <tr key={t.hash} className="border-b border-line last:border-0">
                      <td className="py-2 pr-3 font-semibold">{t.label}</td>
                      <td className="py-2 pr-3">
                        <TxLink network={k} hash={t.hash} />
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">{n(t.block)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{n(t.gasUsed)}</td>
                      <td className="py-2 text-right tabular-nums">{eth(t.feeWei)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-sm text-paper-dim">
              {run.transactions.length} transactions, {n(run.totals.gas)} gas, {eth(run.totals.feeWei)} in fees.
            </p>
            {run.checks.length > 0 && (
              <>
                <h3 className="wide mt-5 mb-2 text-sm font-semibold">Checks in the same run</h3>
                <ul className="divide-y divide-line border-y border-line text-sm">
                  {run.checks.map((c) => (
                    <li key={c.label} className="grid gap-1 py-2 sm:grid-cols-[240px_1fr]">
                      <span className="text-paper-dim">{c.label}</span>
                      <span className="hex break-all">{c.result}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {Object.keys(run.contracts).length > 0 && (
              <dl className="mt-4 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[200px_1fr]">
                {Object.entries(run.contracts).map(([name, a]) => {
                  const href = consoleLink(name, a);
                  return (
                    <div key={name} className="contents">
                      <dt className="text-paper-dim">{label(name)}</dt>
                      <dd>
                        <AddrLink network={k} address={a} />{" "}
                        {href && (
                          <a className="whitespace-nowrap underline decoration-line-strong underline-offset-4 hover:decoration-paper" href={href}>
                            live state in the console
                          </a>
                        )}
                      </dd>
                    </div>
                  );
                })}
              </dl>
            )}
          </Panel>
        );
      })}

      {live.map((k) => {
        const run = manifest[k].e2eZk;
        if (!run) return null;
        const c = run.comparison;
        return (
          <Panel key={`e2e-zk-${k}`} title={`ZK account end-to-end run on ${CHAINS[k].name}`} note={`Ran ${when(run.ranAt)}`}>
            <p className="mb-3 max-w-3xl text-sm text-paper-dim">
              One LatchZKAccount sent the same 0.00005 ETH twice: once authorised by a {run.proof.bytes}-byte SP1 Groth16 proof that its ML-DSA-44 signature
              verified (<code>executeWithProof</code>), once by the signature checked on-chain (<code>execute</code>). Gas is per whole transaction.
              {run.proof.proveSeconds != null && ` The proof took ${Math.round(run.proof.proveSeconds / 60)} minutes to make on a 4-core CI runner.`} Not
              audited: an internal review fixed four findings before deployment.
            </p>
            <div className="mb-4 grid gap-6 border-y border-line py-4 sm:grid-cols-3">
              <Stat value={n(c.proofPathGas)} label="gas with the proof" />
              <Stat value={n(c.signaturePathGas)} label="gas with the signature" />
              <Stat value={`${c.ratio}x`} label="less gas with the proof" />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-left text-sm">
                <thead className="text-paper-dim">
                  <tr className="border-b border-line">
                    <th className="py-2 pr-3 font-medium">Step</th>
                    <th className="py-2 pr-3 font-medium">Transaction</th>
                    <th className="py-2 pr-3 text-right font-medium">Calldata</th>
                    <th className="py-2 pr-3 text-right font-medium">Gas</th>
                    <th className="py-2 text-right font-medium">Fee</th>
                  </tr>
                </thead>
                <tbody>
                  {run.transactions.map((t) => (
                    <tr key={t.hash} className="border-b border-line last:border-0">
                      <td className="py-2 pr-3 font-semibold">{t.label}</td>
                      <td className="py-2 pr-3">
                        <TxLink network={k} hash={t.hash} />
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">{n(t.calldataBytes)} B</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{n(t.gasUsed)}</td>
                      <td className="py-2 text-right tabular-nums">{eth(t.feeWei)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <dl className="mt-4 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[200px_1fr]">
              <dt className="text-paper-dim">Account</dt>
              <dd>
                <AddrLink network={k} address={run.account} />{" "}
                <a className="whitespace-nowrap underline decoration-line-strong underline-offset-4 hover:decoration-paper" href={`/console/accounts/${run.account}?network=${k}`}>
                  live state in the console
                </a>
              </dd>
              {manifest[k].zk?.programVKey && (
                <>
                  <dt className="text-paper-dim">Program vkey</dt>
                  <dd className="hex break-all">{manifest[k].zk!.programVKey}</dd>
                </>
              )}
            </dl>
          </Panel>
        );
      })}

      {BRAND.token.address && (
        <HeyBuilderCard address={BRAND.token.address} title={`${BRAND.name} on HEY Research Lab`} />
      )}

      <Panel
        title="Test suites"
        note={
          data.suites.length
            ? `${data.suites.length} suites, ${n(totals.passed)} passed, ${n(totals.failed)} failed`
            : undefined
        }
      >
        {data.suites.length === 0 ? (
          <p className="text-sm text-paper-dim">
            No test results in this report yet.
          </p>
        ) : (
          <ul className="divide-y divide-line border-y border-line">
            {data.suites.map((s) => (
              <li key={`${s.file}-${s.name}`}>
                <details className="group">
                  <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 py-3 focus-visible:outline-2 focus-visible:outline-paper">
                    <span className="min-w-0">
                      <span className="font-semibold">{s.name}</span>
                      <span className="hex ml-2 text-paper-dim">{s.file}</span>
                    </span>
                    <span className="flex items-center gap-2">
                      <Mark tone={s.failed ? "critical" : "ok"}>
                        {s.failed ? `${s.failed} failed` : "all pass"}
                      </Mark>
                      <span className="text-sm tabular-nums text-paper-dim">
                        {n(s.passed)}/{n(s.passed + s.failed)}
                      </span>
                      <span
                        aria-hidden
                        className="text-paper-dim transition-transform group-open:rotate-90"
                      >
                        ›
                      </span>
                    </span>
                  </summary>
                  <ul className="mb-3 space-y-1 pl-1 text-sm">
                    {s.tests.map((t, i) => (
                      <li
                        key={i}
                        className="flex items-baseline justify-between gap-3"
                      >
                        <span className="flex min-w-0 items-baseline gap-2">
                          <span className={t.ok ? "text-frost" : "text-signal"}>
                            {t.ok ? "pass" : "fail"}
                          </span>
                          <span className="hex break-all">{t.name}</span>
                        </span>
                        {t.gas != null && (
                          <span className="shrink-0 tabular-nums text-paper-dim">
                            {n(t.gas)} gas
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                </details>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel
        title="Gas"
        note={
          data.gas.length
            ? "Measured in the test run. Execution gas only, no calldata or L1 fee."
            : undefined
        }
      >
        {data.gas.length === 0 ? (
          <p className="text-sm text-paper-dim">
            No gas measurements in this report yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full  text-left text-sm">
              <thead className="text-paper-dim">
                <tr className="border-b border-line">
                  <th className="py-2 pr-3 font-medium">Operation</th>
                  <th className="hidden w-[40%] py-2 pr-3 font-medium sm:table-cell">Relative</th>
                  <th className="py-2 text-right font-medium">Gas</th>
                </tr>
              </thead>
              <tbody>
                {data.gas.map((g) => (
                  <tr key={g.id} className="border-b border-line last:border-0">
                    <td className="py-2 pr-3">
                      {g.operation}
                      {g.note && (
                        <span className="block text-xs text-paper-dim">
                          {g.note}
                        </span>
                      )}
                    </td>
                    <td className="hidden py-2 pr-3 sm:table-cell">
                      <div
                        className="h-2.5 bg-white/5"
                        role="img"
                        aria-label={`${Math.round((g.gas / maxGas) * 100)}% of the largest`}
                      >
                        <div
                          className={cx(
                            "h-full",
                            /ecrecover|ecdsa/i.test(`${g.id} ${g.operation}`)
                              ? "bg-sodium"
                              : "bg-paper",
                          )}
                          style={{
                            width: `${Math.max(0.5, (g.gas / maxGas) * 100)}%`,
                          }}
                        />
                      </div>
                    </td>
                    <td className="py-2 text-right tabular-nums">{n(g.gas)}</td>
                  </tr>
                ))}
                {!data.gas.some((g) =>
                  /ecrecover/i.test(`${g.id} ${g.operation}`),
                ) && (
                  <tr>
                    <td className="py-2 pr-3 text-paper-dim">
                      ecrecover (ECDSA), for comparison
                      <span className="block text-xs">
                        EVM precompile price
                      </span>
                    </td>
                    <td className="hidden py-2 pr-3 sm:table-cell">
                      <div className="h-2.5 bg-white/5">
                        <div
                          className="h-full bg-sodium"
                          style={{
                            width: `${Math.max(0.5, (3000 / maxGas) * 100)}%`,
                          }}
                        />
                      </div>
                    </td>
                    <td className="py-2 text-right tabular-nums text-paper-dim">
                      3,000
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel
          title="Contract sizes"
          note={
            data.sizes.length
              ? `EIP-170 limit ${n(EIP170)} B runtime`
              : undefined
          }
        >
          {data.sizes.length === 0 ? (
            <p className="text-sm text-paper-dim">
              No contract sizes in this report yet.
            </p>
          ) : (
            <ul className="space-y-3">
              {data.sizes.map((s) => (
                <li key={s.contract}>
                  <div className="flex items-baseline justify-between gap-2 text-sm">
                    <span className="font-semibold">{s.contract}</span>
                    <span className="tabular-nums text-paper-dim">
                      {n(s.runtimeBytes)} B runtime, {n(s.initBytes)} B init
                    </span>
                  </div>
                  <div
                    className="mt-1 h-2 bg-white/5"
                    role="img"
                    aria-label={`${Math.round((s.runtimeBytes / EIP170) * 100)}% of the size limit`}
                  >
                    <div
                      className={cx(
                        "h-full",
                        s.runtimeBytes > EIP170 ? "bg-signal" : "bg-paper",
                      )}
                      style={{
                        width: `${Math.min(100, (s.runtimeBytes / EIP170) * 100)}%`,
                      }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
          {compiler.length > 0 && (
            <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-1 border-t border-line pt-3 text-xs">
              {compiler.map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-paper-dim">{label(k)}</dt>
                  <dd className="hex">{String(v)}</dd>
                </div>
              ))}
            </dl>
          )}
        </Panel>

        <Panel title="Known limitations">
          {data.limitations.length === 0 ? (
            <p className="text-sm text-paper-dim">
              No limitations listed in this report yet. That does not mean there
              are none: the contracts are unaudited.
            </p>
          ) : (
            <ul className="list-disc space-y-2 pl-5 text-sm marker:text-paper-dim">
              {data.limitations.map((l, i) => (
                <li key={i}>{l}</li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}
