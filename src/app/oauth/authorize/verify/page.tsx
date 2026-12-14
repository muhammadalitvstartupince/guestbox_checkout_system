import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { verify2FA } from "@/lib/auth/two-factor";
import { createAuthCode, getClient, clientOwnsRedirectUri } from "@/lib/mcp/oauth";
import { OAuthVerifyForm } from "./OAuthVerifyForm";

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

export default async function OAuthVerifyPage({ searchParams }: Props) {
  const params = await searchParams;
  const { client_id, redirect_uri, code_challenge } = params;

  // Re-validate OAuth params (defense in depth)
  if (!client_id || !redirect_uri || !code_challenge) {
    return (
      <div className="max-w-sm text-center">
        <h1 className="text-lg font-bold text-red-400">Invalid Request</h1>
        <p className="mt-2 text-sm text-zinc-400">Missing required parameters.</p>
      </div>
    );
  }

  const client = await getClient(client_id);
  if (!client || !clientOwnsRedirectUri(client, redirect_uri)) {
    return (
      <div className="max-w-sm text-center">
        <h1 className="text-lg font-bold text-red-400">Invalid Client</h1>
        <p className="mt-2 text-sm text-zinc-400">Client or redirect URI invalid. Try reconnecting.</p>
      </div>
    );
  }

  // Build safe params for error redirect back to this page
  const safeParams = new URLSearchParams();
  safeParams.set("client_id", client_id);
  safeParams.set("redirect_uri", redirect_uri);
  safeParams.set("response_type", "code");
  safeParams.set("code_challenge", code_challenge);
  if (params.code_challenge_method) safeParams.set("code_challenge_method", params.code_challenge_method);
  if (params.state) safeParams.set("state", params.state);

  async function handleVerify(formData: FormData) {
    "use server";

    const code = (formData.get("code") as string)?.trim();
    if (!code || code.length !== 6) {
      redirect(`/oauth/authorize/verify?${safeParams.toString()}&error=invalid_code`);
    }

    const h = await headers();
    const meta = {
      ipAddress: h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? h.get("x-real-ip") ?? undefined,
      userAgent: h.get("user-agent") ?? undefined,
    };
    const pending = await verify2FA(code, meta);
    if (!pending) {
      redirect(`/oauth/authorize/verify?${safeParams.toString()}&error=invalid_code`);
    }

    // Verify the pending token's OAuth params match the URL params
    if (pending.oauthClientId !== client_id || pending.oauthRedirectUri !== redirect_uri) {
      redirect(`/oauth/authorize/verify?${safeParams.toString()}&error=invalid_code`);
    }

    const authCode = await createAuthCode({
      adminUserId: pending.adminUserId,
      clientId: pending.oauthClientId!,
      redirectUri: pending.oauthRedirectUri!,
      codeChallenge: pending.oauthCodeChallenge!,
    });

    const callbackUrl = new URL(pending.oauthRedirectUri!);
    callbackUrl.searchParams.set("code", authCode);
    if (pending.oauthState) callbackUrl.searchParams.set("state", pending.oauthState);

    redirect(callbackUrl.toString());
  }

  const errorParam = params.error;

  return (
    <OAuthVerifyForm
      action={handleVerify}
      error={errorParam === "invalid_code" ? "Invalid or expired code. Please try again." : undefined}
      loginUrl={`/oauth/authorize?${safeParams.toString()}`}
    />
  );
}
