import { ENDPOINTS, NETWORK_CAIP2, USDG, freeCallsPerDay, paymentsStatus, priceOf, defaultDailyCap } from "@/lib/server/api-v1/payments";
import { DISCLAIMER, preflight } from "@/lib/server/api-v1/serve";
import { formatUnits } from "viem";

export const dynamic = "force-dynamic";
export const OPTIONS = preflight;

/** Index of the paid API: endpoints, prices, how to pay. */
export function GET() {
  const st = paymentsStatus();
  return Response.json(
    {
      name: "Latch API",
      version: "v1",
      docs: "https://www.latchlabs.tech/docs/paid-api",
      openapi: "/api/v1/openapi.json",
      chain_id: 4663,
      payments: {
        enabled: st.enabled,
        reason: st.reason,
        x402: { version: 2, scheme: "exact", network: NETWORK_CAIP2, asset: USDG, asset_symbol: "USDG", decimals: 6, pay_to: st.payTo },
        api_keys: { create: "POST /api/v1/keys (signed-in wallet)", top_up: "POST /api/v1/keys/topup", default_daily_cap_usdg: formatUnits(defaultDailyCap(), 6) },
        free_calls_per_day: freeCallsPerDay(),
        charged: "only on a successful response",
      },
      endpoints: ENDPOINTS.map((e) => {
        const p = priceOf(e);
        return {
          name: e,
          method: e === "watch" ? "POST" : "GET",
          path: `/api/v1/${e}`,
          price_usdg: st.enabled && p != null ? formatUnits(p, 6) : null,
          free: !st.enabled || p == null,
        };
      }),
      disclaimer: DISCLAIMER,
    },
    { headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" } },
  );
}
