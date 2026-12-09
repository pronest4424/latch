import { BRAND } from "@/lib/brand";
import { getSession } from "@/lib/server/auth";
import { CONFIRMATIONS, DISCOUNTED_TOKENS_PER_CREDIT, FREE_LIMITS, PAID_LIMITS, QUOTE_TTL_MS, TOKENS_PER_CREDIT, creditBalance, creditsConfig, ledger, listMonitors } from "@/lib/server/credits";

export const dynamic = "force-dynamic";

export function GET(req: Request) {
  const cfg = creditsConfig();
  const s = getSession(req);
  return Response.json({
    enabled: cfg.enabled,
    reason: cfg.reason,
    token: { symbol: cfg.symbol, address: cfg.token },
    treasury: cfg.treasury,
    terms: {
      tokensPerCredit: TOKENS_PER_CREDIT.toString(),
      discountedTokensPerCredit: DISCOUNTED_TOKENS_PER_CREDIT.toString(),
      discountPercent: BRAND.token.discountBps / 100,
      discountMinHolding: BRAND.token.minHolding.toString(),
      confirmations: CONFIRMATIONS,
      quoteMinutes: QUOTE_TTL_MS / 60_000,
      bulkCredits: "1 credit per address, refunded if the inspection fails",
      monitorCredits: "1 credit per address per daily check",
    },
    limits: cfg.enabled ? { bulk: PAID_LIMITS.bulk, monitors: PAID_LIMITS.monitors } : { bulk: FREE_LIMITS.bulk, monitors: FREE_LIMITS.monitors },
    free: !cfg.enabled,
    session: s ? { wallet: s.wallet } : null,
    balance: s ? creditBalance(s.wallet) : null,
    ledger: s ? ledger(s.wallet) : [],
    monitors: s ? listMonitors(s.wallet) : [],
  });
}
