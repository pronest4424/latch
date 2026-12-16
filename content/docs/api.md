---
title: HTTP API
description: The public JSON endpoints behind the site: network status, inspections, migration plans, badges, the watchtower, system status, the docs index and the MCP endpoint.
group: Tools
order: 4
---
The site is built on a small public HTTP API. It needs no key, reads public chain data, and never signs or holds
keys. It answers JSON (one route answers plain text) and may change while Latch is in testnet; pin to the fields you
use and ignore the rest.

Base URL: the site's own origin, for example `https://<site>/api/...`.

For programmatic use with a stable contract (snake_case answers, OpenAPI, per-call payment with x402 or an API key),
use the [paid API (v1)](/docs/paid-api) instead.

## Conventions

- Errors are JSON `{ "error": "message" }` with status 400 (bad input), 401 (sign in first), 403 (a limit or a wrong
  secret), 404 (not found), 409 (already exists), 429 (rate limited) or 502 (the chain RPC failed).
- Routes marked *sign-in* need the wallet sign-in cookie (EIP-4361) that the credits and watchtower pages set. It names
  an address and grants nothing on-chain. Each wallet only sees and changes its own entries.
- Rate limits are per client IP, in fixed windows, kept in memory. A 429 carries a `retry-after` header in seconds.
- Big integers (wei, block numbers) are strings.
- Networks are named `mainnet` (Robinhood Chain, chain id 4663) and `testnet` (chain id 46630).

## Routes

| Method and path | What it returns |
|---|---|
| `GET /api/health` | `{ ok, network, commit }`, for uptime checks |
| `GET /api/network/status` | RPC status of both networks |
| `GET /api/inspections` | The 20 most recent inspections, summarized |
| `POST /api/inspections` | Runs an inspection and stores the report |
| `GET /api/inspections/{id}` | One stored report |
| `GET /api/system-status` | Probe results behind the [status page](/status) |
| `GET /api/mcp`, `POST /api/mcp` | The [MCP server](/docs/mcp) |
| `POST /api/migration-plan` | The calls that hand a contract's admin powers to a new owner, with an optional simulation; see [migration plan](/docs/migration-plan) |
| `GET /badge/{address}.svg` | The [authority badge](/docs/badge) for an address, as SVG (`?network=testnet` for testnet) |
| `GET /api/token-tier?wallet=0x…` | That wallet's LATCH balance and whether its credit quotes would use the holder rate |
| `GET /api/watchtower/subscriptions` | *Sign-in.* Your [watchtower](/docs/watchtower) subscriptions and the newest events sent to them |
| `POST /api/watchtower/subscriptions` | *Sign-in.* Subscribe to a contract's events; answers the webhook signing secret once |
| `PATCH /api/watchtower/subscriptions/{id}` | *Sign-in.* Pause or resume: `{ "active": false }` |
| `DELETE /api/watchtower/subscriptions/{id}` | *Sign-in.* Remove a subscription and its delivery history |
| `GET /api/watchtower/inboxes` | *Sign-in.* Your watchtower test inboxes, each with its newest alerts |
| `POST /api/watchtower/inboxes` | *Sign-in.* Make a test inbox: a webhook URL on this site |
| `DELETE /api/watchtower/inboxes/{id}` | *Sign-in.* Remove a test inbox and the alerts it kept |
| `POST /api/watchtower/inbox/{id}` | Test inbox receiver: stores an alert only when its `x-latch-signature` matches one of the owner's subscriptions |
| `POST /api/watchtower/tick` | One watchtower pass, for an outside scheduler; needs the server's tick secret |
| `GET /api/hey/builder?address=0x…` | HEY Research Lab's builder record for a Robinhood Chain mainnet contract, `{ card }`, `card` is null when HEY has none; see [inspector](/docs/inspector#builder-record-from-hey) |
| `GET /llms.txt` | A plain-text summary for AI agents |
| `GET /docs/search-index.json` | The docs search index |

## Network status

```bash
curl https://<site>/api/network/status
```

Returns an array with one entry per network:

```json
[{
  "id": "testnet", "name": "Robinhood Chain Testnet", "chainId": 46630, "reportedChainId": 46630,
  "rpcUrl": "https://...", "explorerUrl": "https://...", "reachable": true,
  "blockNumber": "123", "gasPriceGwei": "0.01", "latencyMs": 180, "error": null,
  "checkedAt": "2026-01-01T00:00:00.000Z"
}]
```

`reachable` is true only when the RPC answers and reports the expected chain id. Results are cached for 10 seconds.
The values above are placeholders, not measurements.

## Inspections

```bash
curl -X POST https://<site>/api/inspections \
  -H 'content-type: application/json' \
  -d '{"address":"0x...","network":"mainnet"}'
```

- Body: `address` (required, `0x` and 40 hex characters) and `network` (`mainnet` by default; anything other than
  `testnet` means mainnet).
