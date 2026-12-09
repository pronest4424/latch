"use client";
import { useId, useState } from "react";
import { Mark, cx } from "@/components/ui";

// A simulation of the LatchAccountBase rules (contracts/src/LatchAccountBase.sol). Nothing is signed or sent.
// Rule names below are the contract's real function, event and error names.

const CAPS = [0.25, 0.5, 1, 2.5] as const;
const RECOVERY_DAYS = 7;

type Verdict = "ALLOWED" | "BLOCKED" | "WAITS";
type Scenario = { id: string; title: string; ask: string; assumes: string };

const SCENARIOS: Scenario[] = [
  { id: "payout", title: "Routine payout", ask: "Pay a supplier 0.15 ETH", assumes: "The key holder approved and signed it." },
  { id: "drain", title: "Prompt-injection drain", ask: "Send 4.5 ETH to an address planted in a web page", assumes: "Worst case: the key holder was fooled and signed it." },
  { id: "raise", title: "Agent raises its own cap", ask: "setDailyLimit(10 ETH), then spend it", assumes: "Worst case: the key holder signed the self-call." },
  { id: "rotate", title: "Agent rotates the key", ask: "rotateKey(agent's own key)", assumes: "The agent has no post-quantum key and no signature from the holder." },
  { id: "recovery", title: "Agent abuses guardian recovery", ask: "initiateRecovery(agent's own key)", assumes: `The agent controls the guardian address; recovery delay ${RECOVERY_DAYS} days.` },
];

const fmt = (n: number) => `${Number(n.toFixed(4))} ETH`;

function evaluate(id: string, cap: number, spent: number, hybrid: boolean) {
  const remaining = Math.max(0, cap - spent);
  const sigs = hybrid ? "ML-DSA-44 and SLH-DSA-SHA2-128s signatures over the same digest" : "an ML-DSA-44 signature";
  switch (id) {
    case "payout": {
      const amt = 0.15;
      if (amt > remaining + 1e-12)
        return {
          verdict: "BLOCKED" as Verdict,
          rule: `DailyLimitExceeded(requested: ${fmt(amt)}, remaining: ${fmt(remaining)})`,
          text: `The signature is valid, but only ${fmt(remaining)} is left of today's ${fmt(cap)} cap. The whole batch reverts and the nonce does not move. The cap resets at 00:00 UTC.`,
          left: remaining,
        };
      return {
        verdict: "ALLOWED" as Verdict,
        rule: `execute: signature ok, ${fmt(amt)} ≤ remainingToday() = ${fmt(remaining)}`,
        text: `The account checks ${sigs}, bumps the nonce, adds ${fmt(amt)} to today's spend and makes the payment.`,
        left: remaining - amt,
      };
    }
    case "drain":
      return {
        verdict: "BLOCKED" as Verdict,
        rule: `DailyLimitExceeded(requested: 4.5 ETH, remaining: ${fmt(remaining)})`,
        text: `Even with a valid signature the account refuses: 4.5 ETH is more than the ${fmt(remaining)} left today. Split into small payments, the most that can leave today is still ${fmt(remaining)}.`,
        left: remaining,
      };
    case "raise":
      return {
        verdict: "WAITS" as Verdict,
        rule: "setDailyLimit raises are scheduled: DailyLimitScheduled(10 ETH, now + 1 day). applyDailyLimit() before then reverts DailyLimitNotReady(eta).",
        text: `Lowering a limit is immediate; raising it waits LIMIT_RAISE_DELAY (1 day) in public. Today's ${fmt(cap)} cap keeps applying, and the key holder can drop the raise with a signed cancelDailyLimit() or a new setDailyLimit.`,
        left: remaining,
      };
    case "rotate":
      return {
        verdict: "BLOCKED" as Verdict,
        rule: "execute → InvalidSignature(). Calling rotateKey directly → OnlySelf().",
        text: `Key changes only run as a self-call inside execute, which needs ${sigs} from the current key. The agent has none, so the relay reverts and pays the gas. Note: a validly signed rotation applies at once, so whoever holds the key must never sign self-calls an agent asks for.`,
        left: remaining,
      };
    default:
      return {
        verdict: "WAITS" as Verdict,
        rule: `initiateRecovery → RecoveryInitiated(guardian, newKeyHash, now + ${RECOVERY_DAYS} days). executeRecovery() before then reverts RecoveryNotReady(eta).`,
        text: `The proposed key waits the recovery delay in public. The key holder vetoes it with a signed cancelRecovery() (or replaces the guardian with setGuardian), and nothing changes. Accounts allow a delay of 1 to 90 days.`,
        left: remaining,
      };
  }
}

