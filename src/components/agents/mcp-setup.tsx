"use client";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { Copy, Mark, cx } from "@/components/ui";

export type ToolCard = { name: string; title: string; description: string; kind: string; prompt: string };

const subscribe = () => () => {};
/** The site's own origin: NEXT_PUBLIC_APP_URL when set, otherwise the address in the browser bar. */
function useBase(envUrl: string) {
  const origin = useSyncExternalStore(
    subscribe,
    () => window.location.origin,
    () => "",
  );
  return (envUrl || origin || "https://your-latch-site").replace(/\/$/, "");
}

function configs(url: string) {
  return [
    {
      id: "claude-desktop",
      label: "Claude Desktop",
      where: "Settings, Developer, Edit config (claude_desktop_config.json). Restart Claude after saving. mcp-remote bridges the HTTP endpoint to a local process.",
      lang: "json",
      code: JSON.stringify({ mcpServers: { latch: { command: "npx", args: ["-y", "mcp-remote", url] } } }, null, 2),
    },
    {
      id: "claude-code",
      label: "Claude Code",
      where: "Run once in a terminal. Check it with claude mcp list.",
      lang: "bash",
      code: `claude mcp add --transport http latch ${url}`,
    },
    {
      id: "cursor",
      label: "Cursor",
      where: "~/.cursor/mcp.json for every project, or .cursor/mcp.json in one project.",
      lang: "json",
      code: JSON.stringify({ mcpServers: { latch: { url } } }, null, 2),
    },
    {
      id: "vscode",
      label: "VS Code",
      where: ".vscode/mcp.json in your workspace (Copilot agent mode).",
      lang: "json",
      code: JSON.stringify({ servers: { latch: { type: "http", url } } }, null, 2),
    },
    {
      id: "windsurf",
      label: "Windsurf",
      where: "~/.codeium/windsurf/mcp_config.json, then refresh the MCP list.",
      lang: "json",
      code: JSON.stringify({ mcpServers: { latch: { serverUrl: url } } }, null, 2),
    },
    {
      id: "http",
      label: "Plain HTTP",
      where: "Any client that speaks JSON-RPC over HTTP. The server is stateless: no session header is needed between calls.",
      lang: "bash",
      code: [
        `curl -s ${url} \\`,
        `  -H 'content-type: application/json' \\`,
        `  -H 'accept: application/json, text/event-stream' \\`,
        `  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"curl","version":"1"}}}'`,
        ``,
        `curl -s ${url} \\`,
        `  -H 'content-type: application/json' \\`,
        `  -H 'accept: application/json, text/event-stream' \\`,
        `  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'`,
      ].join("\n"),
    },
  ];
}

export function McpProbe() {
  const [state, setState] = useState<{ ms: number; tools: number } | { error: string } | null>(null);
  const ran = useRef(false);
  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    const t0 = performance.now();
    fetch("/api/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    })
      .then(async (r) => {
        const ms = Math.round(performance.now() - t0);
        const j = (await r.json()) as { result?: { tools?: unknown[] } };
        if (!r.ok || !j.result?.tools) throw new Error(`HTTP ${r.status}`);
        setState({ ms, tools: j.result.tools.length });
      })
      .catch((e: Error) => setState({ error: e.message }));
  }, []);
  return (
    <p className="flex items-center gap-2 text-sm" aria-live="polite">
      <span aria-hidden className={cx("inline-block h-2 w-2", !state ? "bg-paper-dim" : "error" in state ? "bg-signal" : "bg-frost")} />
      {!state
        ? "Asking the MCP server for its tools…"
        : "error" in state
          ? `The MCP server did not answer from this browser (${state.error}).`
          : `MCP answered tools/list in ${state.ms} ms with ${state.tools} tools, from your browser just now.`}
    </p>
  );
}

export function McpSetup({ envUrl }: { envUrl: string }) {
  const base = useBase(envUrl);
  const url = `${base}/api/mcp`;
  const list = configs(url);
  const [tab, setTab] = useState(list[0].id);
  const id = useId();
  const cur = list.find((c) => c.id === tab)!;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border border-line-strong bg-prussian-ink/50 px-4 py-3">
        <span className="text-sm text-paper-dim">Endpoint</span>
        <code className="hex min-w-0 flex-1 break-all text-[0.95rem]">{url}</code>
        <Copy text={url} label="Copy URL" />
      </div>
      <div>
        <div role="tablist" aria-label="Client" className="flex flex-wrap gap-px border border-line-strong bg-line-strong">
          {list.map((c, i) => (
            <button
              key={c.id}
              id={`${id}-tab-${c.id}`}
              role="tab"
              type="button"
              aria-selected={tab === c.id}
              aria-controls={`${id}-panel`}
              tabIndex={tab === c.id ? 0 : -1}
              onClick={() => setTab(c.id)}
              onKeyDown={(e) => {
                const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
                if (!d) return;
                e.preventDefault();
                const next = list[(i + d + list.length) % list.length];
                setTab(next.id);
                document.getElementById(`${id}-tab-${next.id}`)?.focus();
              }}
              className={cx("flex-1 whitespace-nowrap px-3 py-2 text-sm", tab === c.id ? "bg-paper font-semibold text-prussian-ink" : "bg-prussian-deep text-paper-dim hover:text-paper")}
            >
              {c.label}
            </button>
          ))}
        </div>
        <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-tab-${tab}`} className="border border-t-0 border-line-strong bg-prussian-deep p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <p className="max-w-2xl text-sm text-paper-dim">{cur.where}</p>
            <Copy text={cur.code} label="Copy config" />
          </div>
          <pre className="mt-3 overflow-x-auto bg-prussian-ink p-4 text-[0.8rem] leading-relaxed">
            <code>{cur.code}</code>
          </pre>
        </div>
      </div>
    </div>
  );
}

export function ToolCards({ tools }: { tools: ToolCard[] }) {
  return (
    <ul className="grid gap-px border border-line-strong bg-line-strong md:grid-cols-2">
      {tools.map((t) => (
        <li key={t.name} className="flex flex-col bg-prussian-deep p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <code className="font-mono text-[0.95rem] font-semibold">{t.name}</code>
            <Mark tone={t.kind === "Live RPC" ? "ok" : "muted"}>{t.kind}</Mark>
          </div>
          <h3 className="wide mt-2 font-semibold">{t.title}</h3>
          <p className="mt-1 flex-1 text-sm text-paper-dim">{t.description}</p>
          <div className="mt-4 border-t border-line pt-3">
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm text-paper-dim">Try asking</span>
              <Copy text={t.prompt} label="Copy prompt" />
            </div>
            <p className="mt-1 text-sm italic">&ldquo;{t.prompt}&rdquo;</p>
          </div>
        </li>
      ))}
    </ul>
  );
}
