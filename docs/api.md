# Latch API v1

The paid API is documented for users at https://www.latchlabs.tech/docs/paid-api (source:
`content/docs/paid-api.md`). The OpenAPI 3.1 file is served at `/api/v1/openapi.json` (source:
`src/lib/server/api-v1/openapi.ts`); live prices and payment status at `GET /api/v1`.

Code: `src/lib/server/api-v1/` (`payments.ts` gate, x402 v2 exact/EIP-3009 verify + settle, API keys; `serve.ts`
envelope; `endpoints.ts` the five endpoints) and `src/app/api/v1/`.

## Server configuration (Railway env)

| Variable | Meaning | Default |
|---|---|---|
| `REVENUE_WALLET` | Public, dedicated address that receives every payment. Never the deployer. | unset: payments off |
| `X402_SETTLER_KEY` | Private key of a small gas-only wallet that submits `transferWithAuthorization`. Must not be the revenue wallet. Holds a little ETH, never USDG. | unset: payments off |
| `PRICE_USDG_AUTHORITY`, `PRICE_USDG_EXPOSURE_SCORE`, `PRICE_USDG_MIGRATION_PLAN`, `PRICE_USDG_BADGE`, `PRICE_USDG_WATCH` | Price per call in USDG, e.g. `0.05`. An endpoint without a price stays free. | unset |
| `API_FREE_CALLS` | Free calls per client IP and per key per UTC day | 3 |
| `API_KEY_DAILY_CAP_USDG` | Default daily cap of a new key | 5 |

Payments switch on only when the revenue wallet, the settler and a price are all set.

## Tests

Against a local fork of mainnet (anvil `--hardfork shanghai`, USDG moved to a test payer by impersonation) the x402
path settled a call and moved exactly the price, and refused a replay, a wrong amount, a wrong recipient, an expired
authorization and a payment priced for another endpoint; a bad input was not charged. The key path: sign-in, create,
top-up (refused before 12 confirmations and twice), free call then paid from balance, rotate, and `/watch` with a key.
