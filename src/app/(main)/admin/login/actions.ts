"use server";

import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { verifyPassword } from "@/lib/auth/password";
import { createSession } from "@/lib/auth/session";
import { initiate2FA, verify2FA, logPasswordAttempt } from "@/lib/auth/two-factor";

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1),
});

export interface LoginFormState {
  status: "idle" | "error" | "verify";
  message?: string;
}

const DUMMY_HASH = "$2b$12$t0rbpruRYQF9vIE5usGSl.ur0fo0CNgrEwZLQ41mMMS3BQ.prDQRm";

async function getRequestMeta() {
  const h = await headers();
  return {
    ipAddress: h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? h.get("x-real-ip") ?? undefined,
    userAgent: h.get("user-agent") ?? undefined,
  };
}

export async function login(_prevState: LoginFormState, formData: FormData): Promise<LoginFormState> {
  const parsed = loginSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });
  if (!parsed.success) {
    return { status: "error", message: "Enter a valid email and password." };
  }

  const meta = await getRequestMeta();
  const admin = await prisma.adminUser.findUnique({ where: { email: parsed.data.email } });
  const valid = await verifyPassword(parsed.data.password, admin?.passwordHash ?? DUMMY_HASH);

  if (!admin || !valid) {
    await logPasswordAttempt(parsed.data.email, false, admin?.id, meta);
    return { status: "error", message: "Invalid email or password." };
  }

  await logPasswordAttempt(admin.email, true, admin.id, meta);

  // Send 2FA code
  const result = await initiate2FA(
    { id: admin.id, email: admin.email, name: admin.name, role: admin.role },
    meta,
  );
  if (!result.success) {
    return { status: "error", message: result.error };
  }

  redirect("/admin/login/verify");
}

export async function verifyLoginCode(_prevState: LoginFormState, formData: FormData): Promise<LoginFormState> {
  const code = (formData.get("code") as string)?.trim();
  if (!code || code.length !== 6) {
    return { status: "error", message: "Enter the 6-digit code." };
  }

  const meta = await getRequestMeta();
  const pending = await verify2FA(code, meta);
  if (!pending) {
    return { status: "error", message: "Invalid or expired code. Please try again." };
  }

  await createSession({
    adminUserId: pending.adminUserId,
    email: pending.email,
    name: pending.name,
    role: pending.role,
  });
  redirect("/admin");
}
