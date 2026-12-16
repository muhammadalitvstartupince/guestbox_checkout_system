import { prisma } from "@/lib/db/client";
import { logOrderEvent } from "@/lib/orders/log-event";
import type { Order } from "@/lib/generated/prisma/client";

const BATCH_SIZE = 25;
const SALES_API_URL = "https://sales.guestbox.net/api/orders";

export interface SyncResult {
  found: number;
  synced: number;
  remaining: number;
}

export interface SingleSyncResult {
  ok: boolean;
  message: string;
}

/** POST one order to the sales API. Returns success/failure + message. */
async function postOrder(order: Order, token: string): Promise<{ ok: boolean; message: string }> {
  const res = await fetch(SALES_API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-GuestBox-Token": token,
    },
    body: JSON.stringify({
      order_id: order.id,
      name: `${order.firstName} ${order.lastName}`,
      email: order.email,
      phone: order.phone,
      amount: (order.amountCents ?? 0) / 100,
      qty: order.quantity,
      ordered_at: order.createdAt.toISOString(),
    }),
  });

  if (res.ok) {
    await prisma.order.update({
      where: { id: order.id },
      data: { salesSyncedAt: new Date() },
    });
    await logOrderEvent(order.id, "sales_synced", "Order sent to sales API");
    return { ok: true, message: "Order sent to sales API" };
  }

  const body = await res.text().catch(() => "");
  const msg = res.status === 401
    ? "401 Unauthorized — check GUESTBOX_SALES_TOKEN"
    : `HTTP ${res.status}: ${body.slice(0, 200)}`;
  await logOrderEvent(order.id, "sales_sync_failed", msg);
  console.error(`Sales sync failed for order ${order.id}: ${msg}`);
  return { ok: false, message: msg };
}

/** Sync a single order by ID (for testing). Skips settings check intentionally. */
export async function syncSingleOrder(orderId: string): Promise<SingleSyncResult> {
  const token = process.env.GUESTBOX_SALES_TOKEN;
  if (!token) return { ok: false, message: "GUESTBOX_SALES_TOKEN env var is not configured." };

  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order) return { ok: false, message: "Order not found." };
  if (order.status !== "paid") return { ok: false, message: "Order is not paid." };

  try {
    return await postOrder(order, token);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await logOrderEvent(orderId, "sales_sync_failed", msg.slice(0, 200));
    return { ok: false, message: msg.slice(0, 200) };
  }
}

/** Batch-sync up to 25 unsynced paid orders. Used by cron + backfill. */
export async function syncPaidOrders(): Promise<SyncResult> {
  const settings = await prisma.salesSyncSettings.findFirst();
  if (!settings?.enabled) return { found: 0, synced: 0, remaining: 0 };

  const token = process.env.GUESTBOX_SALES_TOKEN;
  if (!token) return { found: 0, synced: 0, remaining: 0 };

  const totalUnsynced = await prisma.order.count({
    where: { status: "paid", salesSyncedAt: null },
  });

  if (totalUnsynced === 0) return { found: 0, synced: 0, remaining: 0 };

  const orders = await prisma.order.findMany({
    where: { status: "paid", salesSyncedAt: null },
    orderBy: { createdAt: "asc" },
    take: BATCH_SIZE,
  });

  let synced = 0;

  for (const order of orders) {
    try {
      const result = await postOrder(order, token);
      if (result.ok) {
        synced++;
      } else if (result.message.startsWith("401")) {
        break; // no point continuing with a bad token
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await logOrderEvent(order.id, "sales_sync_failed", msg.slice(0, 200));
      console.error(`Sales sync error for order ${order.id}:`, err);
    }
  }

  return { found: totalUnsynced, synced, remaining: totalUnsynced - synced };
}
