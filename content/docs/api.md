---
title: HTTP API
description: The public JSON endpoints behind the site: network status, inspections, system status, the docs index and the MCP endpoint.
group: Tools
order: 4
---
The site is built on a small public HTTP API. It needs no key, reads public chain data, and never signs or holds
keys. It answers JSON (one route answers plain text) and may change while Latch is in testnet; pin to the fields you
use and ignore the rest.

Base URL: the site's own origin, for example `https://<site>/api/...`.

## Conventions

- Errors are JSON `{ "error": "message" }` with status 400 (bad input), 404 (not found), 429 (rate limited) or 502
  (the chain RPC failed).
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
  new chain read.

The report has `id`, `network`, `chainId`, `target`, `checkedAt`, `block`, `nodes` (each with `address`, `kind`,
`label`, `exposure`, `detail`, and for EOAs `txCount`), `edges` (`from`, `to`, `power`), `findings` (`level` of
critical, high, medium or info, `title`, `text`), `score` (0 to 100) and `summary`. `exposure` is one of `pq`,
`ecdsa-exposed` (an ECDSA key whose public key is already on-chain), `ecdsa-hidden`, `inherits`, `none` or `unknown`.
See [Inspector](/docs/inspector) for how to read it.

`GET /api/inspections/{id}` returns the stored report, or 404. Reports are public by id; anyone with the link can
read them, so do not treat an id as a secret.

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
- It needs no account or API key.
