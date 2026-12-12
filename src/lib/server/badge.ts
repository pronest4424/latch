import "server-only";
// Authority badge: a small SVG that says what the inspector found for a contract, for READMEs and sites. The text
// states facts from the report (how many ECDSA keys sit at the bottom of the authority graph, or that every path
// ends in a post-quantum key) and the exposure score. It never says "secure" or "audited".
import { getAddress } from "viem";
import type { InspectResult } from "../inspect/inspect";
import { CHAINS, type NetworkName } from "../latch/chains";
import { getDb } from "./db";
import type { StoredInspection } from "./inspections";

/** A stored report younger than this is reused instead of reading the chain again. */
export const BADGE_FRESH_MS = 60 * 60_000;

export function storedReport(network: NetworkName, address: string, maxAgeMs = BADGE_FRESH_MS): StoredInspection | null {
  const row = getDb()
    .prepare("SELECT id, result FROM inspections WHERE network = ? AND address = ? AND created_at > ? ORDER BY created_at DESC LIMIT 1")
    .get(network, getAddress(address), new Date(Date.now() - maxAgeMs).toISOString()) as { id: string; result: string } | undefined;
  return row ? { ...(JSON.parse(row.result) as InspectResult), id: row.id } : null;
}

type Tone = "pq" | "ecdsa" | "exposed" | "none" | "muted";
const TONES: Record<Tone, { bg: string; fg: string }> = {
  pq: { bg: "#eef3fb", fg: "#0a2149" },
  ecdsa: { bg: "#ffb020", fg: "#0a2149" },
  exposed: { bg: "#ff6a55", fg: "#0a2149" },
  none: { bg: "#a9c1e6", fg: "#0a2149" },
  muted: { bg: "#5b6b84", fg: "#ffffff" },
};

export function badgeForReport(r: InspectResult): string {
  const ecdsa = r.nodes.filter((n) => n.kind === "eoa");
  const exposed = ecdsa.filter((n) => n.exposure === "ecdsa-exposed").length;
  const pq = r.nodes.filter((n) => n.exposure === "pq").length;
  const target = r.nodes.find((n) => n.address === r.target);
  let text: string;
  let tone: Tone;
  if (target?.kind === "eoa") {
    text = "wallet key (ECDSA)";
    tone = exposed ? "exposed" : "ecdsa";
  } else if (ecdsa.length) {
    text = `${ecdsa.length} ECDSA key${ecdsa.length === 1 ? "" : "s"} in control`;
    tone = exposed ? "exposed" : "ecdsa";
  } else if (pq) {
    text = "post-quantum keys only";
    tone = "pq";
  } else {
    text = "no admin key found";
    tone = "none";
  }
  const day = r.checkedAt.slice(0, 10);
  const title = `Latch authority inspection of ${r.target} on ${CHAINS[r.network].name} (${r.network}), block ${r.block}, ${day}: ${r.summary} Exposure score ${r.score} of 100. A heuristic from public chain data, not an audit.`;
  return badgeSvg("latch authority", `${text} · exposure ${r.score}/100`, tone, title);
}

export function messageBadge(message: string): string {
  return badgeSvg("latch authority", message, "muted", `Latch authority badge: ${message}`);
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Approximate width of 11px Verdana, the badge font; textLength makes the text fit the box exactly anyway. */
function textWidth(s: string) {
  let w = 0;
  for (const ch of s) w += /[il.,:;'|!·]/.test(ch) ? 3.5 : /[ frtj()/\-]/.test(ch) ? 4.6 : /[mwMW]/.test(ch) ? 10 : /[A-Z0-9]/.test(ch) ? 7.5 : 6.6;
  return Math.ceil(w);
}

function badgeSvg(left: string, right: string, tone: Tone, title: string): string {
  const lw = textWidth(left) + 14;
  const rw = textWidth(right) + 14;
  const w = lw + rw;
  const t = TONES[tone];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="20" role="img" aria-label="${esc(`${left}: ${right}`)}">
<title>${esc(title)}</title>
<rect width="${lw}" height="20" fill="#0a2149"/>
<rect x="${lw}" width="${rw}" height="20" fill="${t.bg}"/>
<g font-family="Verdana,DejaVu Sans,Geneva,sans-serif" font-size="11" text-anchor="middle">
<text x="${lw / 2}" y="14" fill="#eef3fb" textLength="${lw - 14}" lengthAdjust="spacingAndGlyphs">${esc(left)}</text>
<text x="${lw + rw / 2}" y="14" fill="${t.fg}" textLength="${rw - 14}" lengthAdjust="spacingAndGlyphs">${esc(right)}</text>
</g>
</svg>`;
}
