// Streamable HTTP MCP endpoint (stateless: a fresh server + transport per request).
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { buildMcpServer, MCP_TOOLS } from "@/lib/mcp/server";
import { rateLimit } from "@/lib/server/rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function handle(req: Request) {
  const limited = rateLimit(req, "mcp", 300, 10 * 60_000);
  if (limited) return limited;
  const server = buildMcpServer();
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  try {
    return await transport.handleRequest(req);
  } finally {
    // Stateless: nothing to keep after the response is produced.
    void server.close();
  }
}

export const POST = handle;
export const DELETE = handle;

export function GET() {
  return Response.json(
    {
      name: "latch-mcp",
      transport: "streamable-http",
      usage: "POST JSON-RPC 2.0 MCP messages to this URL (Accept: application/json, text/event-stream).",
      tools: Object.keys(MCP_TOOLS),
      limit: "300 requests per 10 minutes per IP",
    },
    { status: 200 },
  );
}
