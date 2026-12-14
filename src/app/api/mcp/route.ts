import { headers } from "next/headers";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { authenticateMcpRequest, type AuthResult } from "@/lib/mcp/auth";
import { registerTools } from "@/lib/mcp/tools";
import { getBaseUrl } from "@/lib/mcp/oauth";

async function handleMcp(req: Request): Promise<Response> {
  try {
    // Auth first
    const auth: AuthResult = await authenticateMcpRequest(req.headers.get("Authorization"));
    if (!auth.ok) {
      const responseHeaders: Record<string, string> = { "Content-Type": "application/json" };

      // On 401, include WWW-Authenticate with resource metadata URL
      // so MCP clients (Claude.ai) can discover our OAuth endpoints
      if (auth.status === 401) {
        const h = await headers();
        const host = h.get("host") ?? "localhost:3000";
        const base = getBaseUrl(host);
        responseHeaders["WWW-Authenticate"] = `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/api/mcp"`;
      }

      return new Response(JSON.stringify({ error: auth.message }), {
        status: auth.status,
        headers: responseHeaders,
      });
    }

    // Stateless: one McpServer + transport per request (no session state needed
    // for simple tool calls; avoids cross-request memory on serverless)
    const server = new McpServer(
      { name: "guestbox-orders", version: "1.0.0" },
    );

    const apiKeyId = auth.apiKeyId;
    registerTools(server, () => apiKeyId);

    const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
    await server.connect(transport);

    return await transport.handleRequest(req);
  } catch (err) {
    console.error("[MCP] Error handling request:", err);
    return new Response(JSON.stringify({ error: "Internal server error" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
}

export async function POST(req: Request) {
  return handleMcp(req);
}

export async function GET(req: Request) {
  return handleMcp(req);
}

export async function DELETE(req: Request) {
  return handleMcp(req);
}
