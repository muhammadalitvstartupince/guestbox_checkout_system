import "server-only";
import { createHash, timingSafeEqual } from "crypto";
import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { prisma } from "@/lib/db/client";
import { sendEmail } from "@/lib/email/send";
import { getEmailSettings } from "@/lib/email/settings";

const COOKIE_NAME = "pending_2fa";
const CODE_LENGTH = 6;
const CODE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const MAX_VERIFY_ATTEMPTS = 5;
const MAX_SENDS_PER_WINDOW = 3;

function getSecretKey(): Uint8Array {
  const secret = process.env.ADMIN_SESSION_SECRET;
  if (!secret) throw new Error("ADMIN_SESSION_SECRET is not set");
  return new TextEncoder().encode(secret);
}

function hashCode(code: string): string {
  return createHash("sha256").update(code).digest("hex");
}

function generateCode(): string {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  const num = ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0;
  return String(num % 1_000_000).padStart(CODE_LENGTH, "0");
}

export interface PendingLogin {
  adminUserId: string;
  email: string;
  name: string;
  role: string;
  codeHash: string;
  nonce: string;
  oauthClientId?: string;
  oauthRedirectUri?: string;
  oauthCodeChallenge?: string;
  oauthState?: string;
}

interface RequestMeta {
  ipAddress?: string;
  userAgent?: string;
}

async function logEvent(
  email: string,
  event: string,
  adminUserId?: string,
  nonce?: string,
  meta?: RequestMeta,
) {
  await prisma.adminLoginLog.create({
    data: {
      adminUserId: adminUserId ?? null,
      email,
      event,
      nonce: nonce ?? null,
      ipAddress: meta?.ipAddress ?? null,
      userAgent: meta?.userAgent ?? null,
    },
  });
}

/** Generate a code, email it, and set the pending cookie. */
export async function initiate2FA(
  admin: { id: string; email: string; name: string; role: string },
  meta?: RequestMeta,
  oauthParams?: {
    clientId: string;
    redirectUri: string;
    codeChallenge: string;
    state?: string;
  },
): Promise<{ success: true } | { success: false; error: string }> {
  // Rate limit code sends via DB
  const since = new Date(Date.now() - CODE_TTL_MS);
  const recentSends = await prisma.adminLoginLog.count({
    where: { email: admin.email, event: "2fa_sent", createdAt: { gte: since } },
  });
  if (recentSends >= MAX_SENDS_PER_WINDOW) {
    await logEvent(admin.email, "2fa_rate_limited", admin.id, undefined, meta);
    return { success: false, error: "Too many verification codes requested. Wait a few minutes." };
  }

  const code = generateCode();
  const nonce = crypto.randomUUID();

  // Send email
  const settings = await getEmailSettings();
  const result = await sendEmail({
    to: admin.email,
    subject: "Your GuestBox Admin Login Code",
    html: `
      <div style="font-family: sans-serif; max-width: 400px; margin: 0 auto;">
        <h2 style="color: #333;">Login Verification</h2>
        <p style="color: #555;">Your verification code is:</p>
        <div style="font-size: 32px; font-weight: bold; letter-spacing: 8px; text-align: center; padding: 20px; background: #f5f5f5; border-radius: 8px; margin: 16px 0;">
          ${code}
        </div>
        <p style="color: #888; font-size: 13px;">This code expires in 5 minutes. If you didn't request this, ignore this email.</p>
      </div>
    `,
    apiKey: settings.sendgridApiKey,
    from: settings.emailFrom,
  });

  if (!result.success) {
    return { success: false, error: result.error ?? "Failed to send verification email" };
  }

  await logEvent(admin.email, "2fa_sent", admin.id, nonce, meta);

  // Create pending login JWT
  const payload: PendingLogin = {
    adminUserId: admin.id,
    email: admin.email,
    name: admin.name,
    role: admin.role,
    codeHash: hashCode(code),
    nonce,
  };
  if (oauthParams) {
    payload.oauthClientId = oauthParams.clientId;
    payload.oauthRedirectUri = oauthParams.redirectUri;
    payload.oauthCodeChallenge = oauthParams.codeChallenge;
    payload.oauthState = oauthParams.state;
  }

  const token = await new SignJWT(payload as unknown as Record<string, unknown>)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(new Date(Date.now() + CODE_TTL_MS))
    .sign(getSecretKey());

  const cookieStore = await cookies();
  cookieStore.set(COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    maxAge: Math.floor(CODE_TTL_MS / 1000),
    sameSite: "lax",
    path: "/",
  });

  return { success: true };
}

/** Check if a pending 2FA cookie exists. */
export async function hasPending2FA(): Promise<boolean> {
  const cookieStore = await cookies();
  return !!cookieStore.get(COOKIE_NAME)?.value;
}

/** Verify the code against the pending cookie. Returns the pending login data or null. */
export async function verify2FA(code: string, meta?: RequestMeta): Promise<PendingLogin | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(COOKIE_NAME)?.value;
  if (!token) return null;

  let pending: PendingLogin;
  try {
    const { payload } = await jwtVerify(token, getSecretKey(), { algorithms: ["HS256"] });
    pending = payload as unknown as PendingLogin;
  } catch {
    cookieStore.delete(COOKIE_NAME);
    return null;
  }

  // Brute-force check via DB: count failed attempts for this nonce
  const failedAttempts = await prisma.adminLoginLog.count({
    where: { nonce: pending.nonce, event: "2fa_fail" },
  });
  if (failedAttempts >= MAX_VERIFY_ATTEMPTS) {
    cookieStore.delete(COOKIE_NAME);
    await logEvent(pending.email, "2fa_locked", pending.adminUserId, pending.nonce, meta);
    return null;
  }

  // Timing-safe code comparison
  const incomingHash = hashCode(code);
  const a = Buffer.from(pending.codeHash, "hex");
  const b = Buffer.from(incomingHash, "hex");
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    await logEvent(pending.email, "2fa_fail", pending.adminUserId, pending.nonce, meta);
    // Check if this was the last attempt
    if (failedAttempts + 1 >= MAX_VERIFY_ATTEMPTS) {
      cookieStore.delete(COOKIE_NAME);
    }
    return null;
  }

  // Correct — clear cookie, log success
  cookieStore.delete(COOKIE_NAME);
  await logEvent(pending.email, "2fa_ok", pending.adminUserId, pending.nonce, meta);

  return pending;
}

/** Clear the pending cookie. */
export async function clearPending2FA(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.delete(COOKIE_NAME);
}

/** Log a password attempt (called from login actions). */
export async function logPasswordAttempt(
  email: string,
  success: boolean,
  adminUserId?: string,
  meta?: RequestMeta,
) {
  await logEvent(email, success ? "password_ok" : "password_fail", adminUserId, undefined, meta);
}
