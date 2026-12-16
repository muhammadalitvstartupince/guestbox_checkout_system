import { verifyAdminSession } from "@/lib/auth/dal";
import { prisma } from "@/lib/db/client";
import { SalesSyncSettingsForm } from "@/components/admin/SalesSyncSettingsForm";
import { SalesSyncBackfillPanel } from "@/components/admin/SalesSyncBackfillPanel";
import { SalesSyncTestPanel } from "@/components/admin/SalesSyncTestPanel";

export default async function SalesSyncPage() {
  await verifyAdminSession();

  const [settings, unsyncedCount, paidOrders] = await Promise.all([
    prisma.salesSyncSettings.findFirst(),
    prisma.order.count({ where: { status: "paid", salesSyncedAt: null } }),
    prisma.order.findMany({
      where: { status: "paid" },
      orderBy: { createdAt: "desc" },
      select: { id: true, firstName: true, lastName: true, email: true, amountCents: true, createdAt: true, salesSyncedAt: true },
      take: 20,
    }),
  ]);

  const hasToken = !!process.env.GUESTBOX_SALES_TOKEN;

  const orderOptions = paidOrders.map((o) => ({
    id: o.id,
    label: `${o.firstName} ${o.lastName} — $${((o.amountCents ?? 0) / 100).toFixed(2)} — ${o.createdAt.toISOString().slice(0, 10)}${o.salesSyncedAt ? " (synced)" : ""}`,
  }));

  return (
    <div className="max-w-3xl space-y-6">
      <SalesSyncTestPanel orders={orderOptions} hasToken={hasToken} />
      <SalesSyncBackfillPanel
        unsyncedCount={unsyncedCount}
        enabled={settings?.enabled ?? false}
      />
      <SalesSyncSettingsForm
        defaults={{ enabled: settings?.enabled ?? false }}
        hasToken={hasToken}
      />
    </div>
  );
}
