import Link from "next/link";
import type { NetworkName } from "@/lib/latch/chains";
import { explorer } from "@/lib/latch/chains";
import type { Plan, StepStatus } from "@/lib/plan";
import { Copy, Hex, Mark } from "@/components/ui";
import { cx } from "./cx";

const STEP_TONE: Record<StepStatus, "ok" | "pq" | "muted" | "ecdsa"> = { done: "ok", ready: "pq", blocked: "ecdsa", "n/a": "muted" };
const STEP_WORD: Record<StepStatus, string> = { done: "Done", ready: "Ready", blocked: "Blocked", "n/a": "Not needed" };

export function RecipeList({ plan, compact = false }: { plan: Plan; compact?: boolean }) {
  const list = compact ? plan.recipes.filter((r) => r.key === plan.recommended) : plan.recipes;
  if (!list.length) return <p className="text-paper-dim">No recipe needed: no ECDSA key holds owner, admin or value here.</p>;
  return (
    <ul className="grid gap-3 md:grid-cols-2">
      {list.map((r) => {
        const rec = r.key === plan.recommended;
        return (
          <li key={r.key} className={cx("border p-3", rec ? "border-paper" : "border-line", !r.applicable && "opacity-70")}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="wide font-semibold">{r.name}</span>
              {rec ? <Mark tone="pq">Recommended</Mark> : !r.applicable && <Mark tone="muted">Not for this one</Mark>}
            </div>
            <p className="mt-1 text-sm text-paper-dim">{r.summary}</p>
            <p className="mt-1 text-sm">{r.reason}</p>
          </li>
        );
      })}
    </ul>
  );
}

export function PlanSteps({
  plan,
  network,
  overrides,
}: {
  plan: Plan;
  network: NetworkName;
  overrides?: Partial<Record<string, StepStatus>>;
}) {
  return (
    <ol className="space-y-0 border-l border-line-strong">
      {plan.steps.map((s, i) => {
        const status = overrides?.[s.key] ?? s.status;
        return (
          <li key={s.key} className="relative pb-5 pl-6 last:pb-0">
            <span
              aria-hidden
              className={cx(
                "absolute -left-[7px] top-1 h-3.5 w-3.5 border",
                status === "done" ? "border-frost bg-frost" : status === "ready" ? "border-paper bg-prussian-deep" : "border-line-strong bg-prussian-deep",
              )}
            />
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-paper-dim tabular-nums">{i + 1}.</span>
              <h3 className="font-semibold">{s.title}</h3>
              <Mark tone={STEP_TONE[status]}>{STEP_WORD[status]}</Mark>
            </div>
            <p className="mt-1 text-sm text-paper-dim">{s.detail}</p>
            {s.txs && s.txs.length > 0 && (
              <ul className="mt-2 space-y-2">
                {s.txs.map((t, k) => (
                  <li key={k} className="border border-line p-2 text-sm">
                    <div className="font-medium">{t.label}</div>
                    <div className="mt-1 grid gap-x-3 gap-y-0.5 sm:grid-cols-[auto_1fr]">
                      <span className="text-paper-dim">From</span>
                      {t.from.startsWith("0x") ? <Hex value={t.from} href={explorer(network, "address", t.from)} /> : <span className="hex">{t.from}</span>}
                      <span className="text-paper-dim">To</span>
                      {t.to.startsWith("0x") ? <Hex value={t.to} href={explorer(network, "address", t.to)} /> : <span className="hex">{t.to}</span>}
                      {t.data !== "0x" && (
                        <>
                          <span className="text-paper-dim">Data</span>
                          <span className="flex min-w-0 items-baseline gap-3">
                            <span className="hex min-w-0 break-all">{t.data}</span>
                            <Copy text={t.data} />
                          </span>
                        </>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {s.commands?.map((c) => (
              <div key={c} className="mt-2 flex items-start gap-3 border border-line bg-prussian-ink/60 px-3 py-2">
                <code className="hex min-w-0 flex-1 break-all text-paper">{c}</code>
                <Copy text={c} />
              </div>
            ))}
            {s.link && (
              <Link href={s.link.href} className="mt-2 inline-block text-sm underline underline-offset-4 hover:text-white">
                {s.link.label}
              </Link>
            )}
          </li>
        );
      })}
    </ol>
  );
}

export function RiskList({ risks }: { risks: string[] }) {
  return (
    <ul className="list-disc space-y-1 pl-5 text-sm text-paper-dim marker:text-sodium">
      {risks.map((r) => (
        <li key={r}>{r}</li>
      ))}
    </ul>
  );
}
