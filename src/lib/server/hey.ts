import "server-only";
// HEY Research Lab's Partner Card (https://heyresearch.xyz/developers/partners): is anyone building the project behind
// a Robinhood Chain contract? Public, keyless, CORS-open; answers may be cached for 60 s. HEY's display rules are
// applied in the UI (src/components/survey/hey-card.tsx): print its labels in its words, null is "not measured", a
// 404 or any error prints nothing, and its record is never mixed into Latch's exposure score.

const BASE = "https://heyresearch.xyz/api/v1/builder";
const INTEGRATION = "latch/0.1.0";
const TTL_MS = 60_000;

export type HeyShip = {
  title: string;
  url: string | null;
  timestamp: string | null;
  kind: string | null;
  evidence_id: string | null;
  evidence_link: string | null;
};

export type HeyBuilderCard = {
  contract_address: string;
  chain_id: number;
  hey_project_name: string | null;
  hey_status: string | null;
  hey_status_label: string | null;
  hey_status_help: string | null;
  activity_measured: boolean | null;
  activity_applies_to_token: boolean | null;
  verified_builder: boolean | null;
  shows_verified_builder: boolean | null;
  token_verification_label: string | null;
  latest_meaningful_ship: HeyShip | null;
  meaningful_ships_30d: number | null;
  latest_change: { summary: string | null; occurred_at: string | null; precision: string | null } | null;
  project_link: string | null;
  as_of: string | null;
  disclaimer: string | null;
};

const cache = new Map<string, { at: number; card: HeyBuilderCard | null }>();
const inflight = new Map<string, Promise<HeyBuilderCard | null>>();

function pick(j: Record<string, unknown>): HeyBuilderCard {
  const s = (k: string) => (typeof j[k] === "string" ? (j[k] as string) : null);
  const b = (k: string) => (typeof j[k] === "boolean" ? (j[k] as boolean) : null);
  const ship = j.latest_meaningful_ship as Record<string, unknown> | null | undefined;
  const change = j.latest_change as Record<string, unknown> | null | undefined;
  const str = (o: Record<string, unknown>, k: string) => (typeof o[k] === "string" ? (o[k] as string) : null);
  return {
    contract_address: String(j.contract_address ?? ""),
    chain_id: Number(j.chain_id ?? 4663),
    hey_project_name: s("hey_project_name"),
    hey_status: s("hey_status"),
    hey_status_label: s("hey_status_label"),
    hey_status_help: s("hey_status_help"),
    activity_measured: b("activity_measured"),
    activity_applies_to_token: b("activity_applies_to_token"),
    verified_builder: b("verified_builder"),
    shows_verified_builder: b("shows_verified_builder"),
    token_verification_label: s("token_verification_label"),
    latest_meaningful_ship:
      ship && typeof ship.title === "string"
        ? {
            title: ship.title,
            url: str(ship, "url"),
            timestamp: str(ship, "timestamp"),
            kind: str(ship, "kind"),
            evidence_id: str(ship, "evidence_id"),
            evidence_link: str(ship, "evidence_link"),
          }
        : null,
    meaningful_ships_30d: typeof j.meaningful_ships_30d === "number" ? j.meaningful_ships_30d : null,
    latest_change: change
      ? { summary: str(change, "summary"), occurred_at: str(change, "occurred_at"), precision: str(change, "precision") }
      : null,
    project_link: s("project_link"),
    as_of: s("as_of"),
    disclaimer: s("disclaimer"),
  };
}

async function fetchCard(address: string): Promise<HeyBuilderCard | null> {
  try {
    const res = await fetch(`${BASE}?chain=4663&token=${address}`, {
      headers: { "x-hey-integration": INTEGRATION, accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
    });
    // 404 = HEY has no project for this contract; 400, 429 and 5xx print nothing as well.
    if (!res.ok) return null;
    const j = (await res.json()) as Record<string, unknown>;
    return j && typeof j === "object" && !("error" in j) ? pick(j) : null;
  } catch {
    return null;
  }
}

/** The Partner Card for a Robinhood Chain mainnet contract, or null when HEY has none (or could not be reached). */
export async function heyBuilderCard(address: string): Promise<HeyBuilderCard | null> {
  const key = address.toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.card;
  const running = inflight.get(key);
  if (running) return running;
  const p = fetchCard(key).then((card) => {
    cache.set(key, { at: Date.now(), card });
    if (cache.size > 2000) for (const [k, v] of cache) if (Date.now() - v.at > TTL_MS) cache.delete(k);
    inflight.delete(key);
    return card;
  });
  inflight.set(key, p);
  return p;
}
