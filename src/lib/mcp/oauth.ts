import { createHash, timingSafeEqual } from "crypto";
import { SignJWT, jwtVerify } from "jose";
import { prisma } from "@/lib/db/client";
import { generateApiKey } from "./auth";

function getSecret(): Uint8Array {
  const secret = process.env.ADMIN_SESSION_SECRET;
  if (!secret) throw new Error("ADMIN_SESSION_SECRET is not set");
  return new TextEncoder().encode(secret);
}

// Used auth code JTIs — prevents replay within the 5min window
const usedCodes = new Set<string>();

function hashSecret(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

function isValidRedirectUri(uri: string): boolean {
  try {
    const parsed = new URL(uri);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export function getBaseUrl(host: string): string {
  const proto = host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https";
  return `${proto}://${host}`;
}

// --- Client Registration (DB-backed) ---

export async function registerClient(params: {
  redirect_uris: string[];
  client_name?: string;
}): Promise<{ client_id: string; client_secret: string; redirect_uris: string[]; client_name?: string; created_at: number }> {
  for (const uri of params.redirect_uris) {
    if (!isValidRedirectUri(uri)) {
      throw new Error(`Invalid redirect_uri: ${uri}`);
    }
  }

  const client_secret = crypto.randomUUID();

  const row = await prisma.oAuthClient.create({
    data: {
      clientSecretHash: hashSecret(client_secret),
      redirectUris: params.redirect_uris,
      clientName: params.client_name,
    },
  });

  return {
    client_id: row.id,
    client_secret,
    redirect_uris: row.redirectUris,
    client_name: row.clientName ?? undefined,
    created_at: row.createdAt.getTime(),
  };
}

export async function getClient(clientId: string): Promise<{
  client_id: string;
  client_secret_hash: string;
  redirect_uris: string[];
  client_name?: string;
} | null> {
  const row = await prisma.oAuthClient.findUnique({ where: { id: clientId } });
  if (!row) return null;
  return {
    client_id: row.id,
    client_secret_hash: row.clientSecretHash,
    redirect_uris: row.redirectUris,
    client_name: row.clientName ?? undefined,
  };
}

type OAuthClientInfo = NonNullable<Awaited<ReturnType<typeof getClient>>>;

export function verifyClientSecret(client: OAuthClientInfo, secret: string): boolean {
  const incomingHash = hashSecret(secret);
  const a = Buffer.from(client.client_secret_hash, "hex");
  const b = Buffer.from(incomingHash, "hex");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function clientOwnsRedirectUri(client: OAuthClientInfo, uri: string): boolean {
  return client.redirect_uris.includes(uri);
}

// --- Authorization Codes (stateless JWT with single-use JTI) ---

export async function createAuthCode(params: {
  adminUserId: string;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
}): Promise<string> {
  const jti = crypto.randomUUID();
  return new SignJWT({
    sub: params.adminUserId,
    cid: params.clientId,
    ruri: params.redirectUri,
    cc: params.codeChallenge,
    jti,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(getSecret());
}

export async function verifyAuthCode(code: string): Promise<{
  adminUserId: string;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
} | null> {
  try {
    const { payload } = await jwtVerify(code, getSecret(), { algorithms: ["HS256"] });

    // Single-use: reject replayed codes
    const jti = payload.jti as string;
    if (!jti || usedCodes.has(jti)) return null;
    usedCodes.add(jti);
    // Clean up old JTIs periodically (codes expire in 5min)
    setTimeout(() => usedCodes.delete(jti), 5 * 60 * 1000);

    return {
      adminUserId: payload.sub as string,
      clientId: payload.cid as string,
      redirectUri: payload.ruri as string,
      codeChallenge: payload.cc as string,
    };
  } catch {
    return null;
  }
}

// --- PKCE (timing-safe) ---

export async function verifyPkce(codeVerifier: string, codeChallenge: string): Promise<boolean> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(codeVerifier));
  const computed = btoa(String.fromCharCode(...new Uint8Array(hash)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

  // Timing-safe comparison
  const a = Buffer.from(computed);
  const b = Buffer.from(codeChallenge);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

// --- Token Exchange ---
// Creates a real MCP API key and returns the plaintext as the OAuth access_token.

export async function exchangeCodeForToken(adminUserId: string, clientName?: string): Promise<{
  access_token: string;
  token_type: string;
}> {
  const { plaintext, hash, prefix } = generateApiKey();

  await prisma.mcpApiKey.create({
    data: {
      adminUserId,
      keyHash: hash,
      keyPrefix: prefix,
      name: clientName ?? "Claude.ai (auto)",
    },
  });

  return {
    access_token: plaintext,
    token_type: "bearer",
  };
}
