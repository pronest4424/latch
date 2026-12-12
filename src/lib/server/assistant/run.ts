import "server-only";
// The assistant: a streaming tool-use loop on the Claude API, or a plain search reply when no API key is set.
import Anthropic from "@anthropic-ai/sdk";
import { BRAND } from "@/lib/brand";
import { searchDocs } from "./docs";
import { TOOLS, runTool } from "./tools";

export type ChatMessage = { role: "user" | "assistant"; content: string };

export type AssistantEvent =
  | { type: "mode"; mode: "model" | "search"; model?: string }
  | { type: "text"; text: string }
  | { type: "tool"; id: string; name: string; input: unknown; status: "running" | "done" | "error"; summary?: string }
  | { type: "done"; stop?: string }
  | { type: "error"; error: string };

type Send = (e: AssistantEvent) => void;

export const MODEL = () => process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5";
export const hasModel = () => !!process.env.ANTHROPIC_API_KEY;

const SYSTEM = `You are the ${BRAND.name} assistant, a read-only helper inside the ${BRAND.name} console. ${BRAND.name} gives contracts and treasuries on Robinhood Chain post-quantum keys: smart accounts and a timelocked admin controller that verify ML-DSA-44 (NIST FIPS 204) and SLH-DSA-SHA2-128s (NIST FIPS 205) signatures on-chain.

How to answer
- Reply in the language the user writes in.
- Ground every answer in the tools. Search the docs (search_docs, then read_doc if needed) before explaining how ${BRAND.name} works. Use inspect_authority for questions about a specific address, evidence for test, gas, audit and deployment facts, network_status for live chain status and chain_readiness for other blockchains' post-quantum plans.
- Cite the pages you used as Markdown links with their site path, for example [Accounts](/docs/accounts). Only cite URLs that a tool returned.
- Quote numbers exactly as the tools return them (gas, sizes, counts, block numbers, scores). Never estimate or round a number the tools did not give you; if a number is missing, say it is not recorded yet.
- If the tools do not cover the question, say so plainly instead of guessing.
- Keep answers short and concrete: a few sentences or a short list, with code or commands in backticks when useful.

Rules
- Never call anything "quantum-proof" or "quantum-safe". Say "designed to resist known quantum attacks" or "post-quantum (NIST FIPS 204/205)".
- ${BRAND.name} is not audited and not affiliated with Robinhood. Say so when it matters.
- Never ask for, accept or repeat secret keys, seed phrases, keyfile passwords or private keys. If someone pastes one, tell them to treat it as compromised and not to share it. Keys stay in the browser or the latchkit CLI; the server never signs.
- You cannot send transactions, sign, or change anything. Point people to the console page or latchkit command that does it.
- No price talk: no token prices, investment advice or predictions. The only ${BRAND.token.symbol} token is ${BRAND.token.address} on Robinhood Chain mainnet; nothing in ${BRAND.name} needs it, and any other contract using the name is not ours.`;

/** Server-side refusal fallback is only offered on these models. */
const FALLBACK_MODELS = new Set(["claude-fable-5-2", "claude-fable-5-1", "claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5"]);

