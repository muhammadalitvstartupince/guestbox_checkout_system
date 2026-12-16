const EVENT_META: Record<string, { label: string; tone: "neutral" | "success" | "error" }> = {
  order_initiated: { label: "Checkout started", tone: "neutral" },
  billing_info_saved: { label: "Billing address saved", tone: "neutral" },
  payment_attempted: { label: "Payment attempted", tone: "neutral" },
  payment_succeeded: { label: "Payment succeeded", tone: "success" },
  payment_failed: { label: "Payment declined", tone: "error" },
  promo_applied: { label: "Promo code applied", tone: "neutral" },
  zoho_synced: { label: "Zoho invoice synced", tone: "success" },
  zoho_failed: { label: "Zoho invoice sync failed", tone: "error" },
  customer_email_sent: { label: "Confirmation email sent", tone: "success" },
  customer_email_failed: { label: "Confirmation email failed", tone: "error" },
  internal_email_sent: { label: "Internal notification sent", tone: "success" },
  internal_email_failed: { label: "Internal notification failed", tone: "error" },
  webhook_sent: { label: "Webhook sent", tone: "success" },
  webhook_failed: { label: "Webhook failed", tone: "error" },
  shipping_rate_selected: { label: "Shipping rate selected", tone: "neutral" },
  abandoned_notified: { label: "Abandoned checkout alert sent", tone: "neutral" },
  sales_synced: { label: "Order sent to sales", tone: "success" },
  sales_sync_failed: { label: "Sales sync failed", tone: "error" },
};

const DOT_COLOR: Record<string, string> = {
  neutral: "bg-zinc-400 dark:bg-zinc-500",
  success: "bg-emerald-500 dark:bg-emerald-400",
  error: "bg-red-500 dark:bg-red-400",
};

export interface OrderEventView {
  id: string;
  type: string;
  message: string | null;
  createdAt: Date;
}

function formatTimestamp(date: Date): string {
  return date.toISOString().slice(0, 19).replace("T", " ");
}

function formatDuration(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}h ${minutes}m ${seconds}s`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

export function OrderTimeline({ events }: { events: OrderEventView[] }) {
  if (events.length === 0) {
    return <p className="text-sm text-zinc-500 dark:text-zinc-400">No activity recorded yet.</p>;
  }

  const started = events.find((e) => e.type === "order_initiated");
  const completed = events.find((e) => e.type === "payment_succeeded");
  const totalTime = started && completed
    ? formatDuration(completed.createdAt.getTime() - started.createdAt.getTime())
    : null;

  return (
    <>
      <ol className="space-y-4">
        {events.map((event) => {
          const meta = EVENT_META[event.type] ?? { label: event.type, tone: "neutral" as const };
          return (
            <li key={event.id} className="flex gap-3">
              <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${DOT_COLOR[meta.tone]}`} />
              <div>
                <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">{meta.label}</p>
                {event.message && <p className="text-xs text-zinc-500 dark:text-zinc-400">{event.message}</p>}
                <p className="text-xs text-zinc-400 dark:text-zinc-500">{formatTimestamp(event.createdAt)}</p>
              </div>
            </li>
          );
        })}
      </ol>
      {totalTime && (
        <div className="mt-4 border-t border-zinc-100 pt-3 dark:border-zinc-800">
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            Total checkout time: <span className="font-medium text-zinc-900 dark:text-zinc-100">{totalTime}</span>
          </p>
        </div>
      )}
    </>
  );
}
