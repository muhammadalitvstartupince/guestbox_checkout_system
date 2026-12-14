import { createHash, timingSafeEqual } from "crypto";
import { SignJWT, jwtVerify } from "jose";
import { prisma } from "@/lib/db/client";
import { generateApiKey } from "./auth";

function getSecret(): Uint8Array {
  const secret = process.env.ADMIN_SESSION_SECRET;
  if (!secret) throw new Error("ADMIN_SESSION_SECRET is not set");
  return new TextEncoder().encode(secret);
}

// In-memory OAuth client store. Clients survive within a single server instance.
// Claude.ai re-registers if the client_id is unknown, so cold starts are fine.
const clients = new Map<string, OAuthClient>();
const MAX_CLIENTS = 100;

// Used auth code JTIs — prevents replay within the 5min window
const usedCodes = new Set<string>();

interface OAuthClient {
  client_id: string;
  client_secret_hash: string;
  redirect_uris: string[];
  client_name?: string;
  created_at: number;
}

export function getBaseUrl(host: string): string {
  const proto = host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https";
  return `${proto}://${host}`;
}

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

// --- Client Registration ---

export function registerClient(params: {
  redirect_uris: string[];
  client_name?: string;
}): { client_id: string; client_secret: string; redirect_uris: string[]; client_name?: string; created_at: number } {
  // Validate redirect URIs
  for (const uri of params.redirect_uris) {
    if (!isValidRedirectUri(uri)) {
      throw new Error(`Invalid redirect_uri: ${uri}`);
    }
  }

  // Cap registered clients to prevent memory exhaustion
  if (clients.size >= MAX_CLIENTS) {
    // Evict oldest
    const oldest = [...clients.entries()].sort((a, b) => a[1].created_at - b[1].created_at)[0];
    if (oldest) clients.delete(oldest[0]);
  }

  const client_id = crypto.randomUUID();
  const client_secret = crypto.randomUUID();
  const client: OAuthClient = {
    client_id,
    client_secret_hash: hashSecret(client_secret),
    redirect_uris: params.redirect_uris,
    client_name: params.client_name,
    created_at: Date.now(),
  };
  clients.set(client_id, client);

  // Return plaintext secret to caller (shown once)
  return {
    client_id,
    client_secret,
    redirect_uris: client.redirect_uris,
    client_name: client.client_name,
    created_at: client.created_at,
  };
}

export function getClient(clientId: string): OAuthClient | undefined {
  return clients.get(clientId);
}

export function verifyClientSecret(client: OAuthClient, secret: string): boolean {
  const incomingHash = hashSecret(secret);
  const a = Buffer.from(client.client_secret_hash, "hex");
  const b = Buffer.from(incomingHash, "hex");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function clientOwnsRedirectUri(client: OAuthClient, uri: string): boolean {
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
