import { createHash, timingSafeEqual } from "crypto";
import { prisma } from "@/lib/db/client";

// Rate limit: 60 requests/minute per key
const RATE_LIMIT = 60;
const RATE_WINDOW_MS = 60_000;
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

export function hashKey(plaintext: string): string {
  return createHash("sha256").update(plaintext).digest("hex");
}

export function generateApiKey(): { plaintext: string; hash: string; prefix: string } {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  const plaintext = `gbox_mcp_${hex}`;
  return {
    plaintext,
    hash: hashKey(plaintext),
    prefix: plaintext.slice(0, 17), // "gbox_mcp_" + 8 hex chars
  };
}

function checkRateLimit(keyId: string): boolean {
  const now = Date.now();
  const bucket = rateBuckets.get(keyId);
  if (!bucket || now >= bucket.resetAt) {
    rateBuckets.set(keyId, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return true;
  }
  bucket.count++;
  return bucket.count <= RATE_LIMIT;
}

export type AuthResult =
  | { ok: true; apiKeyId: string; adminUserId: string; adminEmail: string }
  | { ok: false; status: number; message: string };

export async function authenticateMcpRequest(authHeader: string | null): Promise<AuthResult> {
  if (!authHeader?.startsWith("Bearer ")) {
    return { ok: false, status: 401, message: "Missing or invalid Authorization header" };
  }

  const token = authHeader.slice(7);
  if (!token.startsWith("gbox_mcp_")) {
    return { ok: false, status: 401, message: "Invalid API key format" };
  }

  const incomingHash = hashKey(token);

  const apiKey = await prisma.mcpApiKey.findUnique({
    where: { keyHash: incomingHash },
    include: { adminUser: { select: { email: true } } },
  });

  if (!apiKey) {
    return { ok: false, status: 401, message: "Invalid API key" };
  }

  // Timing-safe comparison (the findUnique already matched, but guard against
  // subtle DB collation issues by confirming the hash byte-for-byte)
  const a = Buffer.from(apiKey.keyHash, "hex");
  const b = Buffer.from(incomingHash, "hex");
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { ok: false, status: 401, message: "Invalid API key" };
  }

  if (apiKey.revokedAt) {
    // Log attempt on revoked key
    await prisma.mcpAccessLog.create({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    data: { apiKeyId: apiKey.id, tool: "__revoked_attempt__", params: {} as any },
    });
    return { ok: false, status: 401, message: "API key has been revoked" };
  }

  if (!checkRateLimit(apiKey.id)) {
    return { ok: false, status: 429, message: "Rate limit exceeded (60 requests/minute)" };
  }

  // Update lastUsedAt (fire-and-forget)
  prisma.mcpApiKey.update({ where: { id: apiKey.id }, data: { lastUsedAt: new Date() } }).catch(() => {});

  return { ok: true, apiKeyId: apiKey.id, adminUserId: apiKey.adminUserId, adminEmail: apiKey.adminUser.email };
}

export async function logToolCall(apiKeyId: string, tool: string, params: Record<string, unknown>) {
  await prisma.mcpAccessLog.create({
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    data: { apiKeyId, tool, params: params as any },
  });
}
