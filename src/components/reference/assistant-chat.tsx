"use client";
import { useEffect, useRef, useState } from "react";
import { Button, Copy, Mark, Note, Panel, cx } from "@/components/ui";
import { MarkdownLite } from "./markdown-lite";

type ToolChip = { id: string; name: string; status: "running" | "done" | "error"; summary?: string };
type Msg = { role: "user" | "assistant"; content: string; tools?: ToolChip[]; error?: string; mode?: "model" | "search" };
type Event =
  | { type: "mode"; mode: "model" | "search"; model?: string }
  | { type: "text"; text: string }
  | { type: "tool"; id: string; name: string; status: ToolChip["status"]; summary?: string }
  | { type: "done" }
  | { type: "error"; error: string };

const MAX_MESSAGES = 24;
const MAX_CHARS = 4000;

const SUGGESTED = [
  "How does a Latch account check a post-quantum signature?",
  "What does the controller timelock protect against?",
  "Which Latch contracts are deployed, and are they audited?",
  "What is the ten-word fingerprint for?",
  "Which chains let users sign with post-quantum keys today?",
  "Is Robinhood Chain reachable right now? Latest block?",
];

const TOOL_LABEL: Record<string, string> = {
  search_docs: "Searched docs",
  read_doc: "Read a doc",
  inspect_authority: "Inspected address",
  chain_readiness: "Readiness data",
  evidence: "Evidence report",
  network_status: "Network status",
};

