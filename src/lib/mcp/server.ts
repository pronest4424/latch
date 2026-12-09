// Public, read-only MCP server. Agents can inspect authority, build digests and fingerprints, check signatures and
// read the readiness dataset. It never holds keys and never sends transactions.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { getAddress, isAddress, isHex, type Hex } from "viem";
import { z } from "zod";
import { ACTION, accountDigest, controllerDigest, fingerprint, opId } from "../latch/digest";
import { SCHEMES, verifyDigest, type Scheme } from "../latch/pq";
import { inspect } from "../inspect/inspect";
import { readiness } from "../readiness";
import { BRAND } from "../brand";
import { deployments } from "../deployments";
import { getDoc, searchDocs } from "../docs";
import { networkStatus } from "../server/network";

const net = z.enum(["mainnet", "testnet"]).default("mainnet");
const hex = z.string().refine((v) => isHex(v), "0x-prefixed hex");
const addr = z.string().refine((v) => isAddress(v), "EVM address");

const json = (v: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x), 2) }] });


/** One entry per tool: the server registers from this list, and /agents and /llms.txt render it. */
export const MCP_TOOLS = {
  inspect_authority: {
    title: "Inspect contract authority",
    description:
      "Follow who can change a Robinhood Chain contract (owner, proxy admin, AccessControl admins, Safe owners, timelocks) down to the keys at the bottom, and mark which are ECDSA keys whose public key is already on-chain.",
    kind: "Live RPC",
    prompt: "Use the Latch MCP to inspect who can upgrade or take over contract 0x… on Robinhood Chain mainnet, and tell me which of those keys are exposed ECDSA keys.",
  },
  chain_readiness: {
    title: "Chain post-quantum readiness",
    description: "Sourced dataset: each chain's signature schemes, whether users can protect funds with post-quantum signatures today, and official migration proposals.",
    kind: "Dataset",
    prompt: "With the Latch MCP, list the chains whose users can already hold funds behind post-quantum signatures, with the source links.",
  },
  account_digest: {
    title: "Latch account operation digest",
    description: "The 32-byte digest a Latch smart account signs for a batch of calls, plus its ten-word fingerprint.",
    kind: "Offline",
    prompt: "Build the Latch account digest for sending 0.1 ETH from account 0x… to 0x… on chain 46630, nonce 0, deadline one hour from now, and show the ten-word fingerprint.",
  },
  controller_digest: {
    title: "Latch controller digest",
    description: "Digest to sign to queue or cancel a timelocked admin change on a Latch controller, plus its fingerprint.",
    kind: "Offline",
    prompt: "Give me the Latch controller digest to queue transferOwnership(0x…) on target 0x… through controller 0x… (chain 46630, nonce 3, random salt).",
  },
  fingerprint: {
    title: "Ten-word fingerprint",
    description: "Ten BIP-39 words for a 32-byte digest, to compare what is being signed on two devices.",
    kind: "Offline",
    prompt: "What is the Latch ten-word fingerprint of digest 0x…? I want to compare it with my signing laptop.",
  },
  verify_signature: {
    title: "Verify a post-quantum signature",
    description: "Checks an ML-DSA-44 or SLH-DSA-SHA2-128s signature over a 32-byte digest with the latch/v1 context (FIPS 204/205 pure mode).",
    kind: "Offline",
    prompt: "Check whether this ML-DSA-44 signature is valid for this public key and digest under the latch/v1 context: …",
  },
  schemes_and_contracts: {
    title: "Schemes, sizes and deployed contracts",
    description: "Signature schemes Latch uses with key/signature sizes, and the deployed verifier and factory addresses per network.",
    kind: "Dataset",
    prompt: "Which signature schemes does Latch use, how big are the keys and signatures, and which contracts are deployed on Robinhood Chain testnet?",
  },
  search_docs: {
    title: "Search the Latch docs",
    description: "Ranked search over the Latch documentation (titles, headings and text). Returns slug, title, url and a snippet; read a hit with read_doc.",
    kind: "Docs",
    prompt: "Search the Latch docs for how guardian recovery works and how the owner can veto it, then summarise with links.",
  },
  read_doc: {
    title: "Read a Latch docs page",
    description: "The full Markdown of one docs page by slug (from search_docs), with its URL.",
    kind: "Docs",
    prompt: "Read the Latch docs page on the timelocked controller and explain what happens between queue and execute.",
  },
  network_status: {
    title: "Robinhood Chain network status",
    description: "Live status of the Robinhood Chain mainnet and testnet RPCs: reachable, reported chain id, block number, gas price and latency.",
    kind: "Live RPC",
    prompt: "Are the Robinhood Chain mainnet and testnet RPCs up right now? Give block heights and latency.",
  },
} as const;

export type McpToolName = keyof typeof MCP_TOOLS;

const info = (name: McpToolName) => ({ title: MCP_TOOLS[name].title, description: MCP_TOOLS[name].description });

const site = () => (process.env.NEXT_PUBLIC_APP_URL ?? BRAND.domain).replace(/\/$/, "");

const INSTRUCTIONS = `Latch is a read-only helper for post-quantum (NIST FIPS 204/205) keys on Robinhood Chain. It never holds keys, never signs and never sends transactions: digests and fingerprints it returns must be signed by the user with their own key (browser console or latchkit CLI). Quote numbers exactly as returned, cite docs URLs from search_docs/read_doc, and never call anything "quantum-proof" (say "designed to resist known quantum attacks"). Latch is not audited and not affiliated with Robinhood.`;

