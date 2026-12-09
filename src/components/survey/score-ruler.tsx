// Exposure score drawn as a drafting ruler: 0 to 100 with ticks, a filled run up to the score and a pointer.
export function ScoreRuler({ score, compact = false }: { score: number; compact?: boolean }) {
  const s = Math.max(0, Math.min(100, Math.round(score)));
  const W = 400;
  const x = (v: number) => 10 + (v / 100) * (W - 20);
  const tone = s >= 80 ? "var(--signal)" : s > 0 ? "var(--sodium)" : "var(--frost)";
  const word = s === 0 ? "no ECDSA key in control" : s < 40 ? "low" : s < 70 ? "elevated" : s < 85 ? "high" : "severe";
  return (
    <figure className="m-0">
      {!compact && (
        <div className="flex items-baseline gap-3">
          <span className="display text-5xl tabular-nums" style={{ color: tone }}>
            {s}
          </span>
          <span className="text-paper-dim">/ 100, {word}</span>
        </div>
      )}
      <svg viewBox={`0 0 ${W} 46`} className="mt-2 block h-auto w-full max-w-[520px] text-paper" role="img" aria-label={`Exposure score ${s} out of 100 (${word})`}>
        <line x1={x(0)} y1={22} x2={x(100)} y2={22} stroke="currentColor" strokeOpacity={0.5} />
        <rect x={x(0)} y={17} width={x(s) - x(0)} height={10} fill={tone} />
        {Array.from({ length: 21 }, (_, i) => i * 5).map((v) => (
          <line key={v} x1={x(v)} x2={x(v)} y1={v % 50 === 0 ? 8 : v % 10 === 0 ? 12 : 15} y2={17} stroke="currentColor" strokeOpacity={0.7} />
        ))}
        {[0, 25, 50, 75, 100].map((v) => (
          <text key={v} x={x(v)} y={42} fontSize={10} textAnchor="middle" fill="currentColor" opacity={0.75}>
            {v}
          </text>
        ))}
        <path d={`M${x(s)} 28 l-5 7 h10 z`} fill={tone} />
      </svg>
    </figure>
  );
}
