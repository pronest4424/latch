import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { formatEther, isAddress, maxUint256, zeroHash, zeroAddress } from "viem";
import { SiteFooter, SiteHeader } from "@/components/site-chrome";
import { Hex, Mark, Note, Panel } from "@/components/ui";

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");
import { explorer, type NetworkName } from "@/lib/latch/chains";
import type { LatchKind } from "@/lib/latch/views";
import { readLatch, type ReadResult } from "./read";

export const dynamic = "force-dynamic";

const KINDS: Record<LatchKind, { label: string; doc: string }> = {
  account: { label: "Latch account", doc: "/docs/latch-account" },
  hybrid: { label: "Latch hybrid account", doc: "/docs/latch-hybrid-account" },
  zk: { label: "Latch ZK account", doc: "/docs/latch-zk-account" },
  controller: { label: "Latch controller", doc: "/docs/latch-controller" },
};

const isKind = (k: string): k is LatchKind => k in KINDS;

export async function generateMetadata({ params }: PageProps<"/status/[kind]/[address]">): Promise<Metadata> {
  const { kind, address } = await params;
  if (!isKind(kind) || !isAddress(address)) return { title: "Not found" };
  return {
    title: `${KINDS[kind].label} ${address.slice(0, 8)}…${address.slice(-4)}`,
    description: `Public read-only status of a ${KINDS[kind].label.toLowerCase()} on Robinhood Chain.`,
    robots: { index: false },
  };
}

const eth = (v: bigint) => {
  const s = formatEther(v);
  const [i, f = ""] = s.split(".");
  return `${i}${f ? "." + f.slice(0, 6).replace(/0+$/, "") : ""}`.replace(/\.$/, "") + " ETH";
};

function when(eta: bigint, now: bigint) {
  const iso = new Date(Number(eta) * 1000).toISOString();
  const d = Number(eta - now);
  const abs = Math.abs(d);
  const rel = abs < 3600 ? `${Math.round(abs / 60)} min` : abs < 172800 ? `${(abs / 3600).toFixed(1)} h` : `${(abs / 86400).toFixed(1)} days`;
  return `${iso.slice(0, 16).replace("T", " ")} UTC (${d >= 0 ? `in ${rel}` : `${rel} ago`})`;
}

const dur = (s: bigint) => {
  const n = Number(s);
  return n % 86400 === 0 ? `${n / 86400} day${n === 86400 ? "" : "s"}` : n % 3600 === 0 ? `${n / 3600} h` : `${n} s`;
};

function Row({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1 border-b border-line py-2.5 sm:grid-cols-[200px_minmax(0,1fr)] sm:gap-4">
      <dt className="text-sm text-paper-dim">{k}</dt>
      <dd className="min-w-0 tabular-nums">{children}</dd>
    </div>
  );
}

