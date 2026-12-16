---
title: Paid API (v1)
description: Authority, exposure score, migration plan, post-quantum readiness and watch alerts for any contract on Robinhood Chain, paid per call with x402 (USDG) or a prepaid API key.
group: Tools
order: 4.5
---
The paid API answers five questions about a contract on Robinhood Chain (chain id 4663) from what the Latch
inspector reads on-chain. It is for agents, dashboards and projects that want the same facts as the
[inspector](/docs/inspector) without the site.

**Base URL:** `https://www.latchlabs.tech/api/v1` · **OpenAPI:** [`/api/v1/openapi.json`](/api/v1/openapi.json) ·
**Live prices and status:** [`GET /api/v1`](/api/v1)

Every answer is a fact from public chain data at one block, not advice. It never says "safe": an empty result means
"no exposure found in what we read", and a low score is not a safety guarantee.

## Endpoints

| Method and path | Input | What you get |
|---|---|---|
| `GET /authority` | `address` | owner, admin, proxy admin, Safe signers, upgradeability, who can upgrade, pause or mint |
| `GET /exposure-score` | `address` | score 0–100, the reasons, which controlling ECDSA keys have a public key on-chain, and `complete` (false when a Safe, timelock or owned contract holds power but its signers could not be listed, so their keys are not in the score) |
| `GET /migration-plan` | `address`, `new_owner` | the ordered calls that move control to a Latch account or LatchControllerV2, and the projected score |
| `GET /badge` | `address` | `pq_ready`, which Latch contract holds control, the badge SVG link |
| `POST /watch` | `{address, webhook_url, events?}` | a subscription id and a webhook secret (shown once) |

Optional on every call: `network=mainnet` (default, 4663) or `testnet` (46630).

Every response has `checked_at`, `block_number`, `chain_id`, `network`, `disclaimer` ("Facts, not advice. A low score
is not a safety guarantee.") and `payment` (how the call was covered). Fields are snake_case; addresses are EIP-55;
big numbers are strings.

`/watch` alerts on Latch events and on the standard admin events of any contract: `OwnershipTransferred`,
`OwnershipTransferStarted`, `Upgraded`, `AdminChanged`, `BeaconUpgraded`, `RoleGranted`, `RoleRevoked`, `Paused`,
`Unpaused`. Alerts are signed webhooks, as in the [watchtower](/docs/watchtower). A subscription needs an owner, so
`/watch` takes an API key or an x402 payment (the payer owns it), not the anonymous free tier.

## Paying

You are charged **only when the call succeeds**. Bad input (400) and chain errors (502) cost nothing.

1. **Free tier:** a few calls per day per client IP (and per API key). The number is shown at `GET /api/v1`.
2. **x402 (agents, no account):** when the free tier is used up the server answers `402` with a `PAYMENT-REQUIRED`
   header (base64 JSON, [x402 v2](https://github.com/x402-foundation/x402)): scheme `exact`, network `eip155:4663`,
   asset USDG `0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168` (6 decimals), `payTo` the revenue wallet, and `extra`
   `{name: "Global Dollar", version: "1"}`. Sign the EIP-3009 `transferWithAuthorization` for exactly that amount and
   retry with `PAYMENT-SIGNATURE`. The server checks the signature, balance and nonce, runs the call, and only then
   settles the transfer on-chain; the `PAYMENT-RESPONSE` header carries the settlement transaction. If settlement
   fails, you get `402` and no data. A working client is in the repository: `scripts/api-x402-client.ts`.
3. **API key with a prepaid balance (projects):** sign in with your wallet on the site, then:
   - `POST /api/v1/keys {label}` creates a key `lk_live_…` (shown once; only its hash is stored),
   - send USDG from that wallet to the revenue wallet and `POST /api/v1/keys/topup {key_id, tx_hash}` (credited after
     12 confirmations, each transaction once),
   - call with `Authorization: Bearer <key>`; `X-Latch-Balance` shows what is left,
   - `POST /api/v1/keys/cap {id, daily_cap_usdg}` sets a daily cap, `POST /api/v1/keys/rotate {id}` replaces a leaked
     secret (same balance), `POST /api/v1/keys/revoke {id}` disables it.

Prices per endpoint are set by Latch and listed live at `GET /api/v1`. Until payments are switched on, every endpoint
is free (rate limited) and `payment.mode` is `free`.

## Example

```bash
curl "https://www.latchlabs.tech/api/v1/exposure-score?address=0x06629946F09d1ccC242a45e15836376DD45607A0"
# after the free tier, with x402:
X402_PAYER_KEY=0x... npx tsx scripts/api-x402-client.ts "https://www.latchlabs.tech/api/v1/exposure-score?address=0x..."
```

## Where the money goes

API payments go to a public, dedicated revenue wallet, never the deployer. A share of it may be distributed to LATCH
holders through a Merkle claim, week by week; see [Holder rewards](/docs/holder-rewards). Nothing about the API
depends on holding LATCH.
