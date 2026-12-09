"use client";
import { useEffect, useState } from "react";
import type { Evidence } from "@/lib/evidence";
import type { Deployment } from "@/lib/deployments";
import { CHAINS, explorer, type NetworkName } from "@/lib/latch/chains";
import { Button, Mark, Note, Panel, cx } from "@/components/ui";

type CodeCheck = {
  network: NetworkName;
  contract: string;
  address: string;
  codeBytes: number | null;
  live: boolean;
  error: string | null;
};

const n = (v: number) => v.toLocaleString("en-US");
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
        error?: string;
      };
      if (!r.ok || !j.codeChecks)
        throw new Error(j.error ?? `HTTP ${r.status}`);
      setChecks({ at: j.codeChecks.checkedAt, results: j.codeChecks.results });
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
              ? `Report generated ${when(data.updatedAt)}`
              : "No report generated yet"
          }
        >
          <ol
            className="grid grid-cols-3 gap-px border border-line bg-line"
            aria-label="Release ladder"
          >
            {STAGES.map((s, i) => {
              const reached = STAGES.indexOf(data.releaseStage) >= i;
              return (
                <li
                  key={s}
                  aria-current={s === data.releaseStage ? "step" : undefined}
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
                </li>
              );
            })}
          </ol>
          <p className="mt-3 text-sm">{STAGE_TEXT[data.releaseStage]}</p>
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
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="text-paper-dim">
                <tr className="border-b border-line">
                  <th className="py-2 pr-3 font-medium">Contract</th>
                  <th className="py-2 pr-3 font-medium">Network</th>
                  <th className="py-2 pr-3 font-medium">Address</th>
                  <th className="py-2 pr-3 text-right font-medium">Bytecode</th>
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
                      <td className="py-2 pr-3 text-right tabular-nums">
                        {c?.codeBytes != null ? `${n(c.codeBytes)} B` : "…"}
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
        {checkErr && (
          <div className="mt-3">
            <Note tone="error">Bytecode check failed: {checkErr}</Note>
          </div>
        )}
      </Panel>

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
