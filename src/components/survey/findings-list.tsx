import type { Finding } from "@/lib/inspect/inspect";
import { Mark } from "@/components/ui";

const TONE = { critical: "critical", high: "ecdsa", medium: "ecdsa", info: "muted" } as const;
const WORD = { critical: "Critical", high: "High", medium: "Medium", info: "Info" } as const;

export function FindingsList({ findings }: { findings: Finding[] }) {
  if (!findings.length) return <p className="text-paper-dim">No findings.</p>;
  const counts = (["critical", "high", "medium", "info"] as const).map((l) => [l, findings.filter((f) => f.level === l).length] as const);
  return (
    <div>
      <p className="mb-3 text-sm text-paper-dim">
        {counts
          .filter(([, n]) => n)
          .map(([l, n]) => `${n} ${WORD[l].toLowerCase()}`)
          .join(", ")}
      </p>
      <ul className="divide-y divide-line border-y border-line">
        {findings.map((f, i) => (
          <li key={i} className="grid gap-1 py-3 sm:grid-cols-[96px_1fr] sm:gap-4">
            <div>
              <Mark tone={TONE[f.level]}>{WORD[f.level]}</Mark>
            </div>
            <div>
              <div className="font-semibold">{f.title}</div>
              <p className="mt-0.5 text-sm text-paper-dim">{f.text}</p>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
