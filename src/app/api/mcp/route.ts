import { NextRequest, NextResponse } from "next/server";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { authenticateApiKey } from "@/lib/mcpAuth";
import { buildMcpServer } from "@/server/mcpServer";

/**
 * MCP endpoint for Claude/ChatGPT connectors. Stateless Streamable HTTP:
 * every request carries `Authorization: Bearer <mcp API key>` (see
 * /api/mcp/keys to mint one) and gets a fresh McpServer bound to that key's
 * user, so permission checks are identical to the web app's on every call.
 */
async function handle(req: NextRequest): Promise<Response> {
  const authHeader = req.headers.get("authorization");
  const token = authHeader?.replace(/^Bearer\s+/i, "") ?? null;

  let user;
  try {
    user = await authenticateApiKey(token);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Unauthorized" },
      { status: 401 }
    );
  }

  const server = buildMcpServer(user);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  await server.connect(transport);
  return transport.handleRequest(req);
}

export { handle as GET, handle as POST, handle as DELETE };
