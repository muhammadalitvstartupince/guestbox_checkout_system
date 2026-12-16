"use client";

import { useActionState } from "react";
import { runBackfill } from "@/app/(main)/admin/(protected)/settings/sales-sync/actions";
import { initialBackfillState } from "@/app/(main)/admin/(protected)/settings/sales-sync/types";

const sectionClass = "rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900";
const btnClass =
  "rounded-lg bg-zinc-900 px-4 py-1.5 text-sm font-medium text-white transition hover:bg-zinc-800 disabled:opacity-60 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300";

interface Props {
  unsyncedCount: number;
  enabled: boolean;
}

export function SalesSyncBackfillPanel({ unsyncedCount, enabled }: Props) {
  const [state, formAction, pending] = useActionState(runBackfill, initialBackfillState);

  const remaining = state.remaining ?? unsyncedCount;
  const allSynced = remaining === 0 && state.status !== "idle";
  const disabled = pending || !enabled || allSynced;

  return (
    <section className={sectionClass}>
      <h2 className="mb-1 text-sm font-semibold text-zinc-900 dark:text-zinc-100">Backfill Orders</h2>
      <p className="mb-3 text-xs text-zinc-500 dark:text-zinc-400">
        Send existing paid orders to the sales API in batches of 25.
        {unsyncedCount > 0 && state.status === "idle" && (
          <> Currently <strong>{unsyncedCount}</strong> unsynced order{unsyncedCount === 1 ? "" : "s"}.</>
        )}
        {state.status !== "idle" && remaining > 0 && (
          <> <strong>{remaining}</strong> remaining.</>
        )}
        {allSynced && <> All orders are synced.</>}
      </p>

      {!enabled && (
        <p className="mb-3 text-xs text-amber-600 dark:text-amber-400">
          Enable sales sync above before running backfill.
        </p>
      )}

      <form action={formAction}>
        <button type="submit" disabled={disabled} className={btnClass}>
          {pending ? "Syncing..." : "Backfill Next Batch"}
        </button>
      </form>

      {state.status !== "idle" && state.message && (
        <p
          className={`mt-2 text-sm ${
            state.status === "success" ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"
          }`}
        >
          {state.message}
        </p>
      )}
    </section>
  );
}
