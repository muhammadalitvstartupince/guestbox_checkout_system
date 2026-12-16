"use client";

import { useActionState } from "react";
import { runTestSync } from "@/app/(main)/admin/(protected)/settings/sales-sync/actions";
import { initialTestSyncState } from "@/app/(main)/admin/(protected)/settings/sales-sync/types";

const sectionClass = "rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900";
const btnClass =
  "rounded-lg bg-zinc-900 px-4 py-1.5 text-sm font-medium text-white transition hover:bg-zinc-800 disabled:opacity-60 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300";
const selectClass =
  "w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100";

export interface PaidOrderOption {
  id: string;
  label: string;
}

interface Props {
  orders: PaidOrderOption[];
  hasToken: boolean;
}

export function SalesSyncTestPanel({ orders, hasToken }: Props) {
  const [state, formAction, pending] = useActionState(runTestSync, initialTestSyncState);

  return (
    <section className={sectionClass}>
      <h2 className="mb-1 text-sm font-semibold text-zinc-900 dark:text-zinc-100">Test Single Order</h2>
      <p className="mb-3 text-xs text-zinc-500 dark:text-zinc-400">
        Send one paid order to the sales API to verify the integration before enabling batch sync.
      </p>

      {!hasToken && (
        <p className="mb-3 text-xs text-amber-600 dark:text-amber-400">
          Set <code className="rounded bg-zinc-100 px-1 dark:bg-zinc-800">GUESTBOX_SALES_TOKEN</code> to test.
        </p>
      )}

      <form action={formAction} className="flex items-end gap-3">
        <div className="flex-1">
          <select name="orderId" disabled={!hasToken || orders.length === 0} className={selectClass}>
            {orders.length === 0 ? (
              <option value="">No paid orders</option>
            ) : (
              <>
                <option value="">Select an order...</option>
                {orders.map((o) => (
                  <option key={o.id} value={o.id}>{o.label}</option>
                ))}
              </>
            )}
          </select>
        </div>
        <button type="submit" disabled={pending || !hasToken || orders.length === 0} className={btnClass}>
          {pending ? "Sending..." : "Send"}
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
