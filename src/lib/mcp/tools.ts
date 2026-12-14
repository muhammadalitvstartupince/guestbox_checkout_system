import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { prisma } from "@/lib/db/client";
import { logToolCall } from "./auth";

// Allowlist: only these fields leave the server. New sensitive columns are
// excluded by default — you must add them here explicitly.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function sanitizeOrderSummary(o: any) {
  return {
    id: o.id,
    firstName: o.firstName,
    lastName: o.lastName,
    email: o.email,
    phone: o.phone,
    status: o.status,
    createdAt: o.createdAt,
    productName: o.upgradeSelected && o.checkoutPage?.upgradeTitle
      ? o.checkoutPage.upgradeTitle
      : o.checkoutPage?.title ?? null,
    upgraded: o.upgradeSelected,
    deviceQuantity: o.quantity,
    listingQuantity: o.listingQty,
    deviceUnitPriceCents: o.amountCents != null && o.quantity > 0
      ? Math.round(o.amountCents / o.quantity)
      : null,
    totalChargedCents: o.amountCents,
    billingPlanLabel: o._billingPlan?.label ?? null,
    billingPlanInterval: o._billingPlan?.interval ?? o.selectedTierInterval ?? null,
    recurringAmountCents: o.recurringAmountCents,
    promoCode: o.promoCode?.code ?? null,
    shippingRateCents: o.shippingRateCents,
    shippingCarrier: o.shippingCarrier,
    shippingService: o.shippingService,
    shippingEstDays: o.shippingEstDays,
    shippingCity: o.shippingSameAsBilling ? o.city : o.shippingCity,
    shippingState: o.shippingSameAsBilling ? o.state : o.shippingState,
    shippingCountry: o.shippingSameAsBilling ? o.country : o.shippingCountry,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function sanitizeOrderDetail(o: any) {
  return {
    ...sanitizeOrderSummary(o),
    // Addresses
    billingAddress: {
      line1: o.addressLine1,
      city: o.city,
      state: o.state,
      zip: o.zip,
      country: o.country,
    },
    shippingAddress: o.shippingSameAsBilling
      ? { sameAsBilling: true }
      : {
          line1: o.shippingAddressLine1,
          city: o.shippingCity,
          state: o.shippingState,
          zip: o.shippingZip,
          country: o.shippingCountry,
        },
    taxId: o.taxId,
    landingUrl: o.landingUrl,
    ipAddress: o.ipAddress,
    userAgent: o.userAgent,
    // Pricing detail
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    addons: o.orderAddons?.map((oa: any) => ({
      name: oa.addon?.name ?? "Unknown",
      priceCents: oa.priceCents,
    })) ?? [],
    zohoSynced: o.zohoSynced,
    // Timeline
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    events: o.events?.map((e: any) => ({
      type: e.type,
      message: e.message,
      createdAt: e.createdAt,
    })) ?? [],
    // Notes
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    notes: o.notes?.map((n: any) => ({
      content: n.content,
      adminEmail: n.adminUser?.email ?? null,
      createdAt: n.createdAt,
    })) ?? [],
  };
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function registerTools(server: McpServer, getApiKeyId: () => string) {
  // --- search_orders ---
  server.tool(
    "search_orders",
    "Search orders by customer name, email, phone, or order ID. Returns a summary list. IMPORTANT: Always mention the order status (pending/paid/failed) in your response.",
    {
      query: z.string().max(200).optional().describe("Fuzzy search across email, name, phone, order ID"),
      status: z.enum(["pending", "paid", "failed"]).optional().describe("Filter by order status"),
      limit: z.number().int().min(1).max(50).default(10).describe("Max results (1-50)"),
    },
    async ({ query, status, limit }) => {
      await logToolCall(getApiKeyId(), "search_orders", { query, status, limit });

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const where: any = {};
      if (status) where.status = status;
      if (query) {
        const isUuid = UUID_REGEX.test(query);
        where.OR = isUuid
          ? [{ id: query }]
          : [
              { email: { contains: query, mode: "insensitive" } },
              { firstName: { contains: query, mode: "insensitive" } },
              { lastName: { contains: query, mode: "insensitive" } },
              { phone: { contains: query } },
            ];
      }

      const orders = await prisma.order.findMany({
        where,
        orderBy: { createdAt: "desc" },
        take: limit,
        include: {
          checkoutPage: { select: { title: true, upgradeTitle: true } },
          promoCode: { select: { code: true } },
        },
      });

      // Attach billing plan labels
      const enriched = await Promise.all(
        orders.map(async (o) => {
          const bp = o.selectedBillingPlanId
            ? await prisma.billingPlan.findUnique({ where: { id: o.selectedBillingPlanId }, select: { label: true, interval: true } })
            : null;
          return { ...o, _billingPlan: bp };
        }),
      );

      const results = enriched.map(sanitizeOrderSummary);
      return { content: [{ type: "text" as const, text: JSON.stringify(results, null, 2) }] };
    },
  );

  // --- get_order ---
  server.tool(
    "get_order",
    "Get full order detail by ID (mirrors admin order detail page, minus sensitive card/payment data). IMPORTANT: Always mention the order status (pending/paid/failed) in your response.",
    {
      orderId: z.string().uuid().describe("Order UUID"),
    },
    async ({ orderId }) => {
      await logToolCall(getApiKeyId(), "get_order", { orderId });

      const order = await prisma.order.findUnique({
        where: { id: orderId },
        include: {
          checkoutPage: { select: { title: true, upgradeTitle: true, basePriceCents: true, priceTiers: { orderBy: { sortOrder: "asc" } } } },
          promoCode: { select: { code: true, discountType: true, discountValue: true, appliesTo: true, discountMode: true } },
          orderAddons: { include: { addon: { select: { name: true } } } },
          events: { orderBy: { createdAt: "asc" } },
          notes: { orderBy: { createdAt: "desc" }, include: { adminUser: { select: { email: true } } } },
        },
      });

      if (!order) {
        return { content: [{ type: "text" as const, text: "Order not found" }], isError: true };
      }

      const bp = order.selectedBillingPlanId
        ? await prisma.billingPlan.findUnique({ where: { id: order.selectedBillingPlanId }, select: { label: true, interval: true, priceCents: true } })
        : null;

      const result = sanitizeOrderDetail({ ...order, _billingPlan: bp });
      return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }] };
    },
  );

  // --- get_order_stats ---
  server.tool(
    "get_order_stats",
    "Summary statistics for a time period: total orders, revenue, breakdown by status.",
    {
      days: z.number().int().min(1).max(365).default(30).describe("Look-back window in days"),
    },
    async ({ days }) => {
      await logToolCall(getApiKeyId(), "get_order_stats", { days });

      const since = new Date();
      since.setDate(since.getDate() - days);

      const orders = await prisma.order.findMany({
        where: { createdAt: { gte: since } },
        select: { status: true, amountCents: true },
      });

      const byStatus: Record<string, number> = { pending: 0, paid: 0, failed: 0 };
      let totalRevenue = 0;
      for (const o of orders) {
        byStatus[o.status] = (byStatus[o.status] ?? 0) + 1;
        if (o.status === "paid" && o.amountCents) totalRevenue += o.amountCents;
      }

      const paidCount = byStatus.paid || 0;
      const stats = {
        days,
        totalOrders: orders.length,
        byStatus,
        totalRevenueCents: totalRevenue,
        averageOrderValueCents: paidCount > 0 ? Math.round(totalRevenue / paidCount) : 0,
      };

      return { content: [{ type: "text" as const, text: JSON.stringify(stats, null, 2) }] };
    },
  );
}
