// The authority graph as a blueprint drawing: the target on the right, authorities flowing in from the left,
// each edge labelled with the power it carries. Amber = ECDSA key, white fill = post-quantum key,
// outlined = Safe / timelock / owned contract (inherits from its own keys).
import type { AuthorityNode, InspectResult } from "@/lib/inspect/inspect";
import { explorer } from "@/lib/latch/chains";

const BOX_W = 216;
const BOX_H = 64;
const COL_GAP = 200;
const ROW_GAP = 26;
const PAD = 16;

type Placed = AuthorityNode & { x: number; y: number; depth: number };

export function layoutGraph(r: InspectResult) {
  const depth = new Map<string, number>([[r.target, 0]]);
  // Longest-path layering over reversed edges (authority flows toward the target), bounded for safety.
  for (let pass = 0; pass < 8; pass++) {
    let changed = false;
    for (const e of r.edges) {
      const d = depth.get(e.to);
      if (d === undefined) continue;
      if ((depth.get(e.from) ?? -1) < d + 1 && d + 1 <= 6) {
        depth.set(e.from, d + 1);
        changed = true;
      }
    }
    if (!changed) break;
  }
  for (const n of r.nodes) if (!depth.has(n.address)) depth.set(n.address, 1);
  const maxDepth = Math.max(0, ...depth.values());
  const cols: AuthorityNode[][] = Array.from({ length: maxDepth + 1 }, () => []);
  for (const n of r.nodes) cols[depth.get(n.address)!].push(n);
  const rows = Math.max(1, ...cols.map((c) => c.length));
  const height = PAD * 2 + rows * BOX_H + (rows - 1) * ROW_GAP;
  const width = PAD * 2 + (maxDepth + 1) * BOX_W + maxDepth * COL_GAP;
  const placed = new Map<string, Placed>();
  cols.forEach((col, d) => {
    const colH = col.length * BOX_H + (col.length - 1) * ROW_GAP;
    const top = (height - colH) / 2;
    col.forEach((n, i) => {
      placed.set(n.address, { ...n, depth: d, x: width - PAD - BOX_W - d * (BOX_W + COL_GAP), y: top + i * (BOX_H + ROW_GAP) });
    });
  });
  // One line per (from, to) pair; several powers are joined.
  const pairs = new Map<string, { from: Placed; to: Placed; powers: string[] }>();
  for (const e of r.edges) {
    const from = placed.get(e.from);
    const to = placed.get(e.to);
    if (!from || !to) continue;
    const k = e.from + e.to;
    const p = pairs.get(k);
    if (p) {
      if (!p.powers.includes(e.power)) p.powers.push(e.power);
    } else pairs.set(k, { from, to, powers: [e.power] });
  }
  return { width, height, nodes: [...placed.values()], links: [...pairs.values()] };
}

