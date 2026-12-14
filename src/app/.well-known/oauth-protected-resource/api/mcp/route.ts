import { headers } from "next/headers";
import { getBaseUrl } from "@/lib/mcp/oauth";

export async function GET() {
  const h = await headers();
  const host = h.get("host") ?? "localhost:3000";
  const base = getBaseUrl(host);

  return Response.json({
    resource: `${base}/api/mcp`,
    authorization_servers: [`${base}`],
    bearer_methods_supported: ["header"],
    resource_name: "GuestBox Orders MCP",
  });
}