export async function runModel(history: ChatMessage[], send: Send, signal: AbortSignal) {
  const client = new Anthropic({ maxRetries: 2, timeout: 120_000 });
  const model = MODEL();
  send({ type: "mode", mode: "model", model });
  const messages: Anthropic.Beta.BetaMessageParam[] = history.map((m) => ({ role: m.role, content: m.content }));
  const fallback = FALLBACK_MODELS.has(model);

  for (let turn = 0; turn < 8; turn++) {
    if (signal.aborted) return;
    const stream = client.beta.messages.stream(
      {
        model,
        max_tokens: 16000,
        system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
        tools: TOOLS,
        messages,
        output_config: { effort: "medium" },
        ...(fallback ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
      },
      { signal },
    );
    stream.on("text", (t) => send({ type: "text", text: t }));

    let message: Anthropic.Beta.BetaMessage;
    try {
      message = await stream.finalMessage();
    } catch (e) {
      if (e instanceof Anthropic.APIError) throw e;
      if (signal.aborted) return;
      // A tool input that could not be parsed, or a dropped connection: re-issue the turn once.
      if (turn > 0) throw e;
      continue;
    }

    if (message.stop_reason === "refusal") {
      send({ type: "text", text: "\n\nI can't help with that one. Ask me about Latch, its docs, or a Robinhood Chain address." });
      return send({ type: "done", stop: "refusal" });
    }
    if (message.stop_reason === "pause_turn") {
      messages.push({ role: "assistant", content: message.content });
      continue;
    }
    const uses = message.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
    if (uses.length === 0) return send({ type: "done", stop: message.stop_reason ?? undefined });
    if (message.stop_reason === "max_tokens") {
      send({ type: "text", text: "\n\n(The answer was cut off. Ask a narrower question.)" });
      return send({ type: "done", stop: "max_tokens" });
    }

    messages.push({ role: "assistant", content: message.content });
    for (const u of uses) send({ type: "tool", id: u.id, name: u.name, input: u.input, status: "running" });
    const results = await Promise.all(
      uses.map(async (u) => {
        const r = await runTool(u.name, u.input);
        send({ type: "tool", id: u.id, name: u.name, input: u.input, status: r.ok ? "done" : "error", summary: r.summary });
        return { type: "tool_result" as const, tool_use_id: u.id, content: r.content.slice(0, 60_000), is_error: !r.ok || undefined };
      }),
    );
    messages.push({ role: "user", content: results });
  }
  send({ type: "text", text: "\n\n(Stopped after too many tool calls.)" });
  send({ type: "done", stop: "tool_limit" });
}

// ---------- Search mode: no API key ----------

const ADDRESS = /0x[0-9a-fA-F]{40}/g;

export async function runSearch(history: ChatMessage[], send: Send) {
  send({ type: "mode", mode: "search" });
  const q = history[history.length - 1].content;
  const parts: string[] = [
    "**Search mode.** No language model is configured on this server, so this is not a written answer: here are the doc sections that match your words best, plus live tool results where your message gives an address.",
  ];

  const addresses = [...new Set((q.match(ADDRESS) ?? []).map((a) => a.toLowerCase()))].slice(0, 2);
  const network = /\btestnet\b/i.test(q) ? "testnet" : "mainnet";
  for (const [i, address] of addresses.entries()) {
    const id = `search-inspect-${i}`;
    send({ type: "tool", id, name: "inspect_authority", input: { address, network }, status: "running" });
    const r = await runTool("inspect_authority", { address, network });
    send({ type: "tool", id, name: "inspect_authority", input: { address, network }, status: r.ok ? "done" : "error", summary: r.summary });
    if (!r.ok) {
      parts.push(`**${address}** on ${network}: could not inspect (${(JSON.parse(r.content) as { error?: string }).error ?? "error"}).`);
      continue;
    }
    const res = JSON.parse(r.content) as {
      summary: string;
      score: number;
      block: string;
      nodes: { kind: string; label: string; address: string; exposure: string }[];
      findings: { level: string; title: string }[];
    };
    const ecdsa = res.nodes.filter((n) => n.kind === "eoa");
    const lines = [
      `**${address}** on ${network} (block ${res.block}): ${res.summary}`,
      `- Risk score: ${res.score} of 100`,
      `- ECDSA keys in the chain of control: ${ecdsa.length}${ecdsa.length ? ` (${ecdsa.map((n) => `\`${n.address.slice(0, 10)}…\` ${n.exposure === "ecdsa-exposed" ? "public key exposed" : "public key not yet seen"}`).join(", ")})` : ""}`,
      ...res.findings.slice(0, 4).map((f) => `- ${f.level}: ${f.title}`),
    ];
    parts.push(lines.join("\n"));
  }

  if (/\b(block|rpc|network status|is .* (up|down)|status)\b/i.test(q)) {
    const id = "search-status";
    send({ type: "tool", id, name: "network_status", input: {}, status: "running" });
    const r = await runTool("network_status", {});
    send({ type: "tool", id, name: "network_status", input: {}, status: r.ok ? "done" : "error", summary: r.summary });
    if (r.ok) parts.push(`**Network status:** ${r.summary}.`);
  }

  const hits = searchDocs(q.replace(ADDRESS, " "), 4);
  send({ type: "tool", id: "search-docs", name: "search_docs", input: { query: q.slice(0, 120) }, status: "done", summary: `${hits.length} sections` });
  if (hits.length) {
    parts.push(
      hits
        .map((h) => `**[${h.title}${h.heading !== h.title ? `: ${h.heading}` : ""}](${h.url})**\n${h.snippet}`)
        .join("\n\n"),
    );
  } else if (!addresses.length) {
    parts.push("No doc section matched. Try other words, or paste a contract address to inspect it.");
  }

  // Stream it in pieces so the page behaves the same in both modes.
  const text = parts.join("\n\n");
  for (let i = 0; i < text.length; i += 160) send({ type: "text", text: text.slice(i, i + 160) });
  send({ type: "done", stop: "search" });
}
