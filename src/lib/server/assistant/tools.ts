import "server-only";
// Read-only tools the assistant can call. Nothing here signs, sends transactions or touches keys.
import type Anthropic from "@anthropic-ai/sdk";
import { getAddress, isAddress } from "viem";
import { z } from "zod";
import { inspect } from "@/lib/inspect/inspect";
import { readiness } from "@/lib/readiness";
import { evidence } from "@/lib/evidence";
import { deployments } from "@/lib/deployments";
import { networkStatus } from "@/lib/server/network";
import { listDocs, readDoc, searchDocs } from "./docs";

const addr = z.string().refine((v) => isAddress(v, { strict: false }), "an EVM address (0x + 40 hex)");

const schemas = {
  search_docs: z.object({ query: z.string().min(1).max(300) }),
  read_doc: z.object({ slug: z.string().min(1).max(120) }),
  inspect_authority: z.object({ address: addr, network: z.enum(["mainnet", "testnet"]).default("mainnet") }),
  chain_readiness: z.object({ chain: z.string().max(60).optional() }),
  evidence: z.object({}),
  network_status: z.object({}),
} as const;

export type ToolName = keyof typeof schemas;

export const TOOLS: Anthropic.Beta.BetaTool[] = [
  {
    name: "search_docs",
    description:
      "Keyword search over the Latch documentation and protocol spec. Returns the best matching sections with their URL (/docs/<slug>#section) and a short snippet. Use it before answering any question about how Latch works.",
    input_schema: { type: "object", properties: { query: { type: "string", description: "A few keywords" } }, required: ["query"], additionalProperties: false },
  },
  {
    name: "read_doc",
    description: "Full Markdown text of one doc page by slug (as returned by search_docs), for when a snippet is not enough.",
    input_schema: { type: "object", properties: { slug: { type: "string" } }, required: ["slug"], additionalProperties: false },
  },
  {
    name: "inspect_authority",
    description:
      "Live, read-only inspection of a Robinhood Chain address: who can change the contract (owner, proxy admin, AccessControl admins, Safe owners, timelocks, Latch accounts/controllers) down to the keys at the bottom, which of those are ECDSA keys with an exposed public key, findings and a 0-100 risk score.",
    input_schema: {
      type: "object",
      properties: { address: { type: "string" }, network: { type: "string", enum: ["mainnet", "testnet"], description: "Default mainnet" } },
      required: ["address"],
      additionalProperties: false,
    },
  },
  {
    name: "chain_readiness",
    description: "Sourced dataset of each blockchain's signature schemes, whether users can protect funds with post-quantum signatures today, and official migration proposals.",
    input_schema: { type: "object", properties: { chain: { type: "string", description: "Chain id or name; omit for all" } }, additionalProperties: false },
  },
  {
    name: "evidence",
    description: "The Latch evidence report: release stage, audit status, algorithm, test suites, measured gas, contract sizes, known limitations, and the deployed contract addresses per network.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "network_status",
    description: "Live status of the Robinhood Chain mainnet and testnet RPCs: reachable, latest block, gas price, latency.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
].map((t) => ({ ...t, eager_input_streaming: true }) as Anthropic.Beta.BetaTool);

export const isToolName = (n: string): n is ToolName => n in schemas;

const big = (_k: string, v: unknown) => (typeof v === "bigint" ? v.toString() : v);

export type ToolRun = { ok: boolean; content: string; summary: string };

/** Validates the input (the model's JSON is not trusted) and runs one tool. */
export async function runTool(name: string, raw: unknown): Promise<ToolRun> {
  if (!isToolName(name)) return { ok: false, content: JSON.stringify({ error: `Unknown tool ${name}` }), summary: "unknown tool" };
  const parsed = schemas[name].safeParse(raw ?? {});
  if (!parsed.success) return { ok: false, content: JSON.stringify({ error: "Invalid input", issues: parsed.error.issues.map((i) => i.message) }), summary: "invalid input" };
  try {
    switch (name) {
      case "search_docs": {
        const { query } = parsed.data as z.infer<(typeof schemas)["search_docs"]>;
        const hits = searchDocs(query, 6);
        return {
          ok: true,
          content: JSON.stringify({ results: hits, pages: hits.length ? undefined : listDocs().slice(0, 40) }),
          summary: `${hits.length} section${hits.length === 1 ? "" : "s"} for “${query}”`,
        };
      }
      case "read_doc": {
        const { slug } = parsed.data as z.infer<(typeof schemas)["read_doc"]>;
        const d = readDoc(slug);
        if (!d) return { ok: false, content: JSON.stringify({ error: `No doc ${slug}`, pages: listDocs() }), summary: `no page ${slug}` };
        return { ok: true, content: JSON.stringify(d), summary: d.url };
      }
      case "inspect_authority": {
        const { address, network } = parsed.data as z.infer<(typeof schemas)["inspect_authority"]>;
        const r = await inspect(network, getAddress(address));
        const ecdsa = r.nodes.filter((n) => n.kind === "eoa").length;
        return { ok: true, content: JSON.stringify(r, big), summary: `${address.slice(0, 8)}… on ${network}: score ${r.score}, ${ecdsa} ECDSA key${ecdsa === 1 ? "" : "s"}` };
      }
      case "chain_readiness": {
        const { chain } = parsed.data as z.infer<(typeof schemas)["chain_readiness"]>;
        const d = readiness();
        if (!chain) return { ok: true, content: JSON.stringify(d), summary: `${d.chains.length} chains` };
        const q = chain.toLowerCase();
        const hit = d.chains.filter((c) => c.id.toLowerCase() === q || c.name.toLowerCase().includes(q) || String(c.chainId) === q);
        return { ok: true, content: JSON.stringify({ checkedAt: d.checkedAt, method: d.method, chains: hit }), summary: `${hit.length} match${hit.length === 1 ? "" : "es"} for ${chain}` };
      }
      case "evidence": {
        const e = evidence();
        return { ok: true, content: JSON.stringify({ ...e, deployments: deployments() }), summary: `stage ${e.releaseStage}, ${e.suites.length} suites, ${e.gas.length} gas rows` };
      }
      case "network_status": {
        const s = await networkStatus();
        return { ok: true, content: JSON.stringify(s), summary: s.map((x) => `${x.id} ${x.reachable ? `#${x.blockNumber}` : "unreachable"}`).join(", ") };
      }
    }
  } catch (e) {
    return { ok: false, content: JSON.stringify({ error: (e as Error).message.split("\n")[0] }), summary: "failed" };
  }
  return { ok: false, content: "{}", summary: "failed" };
}
