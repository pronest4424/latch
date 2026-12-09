import Anthropic from "@anthropic-ai/sdk";
import { rateLimit } from "@/lib/server/rate-limit";
import { MODEL, hasModel, runModel, runSearch, type AssistantEvent, type ChatMessage } from "@/lib/server/assistant/run";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const MAX_MESSAGES = 24;
const MAX_CHARS = 4000;

/** Which mode answers right now, so the page can label itself before the first question. */
export function GET() {
  return Response.json(hasModel() ? { mode: "model", model: MODEL() } : { mode: "search" });
}

function validate(body: unknown): ChatMessage[] | string {
  const msgs = (body as { messages?: unknown })?.messages;
  if (!Array.isArray(msgs) || msgs.length === 0) return "Send {messages: [{role, content}]} with at least one message.";
  if (msgs.length > MAX_MESSAGES) return `At most ${MAX_MESSAGES} messages per conversation. Clear the chat to start again.`;
  const out: ChatMessage[] = [];
  for (const [i, m] of msgs.entries()) {
    const role = (m as { role?: unknown })?.role;
    const content = (m as { content?: unknown })?.content;
    if (role !== "user" && role !== "assistant") return `Message ${i + 1}: role must be user or assistant.`;
    if (typeof content !== "string" || !content.trim()) return `Message ${i + 1}: content must be non-empty text.`;
    if (content.length > MAX_CHARS) return `Message ${i + 1} is longer than ${MAX_CHARS} characters.`;
    if (i === 0 && role !== "user") return "The first message must be from the user.";
    if (i > 0 && out[i - 1].role === role) return `Messages must alternate between user and assistant (message ${i + 1}).`;
    out.push({ role, content });
  }
  if (out[out.length - 1].role !== "user") return "The last message must be from the user.";
  return out;
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  if (body === null) return Response.json({ error: "Body must be JSON." }, { status: 400 });
  const msgs = validate(body);
  if (typeof msgs === "string") return Response.json({ error: msgs }, { status: 400 });
  const limited = rateLimit(req, "assistant", 30, 10 * 60_000);
  if (limited) return limited;

  const enc = new TextEncoder();
  const abort = new AbortController();
  req.signal.addEventListener("abort", () => abort.abort());
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const send = (e: AssistantEvent) => {
        if (!open) return;
        try {
          controller.enqueue(enc.encode(`data: ${JSON.stringify(e)}\n\n`));
        } catch {
          open = false;
        }
      };
      try {
        if (hasModel()) await runModel(msgs, send, abort.signal);
        else await runSearch(msgs, send);
      } catch (e) {
        let msg = "The assistant failed. Try again in a moment.";
        if (e instanceof Anthropic.RateLimitError) msg = "The language model is busy (rate limited). Try again in a minute.";
        else if (e instanceof Anthropic.AuthenticationError) msg = "The server's language model key was rejected. Search mode still works if the key is removed.";
        else if (e instanceof Anthropic.APIError) msg = `The language model returned an error (${e.status ?? "network"}).`;
        else if (!abort.signal.aborted) console.error("assistant", e);
        send({ type: "error", error: msg });
      } finally {
        open = false;
        try {
          controller.close();
        } catch {}
      }
    },
    cancel() {
      abort.abort();
    },
  });
  return new Response(stream, {
    headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform", "x-accel-buffering": "no" },
  });
}