export function buildMcpServer() {
  const server = new McpServer({ name: `${BRAND.name.toLowerCase()}-mcp`, version: "1.0.0" }, { instructions: INSTRUCTIONS });
  const ro = { readOnlyHint: true, destructiveHint: false } as const;
  const live = { ...ro, openWorldHint: true } as const;

  server.registerTool(
    "inspect_authority",
    {
      ...info("inspect_authority"),
      annotations: live,
      inputSchema: { address: addr, network: net },
    },
    async ({ address, network }) => json(await inspect(network, address)),
  );

  server.registerTool(
    "chain_readiness",
    {
      ...info("chain_readiness"),
      annotations: ro,
      inputSchema: { chain: z.string().optional().describe("chain id or name; omit for all") },
    },
    async ({ chain }) => {
      const d = readiness();
      if (!chain) return json(d);
      const q = chain.toLowerCase();
      return json(d.chains.filter((c) => c.id.toLowerCase() === q || c.name.toLowerCase().includes(q) || String(c.chainId) === q));
    },
  );

  server.registerTool(
    "account_digest",
    {
      ...info("account_digest"),
      annotations: ro,
      inputSchema: {
        chainId: z.number().int(),
        account: addr,
        nonce: z.string().describe("decimal"),
        deadline: z.string().describe("unix seconds"),
        calls: z.array(z.object({ target: addr, value: z.string().default("0"), data: hex.default("0x") })),
      },
    },
    async (a) => {
      const digest = accountDigest({
        chainId: a.chainId,
        account: getAddress(a.account),
        nonce: BigInt(a.nonce),
        deadline: BigInt(a.deadline),
        calls: a.calls.map((c) => ({ target: getAddress(c.target), value: BigInt(c.value), data: c.data as Hex })),
      });
      return json({ digest, fingerprint: fingerprint(digest), context: "latch/v1" });
    },
  );

  server.registerTool(
    "controller_digest",
    {
      ...info("controller_digest"),
      annotations: ro,
      inputSchema: {
        chainId: z.number().int(),
        controller: addr,
        nonce: z.string(),
        action: z.enum(["queue", "cancel"]),
        target: addr.optional(),
        value: z.string().default("0"),
        data: hex.default("0x"),
        salt: hex.optional(),
        opId: hex.optional(),
      },
    },
    async (a) => {
      const id =
        (a.opId as Hex | undefined) ??
        (a.target && a.salt ? opId({ target: getAddress(a.target), value: BigInt(a.value), data: a.data as Hex, salt: a.salt as Hex }) : null);
      if (!id) throw new Error("Give opId, or target + salt (+ value, data).");
      const digest = controllerDigest({
        chainId: a.chainId,
        controller: getAddress(a.controller),
        nonce: BigInt(a.nonce),
        action: a.action === "cancel" ? ACTION.CANCEL : ACTION.QUEUE,
        opId: id,
      });
      return json({ opId: id, digest, fingerprint: fingerprint(digest) });
    },
  );

  server.registerTool(
    "fingerprint",
    {
      ...info("fingerprint"),
      annotations: ro,
      inputSchema: { digest: hex },
    },
    async ({ digest }) => json({ fingerprint: fingerprint(digest as Hex) }),
  );

  server.registerTool(
    "verify_signature",
    {
      ...info("verify_signature"),
      annotations: ro,
      inputSchema: { scheme: z.enum(["ml-dsa-44", "slh-dsa-sha2-128s"]), publicKey: hex, digest: hex, signature: hex },
    },
    async (a) => json({ valid: verifyDigest(a.scheme as Scheme, a.digest as Hex, a.signature as Hex, a.publicKey as Hex) }),
  );

  server.registerTool(
    "schemes_and_contracts",
    {
      ...info("schemes_and_contracts"),
      annotations: ro,
      inputSchema: {},
    },
    async () => json({ schemes: SCHEMES, deployments: deployments() }),
  );

  server.registerTool(
    "search_docs",
    {
      ...info("search_docs"),
      annotations: ro,
      inputSchema: { query: z.string().min(1).max(200), limit: z.number().int().min(1).max(20).default(8) },
    },
    async ({ query, limit }) =>
      json({ results: searchDocs(query, limit).map((r) => ({ slug: r.slug, title: r.title, url: `${site()}${r.url}`, snippet: r.snippet })) }),
  );

  server.registerTool(
    "read_doc",
    {
      ...info("read_doc"),
      annotations: ro,
      inputSchema: { slug: z.string().min(1).max(80).describe("docs slug, e.g. latch-controller") },
    },
    async ({ slug }) => {
      const d = getDoc(slug.replace(/^\/?docs\//, "").trim());
      if (!d) return { ...json({ error: `No docs page "${slug}". Use search_docs to find a slug.` }), isError: true };
      return json({ slug: d.slug, title: d.title, url: `${site()}/docs/${d.slug}`, group: d.group, markdown: d.body });
    },
  );

  server.registerTool("network_status", { ...info("network_status"), annotations: live, inputSchema: {} }, async () => json(await networkStatus()));

  return server;
}
