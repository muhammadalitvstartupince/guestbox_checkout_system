import Link from "next/link";
import { verifyAdminSession } from "@/lib/auth/dal";
import { prisma } from "@/lib/db/client";

const PAGE_SIZE = 50;

function fmt(date: Date) {
  return date.toLocaleString("en-US", {
    month: "short", day: "numeric", hour: "numeric", minute: "2-digit", hour12: true,
  });
}

const EVENT_LABELS: Record<string, { label: string; color: string }> = {
  password_ok:       { label: "Password OK",     color: "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400" },
  password_fail:     { label: "Password Fail",   color: "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400" },
  "2fa_sent":        { label: "2FA Sent",        color: "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400" },
  "2fa_ok":          { label: "2FA OK",          color: "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400" },
  "2fa_fail":        { label: "2FA Fail",        color: "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400" },
  "2fa_locked":      { label: "2FA Locked",      color: "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300" },
  "2fa_rate_limited": { label: "Rate Limited",   color: "bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400" },
};

export default async function LoginLogsPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  await verifyAdminSession();

  const params = await searchParams;
  const page = Math.max(1, parseInt(params.page ?? "1", 10) || 1);
  const skip = (page - 1) * PAGE_SIZE;

  const [logs, total] = await Promise.all([
    prisma.adminLoginLog.findMany({
      orderBy: { createdAt: "desc" },
      skip,
      take: PAGE_SIZE,
      include: { adminUser: { select: { email: true, name: true } } },
    }),
    prisma.adminLoginLog.count(),
  ]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="max-w-5xl space-y-6">
      <div className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          Admin login activity — password attempts, 2FA verifications, and lockouts. {total} total events.
        </p>
      </div>

      <div className="rounded-2xl border border-zinc-200 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
        {logs.length === 0 ? (
          <p className="p-4 text-sm text-zinc-400">No login activity yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-zinc-100 text-xs text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
                  <th className="px-4 py-2.5">Time</th>
                  <th className="px-4 py-2.5">Email</th>
                  <th className="px-4 py-2.5">Event</th>
                  <th className="px-4 py-2.5">IP Address</th>
                  <th className="px-4 py-2.5">User Agent</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((log) => {
                  const ev = EVENT_LABELS[log.event] ?? { label: log.event, color: "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400" };
                  return (
                    <tr key={log.id} className="border-b border-zinc-50 dark:border-zinc-800/50">
                      <td className="whitespace-nowrap px-4 py-2 text-xs text-zinc-500">{fmt(log.createdAt)}</td>
                      <td className="px-4 py-2 text-xs text-zinc-700 dark:text-zinc-300">{log.email}</td>
                      <td className="px-4 py-2">
                        <span className={`inline-block rounded px-2 py-0.5 text-xs font-medium ${ev.color}`}>
                          {ev.label}
                        </span>
                      </td>
                      <td className="px-4 py-2 text-xs text-zinc-500">{log.ipAddress ?? "—"}</td>
                      <td className="max-w-[200px] truncate px-4 py-2 text-xs text-zinc-400" title={log.userAgent ?? undefined}>
                        {log.userAgent ?? "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="flex items-center justify-between border-t border-zinc-100 px-4 py-3 dark:border-zinc-800">
            <p className="text-xs text-zinc-500">
              Page {page} of {totalPages}
            </p>
            <div className="flex gap-2">
              {page > 1 && (
                <Link
                  href={`/admin/login-logs?page=${page - 1}`}
                  className="rounded-lg border border-zinc-300 px-3 py-1 text-xs text-zinc-600 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-800"
                >
                  Previous
                </Link>
              )}
              {page < totalPages && (
                <Link
                  href={`/admin/login-logs?page=${page + 1}`}
                  className="rounded-lg border border-zinc-300 px-3 py-1 text-xs text-zinc-600 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-800"
                >
                  Next
                </Link>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
