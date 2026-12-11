import Link from "next/link";
import { verifyAdminSession } from "@/lib/auth/dal";
import { prisma } from "@/lib/db/client";
import { OrderStatusBadge } from "@/components/admin/OrderStatusBadge";
import { OrderStatus } from "@/lib/generated/prisma/enums";
import type { OrderWhereInput } from "@/lib/generated/prisma/models/Order";
import { OrderFilters } from "./OrderFilters";

const PAGE_SIZE = 50;

function formatCents(cents: number | null) {
  if (cents == null) return "—";
  return `$${(cents / 100).toFixed(2)}`;
}

function buildQs(params: Record<string, string | undefined>) {
  const entries = Object.entries(params).filter(([, v]) => v);
  return entries.length ? "?" + new URLSearchParams(entries as [string, string][]).toString() : "";
}

/** Resolve date range preset to from/to dates */
function resolveDateRange(range?: string, from?: string, to?: string) {
  if (range === "custom") {
    return {
      gte: from ? new Date(from + "T00:00:00Z") : undefined,
      lte: to ? new Date(to + "T23:59:59Z") : undefined,
    };
  }
  if (!range) return undefined;
  const now = new Date();
  const startOfToday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const offsets: Record<string, number> = {
    today: 0,
    "7d": 7,
    "30d": 30,
    "6m": 183,
    "1y": 365,
  };
  const days = offsets[range];
  if (days === undefined) return undefined;
  const gte = new Date(startOfToday);
  gte.setUTCDate(gte.getUTCDate() - days);
  return { gte };
}

export default async function AdminOrdersPage({
  searchParams,
}: {
  searchParams: Promise<{
    page?: string;
    range?: string;
    from?: string;
    to?: string;
    product?: string;
    status?: string;
  }>;
}) {
  await verifyAdminSession();

  const params = await searchParams;
  const page = Math.max(1, parseInt(params.page ?? "1", 10) || 1);

  // Build filter where clause
  const where: OrderWhereInput = {};

  const dateRange = resolveDateRange(params.range, params.from, params.to);
  if (dateRange) where.createdAt = dateRange;
  if (params.product) where.checkoutPageId = params.product;
  if (params.status && Object.values(OrderStatus).includes(params.status as OrderStatus)) {
    where.status = params.status as OrderStatus;
  }

  const [orders, totalCount, checkoutPages] = await Promise.all([
    prisma.order.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: { checkoutPage: { select: { title: true } } },
    }),
    prisma.order.count({ where }),
    prisma.checkoutPage.findMany({
      select: { id: true, title: true },
      orderBy: { title: "asc" },
    }),
  ]);

  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));

  return (
    <div>
      <OrderFilters checkoutPages={checkoutPages} />

      <div className="overflow-x-auto rounded-2xl border border-zinc-200 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
        <table className="w-full min-w-[800px] text-left text-sm">
          <thead>
            <tr className="border-b border-zinc-100 text-xs tracking-wide text-zinc-500 uppercase dark:border-zinc-800 dark:text-zinc-400">
              <th className="px-5 py-3 font-medium">Date</th>
              <th className="px-5 py-3 font-medium">Customer</th>
              <th className="px-5 py-3 font-medium">Product</th>
              <th className="px-5 py-3 font-medium">Amount</th>
              <th className="px-5 py-3 font-medium">Status</th>
              <th className="px-5 py-3 font-medium">Zoho</th>
              <th className="px-5 py-3" />
            </tr>
          </thead>
          <tbody>
            {orders.map((order) => (
              <tr
                key={order.id}
                className="border-b border-zinc-50 last:border-0 hover:bg-zinc-50 dark:border-zinc-800/60 dark:hover:bg-zinc-800/50"
              >
                <td className="px-5 py-3 whitespace-nowrap text-zinc-500 dark:text-zinc-400">
                  {order.createdAt.toISOString().slice(0, 16).replace("T", " ")}
                </td>
                <td className="px-5 py-3">
                  <div className="font-medium text-zinc-900 dark:text-zinc-100">
                    {order.firstName} {order.lastName}
                  </div>
                  <div className="text-xs text-zinc-500 dark:text-zinc-400">{order.email}</div>
                </td>
                <td className="px-5 py-3 text-zinc-600 dark:text-zinc-400">{order.checkoutPage.title}</td>
                <td className="px-5 py-3 text-zinc-900 dark:text-zinc-100">{formatCents(order.amountCents)}</td>
                <td className="px-5 py-3">
                  <OrderStatusBadge status={order.status} />
                </td>
                <td className="px-5 py-3 text-zinc-600 dark:text-zinc-400">{order.zohoSynced ? "✓" : "—"}</td>
                <td className="px-5 py-3 text-right">
                  <Link
                    href={`/admin/orders/${order.id}`}
                    className="font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                  >
                    View
                  </Link>
                </td>
              </tr>
            ))}
            {orders.length === 0 && (
              <tr>
                <td colSpan={7} className="px-5 py-10 text-center text-zinc-400 dark:text-zinc-500">
                  No orders yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="mt-4 flex items-center justify-between px-1">
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, totalCount)} of {totalCount} orders
          </p>
          <div className="flex items-center gap-2">
            {page > 1 ? (
              <Link
                href={`/admin/orders${buildQs({ ...params, page: String(page - 1) })}`}
                className="rounded-lg border border-zinc-200 px-3 py-1.5 text-sm font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
              >
                Previous
              </Link>
            ) : (
              <span className="rounded-lg border border-zinc-100 px-3 py-1.5 text-sm font-medium text-zinc-300 dark:border-zinc-800 dark:text-zinc-600">
                Previous
              </span>
            )}
            <span className="text-sm text-zinc-600 dark:text-zinc-400">
              Page {page} of {totalPages}
            </span>
            {page < totalPages ? (
              <Link
                href={`/admin/orders${buildQs({ ...params, page: String(page + 1) })}`}
                className="rounded-lg border border-zinc-200 px-3 py-1.5 text-sm font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
              >
                Next
              </Link>
            ) : (
              <span className="rounded-lg border border-zinc-100 px-3 py-1.5 text-sm font-medium text-zinc-300 dark:border-zinc-800 dark:text-zinc-600">
                Next
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
