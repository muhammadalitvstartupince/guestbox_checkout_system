"use client";

import { useFormStatus } from "react-dom";

function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="w-full rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
    >
      {pending ? "Verifying..." : "Verify & Authorize"}
    </button>
  );
}

export function OAuthVerifyForm({
  action,
  error,
  loginUrl,
}: {
  action: (formData: FormData) => Promise<void>;
  error?: string;
  loginUrl: string;
}) {
  return (
    <div className="w-full max-w-sm rounded-2xl border border-zinc-800 bg-zinc-900 p-6 shadow-xl">
      <div className="mb-5 text-center">
        <h1 className="text-lg font-bold text-white">Check your email</h1>
        <p className="mt-1 text-xs text-zinc-400">
          We sent a 6-digit verification code to your email. Enter it below to authorize access.
        </p>
      </div>

      {error && (
        <div className="mb-4 rounded-lg bg-red-900/30 px-3 py-2 text-xs text-red-400">
          {error}
        </div>
      )}

      <form action={action} className="space-y-3">
        <div>
          <label className="mb-1 block text-xs text-zinc-400">Verification Code</label>
          <input
            name="code"
            type="text"
            inputMode="numeric"
            pattern="[0-9]{6}"
            maxLength={6}
            required
            autoFocus
            autoComplete="one-time-code"
            placeholder="000000"
            className="w-full rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-2 text-center text-lg tracking-[0.3em] text-white placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
          />
        </div>
        <SubmitButton />
      </form>

      <p className="mt-4 text-center text-xs text-zinc-500">
        Code expires in 5 minutes.{" "}
        <a href={loginUrl} className="text-indigo-400 hover:underline">
          Start over
        </a>
      </p>
    </div>
  );
}
