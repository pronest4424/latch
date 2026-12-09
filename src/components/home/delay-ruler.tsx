"use client";
// Drafting-style ruler for the controller's timelock: queue, the public wait, then the window to execute.
import { useId, useState } from "react";
import { formatDelay } from "@/lib/inspect/inspect";

const STOPS = [3600, 6 * 3600, 86400, 2 * 86400, 7 * 86400, 14 * 86400, 30 * 86400];
const GRACE = 14 * 86400;

export function DelayRuler() {
  const [i, setI] = useState(3);
  const id = useId();
  const delay = STOPS[i];
  const total = delay + GRACE;
  const pct = (delay / total) * 100;
  const now = new Date();
  const eta = new Date(now.getTime() + delay * 1000);
  const fmt = (d: Date) => d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

  return (
    <div>
      <label htmlFor={id} className="text-sm text-paper-dim">
        Public wait before an admin change can run: <strong className="text-paper">{formatDelay(delay)}</strong>
      </label>
      <input
        id={id}
        type="range"
        min={0}
        max={STOPS.length - 1}
        step={1}
        value={i}
        onChange={(e) => setI(Number(e.target.value))}
        className="mt-3 w-full accent-[#ffb020]"
        aria-valuetext={formatDelay(delay)}
      />
      <div className="mt-1 flex justify-between text-xs text-paper-dim">
        <span>1 hour</span>
        <span>30 days</span>
      </div>

      <svg viewBox="0 0 600 120" className="mt-8 w-full" role="img" aria-label={`Queued now, executable from ${fmt(eta)}, expires 14 days later`}>
        <g stroke="currentColor" fill="none">
          <line x1="20" y1="60" x2="580" y2="60" strokeOpacity="0.6" />
          <rect x="20" y="48" width={(560 * pct) / 100} height="24" fill="rgba(255,176,32,0.16)" stroke="#ffb020" />
          <rect x={20 + (560 * pct) / 100} y="48" width={560 - (560 * pct) / 100} height="24" fill="rgba(238,243,251,0.08)" strokeOpacity="0.6" />
          {/* dimension line */}
          <line x1="20" y1="96" x2={20 + (560 * pct) / 100} y2="96" strokeOpacity="0.8" />
          <line x1="20" y1="90" x2="20" y2="102" />
          <line x1={20 + (560 * pct) / 100} y1="90" x2={20 + (560 * pct) / 100} y2="102" />
          <line x1="20" y1="30" x2="20" y2="48" strokeDasharray="3 3" />
          <line x1={20 + (560 * pct) / 100} y1="30" x2={20 + (560 * pct) / 100} y2="48" strokeDasharray="3 3" />
          <line x1="580" y1="30" x2="580" y2="48" strokeDasharray="3 3" />
        </g>
        <g fill="currentColor" fontSize="12" fontFamily="var(--font-archivo)">
          <text x="20" y="22">queued, now</text>
          <text x={Math.min(20 + (560 * pct) / 100 + 4, 440)} y={pct < 22 ? 42 : 22}>
            can run {fmt(eta)}
          </text>
          <text x="580" y="22" textAnchor="end" opacity="0.7">
            {pct < 75 ? "expires +14 days" : ""}
          </text>
          <text x={20} y="114" fill="#ffb020">
            {formatDelay(delay)} in which anyone can read the change and leave
          </text>
        </g>
      </svg>
    </div>
  );
}
