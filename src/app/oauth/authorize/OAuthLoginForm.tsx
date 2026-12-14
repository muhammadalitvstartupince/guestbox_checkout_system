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
      {pending ? "Signing in..." : "Authorize"}
    </button>
  );
}

export function OAuthLoginForm({
  clientName,
  action,
  error,
}: {
  clientName: string;
  action: (formData: FormData) => Promise<void>;
  error?: string;
}) {
  return (
    <div className="w-full max-w-sm rounded-2xl border border-zinc-800 bg-zinc-900 p-6 shadow-xl">
      <div className="mb-5 text-center">
        <h1 className="text-lg font-bold text-white">GuestBox Admin</h1>
        <p className="mt-1 text-xs text-zinc-400">
          <span className="font-medium text-indigo-400">{clientName}</span> wants to access your order data via MCP.
        </p>
      </div>

      {error && (
        <div className="mb-4 rounded-lg bg-red-900/30 px-3 py-2 text-xs text-red-400">
          {error}
        </div>
      )}

      <form action={action} className="space-y-3">
        <div>
          <label className="mb-1 block text-xs text-zinc-400">Admin Email</label>
          <input
            name="email"
            type="email"
            required
            autoFocus
            className="w-full rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-2 text-sm text-white placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
            placeholder="admin@example.com"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs text-zinc-400">Password</label>
          <input
            name="password"
            type="password"
            required
            className="w-full rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-2 text-sm text-white placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
          />
        </div>
        <SubmitButton />
      </form>

      <p className="mt-4 text-center text-xs text-zinc-500">
        Only admin accounts can authorize MCP access. All tool calls are logged.
      </p>
    </div>
  );
}