export function AssistantChat() {
  const [status, setStatus] = useState<{ mode: "model" | "search"; model?: string } | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetch("/api/assistant")
      .then((r) => r.json())
      .then(setStatus)
      .catch(() => setStatus(null));
  }, []);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [msgs]);

  const patchLast = (fn: (m: Msg) => Msg) => setMsgs((all) => [...all.slice(0, -1), fn(all[all.length - 1])]);

  async function ask(text: string) {
    const q = text.trim();
    if (!q || busy) return;
    const history = [...msgs.filter((m) => !m.error || m.content), { role: "user" as const, content: q }]
      .filter((m) => m.content.trim())
      .map(({ role, content }) => ({ role, content: content.slice(0, MAX_CHARS) }));
    // Keep strict user/assistant alternation even if an earlier answer failed.
    const clean: { role: "user" | "assistant"; content: string }[] = [];
    for (const m of history) {
      if (clean.length && clean[clean.length - 1].role === m.role) clean[clean.length - 1] = m;
      else clean.push(m);
    }
    setMsgs((m) => [...m, { role: "user", content: q }, { role: "assistant", content: "", tools: [] }]);
    setInput("");
    setBusy(true);
    const ctl = new AbortController();
    abort.current = ctl;
    try {
      const res = await fetch("/api/assistant", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ messages: clean.slice(-MAX_MESSAGES) }),
        signal: ctl.signal,
      });
      if (!res.ok || !res.body) {
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(j.error ?? `HTTP ${res.status}`);
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let cut: number;
        while ((cut = buf.indexOf("\n\n")) >= 0) {
          const chunk = buf.slice(0, cut);
          buf = buf.slice(cut + 2);
          const data = chunk
            .split("\n")
            .filter((l) => l.startsWith("data: "))
            .map((l) => l.slice(6))
            .join("");
          if (!data) continue;
          const e = JSON.parse(data) as Event;
          if (e.type === "text") patchLast((m) => ({ ...m, content: m.content + e.text }));
          else if (e.type === "mode") patchLast((m) => ({ ...m, mode: e.mode }));
          else if (e.type === "tool")
            patchLast((m) => {
              const tools = [...(m.tools ?? [])];
              const at = tools.findIndex((t) => t.id === e.id);
              const chip = { id: e.id, name: e.name, status: e.status, summary: e.summary };
              if (at >= 0) tools[at] = chip;
              else tools.push(chip);
              return { ...m, tools };
            });
          else if (e.type === "error") patchLast((m) => ({ ...m, error: e.error }));
        }
      }
    } catch (e) {
      if ((e as Error).name !== "AbortError") patchLast((m) => ({ ...m, error: (e as Error).message }));
    } finally {
      setBusy(false);
      abort.current = null;
    }
  }

  const full = msgs.length >= MAX_MESSAGES;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
      <Panel
        title="Conversation"
        note={
          status ? (
            status.mode === "model" ? (
              <span>Answers by {status.model} with live, read-only tools</span>
            ) : (
              <span>Search mode: no language model configured</span>
            )
          ) : undefined
        }
        className="min-w-0"
      >
        <div className="min-h-[320px] space-y-5" role="log" aria-live="polite" aria-busy={busy}>
          {msgs.length === 0 && (
            <div>
              <p className="text-paper-dim">Ask about Latch, its contracts and docs, or paste a Robinhood Chain contract address to see who controls it.</p>
              <ul className="mt-4 grid gap-2 sm:grid-cols-2">
                {SUGGESTED.map((s) => (
                  <li key={s}>
                    <button
                      type="button"
                      onClick={() => ask(s)}
                      className="w-full border border-line-strong px-3 py-2 text-left text-sm hover:border-paper focus-visible:outline-2 focus-visible:outline-paper"
                    >
                      {s}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {msgs.map((m, i) =>
            m.role === "user" ? (
              <div key={i} className="ml-auto max-w-[85%] border-l-2 border-sodium bg-white/5 px-3 py-2">
                <p className="whitespace-pre-wrap">{m.content}</p>
              </div>
            ) : (
              <div key={i} className="max-w-full">
                {!!m.tools?.length && (
                  <ul className="mb-2 flex flex-wrap gap-2" aria-label="Tools used">
                    {m.tools.map((t) => (
                      <li key={t.id}>
                        <span
                          className={cx(
                            "inline-flex items-center gap-1.5 border px-2 py-0.5 text-xs",
                            t.status === "error" ? "border-signal text-signal" : t.status === "running" ? "border-line-strong text-paper-dim" : "border-frost/60 text-frost",
                          )}
                          title={t.summary}
                        >
                          {t.status === "running" && <span className="h-1.5 w-1.5 animate-pulse bg-current" aria-hidden />}
                          {TOOL_LABEL[t.name] ?? t.name}
                          {t.summary && <span className="text-paper-dim">: {t.summary}</span>}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                {m.mode === "search" && <Mark tone="muted">Search mode</Mark>}
                {m.content ? (
                  <div className="mt-2">
                    <MarkdownLite text={m.content} />
                  </div>
                ) : (
                  busy && i === msgs.length - 1 && !m.error && <p className="text-sm text-paper-dim">Working…</p>
                )}
                {m.error && (
                  <div className="mt-2">
                    <Note tone="error">{m.error}</Note>
                  </div>
                )}
                {m.content && !(busy && i === msgs.length - 1) && (
                  <div className="mt-2">
                    <Copy text={m.content} />
                  </div>
                )}
              </div>
            ),
          )}
          <div ref={end} />
        </div>

        <form
          className="mt-6 border-t border-line pt-4"
          onSubmit={(e) => {
            e.preventDefault();
            ask(input);
          }}
        >
          <label htmlFor="ask" className="mb-1 block text-sm font-medium text-paper-dim">
            Your question
          </label>
          <textarea
            id="ask"
            rows={3}
            maxLength={MAX_CHARS}
            value={input}
            disabled={full}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                ask(input);
              }
            }}
            placeholder={full ? "This conversation is full. Clear it to ask more." : "Ask anything about Latch, or paste an address"}
            className="w-full border border-line-strong bg-prussian-ink/60 px-3 py-2.5 text-paper placeholder:text-paper-dim/60 focus:border-paper focus:outline-none"
          />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs tabular-nums text-paper-dim">
              {input.length}/{MAX_CHARS}, Enter sends, Shift+Enter adds a line
            </span>
            <div className="flex gap-2">
              {msgs.length > 0 && (
                <Button type="button" variant="ghost" size="sm" onClick={() => (abort.current?.abort(), setMsgs([]))}>
                  Clear
                </Button>
              )}
              {busy ? (
                <Button type="button" variant="line" size="sm" onClick={() => abort.current?.abort()}>
                  Stop
                </Button>
              ) : (
                <Button type="submit" size="sm" disabled={!input.trim() || full}>
                  Ask
                </Button>
              )}
            </div>
          </div>
        </form>
      </Panel>

      <aside className="space-y-4 text-sm">
        <Panel title="What it can do" tone="deep">
          <ul className="list-disc space-y-1.5 pl-5 marker:text-paper-dim">
            <li>Search and quote the docs, with links.</li>
            <li>Inspect a contract on Robinhood Chain live.</li>
            <li>Read the evidence report, network status and the chain readiness data.</li>
          </ul>
        </Panel>
        <Panel title="What it will not do" tone="deep">
          <ul className="list-disc space-y-1.5 pl-5 marker:text-paper-dim">
            <li>Sign, send or change anything.</li>
            <li>Ask for keys, seed phrases or passwords. Never paste them here.</li>
            <li>Talk about prices.</li>
          </ul>
          <p className="mt-3 text-xs text-paper-dim">30 questions per 10 minutes. Answers can be wrong; check the linked docs.</p>
        </Panel>
      </aside>
    </div>
  );
}
