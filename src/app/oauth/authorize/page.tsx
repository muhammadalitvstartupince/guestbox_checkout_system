import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { prisma } from "@/lib/db/client";
import { verifyPassword } from "@/lib/auth/password";
import { getClient, clientOwnsRedirectUri } from "@/lib/mcp/oauth";
import { initiate2FA, logPasswordAttempt } from "@/lib/auth/two-factor";
import { OAuthLoginForm } from "./OAuthLoginForm";

const DUMMY_HASH = "$2b$12$t0rbpruRYQF9vIE5usGSl.ur0fo0CNgrEwZLQ41mMMS3BQ.prDQRm";

interface Props {
  searchParams: Promise<{
    client_id?: string;
    redirect_uri?: string;
    state?: string;
    code_challenge?: string;
    code_challenge_method?: string;
    response_type?: string;
    error?: string;
  }>;
}

export default async function OAuthAuthorizePage({ searchParams }: Props) {
  const params = await searchParams;
  const { client_id, redirect_uri, state, code_challenge, response_type } = params;

  if (!client_id || !redirect_uri || !code_challenge || response_type !== "code") {
    return (
      <div className="max-w-sm text-center">
        <h1 className="text-lg font-bold text-red-400">Invalid Request</h1>
        <p className="mt-2 text-sm text-zinc-400">Missing required OAuth parameters.</p>
      </div>
    );
  }

  const client = await getClient(client_id);
  if (!client) {
    return (
      <div className="max-w-sm text-center">
        <h1 className="text-lg font-bold text-red-400">Unknown Client</h1>
        <p className="mt-2 text-sm text-zinc-400">Client ID not recognized. Try reconnecting.</p>
      </div>
    );
  }

  if (!clientOwnsRedirectUri(client, redirect_uri)) {
    return (
      <div className="max-w-sm text-center">
        <h1 className="text-lg font-bold text-red-400">Invalid Redirect URI</h1>
        <p className="mt-2 text-sm text-zinc-400">The redirect URI does not match any registered for this client.</p>
      </div>
    );
  }

  const safeParams = new URLSearchParams();
  safeParams.set("client_id", client_id);
  safeParams.set("redirect_uri", redirect_uri);
  safeParams.set("response_type", "code");
  safeParams.set("code_challenge", code_challenge);
  if (params.code_challenge_method) safeParams.set("code_challenge_method", params.code_challenge_method);
  if (state) safeParams.set("state", state);

  async function handleLogin(formData: FormData) {
    "use server";

    const h = await headers();
    const meta = {
      ipAddress: h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? h.get("x-real-ip") ?? undefined,
      userAgent: h.get("user-agent") ?? undefined,
    };

    const email = (formData.get("email") as string)?.trim().toLowerCase();
    const password = formData.get("password") as string;

    if (!email || !password) {
      redirect(`/oauth/authorize?${safeParams.toString()}&error=missing_fields`);
    }

    const admin = await prisma.adminUser.findUnique({ where: { email } });
    const valid = await verifyPassword(password, admin?.passwordHash ?? DUMMY_HASH);

    if (!admin || !valid || admin.role !== "admin") {
      await logPasswordAttempt(email, false, admin?.id, meta);
      redirect(`/oauth/authorize?${safeParams.toString()}&error=invalid_credentials`);
    }

    await logPasswordAttempt(admin.email, true, admin.id, meta);

    const result = await initiate2FA(
      { id: admin.id, email: admin.email, name: admin.name, role: admin.role },
      meta,
      { clientId: client_id!, redirectUri: redirect_uri!, codeChallenge: code_challenge!, state },
    );

    if (!result.success) {
      redirect(`/oauth/authorize?${safeParams.toString()}&error=email_failed`);
    }

    redirect(`/oauth/authorize/verify?${safeParams.toString()}`);
  }

  const errorParam = params.error;

  return (
    <OAuthLoginForm
      clientName={client?.client_name ?? "AI Client"}
      action={handleLogin}
      error={
        errorParam === "invalid_credentials" ? "Invalid email or password." :
        errorParam === "missing_fields" ? "Please enter both email and password." :
        errorParam === "email_failed" ? "Failed to send verification email. Check Email Settings." :
        undefined
      }
    />
  );
}
