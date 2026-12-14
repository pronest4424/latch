# Key-exposure second opinion: technical pilot

A two-week technical test of an outside key-exposure API as an **optional** second opinion next to Latch's own check.
Not a partnership and not a dependency: with `EXPOSURE_PROVIDERS=latch` (the default) nothing here runs and the
inspector behaves exactly as before. No contract changes.

## What is in the code

| | |
|---|---|
| `src/lib/exposure/types.ts` | `ExposureProvider` interface, normalised `ExposureOpinion`, `EXPOSURE_PROVIDERS` parsing, comparison |
| `src/lib/exposure/latch-native.ts` | `LatchNativeProvider`: Latch's rule (an EVM key is on-chain once its nonce is above 0), Robinhood Chain and Base |
| `src/lib/exposure/octio-client.ts` | `OctioClient` (`checkExposure(address, chain)`): Bearer key, Idempotency-Key, Max-Cost, 402/429/502/503 handling, 24 h cache, daily budget |
| `src/lib/server/exposure-providers.ts` | adds the second opinion to EOAs in mainnet inspector reports; SQLite cache and daily budget |
| `src/app/console/inspections/[id]/page.tsx` | shows Latch and the second opinion side by side, marks disagreements |
| `scripts/exposure-batch.ts` | batch run over a CSV, writes `results/exposure-<date>.json` and `.csv` |
| `research/octio-pilot/find-admins.ts` | candidate list: admin keys behind the most-called Robinhood Chain contracts (public on-chain data) |
| `research/octio-pilot/report.ts` | builds COMPARISON / STATS / feedback numbers from a batch result |
| `research/octio-pilot/test/octio-client.test.ts` | offline tests against a local mock (no key, nothing charged) |

## The API key

The key is a secret. It lives only in server environment variables: never in `NEXT_PUBLIC_*`, the browser, the repo,
logs, screenshots or videos. Nothing in this code prints it.

- **Local** (batch script, local server): add one line to `.env.local` in the repo root (git-ignored by `.env*`):
  `OCTIO_API_KEY=oct_live_...`
- **Production** (the API runs on Railway): in the Railway dashboard, project `mdas`, service `api`, Variables, add
  `OCTIO_API_KEY` and `EXPOSURE_PROVIDERS=latch,octio`. Railway redeploys the service. The Vercel front end does not
  need the key (it forwards `/api/*` and the report pages read stored reports).
- To turn the second opinion off again: set `EXPOSURE_PROVIDERS=latch` (or remove the key).

Never create an Octio account with a Latch owner, deployer or treasury wallet, never sign anything for Octio, and never
call it without the key: without a key the API asks for a signed on-chain payment (x402), which this client refuses
to do.

## Spend guards

The pilot key stops at 1.5 CREDIT per day (~500 checks at 0.003). Only successful calls are charged.

| Guard | Server | Batch script |
|---|---|---|
| 24 h cache (one paid call per address per day at most) | SQLite `exposure_cache` | `.cache/octio-cache.json` (git-ignored) |
| Local daily call budget | `OCTIO_DAILY_CALL_LIMIT` (400) | `--limit` (450) |
| New calls per inspection report | `OCTIO_MAX_PER_INSPECTION` (8) | n/a |
| Max-Cost per call | `OCTIO_MAX_COST` (0.003) | same |
| Pace | inspector rate limit (30 reports / 10 min / IP) | one call at a time, 600 ms apart |

The two budgets are separate; together they stay under the key's own daily cap, and Octio refuses past it anyway
(402, not charged).

## Run it

```bash
# offline tests (no key needed)
npx tsx research/octio-pilot/test/octio-client.test.ts

# candidate list from public on-chain data (no key needed)
npx tsx --conditions=react-server --tsconfig tsconfig.json research/octio-pilot/find-admins.ts --blocks 3000 --top 50

# Latch's own check only (no key needed, nothing charged)
npx tsx scripts/exposure-batch.ts --input research/octio-pilot/addresses.csv --latch-only

# with the second opinion (reads OCTIO_API_KEY from .env.local)
npx tsx --env-file=.env.local scripts/exposure-batch.ts --input research/octio-pilot/addresses.csv

# reports from a result file (written next to this README, git-ignored: they go to Fabio privately)
npx tsx research/octio-pilot/report.ts research/octio-pilot/results/exposure-YYYY-MM-DD.json
```

## Reading the answers

`exposed: true` is the strong signal: the public key is on a chain, so it would be among the first in reach of a
future quantum computer. `false` only covers what that source reads (no Ethereum, no off-chain signatures) and never
means safe. Use the result to order migrations, not to clear anyone.