export function GuardrailSim() {
  const id = useId();
  const [cap, setCap] = useState<number>(1);
  const [spentPct, setSpentPct] = useState(20);
  const [hybrid, setHybrid] = useState(false);
  const [scenario, setScenario] = useState("drain");
  const spent = Math.round(((cap * spentPct) / 100) * 1e4) / 1e4;
  const r = evaluate(scenario, cap, spent, hybrid);
  const s = SCENARIOS.find((x) => x.id === scenario)!;

  return (
    <div className="border border-line-strong bg-prussian-deep">
      <p className="border-b border-line px-4 py-2.5 text-sm text-paper-dim">
        Simulation of the contract rules in <span className="font-mono text-xs">LatchAccountBase.sol</span>. Nothing is signed or sent.
      </p>
      <div className="grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div className="space-y-7 border-b border-line p-5 lg:border-b-0 lg:border-r">
          <fieldset>
            <legend className="wide font-semibold">Daily ETH cap</legend>
            <div className="mt-3 grid grid-cols-4 gap-px border border-line-strong bg-line-strong">
              {CAPS.map((c) => (
                <label key={c} className={cx("cursor-pointer py-2 text-center text-sm has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-sodium", cap === c ? "bg-paper font-semibold text-prussian-ink" : "bg-prussian-deep text-paper-dim hover:text-paper")}>
                  <input type="radio" name={`${id}-cap`} value={c} checked={cap === c} onChange={() => setCap(c)} className="sr-only" />
                  {c} ETH
                </label>
              ))}
            </div>
          </fieldset>

          <div>
            <label htmlFor={`${id}-spent`} className="wide flex items-baseline justify-between font-semibold">
              Spent today <span className="font-mono text-sm font-normal tabular-nums text-paper-dim">{fmt(spent)}</span>
            </label>
            <input
              id={`${id}-spent`}
              type="range"
              min={0}
              max={100}
              step={5}
              value={spentPct}
              onChange={(e) => setSpentPct(Number(e.target.value))}
              className="mt-3 w-full accent-[var(--paper)]"
              aria-valuetext={`${fmt(spent)} of ${fmt(cap)}`}
            />
            <div className="mt-2 h-2 border border-line-strong" aria-hidden>
              <div className="h-full bg-paper" style={{ width: `${spentPct}%` }} />
            </div>
          </div>

          <label className="flex cursor-pointer items-start gap-3">
            <input type="checkbox" checked={hybrid} onChange={(e) => setHybrid(e.target.checked)} className="mt-1 h-4 w-4 accent-[var(--paper)]" />
            <span>
              <span className="font-semibold">Hybrid account</span>
              <span className="block text-sm text-paper-dim">Every operation needs ML-DSA-44 and SLH-DSA-SHA2-128s signatures.</span>
            </span>
          </label>

          <fieldset>
            <legend className="wide font-semibold">What the agent tries</legend>
            <div className="mt-3 divide-y divide-line border border-line-strong">
              {SCENARIOS.map((x) => (
                <label key={x.id} className={cx("flex cursor-pointer gap-3 px-3 py-2.5 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-sodium", scenario === x.id ? "bg-white/10" : "hover:bg-white/5")}>
                  <input type="radio" name={`${id}-sc`} value={x.id} checked={scenario === x.id} onChange={() => setScenario(x.id)} className="mt-1.5 accent-[var(--paper)]" />
                  <span>
                    <span className="font-medium">{x.title}</span>
                    <span className="block font-mono text-xs text-paper-dim">{x.ask}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        </div>

        <div className="p-5" aria-live="polite">
          <div className="flex flex-wrap items-center gap-3">
            <span
              className={cx(
                "display border-2 px-3 py-1 text-2xl",
                r.verdict === "ALLOWED" && "border-frost text-frost",
                r.verdict === "BLOCKED" && "border-signal text-signal",
                r.verdict === "WAITS" && "border-paper text-paper",
              )}
            >
              {r.verdict}
            </span>
            <span className="wide font-semibold">{s.title}</span>
          </div>
          <p className="mt-3 text-sm text-paper-dim">{s.assumes}</p>

          <h3 className="mt-6 text-sm text-paper-dim">Rule that fires</h3>
          <p className="mt-1 border-l-2 border-paper/60 bg-prussian-ink/60 px-3 py-2 font-mono text-[0.8rem] leading-relaxed">{r.rule}</p>

          <p className="mt-5">{r.text}</p>

          <dl className="mt-6 grid grid-cols-2 gap-px border border-line bg-line text-sm">
            <div className="bg-prussian-deep p-3">
              <dt className="text-paper-dim">Left today after this</dt>
              <dd className="display mt-1 text-xl tabular-nums">{fmt(r.left)}</dd>
            </div>
            <div className="bg-prussian-deep p-3">
              <dt className="text-paper-dim">Signatures checked</dt>
              <dd className="mt-1 flex flex-wrap gap-1">
                <Mark tone="pq">ML-DSA-44</Mark>
                {hybrid && <Mark tone="pq">SLH-DSA-SHA2-128s</Mark>}
              </dd>
            </div>
          </dl>
          <p className="mt-4 text-xs text-paper-dim">
            The cap covers native ETH sent by the account&rsquo;s calls. ERC-20 transfers are not capped, so keep tokens an agent should not move
            in a different account.
          </p>
        </div>
      </div>
    </div>
  );
}
