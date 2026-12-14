// Exposure providers: "is the public key behind this address already on a chain?" from more than one source.
// Latch's own check is the default; others (Octio, in a pilot) are optional second opinions and never required.
// Pure module: no server imports, so scripts and the server share it.

export type ExposureChain = "robinhood" | "base" | "bitcoin";
export const EXPOSURE_CHAINS: readonly ExposureChain[] = ["robinhood", "base", "bitcoin"];

export type ExposureSource = "latch" | "octio";

/** One provider's answer, normalised. `exposed: false` is never "safe": it only covers what that provider reads. */
export type ExposureOpinion = {
  address: string;
  chain: ExposureChain;
  exposed: true | false | "unknown";
  /** Octio: "certain" | "partial". Latch: "certain" when a transaction was seen, else "partial". */
  confidence: string | number;
  /** Human-readable reasons, "code: detail". */
  reasons: string[];
  /** Native balance behind the key, "<amount> <symbol>", when the provider reports it. */
  balance?: string;
  source: ExposureSource;
  checkedAt: string;
  /** Extra facts some providers give (address type, one-line summary, cost, latency). */
  addressType?: string;
  summary?: string;
  /** CREDIT charged for this answer (Octio), "0" when served from cache or not charged. */
  charged?: string;
  latencyMs?: number;
  fromCache?: boolean;
};

/** When a provider could not answer (no key, out of credit, down). The inspector carries on without it. */
export type ExposureFailure = { source: ExposureSource; error: string; code?: string };

export interface ExposureProvider {
  readonly source: ExposureSource;
  supports(chain: ExposureChain): boolean;
  check(address: string, chain: ExposureChain): Promise<ExposureOpinion>;
}

/** EXPOSURE_PROVIDERS="latch" (default) or "latch,octio". Latch is always on. */
export function parseProviders(raw: string | undefined | null): ExposureSource[] {
  const want = new Set((raw ?? "latch").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean));
  const out: ExposureSource[] = ["latch"];
  if (want.has("octio")) out.push("octio");
  return out;
}

export type Agreement = "agree" | "disagree" | "one-unknown";

/** Compare two answers: only a definite true against a definite false is a disagreement. */
export function compareOpinions(a: Pick<ExposureOpinion, "exposed">, b: Pick<ExposureOpinion, "exposed">): Agreement {
  if (a.exposed === "unknown" || b.exposed === "unknown") return "one-unknown";
  return a.exposed === b.exposed ? "agree" : "disagree";
}

const EVM = /^0x[0-9a-fA-F]{40}$/;
const BTC = /^(1[1-9A-HJ-NP-Za-km-z]{25,34}|3[1-9A-HJ-NP-Za-km-z]{25,34}|bc1q[02-9ac-hj-np-z]{38,58}|bc1p[02-9ac-hj-np-z]{58})$/;

/** Format check before anything is sent (a malformed address is refused locally, never paid for). */
export function validAddress(address: string, chain: ExposureChain): boolean {
  return chain === "bitcoin" ? BTC.test(address) : EVM.test(address);
}