- Limit: 30 requests per 10 minutes per IP.
- If the same address on the same network was inspected in the last minute, you get that report back instead of a
  new chain read. Send `"fresh": true` to read the chain again anyway, for example right after a handover
  transaction is confirmed (the migration plan's Re-inspect now does this).

The report has `id`, `network`, `chainId`, `target`, `checkedAt`, `block`, `nodes` (each with `address`, `kind`,
`label`, `exposure`, `detail`, and for EOAs `txCount`), `edges` (`from`, `to`, `power`), `findings` (`level` of
critical, high, medium or info, `title`, `text`), `score` (0 to 100) and `summary`. `exposure` is one of `pq`,
`ecdsa-exposed` (an ECDSA key whose public key is already on-chain), `ecdsa-hidden`, `inherits`, `none` or `unknown`.
See [Inspector](/docs/inspector) for how to read it.

`GET /api/inspections/{id}` returns the stored report, or 404. Reports are public by id; anyone with the link can
read them, so do not treat an id as a secret.

## Migration plan

```bash
curl -X POST https://<site>/api/migration-plan \
  -H 'content-type: application/json' \
  -d '{"network":"mainnet","target":"0x...","newOwner":"0x...","simulate":true}'
```

- Body: `target` (the contract), `newOwner` (normally a Latch controller), `network` (`mainnet` by default) and
  `simulate` (optional, `true` runs each handover call with `eth_call` from its sender).
- Limit: 30 requests per 10 minutes per IP.
- Answers `{ plan, simulation }`; the fields are described in [migration plan](/docs/migration-plan#api). Read-only:
  the calldata is for the current holders to send themselves.

## Token tier

`GET /api/token-tier?wallet=0x...` answers `wallet`, `token`, `symbol`, `decimals`, `balance` and `minHolding` (base
units, as strings), `qualifies`, `discountPercent`, `tokensPerCredit` (whole tokens per credit for that wallet) and
`creditsEnabled`. It is the rule a [credits](/docs/credits) quote applies, read in advance; the quote checks the
balance again. Limit: 30 requests per minute per IP; answers are kept for 60 seconds.

## Watchtower

All subscription routes need the wallet sign-in. `POST /api/watchtower/subscriptions` takes
`{ "network": "mainnet", "address": "0x...", "webhookUrl": "https://...", "telegramChatId": "123", "events": ["Queued"] }`
(`webhookUrl`, `telegramChatId` and `events` are optional, but one channel is required; no `events` means all) and
answers 201 with `{ subscription, webhookSecret }`. The secret is in that answer only. A subscription in any answer has
`id`, `network`, `address`, `active`, `events`, `webhook` (`origin` and a short `hint`, never the full URL),
`telegram`, `createdAt`, `updatedAt` and `deliveries` (counts). Limits: 10 subscriptions per wallet, 20 new ones per 10
minutes per IP. The payload a webhook receives and how to check its signature are in [watchtower](/docs/watchtower#webhooks).

A [test inbox](/docs/watchtower#test-inbox) answers `GET /api/watchtower/inboxes` with `{ limits, inboxes }`, each
inbox with `id`, `url`, `createdAt` and `items` (newest first: `receivedAt`, `sentAt`, `deliveryId`,
`subscriptionId` and the delivered `payload`). Its receiver, `POST /api/watchtower/inbox/{id}`, answers 200 for an
alert signed with the secret of one of the owner's subscriptions that sends to it, and 401 otherwise. Limits: 3 inboxes
per wallet, 50 alerts kept per inbox for 7 days, 16 KiB per alert, 120 posts per minute per IP.

`POST /api/watchtower/tick` is for the server's operator: it answers 404 unless `WATCHTOWER_TICK_SECRET` is set, and 403
unless the request sends it in `x-latch-tick-secret` (or `Authorization: Bearer ...`).

## System status

```bash
curl https://<site>/api/system-status
```

The server probes its own services every 30 seconds and keeps the last 60 results per service. The response has:

| Field | Meaning |
|---|---|
| `overall` | One word for the whole system |
| `checkedAt` | Time of the latest probe |
| `probeIntervalSeconds` | 30 |
| `summary` | `counts` per status, `uptimePercent`, `heads` (latest block per network), `contractsLive` (deployed contracts that answered with bytecode, out of the total) |
| `services` | One entry per service: `id`, `name`, `group`, `status`, `latencyMs`, `meta`, `uptimePercent` and `slots` (the last 60 probes, oldest first, empty slots when there is no data yet) |
| `contracts` | Bytecode checks of each deployed contract per network |
| `incidents` | Periods of consecutive failed probes |

If no probe has run yet (for example right after a restart), the route runs one before it answers.

## Docs search index

`GET /docs/search-index.json` returns every docs page with its title, description, group, headings and plain text.
The docs search box uses it, and you may too. For agents, the MCP tools `search_docs` and `read_doc` are easier.

## llms.txt

`GET /llms.txt` is a plain-text page for AI agents: what Latch is, the main URLs, the MCP endpoint and its tools, the
docs index, and contract addresses taken from the deployment file.

## MCP

`POST /api/mcp` speaks the Model Context Protocol over streamable HTTP. `GET /api/mcp` returns a short JSON
description of the endpoint. See [MCP server](/docs/mcp).

## What the API will not do

- It never asks for, receives or stores a private key or keyfile.
- It never signs or sends a transaction. To act on-chain you sign locally and relay with your own wallet.
- Reading needs no account or API key. The few routes that keep something for you (monitors, the watchtower) use the
  wallet sign-in above.