export default async function LatchStatusPage({ params, searchParams }: PageProps<"/status/[kind]/[address]">) {
  const { kind, address } = await params;
  const sp = await searchParams;
  if (!isKind(kind) || !isAddress(address)) notFound();
  const network: NetworkName = sp.network === "mainnet" ? "mainnet" : "testnet";

  let r: ReadResult | null = null;
  let error: string | null = null;
  try {
    r = await readLatch(network, address, kind);
  } catch (e) {
    error = (e as Error).message.split("\n")[0];
  }

  const info = KINDS[kind];
  const href = (n: NetworkName) => `/status/${kind}/${address}?network=${n}`;

  return (
    <>
      <SiteHeader />
      <main id="main" className="sheet-quiet flex-1">
        <div className="mx-auto max-w-[1100px] space-y-8 px-5 py-12 lg:py-16">
          <div>
            <h1 className="display text-[2rem] sm:text-5xl">{info.label}</h1>
            <p className="mt-3 break-all font-mono text-sm text-paper-dim sm:text-base">{address}</p>
            <div className="mt-5 flex flex-wrap items-center gap-4">
              <nav aria-label="Network" className="flex border border-line-strong">
                {(["testnet", "mainnet"] as const).map((n) => (
                  <Link
                    key={n}
                    href={href(n)}
                    aria-current={n === network ? "page" : undefined}
                    className={cx("px-3 py-1.5 text-sm capitalize", n === network ? "bg-paper text-prussian-ink" : "text-paper-dim hover:text-paper")}
                  >
                    {n}
                  </Link>
                ))}
              </nav>
              <a href={explorer(network, "address", address)} target="_blank" rel="noreferrer" className="text-sm underline decoration-line-strong underline-offset-4 hover:decoration-paper">
                Open in the explorer
              </a>
              <Link href={info.doc} className="text-sm underline decoration-line-strong underline-offset-4 hover:decoration-paper">
                How this contract works
              </Link>
            </div>
            <p className="mt-4 text-sm text-paper-dim">Read-only. This page reads the chain when you open it; nothing is signed or sent.</p>
          </div>

          {error || !r ? (
            <Note tone="error">Could not read Robinhood Chain {network}: {error}</Note>
          ) : !r.hasCode ? (
            <Note tone="warn">
              There is no contract at this address on Robinhood Chain {network} (block {r.block.toString()}). Check the network, or that the
              account has been deployed: a predicted address has no code until the factory creates it.
            </Note>
          ) : r.kind !== kind ? (
            <Note tone="warn">
              This is not a {info.label}: its <code className="font-mono">latchKind()</code>{" "}
              {r.kind ? (
                <>
                  says it is a {KINDS[r.kind].label}. <Link className="underline" href={`/status/${r.kind}/${address}?network=${network}`}>Open it as one</Link>.
                </>
              ) : (
                "is missing or does not match any Latch contract. We only show status for contracts that identify as Latch."
              )}
            </Note>
          ) : (
            <Details r={r} kind={kind} />
          )}
        </div>
      </main>
      <SiteFooter />
    </>
  );
}

