// Plain-text map of Latch for AI agents (https://llmstxt.org style). Docs index from content/docs, contract
// addresses only from the deployment record.
import { BRAND } from "@/lib/brand";
import { deployments } from "@/lib/deployments";
import { groupedDocs } from "@/lib/docs";
import { MCP_TOOLS } from "@/lib/mcp/server";
import { SCHEMES } from "@/lib/latch/pq";
import { CHAINS, type NetworkName } from "@/lib/latch/chains";

export const dynamic = "force-dynamic";

export function GET() {
  const site = (process.env.NEXT_PUBLIC_APP_URL ?? BRAND.domain).replace(/\/$/, "");
  const d = deployments();
  const lines: string[] = [];
  const push = (...l: string[]) => lines.push(...l);

  push(
    `# ${BRAND.name}`,
    "",
    `> ${BRAND.tagline} Latch moves the owner, upgrade and treasury keys of Robinhood Chain contracts from ECDSA to NIST post-quantum signatures (ML-DSA-44, FIPS 204; SLH-DSA-SHA2-128s, FIPS 205), verified on-chain in Solidity.`,
    "",
    "Facts an agent should keep straight:",
    `- Not audited. Not affiliated with Robinhood. Token: ${BRAND.token.symbol} at ${BRAND.token.address} (Robinhood Chain mainnet), the only one that is ours; nothing in Latch needs it. No price talk.`,
    '- Designed to resist known quantum attacks; never describe it as "quantum-proof".',
    "- Keys never leave the user's browser or the latchkit CLI. The server and the MCP server never hold keys, never sign and never send transactions.",
    "- Agents propose; a person (or a signing policy the user runs) holds the post-quantum key. Accounts cap native ETH per UTC day (raises wait 1 day) and guardian recovery waits 1-90 days with an owner veto. ERC-20 transfers are not capped.",
    `- Signatures: ${Object.values(SCHEMES)
      .map((s) => `${s.label} (${s.standard}, public key ${s.publicKeyBytes} B, signature ${s.signatureBytes} B)`)
      .join("; ")}. Context string "latch/v1".`,
    "",
    "## Key URLs",
    "",
    `- [Home](${site}/): overview`,
    `- [Docs](${site}/docs): full documentation`,
    `- [Console](${site}/console): inspector, keys, accounts, controllers, signing lab`,
    `- [For agents](${site}/agents): guardrails and MCP setup`,
    `- [System status](${site}/status): live probes; JSON at ${site}/api/system-status`,
    `- [Docs search index](${site}/docs/search-index.json): JSON, titles, headings and text of every page`,
    "",
    "## MCP server",
    "",
    `- Endpoint: ${site}/api/mcp (streamable HTTP, stateless, JSON-RPC 2.0 POST, Accept: application/json, text/event-stream)`,
    `- Claude Code: claude mcp add --transport http latch ${site}/api/mcp`,
    `- Claude Desktop and other stdio clients: npx -y mcp-remote ${site}/api/mcp`,
    "- All tools are read-only:",
    ...Object.entries(MCP_TOOLS).map(([name, t]) => `  - ${name}: ${t.description}`),
    "",
    "## Docs",
    "",
  );
  for (const g of groupedDocs()) {
    push(`### ${g.group}`, "");
    for (const doc of g.docs) push(`- [${doc.title}](${site}/docs/${doc.slug}): ${doc.description}`);
    push("");
  }

  push("## Deployed contracts", "");
  for (const n of ["mainnet", "testnet"] as NetworkName[]) {
    const entries = Object.entries(d[n]?.contracts ?? {});
    push(`### Robinhood Chain ${n} (chain id ${CHAINS[n].id})`, "");
    if (entries.length === 0) push("- Not deployed yet.");
    for (const [name, c] of entries) push(`- ${name}: ${c!.address}`);
    push("");
  }
  push("## Optional", "", `- [Limitations](${site}/docs/limitations)`, `- [Security model](${site}/docs/security-model)`, `- [Glossary](${site}/docs/glossary)`, "");

  return new Response(lines.join("\n"), { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=300" } });
}
