"use client";

import { useActionState } from "react";
import { updateSalesSyncSettings } from "@/app/(main)/admin/(protected)/settings/sales-sync/actions";
import { initialSalesSyncSettingsFormState } from "@/app/(main)/admin/(protected)/settings/sales-sync/types";

interface Props {
  defaults: { enabled: boolean };
  hasToken: boolean;
}

const sectionClass = "rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900";

export function SalesSyncSettingsForm({ defaults, hasToken }: Props) {
  const [state, formAction, pending] = useActionState(updateSalesSyncSettings, initialSalesSyncSettingsFormState);

  return (
    <form action={formAction} className="space-y-6">
      {state.message && (
        <div
          className={`rounded-lg border p-3 text-sm ${
            state.status === "error"
              ? "border-red-300 bg-red-50 text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-400"
              : "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-400"
          }`}
        >
          {state.message}
        </div>
      )}

      <section className={sectionClass}>
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Sales Sync</h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Automatically send paid orders to the sales API every 5 minutes.
            </p>
          </div>
          <label className="flex items-center gap-2 text-sm text-zinc-700 dark:text-zinc-300">
            <input
              type="checkbox"
              name="enabled"
              defaultChecked={defaults.enabled}
              disabled={!hasToken}
              className="h-4 w-4 rounded accent-indigo-600"
            />
            Enable
          </label>
        </div>

        {!hasToken && (
          <p className="text-xs text-amber-600 dark:text-amber-400">
            Set the <code className="rounded bg-zinc-100 px-1 dark:bg-zinc-800">GUESTBOX_SALES_TOKEN</code> environment variable to enable this feature.
          </p>
        )}
      </section>

      <button
        type="submit"
        disabled={pending}
        className="rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-medium text-white transition hover:bg-indigo-700 disabled:opacity-60"
      >
        {pending ? "Saving..." : "Save Settings"}
      </button>
    </form>
  );
}
