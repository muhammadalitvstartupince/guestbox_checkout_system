"use client";

import { useActionState } from "react";
import { verifyLoginCode, type LoginFormState } from "../actions";

const initialState: LoginFormState = { status: "idle" };

export function VerifyCodeForm() {
  const [state, formAction, pending] = useActionState(verifyLoginCode, initialState);

  return (
    <div className="flex min-h-screen items-center justify-center bg-zinc-50 dark:bg-zinc-950">
      <div className="mx-auto w-full max-w-sm rounded-2xl border border-zinc-200 bg-white p-8 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
        <div className="mb-6">
          <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">Check your email</h1>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
            We sent a 6-digit verification code to your email. Enter it below to sign in.
          </p>
        </div>

        {state.status === "error" && state.message && (
          <div className="mb-4 rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-400">
            {state.message}
          </div>
        )}

        <form action={formAction} className="space-y-4">
          <div>
            <label htmlFor="code" className="mb-1 block text-sm text-zinc-700 dark:text-zinc-300">
              Verification Code
            </label>
            <input
              id="code"
              name="code"
              type="text"
              inputMode="numeric"
              pattern="[0-9]{6}"
              maxLength={6}
              required
              autoFocus
              autoComplete="one-time-code"
              placeholder="000000"
              className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-center text-lg tracking-[0.3em] text-zinc-900 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
            />
          </div>
          <button
            type="submit"
            disabled={pending}
            className="w-full rounded-lg bg-indigo-600 py-2.5 font-medium text-white transition hover:bg-indigo-700 disabled:opacity-60"
          >
            {pending ? "Verifying..." : "Verify"}
          </button>
        </form>

        <p className="mt-4 text-center text-xs text-zinc-400">
          Code expires in 5 minutes.{" "}
          <a href="/admin/login" className="text-indigo-500 hover:underline">
            Start over
          </a>
        </p>
      </div>
    </div>
  );
}
