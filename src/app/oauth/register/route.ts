import { registerClient } from "@/lib/mcp/oauth";

// Simple rate limit: max 10 registrations per minute per IP
const regBuckets = new Map<string, { count: number; resetAt: number }>();

function checkRegRateLimit(ip: string): boolean {
  const now = Date.now();
  const bucket = regBuckets.get(ip);
  if (!bucket || now >= bucket.resetAt) {
    regBuckets.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  bucket.count++;
  return bucket.count <= 10;
}

export async function POST(req: Request) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  if (!checkRegRateLimit(ip)) {
    return Response.json({ error: "rate_limit_exceeded" }, { status: 429 });
  }

  try {
    const body = await req.json();
    const redirect_uris = body.redirect_uris;
    if (!Array.isArray(redirect_uris) || redirect_uris.length === 0) {
      return Response.json({ error: "redirect_uris is required" }, { status: 400 });
    }

    const client = await registerClient({
      redirect_uris,
      client_name: typeof body.client_name === "string" ? body.client_name.slice(0, 200) : undefined,
    });

    return Response.json({
      client_id: client.client_id,
      client_secret: client.client_secret,
      redirect_uris: client.redirect_uris,
      client_name: client.client_name,
      client_id_issued_at: Math.floor(client.created_at / 1000),
      client_secret_expires_at: 0,
    }, { status: 201 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Invalid request";
    return Response.json({ error: message }, { status: 400 });
  }
}