function Details({ r, kind }: { r: ReadResult; kind: LatchKind }) {
  const now = r.chainTime;
  return (
    <>
      <Panel title="Overview" note={`Block ${r.block.toString()}, chain time ${new Date(Number(now) * 1000).toISOString().slice(0, 19).replace("T", " ")} UTC`}>
        <dl>
          <Row k="Kind">
            <Mark tone="pq">{kind === "hybrid" ? "ML-DSA-44 + SLH-DSA-SHA2-128s" : "ML-DSA-44"}</Mark>
          </Row>
          <Row k="Balance">{eth(r.balance)}</Row>
          {r.account && <Row k="Nonce">{r.account.nonce.toString()}</Row>}
          {r.controller && <Row k="Nonce">{r.controller.nonce.toString()}</Row>}
          {(r.account?.keyHash || r.controller?.keyHash) && (
            <Row k="ML-DSA key hash">
              <Hex value={(r.account?.keyHash ?? r.controller?.keyHash)!} chars={10} />
            </Row>
          )}
          {r.account?.slhPublicKey && (
            <Row k="SLH-DSA public key">
              <Hex value={r.account.slhPublicKey} chars={10} />
            </Row>
          )}
          {r.controller && <Row k="Delay">{dur(r.controller.delay)}</Row>}
        </dl>
      </Panel>

      {r.account && (
        <div className="grid gap-8 lg:grid-cols-2">
          <Panel title="Daily ETH limit">
            <dl>
              <Row k="Limit">{r.account.dailyLimit === BigInt(0) ? "None (unlimited)" : eth(r.account.dailyLimit)}</Row>
              <Row k="Spent today (UTC)">{eth(r.account.spentToday)}</Row>
              <Row k="Left today">
                {r.account.remainingToday === null ? "n/a" : r.account.remainingToday === maxUint256 ? "No limit" : eth(r.account.remainingToday)}
              </Row>
              <Row k="Pending raise">
                {r.account.pendingLimitEta === BigInt(0) ? (
                  "None"
                ) : (
                  <span>
                    To {r.account.pendingLimit === BigInt(0) ? "unlimited" : eth(r.account.pendingLimit)}, can apply from {when(r.account.pendingLimitEta, now)}
                  </span>
                )}
              </Row>
            </dl>
            <p className="mt-3 text-sm text-paper-dim">The limit counts native ETH sent by the account&rsquo;s calls. Token transfers are not capped.</p>
          </Panel>
          <Panel title="Guardian recovery">
            <dl>
              <Row k="Guardian">
                {r.account.guardian === zeroAddress ? "None (recovery off)" : <Hex value={r.account.guardian} href={explorer(r.network, "address", r.account.guardian)} />}
              </Row>
              <Row k="Recovery delay">{r.account.recoveryDelay === BigInt(0) ? "n/a" : dur(r.account.recoveryDelay)}</Row>
              <Row k="Pending recovery">
                {r.account.recoveryEta === BigInt(0) || r.account.pendingRecoveryKeyHash === zeroHash ? (
                  "None"
                ) : (
                  <span className="text-sodium">
                    New key <Hex value={r.account.pendingRecoveryKeyHash} /> can be installed from {when(r.account.recoveryEta, now)}. The current key can veto it
                    before then.
                  </span>
                )}
              </Row>
            </dl>
          </Panel>
        </div>
      )}

      {r.controller && (
        <Panel title="Queued changes" note="Newest first, from Queued events">
          {r.controller.ops.length === 0 ? (
            <p className="text-paper-dim">No queued changes found{r.logSource?.kind === "rpc" ? ` in blocks ${r.logSource.from}–${r.logSource.to}` : ""}.</p>
          ) : (
            <ul className="divide-y divide-line">
              {r.controller.ops.map((o) => {
                const ready = o.status === "queued" && now >= o.eta;
                const expired = o.status === "queued" && now >= o.eta + BigInt(14 * 86400);
                return (
                  <li key={o.opId} className="space-y-1 py-3">
                    <div className="flex flex-wrap items-center gap-2">
                      {o.status === "done" ? (
                        <Mark tone="ok">Executed</Mark>
                      ) : o.status === "cancelled" ? (
                        <Mark tone="muted">Cancelled</Mark>
                      ) : expired ? (
                        <Mark tone="muted">Expired</Mark>
                      ) : ready ? (
                        <Mark tone="pq">Ready to execute</Mark>
                      ) : (
                        <Mark tone="muted">Waiting</Mark>
                      )}
                      <span className="text-sm">
                        Target <Hex value={o.target} href={explorer(r.network, "address", o.target)} />
                        {o.value > BigInt(0) ? `, value ${eth(o.value)}` : ""}
                      </span>
                    </div>
                    <p className="text-sm text-paper-dim">
                      Op <Hex value={o.opId} />. Eta {when(o.eta, now)}.
                    </p>
                    <p className="hex break-all text-xs text-paper-dim">{o.data.length > 140 ? `${o.data.slice(0, 140)}…` : o.data}</p>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      )}

      <Panel title="Recent events" note={sourceNote(r)}>
        {r.events.length === 0 ? (
          <p className="text-paper-dim">No events found{r.logSource?.kind === "none" ? `: ${r.logSource.error}` : "."}</p>
        ) : (
          <ul className="divide-y divide-line text-sm">
            {r.events.map((e, i) => (
              <li key={i} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                <span>
                  <span className="font-semibold">{e.name}</span> <span className="text-paper-dim">{summary(e.name, e.args)}</span>
                </span>
                <span className="text-paper-dim">
                  block {e.block.toString()}
                  {e.tx && (
                    <>
                      {" "}
                      <Hex value={e.tx} chars={4} href={explorer(r.network, "tx", e.tx)} />
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}

function sourceNote(r: ReadResult) {
  const s = r.logSource;
  if (!s) return undefined;
  if (s.kind === "explorer") return "From the explorer's log API";
  if (s.kind === "rpc") return `RPC logs, blocks ${s.from}–${s.to}`;
  return "Logs unavailable";
}

function summary(name: string, a: Record<string, unknown>) {
  const big = (k: string) => (typeof a[k] === "bigint" ? (a[k] as bigint) : BigInt(0));
  switch (name) {
    case "Executed":
      return "nonce" in a ? `nonce ${big("nonce")}, ${big("calls")} call(s), ${eth(big("value"))}` : `op ${String(a.opId).slice(0, 10)}…`;
    case "Queued":
      return `op ${String(a.opId).slice(0, 10)}…`;
    case "Cancelled":
      return `op ${String(a.opId).slice(0, 10)}…`;
    case "RecoveryInitiated":
      return `new key ${String(a.newKeyHash).slice(0, 10)}…`;
    case "DailyLimitScheduled":
      return `raise to ${big("newLimit") === BigInt(0) ? "unlimited" : eth(big("newLimit"))}`;
    default:
      return "";
  }
}
