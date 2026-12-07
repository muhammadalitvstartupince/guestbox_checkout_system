"use client";

import { useActionState } from "react";
import { sendTestZohoErrorNotification } from "@/app/(main)/admin/(protected)/settings/notifications/actions";
import type { ActionState } from "@/app/(main)/admin/(protected)/settings/notifications/actions";

const sectionClass = "rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900";
const btnClass = "rounded-lg bg-zinc-900 px-4 py-1.5 text-sm font-medium text-white transition hover:bg-zinc-800 disabled:opacity-60 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300";

const initial: ActionState = { status: "idle" };

export function ZohoErrorTestPanel() {
  const [state, action, pending] = useActionState(sendTestZohoErrorNotification, initial);

  return (
    <section className={sectionClass}>
      <h2 className="mb-1 text-sm font-semibold text-zinc-900 dark:text-zinc-100">Test Zoho Error Notification</h2>
      <p className="mb-3 text-xs text-zinc-500 dark:text-zinc-400">Sends a sample Zoho sync failure message to the configured Slack webhook.</p>
      <form action={action}>
        <button type="submit" disabled={pending} className={btnClass}>{pending ? "Sending…" : "Send Test Notification"}</button>
      </form>
      {state.status !== "idle" && state.message && (
        <p className={`mt-2 text-sm ${state.status === "success" ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`}>
          {state.message}
        </p>
      )}
    </section>
  );
}
