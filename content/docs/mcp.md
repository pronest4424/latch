---
title: MCP server
description: Connect an AI agent to Latch over the Model Context Protocol to inspect contracts, build digests, check signatures and search these docs.
group: Tools
order: 5
---
Latch runs a public, read-only Model Context Protocol (MCP) server. An AI agent connected to it can follow who
controls a Robinhood Chain contract, compute the digest and fingerprint of an operation, check a post-quantum
signature, read the chain readiness dataset, check RPC health and search these docs.

It cannot sign, hold keys or send transactions. That is deliberate: an agent may propose an operation, but a person
or a policy holding the post-quantum key decides. See [For agents](/agents) for the guardrails this gives you.

## Endpoint

```text
https://<site>/api/mcp
```

- Transport: streamable HTTP, stateless. Each POST is handled by a fresh server; there is no session to keep.
- Responses are plain JSON (`enableJsonResponse`), not a long-lived event stream. Clients must still send
  `Accept: application/json, text/event-stream`, as the protocol requires.
- No authentication.
- `GET` on the same URL returns a short JSON description with the tool names.

## Connecting a client

Replace the URL with your site's.

### Claude Code

```bash
claude mcp add --transport http latch https://<site>/api/mcp
```

### Claude Desktop

Claude Desktop starts local servers from its config file, so bridge to the remote URL with `mcp-remote`. In
`claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "latch": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://<site>/api/mcp"]
    }
  }
}
```

Restart Claude Desktop afterwards. Node.js must be installed for `npx`.

### Cursor

In `~/.cursor/mcp.json` (all projects) or `.cursor/mcp.json` (one project):

```json
{
  "mcpServers": {
    "latch": { "url": "https://<site>/api/mcp" }
  }
}
```

### VS Code

In `.vscode/mcp.json`:

```json
{
  "servers": {
    "latch": { "type": "http", "url": "https://<site>/api/mcp" }
  }
}
```

### Windsurf

In `~/.codeium/windsurf/mcp_config.json`:

```json
{
  "mcpServers": {
    "latch": { "serverUrl": "https://<site>/api/mcp" }
  }
}
```

### Any HTTP client

```bash
curl -s https://<site>/api/mcp \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"curl","version":"1"}}}'

curl -s https://<site>/api/mcp \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'

curl -s https://<site>/api/mcp \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"fingerprint","arguments":{"digest":"0x..."}}}'
```

## Tools

Every tool returns its result as JSON text in one content block. Addresses are `0x` plus 40 hex characters; big
numbers are decimal strings. `network` is `mainnet` or `testnet` and defaults to `mainnet`.

| Tool | Inputs | Returns |
|---|---|---|
| `inspect_authority` | `address`, `network` | The authority report: nodes, edges, findings, exposure score and summary, as in the [Inspector](/docs/inspector) |
| `chain_readiness` | `chain` (optional: id or name) | The readiness dataset, or the matching chains |
| `account_digest` | `chainId`, `account`, `nonce`, `deadline`, `calls` (list of `target`, `value`, `data`) | `digest`, `fingerprint`, `context` |
| `controller_digest` | `chainId`, `controller`, `nonce`, `action` (`queue` or `cancel`), and either `opId` or `target` + `salt` (+ `value`, `data`) | `opId`, `digest`, `fingerprint` |
| `fingerprint` | `digest` (32 bytes hex) | The ten words |
| `verify_signature` | `scheme` (`ml-dsa-44` or `slh-dsa-sha2-128s`), `publicKey`, `digest`, `signature` | `{ valid }` |
| `schemes_and_contracts` | none | Scheme sizes and standards, and the deployment file per network |
| `search_docs` | `query` (1 to 200 characters), `limit` (optional, 1 to 20) | A list of `slug`, `title`, `url`, `snippet` |
| `read_doc` | `slug` | `slug`, `title`, `url` and the page as Markdown |
| `network_status` | none | RPC status of both networks: chain id, block, gas price, latency, reachable |

`account_digest` and `controller_digest` compute the same digests as the contracts, the console and
[latchkit](/docs/latchkit), using the shared code in `src/lib/latch/digest.ts`. `verify_signature` uses the
`latch/v1` context.

## Useful prompts

- "Who can upgrade 0x… on Robinhood Chain mainnet, and are any of those keys ECDSA keys that have already signed?"
- "Compute the digest and fingerprint for my Latch account 0x… on testnet, nonce 4, sending 0.1 ETH to 0x…, valid
  for one hour."
- "Check this ML-DSA-44 signature against this public key and digest."
- "Search the Latch docs for how guardian recovery is vetoed."

## Safe use with an agent

- Compare fingerprints yourself. The value of the ten words is that you read them on a second screen, such as
  latchkit or the console, before signing. An agent repeating them is not a second screen.
- Give the agent's proposals to a signer that enforces its own rules, and keep a daily limit on the account. A limit
  raise waits a day, so a manipulated agent cannot lift its own cap in one step.
- Put admin power behind a [LatchController](/docs/latch-controller), so any change waits in public.

## Guarantees

- Read-only: no tool writes to the chain, and none accepts a private key.
- Chain reads use public RPC endpoints; results are as fresh as the RPC.
- Server source: `src/lib/mcp/server.ts`; endpoint: `src/app/api/mcp/route.ts`.

A machine-readable summary of the site, including this endpoint, is at [/llms.txt](/llms.txt).
