"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db/client";
import { verifyAdminSession } from "@/lib/auth/dal";
import { syncPaidOrders, syncSingleOrder } from "@/lib/orders/sync-to-sales";
import type { SalesSyncSettingsFormState, BackfillState, TestSyncState } from "./types";

export async function updateSalesSyncSettings(
  _prevState: SalesSyncSettingsFormState,
  formData: FormData,
): Promise<SalesSyncSettingsFormState> {
  await verifyAdminSession();

  const enabled = formData.get("enabled") === "on";

  if (enabled && !process.env.GUESTBOX_SALES_TOKEN) {
    return { status: "error", message: "Cannot enable — GUESTBOX_SALES_TOKEN env var is not configured." };
  }

  const existing = await prisma.salesSyncSettings.findFirst();

  await prisma.salesSyncSettings.upsert({
    where: { id: existing?.id ?? "00000000-0000-0000-0000-000000000000" },
    update: { enabled },
    create: { enabled },
  });

  revalidatePath("/admin/settings/sales-sync");
  return { status: "idle", message: "Sales sync settings saved." };
}

export async function runBackfill(
  _prevState: BackfillState,
): Promise<BackfillState> {
  await verifyAdminSession();

  const settings = await prisma.salesSyncSettings.findFirst();
  if (!settings?.enabled) {
    return { status: "error", message: "Sales sync is disabled. Enable it first." };
  }

  if (!process.env.GUESTBOX_SALES_TOKEN) {
    return { status: "error", message: "GUESTBOX_SALES_TOKEN env var is not configured." };
  }

  const result = await syncPaidOrders();

  if (result.synced === 0 && result.found === 0) {
    return { status: "success", message: "All orders are already synced.", remaining: 0 };
  }

  if (result.synced === 0) {
    return { status: "error", message: `Found ${result.found} unsynced orders but failed to sync any. Check logs.`, remaining: result.remaining };
  }

  return {
    status: "success",
    message: result.remaining > 0
      ? `Synced ${result.synced} orders. ${result.remaining} remaining.`
      : `Synced ${result.synced} orders. All caught up.`,
    remaining: result.remaining,
  };
}

export async function runTestSync(
  _prevState: TestSyncState,
  formData: FormData,
): Promise<TestSyncState> {
  await verifyAdminSession();

  const orderId = formData.get("orderId") as string;
  if (!orderId) return { status: "error", message: "Select an order." };

  if (!process.env.GUESTBOX_SALES_TOKEN) {
    return { status: "error", message: "GUESTBOX_SALES_TOKEN env var is not configured." };
  }

  const result = await syncSingleOrder(orderId);

  revalidatePath("/admin/settings/sales-sync");
  return {
    status: result.ok ? "success" : "error",
    message: result.message,
  };
}
