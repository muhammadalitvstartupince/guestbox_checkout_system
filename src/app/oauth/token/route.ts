import { getClient, verifyClientSecret, verifyAuthCode, verifyPkce, exchangeCodeForToken } from "@/lib/mcp/oauth";

export async function POST(req: Request) {
  let params: URLSearchParams;
  const contentType = req.headers.get("content-type") ?? "";

  if (contentType.includes("application/x-www-form-urlencoded")) {
    params = new URLSearchParams(await req.text());
  } else if (contentType.includes("application/json")) {
    const body = await req.json();
    // Flatten JSON object to key-value pairs (only string values)
    const flat: Record<string, string> = {};
    for (const [k, v] of Object.entries(body)) {
      if (typeof v === "string") flat[k] = v;
    }
    params = new URLSearchParams(flat);
  } else {
    return Response.json({ error: "unsupported_content_type" }, { status: 400 });
  }

  const grant_type = params.get("grant_type");
  const code = params.get("code");
  const client_id = params.get("client_id");
  const client_secret = params.get("client_secret");
  const code_verifier = params.get("code_verifier");

  if (grant_type !== "authorization_code") {
    return Response.json({ error: "unsupported_grant_type" }, { status: 400 });
  }
  if (!code || !client_id) {
    return Response.json({ error: "invalid_request" }, { status: 400 });
  }

  // Verify client exists
  const client = await getClient(client_id);
  if (!client) {
    return Response.json({ error: "invalid_client" }, { status: 401 });
  }

  // Verify client_secret
  if (client_secret && !verifyClientSecret(client, client_secret)) {
    return Response.json({ error: "invalid_client", error_description: "Bad client secret" }, { status: 401 });
  }

  // Verify auth code (single-use enforced inside verifyAuthCode)
  const authCode = await verifyAuthCode(code);
  if (!authCode) {
    return Response.json({ error: "invalid_grant", error_description: "Code expired, invalid, or already used" }, { status: 400 });
  }

  if (authCode.clientId !== client_id) {
    return Response.json({ error: "invalid_grant" }, { status: 400 });
  }

  // PKCE is mandatory — code_verifier must be present and valid
  if (!code_verifier) {
    return Response.json({ error: "invalid_request", error_description: "code_verifier is required" }, { status: 400 });
  }
  const pkceValid = await verifyPkce(code_verifier, authCode.codeChallenge);
  if (!pkceValid) {
    return Response.json({ error: "invalid_grant", error_description: "PKCE verification failed" }, { status: 400 });
  }

  const token = await exchangeCodeForToken(authCode.adminUserId, client.client_name);
  return Response.json(token);
}
