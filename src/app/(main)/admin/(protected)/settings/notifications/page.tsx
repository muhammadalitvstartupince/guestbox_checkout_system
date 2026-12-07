import { verifyAdminSession } from "@/lib/auth/dal";
import { ZohoErrorTestPanel } from "@/components/admin/ZohoErrorTestPanel";

export default async function NotificationsPage() {
  await verifyAdminSession();

  const configured = !!process.env.SLACK_ERROR_NOTIFICATION_WEBHOOK_URL;

  return (
    <div className="max-w-3xl space-y-6">
      <section className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
        <h2 className="mb-1 text-sm font-semibold text-zinc-900 dark:text-zinc-100">Error Notifications</h2>
        <p className="mb-3 text-xs text-zinc-500 dark:text-zinc-400">
          Sends Slack alerts when critical operations fail (e.g. Zoho invoice sync).
          Configured via <code className="rounded bg-zinc-100 px-1 dark:bg-zinc-800">SLACK_ERROR_NOTIFICATION_WEBHOOK_URL</code> environment variable.
        </p>
        <p className={`text-xs font-medium ${configured ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`}>
          {configured ? "Webhook URL is configured" : "Webhook URL is not configured"}
        </p>
      </section>
      <ZohoErrorTestPanel />
    </div>
  );
}
