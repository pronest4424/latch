import type { ReadinessStatus } from "@/lib/readiness";
import { Mark } from "@/components/ui";

export const LADDER: { key: ReadinessStatus; label: string; text: string }[] = [
  { key: "not-started", label: "Not started", text: "No official proposal or roadmap found." },
  { key: "planned", label: "Planned", text: "A roadmap, statement or draft proposal exists; nothing public is running." },
  { key: "in-progress", label: "In progress", text: "Some post-quantum signing is live, on a public testnet, or scheduled for a named upgrade." },
  { key: "ready", label: "Ready", text: "Users can hold funds under a post-quantum key natively, and consensus does not depend on a vulnerable signature." },
];

export const ladderIndex = (s: ReadinessStatus) => Math.max(0, LADDER.findIndex((l) => l.key === s));

/** Four rungs, filled up to the chain's status. Drawn, not a progress bar. */
export function Ladder({ status, className }: { status: ReadinessStatus; className?: string }) {
  const at = ladderIndex(status);
  return (
    <svg viewBox="0 0 92 16" width={92} height={16} className={className} role="img" aria-label={`Status ${LADDER[at].label}, step ${at + 1} of 4`}>
      <line x1={0} y1={15.5} x2={92} y2={15.5} stroke="currentColor" strokeOpacity={0.4} />
      {LADDER.map((l, i) => {
        const h = 4 + i * 3.6;
        return (
          <rect
            key={l.key}
            x={2 + i * 23}
            y={15 - h}
            width={18}
            height={h}
            fill={i <= at ? (status === "ready" ? "var(--paper)" : "var(--paper-dim)") : "none"}
            stroke="currentColor"
            strokeOpacity={i <= at ? 0 : 0.5}
          />
        );
      })}
    </svg>
  );
}

export function ReadinessMark({ status }: { status: ReadinessStatus }) {
  const l = LADDER[ladderIndex(status)];
  return <Mark tone={status === "ready" ? "pq" : status === "in-progress" ? "ok" : status === "planned" ? "muted" : "ecdsa"}>{l.label}</Mark>;
}

export const PATH_LABEL: Record<string, string> = {
  native: "Native post-quantum accounts",
  "smart-account": "Smart account possible",
  partial: "Partial",
  none: "No user path",
};
