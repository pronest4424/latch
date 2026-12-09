import { STATUSES, type WorkspaceStatus } from "@/lib/plan";
import { Mark } from "@/components/ui";
import { cx } from "./cx";

export function StatusMark({ status }: { status: WorkspaceStatus }) {
  const s = STATUSES.find((x) => x.key === status);
  const tone = status === "enforced" ? "pq" : status === "needs-recheck" ? "critical" : status === "migration-pending" || status === "ready-to-migrate" ? "ok" : "muted";
  return <Mark tone={tone}>{s?.label ?? status}</Mark>;
}

/** The lifecycle drawn as a track: five stations, with needs-recheck as a branch off enforced. */
export function StatusTrack({ status }: { status: WorkspaceStatus }) {
  const main = STATUSES.filter((s) => s.key !== "needs-recheck");
  const at = status === "needs-recheck" ? main.length - 1 : main.findIndex((s) => s.key === status);
  return (
    <div>
      <ol className="grid grid-cols-5 gap-0" aria-label="Workspace status">
        {main.map((s, i) => (
          <li key={s.key} className="relative" aria-current={s.key === status ? "step" : undefined}>
            <div className="flex items-center">
              <span
                className={cx(
                  "z-10 h-3 w-3 shrink-0 border",
                  i < at || (i === at && status !== "needs-recheck") ? "border-paper bg-paper" : "border-line-strong bg-prussian-deep",
                  i === at && status === "needs-recheck" && "border-signal bg-signal",
                )}
              />
              {i < main.length - 1 && <span className={cx("h-px flex-1", i < at ? "bg-paper" : "bg-line-strong")} />}
            </div>
            <div className={cx("mt-1.5 pr-1 text-[0.72rem] leading-tight sm:text-xs", s.key === status ? "text-paper font-semibold" : "text-paper-dim")}>{s.label}</div>
          </li>
        ))}
      </ol>
      {status === "needs-recheck" && <p className="mt-2 text-sm text-signal">Needs recheck: a re-inspection found an ECDSA key in control again.</p>}
    </div>
  );
}