function exposureLine(n: AuthorityNode) {
  switch (n.exposure) {
    case "ecdsa-exposed":
      return "ECDSA, public key on-chain";
    case "ecdsa-hidden":
      return "ECDSA, not yet exposed";
    case "pq":
      return "post-quantum key";
    case "inherits":
      return "inherits its keys";
    case "none":
      return "no one";
    default:
      return n.kind === "contract" ? "contract" : "unknown";
  }
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

export function AuthorityGraph({ r }: { r: InspectResult }) {
  const g = layoutGraph(r);
  return (
    <figure className="m-0">
      <div className="overflow-x-auto border border-line bg-prussian-deep/70" tabIndex={0} aria-label="Authority graph, scrolls sideways">
        <svg
          width={g.width}
          height={g.height}
          viewBox={`0 0 ${g.width} ${g.height}`}
          role="img"
          aria-labelledby="graph-title"
          className="block text-paper"
          style={{ minWidth: g.width }}
        >
          <title id="graph-title">{`Authority graph for ${r.target}: ${r.summary}`}</title>
          <defs>
            <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0 0 L10 5 L0 10 z" fill="currentColor" />
            </marker>
          </defs>
          {g.links.map((l) => {
            const x1 = l.from.x + BOX_W;
            const y1 = l.from.y + BOX_H / 2;
            const x2 = l.to.x;
            const y2 = l.to.y + BOX_H / 2;
            const mx = (x1 + x2) / 2;
            const amber = l.from.kind === "eoa";
            const label = clip(l.powers.join(", "), 30);
            return (
              <g key={l.from.address + l.to.address} className={amber ? "text-sodium" : "text-paper"}>
                <path d={`M${x1} ${y1} C${mx} ${y1}, ${mx} ${y2}, ${x2 - 2} ${y2}`} fill="none" stroke="currentColor" strokeWidth={1.2} markerEnd="url(#arrow)" opacity={0.9} />
                <text x={x1 + 8} y={y1 - 7} fontSize={11} fill="currentColor">
                  <title>{l.powers.join(", ")}</title>
                  {label}
                </text>
              </g>
            );
          })}
          {g.nodes.map((n) => {
            const isTarget = n.address === r.target;
            const pq = n.exposure === "pq";
            const ecdsa = n.kind === "eoa";
            const outlined = n.kind === "safe" || n.kind === "timelock" || n.kind === "proxy-admin" || n.kind === "contract";
            const stroke = ecdsa ? "var(--sodium)" : n.kind === "renounced" ? "var(--paper-dim)" : "var(--paper)";
            const fill = pq ? "var(--paper)" : ecdsa ? "rgba(255,176,32,0.14)" : "var(--prussian-deep)";
            const ink = pq ? "var(--prussian-ink)" : ecdsa ? "var(--sodium)" : "var(--paper)";
            return (
              <a key={n.address} href={explorer(r.network, "address", n.address)} target="_blank" rel="noreferrer">
                <title>{`${n.label} ${n.address}\n${n.detail.join("\n")}`}</title>
                {isTarget && <rect x={n.x - 4} y={n.y - 4} width={BOX_W + 8} height={BOX_H + 8} fill="none" stroke="var(--paper)" strokeWidth={0.8} />}
                <rect
                  x={n.x}
                  y={n.y}
                  width={BOX_W}
                  height={BOX_H}
                  fill={fill}
                  stroke={stroke}
                  strokeWidth={outlined || isTarget ? 1.4 : 1.2}
                  strokeDasharray={n.kind === "renounced" ? "4 3" : undefined}
                />
                <text x={n.x + 10} y={n.y + 19} fontSize={12.5} fontWeight={650} fill={ink}>
                  {clip(n.label, 30)}
                </text>
                <text x={n.x + 10} y={n.y + 36} fontSize={11} fill={ink} opacity={0.92}>
                  {exposureLine(n)}
                  {ecdsa && n.txCount !== undefined ? ` (${n.txCount} tx)` : ""}
                </text>
                <text x={n.x + 10} y={n.y + 53} fontSize={11} fill={ink} opacity={0.8} style={{ fontFamily: "var(--font-mono)" }}>
                  {n.address.slice(0, 10)}…{n.address.slice(-6)}
                </text>
              </a>
            );
          })}
        </svg>
      </div>
      <figcaption className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm text-paper-dim">
        <Legend swatch="border-sodium bg-sodium/15">ECDSA key (amber)</Legend>
        <Legend swatch="border-paper bg-paper">Post-quantum key</Legend>
        <Legend swatch="border-paper">Safe, timelock or contract (inherits its keys)</Legend>
        <Legend swatch="border-paper-dim border-dashed">Renounced</Legend>
        <span>Each box links to the explorer.</span>
      </figcaption>
    </figure>
  );
}

function Legend({ swatch, children }: { swatch: string; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span aria-hidden className={`inline-block h-3 w-5 border ${swatch}`} />
      {children}
    </span>
  );
}
