import { headers } from "next/headers";
import { getBaseUrl } from "@/lib/mcp/oauth";

export async function GET() {
  const h = await headers();
  const host = h.get("host") ?? "localhost:3000";
  const base = getBaseUrl(host);

  return Response.json({
    issuer: base,
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/oauth/token`,
    registration_endpoint: `${base}/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code"],
    token_endpoint_auth_methods_supported: ["client_secret_post"],
    code_challenge_methods_supported: ["S256"],
  });
}
