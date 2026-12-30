"use server";

import { headers } from "next/headers";
import { prisma } from "@/lib/db/client";
import { getClientIp, getUserAgent } from "@/lib/http/client-info";
import { parseContactInfoData, parseBillingInfoData, parsePaymentData } from "@/lib/checkout/schema";
import type { CheckoutFormState, InitiateOrderState, BillingInfoState } from "@/lib/checkout/types";
import { calculateOrderPrice } from "@/lib/pricing/calculate";
import { chargeCreditCard } from "@/lib/payments/authorize-net";
import {
  detectCardBrand,
  encryptCardField,
  generateCardHashKey,
  getCardLast4,
} from "@/lib/crypto/card-crypto";
import { postZohoInvoice } from "@/lib/zoho/post-invoice";
import { buildZohoLineItems, buildZohoRecurringLineItems } from "@/lib/zoho/order-payload";
import { hasUpgradeOffer, selectEffectiveProduct } from "@/lib/checkout/select-product";
import { validatePromoCode, type PromoInfo } from "@/lib/checkout/validate-promo";
import { sendEmail } from "@/lib/email/send";
import { getEmailSettings } from "@/lib/email/settings";
import { renderEmailTemplate } from "@/lib/email/render-template";
import { sendOrderConfirmationEmail } from "@/lib/email/send-order-confirmation";
import { sendOrderWebhook } from "@/lib/webhook/send";
import { logOrderEvent } from "@/lib/orders/log-event";
import { getShippingRates, type ShippingRate, type ShippingRateResult } from "@/lib/shipping/get-rates";
import { validateAddress } from "@/lib/shipping/validate-address";
import { DOMESTIC_COUNTRY } from "@/lib/shipping/config";

/**
 * Step 1: contact info only. Creates the order immediately (status
 * "pending") so it's visible in the admin timeline even if the customer
 * never makes it through payment — this is the "order init" event.
 */
export async function initiateOrder(
  checkoutPageSlug: string,
  _prevState: InitiateOrderState,
  formData: FormData,
): Promise<InitiateOrderState> {
  const checkoutPage = await prisma.checkoutPage.findUnique({ where: { slug: checkoutPageSlug } });

  if (!checkoutPage || checkoutPage.status === "archived") {
    return { status: "error", message: "This checkout page is no longer available." };
  }

  const parsed = parseContactInfoData(formData);
  if (!parsed.success) {
    return {
      status: "error",
      message: "Please fix the highlighted fields.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }
  const data = parsed.data;

  // Full URL (with query string) the customer's browser actually had loaded
  // — carried in via a hidden field set from the server component that
  // rendered this page (app/c/[slug]/page.tsx), not trusted as anything
  // more than an attribution hint.
  const landingUrl = formData.get("landingUrl")?.toString().trim() || null;

  const headersList = await headers();

  const quantity = Math.max(1, Math.min(10, Number(formData.get("quantity")) || 1));

  // Resolve unit price: autoApply ON = min(promo, tier), OFF = locked promo price
  let unitPriceCents = checkoutPage.basePriceCents;
  const now = new Date();
  const activePromo = await prisma.promotion.findFirst({
    where: {
      isActive: true,
      checkoutPages: { some: { checkoutPageId: checkoutPage.id } },
      AND: [
        { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
        { OR: [{ endsAt: null }, { endsAt: { gte: now } }] },
      ],
    },
    include: { priceTier: true, promoCode: { select: { discountType: true, discountValue: true } } },
  });

  if (activePromo) {
    const origPrice = activePromo.priceTier.priceCents;
    const promoDiscount = activePromo.promoCode.discountType === "percent"
      ? Math.round((origPrice * activePromo.promoCode.discountValue) / 100)
      : activePromo.promoCode.discountValue;
    const promoPriceCents = Math.max(0, origPrice - promoDiscount);

    if (activePromo.autoApply) {
      // ON: use tier price if lower than promo price
      const priceTiers = await prisma.priceTier.findMany({
        where: { checkoutPageId: checkoutPage.id },
        orderBy: { sortOrder: "asc" },
      });
      let tierPrice = promoPriceCents;
      if (priceTiers.length > 0) {
        const matchedTier = priceTiers.find(
          (t) => quantity >= t.minQty && (t.maxQty == null || quantity <= t.maxQty),
        );
        if (matchedTier) tierPrice = matchedTier.priceCents;
      }
      unitPriceCents = Math.min(promoPriceCents, tierPrice);
    } else {
      // OFF: locked promo price, no tier discounts
      unitPriceCents = promoPriceCents;
    }
  } else {
    // No promotion — use tier pricing normally
    const priceTiers = await prisma.priceTier.findMany({
      where: { checkoutPageId: checkoutPage.id },
      orderBy: { sortOrder: "asc" },
    });
    if (priceTiers.length > 0) {
      const matchedTier = priceTiers.find(
        (t) => quantity >= t.minQty && (t.maxQty == null || quantity <= t.maxQty),
      );
      if (matchedTier) unitPriceCents = matchedTier.priceCents;
    }
  }

  const order = await prisma.order.create({
    data: {
      checkoutPageId: checkoutPage.id,
      firstName: data.firstName,
      lastName: data.lastName,
      email: data.email,
      phone: data.phone,
      quantity,
      amountCents: unitPriceCents * quantity,
      promotionId: activePromo?.id ?? null,
      landingUrl,
      userAgent: getUserAgent(headersList),
      ipAddress: getClientIp(headersList),
      cardHashKey: generateCardHashKey(),
      status: "pending",
    },
  });

  await logOrderEvent(order.id, "order_initiated", `Checkout started by ${data.firstName} ${data.lastName} (${data.email})`);

  return { status: "success", orderId: order.id };
}

/**
 * Live "Validate" check for the promo code field on the payment step —
 * lets the customer confirm a code before submitting the whole payment
 * form. Uses the exact same rules completeCheckout enforces at charge
 * time, so a code that checks out here can't fail differently there.
 */
export async function checkPromoCode(
  checkoutPageSlug: string,
  code: string,
): Promise<{ valid: boolean; message: string; discount?: PromoInfo }> {
  const checkoutPage = await prisma.checkoutPage.findUnique({
    where: { slug: checkoutPageSlug },
    include: { promotionLinks: { include: { promotion: { select: { isActive: true } } } } },
  });
  const hasActivePromotion = checkoutPage?.promotionLinks.some((l) => l.promotion.isActive) ?? false;
  if (!checkoutPage || (!checkoutPage.showPromoCode && !hasActivePromotion)) {
    return { valid: false, message: "Promo codes aren't available on this checkout." };
  }

  const result = await validatePromoCode(checkoutPage.id, code);
  return {
    valid: result.valid,
    message: result.message,
    discount: result.promo ?? undefined,
  };
}

/**
 * Step 2: billing address. Updates the order created in step 1 with address
 * fields only — no charge happens yet.
 *
 * Also runs Shippo address validation on the shipping address. If the address
 * is correctable, returns a suggestion instead of saving. If invalid, blocks.
 * Pass confirmedAddress=true (hidden field) to skip re-validation after the
 * customer accepts a suggestion.
 */
export async function saveBillingInfo(
  orderId: string,
  _prevState: BillingInfoState,
  formData: FormData,
): Promise<BillingInfoState> {
  const order = await prisma.order.findUnique({ where: { id: orderId } });

  if (!order) {
    return { status: "error", message: "We couldn't find this order. Please start over." };
  }
  if (order.status === "paid") {
    return { status: "error", message: "This order has already been paid." };
  }

  const parsed = parseBillingInfoData(formData);
  if (!parsed.success) {
    return {
      status: "error",
      message: "Please fix the highlighted fields.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }
  const data = parsed.data;

  // The main validated fields (addressLine1 etc.) now represent the shipping
  // address (where the device ships). Billing is either the same or comes
  // from separate hidden fields when the customer unchecks the checkbox.
  const billingSameAsShipping = formData.get("billingSameAsShipping") === "on";

  // --- Shippo address validation (skip if user already confirmed a suggestion) ---
  const confirmedAddress = formData.get("confirmedAddress") === "true";
  if (!confirmedAddress) {
    const validation = await validateAddress({
      street1: data.addressLine1,
      city: data.city,
      state: data.state,
      zip: data.zip,
      country: data.country,
    });

    if (validation.status === "correctable" && validation.suggested) {
      return {
        status: "address_suggestion",
        message: "We found a more accurate version of your address.",
        suggestedAddress: validation.suggested,
      };
    }

    // Invalid address — log warning but don't block the customer
    if (validation.status === "invalid") {
      console.warn("Address validation failed, proceeding anyway:", validation.messages);
    }
  }

  await prisma.order.update({
    where: { id: order.id },
    data: {
      // Billing address: same as shipping, or from separate fields
      addressLine1: billingSameAsShipping ? data.addressLine1 : (formData.get("billingAddressLine1")?.toString().trim() || data.addressLine1),
      city: billingSameAsShipping ? data.city : (formData.get("billingCity")?.toString().trim() || data.city),
      state: billingSameAsShipping ? data.state : (formData.get("billingState")?.toString().trim() || data.state),
      zip: billingSameAsShipping ? data.zip : (formData.get("billingZip")?.toString().trim() || data.zip),
      country: billingSameAsShipping ? data.country : (formData.get("billingCountry")?.toString().trim() || data.country),
      // Shipping address: always from main validated fields
      shippingSameAsBilling: billingSameAsShipping,
      shippingAddressLine1: data.addressLine1,
      shippingCity: data.city,
      shippingState: data.state,
      shippingZip: data.zip,
      shippingCountry: data.country,
      // Tax ID (Mexico customs, etc.)
      taxId: data.taxId || null,
      // Track that Shippo validated (or user confirmed) this address
      addressVerified: true,
      // Clear any previously selected shipping rate (address may have changed)
      shippingRateCents: null,
      shippingCarrier: null,
      shippingService: null,
      shippingEstDays: null,
      shippoRateId: null,
    },
  });

  await logOrderEvent(order.id, "billing_info_saved", `Shipping: ${data.city}, ${data.state}, ${data.country}${confirmedAddress ? " (address confirmed by customer)" : ""}`);

  const shippingConfig = await prisma.shippingSettings.findFirst({ select: { enabled: true } });
  const shippingEnabled = shippingConfig?.enabled === true;
  const isInternational = shippingEnabled && data.country.toUpperCase() !== DOMESTIC_COUNTRY;
  return { status: "success", isInternational, shippingEnabled };
}

/**
 * Fetch real-time shipping rates from Shippo for an international order.
 * Called client-side after address is saved when country != US.
 */
export async function getShippingOptions(
  orderId: string,
): Promise<{ rates: ShippingRate[]; error?: string }> {
  const shippingConfig = await prisma.shippingSettings.findFirst({ select: { enabled: true } });
  if (!shippingConfig?.enabled) return { rates: [], error: "Shipping is not enabled." };

  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: { firstName: true, lastName: true, email: true, phone: true, quantity: true, shippingAddressLine1: true, shippingCity: true, shippingState: true, shippingZip: true, shippingCountry: true },
  });
  if (!order || !order.shippingAddressLine1 || !order.shippingCountry) {
    return { rates: [], error: "Shipping address not found." };
  }
  const result = await getShippingRates({
    name: `${order.firstName} ${order.lastName}`,
    street1: order.shippingAddressLine1,
    city: order.shippingCity ?? "",
    state: order.shippingState ?? "",
    zip: order.shippingZip ?? "",
    country: order.shippingCountry,
    phone: order.phone,
    email: order.email,
  }, order.quantity);

  // Log Shippo request/response for audit
  if (result.rawRequest || result.rawResponse) {
    await prisma.shippingRateLog.create({
      data: {
        orderId,
        request: (result.rawRequest ?? {}) as any,
        response: (result.rawResponse ?? {}) as any,
      },
    }).catch((err) => console.error("Failed to log shipping rate:", err));
  }

  return { rates: result.rates, error: result.error };
}

/**
 * Customer selects a shipping rate from the Shippo options.
 * Saves the selected rate to the order.
 */
export async function selectShippingRate(
  orderId: string,
  rate: { objectId: string; carrier: string; service: string; amountCents: number; quotedCents: number; estimatedDays: number | null },
): Promise<void> {
  await prisma.order.update({
    where: { id: orderId },
    data: {
      shippingRateCents: rate.amountCents,
      shippingQuotedCents: rate.quotedCents,
      shippingCarrier: rate.carrier,
      shippingService: rate.service,
      shippingEstDays: rate.estimatedDays,
      shippoRateId: rate.objectId,
    },
  });
  await logOrderEvent(orderId, "shipping_rate_selected", `${rate.carrier} ${rate.service} — charged $${(rate.amountCents / 100).toFixed(2)}, quoted $${(rate.quotedCents / 100).toFixed(2)}`);
}

/**
 * Step 2b: save billing plan selection + recalculate estimated amount.
 * Called when user advances from billing-cycle sub-step to payment.
 */
export async function saveBillingPlan(
  orderId: string,
  billingPlanId: string | null,
  listingQty: number = 1,
  planTierId?: string | null,
  tierInterval?: "monthly" | "annually",
): Promise<void> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: {
      checkoutPage: {
        include: {
          priceTiers: { orderBy: { sortOrder: "asc" } },
          billingPlans: true,
          planTiers: { include: { prices: { orderBy: { sortOrder: "asc" } } } },
        },
      },
    },
  });
  if (!order || order.status === "paid") return;

  const checkoutPage = order.checkoutPage;

  // Resolve unit price: autoApply ON = min(promo, tier), OFF = locked promo price
  let unitPriceCents = checkoutPage.basePriceCents;
  const now = new Date();
  const activePromo = await prisma.promotion.findFirst({
    where: {
      isActive: true,
      checkoutPages: { some: { checkoutPageId: checkoutPage.id } },
      AND: [
        { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
        { OR: [{ endsAt: null }, { endsAt: { gte: now } }] },
      ],
    },
    include: { priceTier: true, promoCode: { select: { discountType: true, discountValue: true } } },
  });

  if (activePromo) {
    const origPrice = activePromo.priceTier.priceCents;
    const promoDiscount = activePromo.promoCode.discountType === "percent"
      ? Math.round((origPrice * activePromo.promoCode.discountValue) / 100)
      : activePromo.promoCode.discountValue;
    const promoPriceCents = Math.max(0, origPrice - promoDiscount);

    if (activePromo.autoApply) {
      // ON: use tier price if lower
      if (checkoutPage.priceTiers.length > 0) {
        const matchedTier = checkoutPage.priceTiers.find(
          (t) => order.quantity >= t.minQty && (t.maxQty == null || order.quantity <= t.maxQty),
        );
        if (matchedTier) unitPriceCents = matchedTier.priceCents;
      }
      unitPriceCents = Math.min(promoPriceCents, unitPriceCents);
    } else {
      // OFF: locked promo price
      unitPriceCents = promoPriceCents;
    }
  } else if (checkoutPage.priceTiers.length > 0) {
    const matchedTier = checkoutPage.priceTiers.find(
      (t) => order.quantity >= t.minQty && (t.maxQty == null || order.quantity <= t.maxQty),
    );
    if (matchedTier) unitPriceCents = matchedTier.priceCents;
  }

  // Resolve recurring from tiered plan or billing plan
  let recurringCents: number | null = null;
  let selectedPlanTierId: string | null = null;
  let selectedTierInterval: string | null = null;

  if (planTierId && checkoutPage.tieredPlansEnabled) {
    const tier = checkoutPage.planTiers.find((t) => t.id === planTierId);
    if (tier) {
      selectedPlanTierId = tier.id;
      selectedTierInterval = tierInterval ?? "monthly";
      const priceRow = tier.prices.find(
        (p) => order.quantity >= p.minQty && (p.maxQty == null || order.quantity <= p.maxQty),
      ) ?? tier.prices[0];
      if (priceRow) {
        if (tierInterval === "annually") {
          const annualPerListing = Math.round(priceRow.monthlyPriceCents * 12 * (1 - tier.annualDiscountPercent / 100));
          recurringCents = annualPerListing * Math.max(1, listingQty);
        } else {
          recurringCents = priceRow.monthlyPriceCents * Math.max(1, listingQty);
        }
      }
    }
  } else if (billingPlanId && checkoutPage.billingPlans.length > 0) {
    const plan = checkoutPage.billingPlans.find((p) => p.id === billingPlanId);
    if (plan) recurringCents = plan.priceCents * Math.max(1, listingQty);
  }

  await prisma.order.update({
    where: { id: orderId },
    data: {
      selectedBillingPlanId: billingPlanId,
      selectedPlanTierId: selectedPlanTierId,
      selectedTierInterval: selectedTierInterval,
      listingQty: Math.max(1, listingQty),
      amountCents: unitPriceCents * order.quantity,
      recurringAmountCents: recurringCents,
    },
  });
}

/**
 * Step 3: add-ons/upgrade, promo, and payment. Updates the order created in
 * step 1 — never creates a new one. Billing address must already be saved
 * (step 2) before this can run.
 */
export async function completeCheckout(
  orderId: string,
  _prevState: CheckoutFormState,
  formData: FormData,
): Promise<CheckoutFormState> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: {
      checkoutPage: {
        include: {
          addonLinks: { where: { addon: { isActive: true } }, include: { addon: true } },
          priceTiers: { orderBy: { sortOrder: "asc" } },
          billingPlans: true,
          planTiers: { include: { prices: { orderBy: { sortOrder: "asc" } } } },
        },
      },
    },
  });

  if (!order) {
    return { status: "error", message: "We couldn't find this order. Please start over." };
  }
  if (order.status === "paid") {
    return { status: "error", message: "This order has already been paid." };
  }
  const { addressLine1, city, state: rawState, zip, country } = order;
  if (!addressLine1 || !city || !zip || !country || (country === "US" && !rawState)) {
    return { status: "error", message: "Please complete your billing address first." };
  }
  const state = rawState ?? "";

  const checkoutPage = order.checkoutPage;
  const pageAddons = checkoutPage.addonLinks.map((link) => link.addon);

  const parsed = parsePaymentData(formData);
  if (!parsed.success) {
    return {
      status: "error",
      message: "Please fix the highlighted fields.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }
  const data = parsed.data;

  // Check for an active promotion on this checkout page
  const now = new Date();
  const activePromo = await prisma.promotion.findFirst({
    where: {
      isActive: true,
      checkoutPages: { some: { checkoutPageId: checkoutPage.id } },
      AND: [
        { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
        { OR: [{ endsAt: null }, { endsAt: { gte: now } }] },
      ],
    },
    include: { priceTier: true, promoCode: { select: { id: true, code: true, discountType: true, discountValue: true } } },
  });

  // Resolve pricing: autoApply ON = min(promo, tier), OFF = locked promo price
  let resolvedBasePriceCents = checkoutPage.basePriceCents;
  let resolvedZohoItemId = checkoutPage.zohoItemId;
  let tierDiscountPerUnitCents = 0;
  const baseTier = checkoutPage.priceTiers.find((t) => t.isBase) ?? null;

  let promoWonOverTier = false;
  if (activePromo) {
    const origPrice = activePromo.priceTier.priceCents;
    const promoDiscount = activePromo.promoCode.discountType === "percent"
      ? Math.round((origPrice * activePromo.promoCode.discountValue) / 100)
      : activePromo.promoCode.discountValue;
    const promoPriceCents = Math.max(0, origPrice - promoDiscount);

    if (activePromo.autoApply) {
      // ON: resolve tier price first, then min(promo, tier)
      let tierPriceCents: number | null = null;
      if (checkoutPage.priceTiers.length > 0) {
        const matchedTier = checkoutPage.priceTiers.find(
          (t) => data.quantity >= t.minQty && (t.maxQty == null || data.quantity <= t.maxQty),
        );
        if (matchedTier) {
          tierPriceCents = matchedTier.priceCents;
          resolvedBasePriceCents = matchedTier.priceCents;
          if (baseTier) {
            resolvedZohoItemId = baseTier.zohoItemId ?? resolvedZohoItemId;
            tierDiscountPerUnitCents = Math.max(0, baseTier.priceCents - matchedTier.priceCents);
          } else if (matchedTier.zohoItemId) {
            resolvedZohoItemId = matchedTier.zohoItemId;
          }
        }
      }
      // If promo price is lower than tier, use promo
      if (promoPriceCents < resolvedBasePriceCents) {
        promoWonOverTier = true;
        resolvedBasePriceCents = promoPriceCents;
        if (baseTier) {
          resolvedZohoItemId = baseTier.zohoItemId ?? resolvedZohoItemId;
          tierDiscountPerUnitCents = Math.max(0, baseTier.priceCents - promoPriceCents);
        } else if (activePromo.priceTier.zohoItemId) {
          resolvedZohoItemId = activePromo.priceTier.zohoItemId;
        }
      }
    } else {
      // OFF: locked promo price, no tier discounts
      promoWonOverTier = true;
      resolvedBasePriceCents = promoPriceCents;
      if (baseTier) {
        resolvedZohoItemId = baseTier.zohoItemId ?? resolvedZohoItemId;
        tierDiscountPerUnitCents = Math.max(0, baseTier.priceCents - promoPriceCents);
      } else if (activePromo.priceTier.zohoItemId) {
        resolvedZohoItemId = activePromo.priceTier.zohoItemId;
      }
    }
  } else if (checkoutPage.priceTiers.length > 0) {
    // No promotion — normal tier pricing
    const matchedTier = checkoutPage.priceTiers.find(
      (t) => data.quantity >= t.minQty && (t.maxQty == null || data.quantity <= t.maxQty),
    );
    if (matchedTier) {
      resolvedBasePriceCents = matchedTier.priceCents;
      if (baseTier) {
        resolvedZohoItemId = baseTier.zohoItemId ?? resolvedZohoItemId;
        tierDiscountPerUnitCents = Math.max(0, baseTier.priceCents - matchedTier.priceCents);
      } else if (matchedTier.zohoItemId) {
        resolvedZohoItemId = matchedTier.zohoItemId;
      }
    }
  }

  // Resolve billing plan or tiered plan
  const billingPlanId = formData.get("billingPlanId")?.toString() ?? null;
  const planTierId = formData.get("planTierId")?.toString() ?? null;
  const tierInterval = (formData.get("tierInterval")?.toString() ?? null) as "monthly" | "annually" | null;
  const listingQty = Math.max(1, Number(formData.get("listingQty")) || 1);
  let resolvedRecurringPriceCents = checkoutPage.recurringPriceCents;
  let fullRecurringPriceCents = checkoutPage.recurringPriceCents; // always the real price, for discount calc
  let resolvedZohoRecurringItemId = checkoutPage.zohoRecurringItemId;
  let chargeRecurringAtCheckout = false;
  let resolvedPlanTierId: string | null = null;
  let resolvedTierInterval: string | null = null;

  if (planTierId && checkoutPage.tieredPlansEnabled) {
    // Tiered plan flow
    const tier = checkoutPage.planTiers.find((t) => t.id === planTierId);
    if (tier) {
      resolvedPlanTierId = tier.id;
      resolvedTierInterval = tierInterval ?? "monthly";
      const priceRow = tier.prices.find(
        (p) => data.quantity >= p.minQty && (p.maxQty == null || data.quantity <= p.maxQty),
      ) ?? tier.prices[0];
      if (priceRow) {
        if (tierInterval === "annually") {
          const annualPerListing = Math.round(priceRow.monthlyPriceCents * 12 * (1 - tier.annualDiscountPercent / 100));
          fullRecurringPriceCents = annualPerListing * listingQty;
          chargeRecurringAtCheckout = true; // annual always charged upfront
        } else {
          fullRecurringPriceCents = priceRow.monthlyPriceCents * listingQty;
          chargeRecurringAtCheckout = false; // monthly tiered plans: never charged at checkout
        }
        resolvedRecurringPriceCents = chargeRecurringAtCheckout ? fullRecurringPriceCents : 0;
      }
      // Zoho item IDs from the tier
      if (tierInterval === "annually" && tier.zohoAnnualItemId) {
        resolvedZohoRecurringItemId = tier.zohoAnnualItemId;
      } else if (tier.zohoMonthlyItemId) {
        resolvedZohoRecurringItemId = tier.zohoMonthlyItemId;
      }
    }
  } else if (billingPlanId && checkoutPage.billingPlans.length > 0) {
    const selectedPlan = checkoutPage.billingPlans.find((p) => p.id === billingPlanId);
    if (selectedPlan) {
      chargeRecurringAtCheckout = selectedPlan.chargeAtCheckout;
      fullRecurringPriceCents = selectedPlan.priceCents * listingQty;
      resolvedRecurringPriceCents = chargeRecurringAtCheckout ? fullRecurringPriceCents : 0;
      if (selectedPlan.zohoItemId) resolvedZohoRecurringItemId = selectedPlan.zohoItemId;
    }
  }

  const product = selectEffectiveProduct(
    {
      title: checkoutPage.title,
      basePriceCents: resolvedBasePriceCents,
      recurringPriceCents: resolvedRecurringPriceCents,
      zohoItemId: resolvedZohoItemId,
      zohoRecurringItemId: resolvedZohoRecurringItemId,
    },
    checkoutPage,
    data.upgradeSelected,
  );
  const upgradeApplied = data.upgradeSelected && hasUpgradeOffer(checkoutPage);

  const validAddonIds = new Set(pageAddons.map((a) => a.id));
  const selectedAddons = pageAddons.filter((a) => data.addonIds.includes(a.id) && validAddonIds.has(a.id));

  let promo: PromoInfo | null = null;
  // Validate promo code — skip if it's the same code the active promotion already baked into the base price
  const promoAlreadyApplied = activePromo && data.promoCode && data.promoCode.trim().toUpperCase() === activePromo.promoCode.code.toUpperCase();
  if (data.promoCode && !promoAlreadyApplied) {
    const promoResult = await validatePromoCode(checkoutPage.id, data.promoCode);
    if (!promoResult.valid) {
      return {
        status: "error",
        message: "That promo code isn't valid.",
        fieldErrors: { promoCode: [promoResult.message] },
      };
    }
    promo = promoResult.promo!;
  }

  // Resolve selected billing plan's interval for promo target matching
  const selectedPlan = billingPlanId
    ? checkoutPage.billingPlans.find((p) => p.id === billingPlanId) ?? null
    : null;
  const selectedInterval = resolvedTierInterval ?? selectedPlan?.interval ?? null;

  const promoForCalc = promo
    ? promo.mode === "split"
      ? { mode: "split" as const, device: promo.device, monthly: promo.monthly, annual: promo.annual, perDevice: promo.perDevice }
      : { type: promo.type, value: promo.value, appliesTo: promo.appliesTo as any, perDevice: promo.perDevice }
    : null;

  const price = calculateOrderPrice({
    basePriceCents: product.priceCents,
    quantity: data.quantity,
    addons: selectedAddons.map((a) => ({ priceCents: a.priceCents })),
    promo: promoForCalc,
    recurringPriceCents: fullRecurringPriceCents,
    selectedInterval,
    recurringQuantity: listingQty,
  });

  // When the billing plan is charged at checkout, include the recurring
  // amount (minus any promo discount on the plan) in the one-time charge.
  // International shipping cost (selected in the shipping-rate step; null = domestic/free)
  const shippingCents = order.shippingRateCents ?? 0;

  const chargeAmountCents = (chargeRecurringAtCheckout
    ? price.totalCents + price.recurringTotalCents - price.recurringDiscountCents
    : price.totalCents) + shippingCents;

  await logOrderEvent(order.id, "payment_attempted", `Charging $${(chargeAmountCents / 100).toFixed(2)}`);

  let chargeResult;
  try {
    chargeResult = await chargeCreditCard({
      cardNumber: data.cardNumber,
      expirationDate: `${data.expYear}-${data.expMonth}`,
      cardCode: data.cvv,
      firstName: order.firstName,
      lastName: order.lastName,
      address: addressLine1,
      city,
      state,
      zip,
      country,
      email: order.email,
      amountCents: chargeAmountCents,
      invoiceNumber: `inv-${Date.now()}`,
    });
  } catch (err) {
    console.error("Authorize.net charge threw", err);
    await logOrderEvent(order.id, "payment_failed", "Authorize.net request failed");
    return { status: "error", message: "We couldn't process your payment. Please try again." };
  }

  await logOrderEvent(
    order.id,
    chargeResult.success ? "payment_succeeded" : "payment_failed",
    chargeResult.success ? chargeResult.description : chargeResult.errorMessage,
  );

  // Persist the outcome regardless of success so declines are visible in the
  // admin order log too, matching legacy behavior.
  await prisma.order.update({
    where: { id: order.id },
    data: {
      promoCodeId: promo?.id ?? null,
      promotionId: activePromo?.id ?? null,
      cardLast4: getCardLast4(data.cardNumber),
      cardBrand: detectCardBrand(data.cardNumber),
      cardNumberEncrypted: encryptCardField(data.cardNumber),
      cardCvvEncrypted: encryptCardField(data.cvv),
      cardExpiryEncrypted: encryptCardField(`${data.expMonth}/${data.expYear}`),
      quantity: data.quantity,
      listingQty,
      amountCents: chargeAmountCents,
      recurringAmountCents: price.recurringTotalCents || null,
      upgradeSelected: upgradeApplied,
      selectedBillingPlanId: billingPlanId,
      selectedPlanTierId: resolvedPlanTierId,
      selectedTierInterval: resolvedTierInterval,
      authNetResponseCode: chargeResult.responseCode,
      authNetAuthCode: chargeResult.authCode,
      authNetTransactionId: chargeResult.transactionId,
      authNetMessage: chargeResult.success ? chargeResult.description : chargeResult.errorMessage,
      status: chargeResult.success ? "paid" : "failed",
      orderAddons: {
        create: selectedAddons.map((a) => ({ addonId: a.id, priceCents: a.priceCents })),
      },
    },
  });

  if (!chargeResult.success) {
    return {
      status: "error",
      message: chargeResult.errorMessage ?? "Transaction declined. Please check your card details and try again.",
    };
  }

  // Post-payment side effects (Zoho, email, promo redemption count) must
  // never block or fail the checkout — the card has already been charged.
  try {
    // Link chat conversation to this order if one exists
    const chatConversationId = formData.get("chatConversationId")?.toString().trim() || null;
    if (chatConversationId) {
      await prisma.chatConversation.updateMany({
        where: { id: chatConversationId, status: "active" },
        data: { orderId: order.id, status: "completed", outcome: "order_completed", completedAt: new Date() },
      }).catch(() => {});
    }

    if (promo) {
      await prisma.promoCode.update({
        where: { id: promo.id },
        data: { timesRedeemed: { increment: 1 } },
      });
      await logOrderEvent(order.id, "promo_applied", `Code ${promo && data.promoCode ? data.promoCode.toUpperCase() : ""}`);
    }

    const todayStr = new Date().toISOString().slice(0, 10);
    const nextMonthStr = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

    // Include billing plan in line_item only when chargeAtCheckout is true
    const billingPlanZohoId = chargeRecurringAtCheckout ? resolvedZohoRecurringItemId : null;
    const lineItems = buildZohoLineItems(product, data.quantity, selectedAddons, billingPlanZohoId, listingQty);
    const recurringInvoiceItems = buildZohoRecurringLineItems(product, price.recurringTotalCents, data.quantity);

    // Always send shipping address to Zoho — use separate shipping if provided, else billing
    const zohoShippingAddress = !order.shippingSameAsBilling && order.shippingAddressLine1
      ? {
          streetad: order.shippingAddressLine1,
          city: order.shippingCity || city,
          state: order.shippingState ?? state,
          zipcode: order.shippingZip || zip,
          country: order.shippingCountry || country,
        }
      : {
          streetad: addressLine1,
          city,
          state,
          zipcode: zip,
          country,
        };

    // Compute discount in dollars for Zoho (final total, not per-unit)
    let zohoDiscountDollars = 0;
    // Tier discount already includes promo savings when promo won (tierDiscountPerUnitCents
    // was recalculated to baseTier→promoPriceCents). Only add promo savings separately
    // when there's no baseTier and the promo provided the effective price.
    if (tierDiscountPerUnitCents > 0) {
      zohoDiscountDollars += (tierDiscountPerUnitCents * data.quantity) / 100;
    }
    if (activePromo && promoWonOverTier && !baseTier) {
      const perUnitSavingsCents = activePromo.priceTier.priceCents - resolvedBasePriceCents;
      zohoDiscountDollars += (perUnitSavingsCents * data.quantity) / 100;
    }
    // Device discount from promo code
    if (promo && price.discountCents > 0) {
      zohoDiscountDollars += price.discountCents / 100;
    }
    // Recurring discount added to discountAmount when first cycle is charged at checkout
    if (chargeRecurringAtCheckout && price.recurringDiscountCents > 0) {
      zohoDiscountDollars += price.recurringDiscountCents / 100;
    }

    // Build recurring_discount metadata for Zoho (future cycles)
    let zohoRecurringDiscount: { plan: string; discount_per_cycle: number; quantity: number; number_of_cycles: null } | undefined;
    const zohoInterval = resolvedTierInterval ?? selectedPlan?.interval ?? null;
    if (promo && price.recurringDiscountCents > 0 && (selectedPlan || resolvedPlanTierId)) {
      const planLabel = zohoInterval === "annually" ? "Annual" : "Monthly";
      const recurringQty = listingQty;
      zohoRecurringDiscount = {
        plan: planLabel,
        discount_per_cycle: Math.round(price.recurringDiscountCents / recurringQty) / 100,
        quantity: recurringQty,
        number_of_cycles: null,
      };
    }

    const zohoResult = await postZohoInvoice({
      firstName: order.firstName,
      lastName: order.lastName,
      email: order.email,
      phone: order.phone,
      streetAddress: addressLine1,
      city,
      state,
      zipCode: zip,
      country,
      amountCents: chargeAmountCents,
      startDate: nextMonthStr,
      payDate: todayStr,
      lineItems,
      recurringInvoiceItems,
      shippingAddress: zohoShippingAddress,
      shippingCharge: shippingCents > 0 ? shippingCents / 100 : undefined,
      discountAmount: zohoDiscountDollars || undefined,
      recurringDiscount: zohoRecurringDiscount,
      fulfillmentItems: lineItems,
      planType: resolvedPlanTierId
        ? checkoutPage.planTiers.find((t) => t.id === resolvedPlanTierId)?.name
        : selectedPlan?.label || "GOLD",
      billingCycle: resolvedTierInterval ?? selectedPlan?.interval ?? undefined,
      billingQty: (resolvedPlanTierId || selectedPlan) ? listingQty : undefined,
    });

    await prisma.order.update({
      where: { id: order.id },
      data: {
        zohoSynced: zohoResult.success,
        zohoPayload: zohoResult.payload as object,
        zohoResponse: (zohoResult.response ?? { error: zohoResult.error }) as object,
      },
    });
    await logOrderEvent(order.id, zohoResult.success ? "zoho_synced" : "zoho_failed", zohoResult.success ? undefined : zohoResult.error);

    if (!zohoResult.success) {
      const slackUrl = process.env.SLACK_ERROR_NOTIFICATION_WEBHOOK_URL;
      if (slackUrl) {
        fetch(slackUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text: `<!channel> *Zoho Invoice Sync Failed*\nOrder: ${order.id}\nCustomer: ${order.firstName} ${order.lastName} (${order.email})\nError: ${zohoResult.error ?? "Unknown error"}`,
          }),
        }).catch(() => {});
      }
    }

    const emailSettings = await getEmailSettings();

    // Resolve billing plan / tier for internal email
    const selectedBillingPlan = billingPlanId
      ? checkoutPage.billingPlans.find((p) => p.id === billingPlanId) ?? null
      : null;
    const selectedTier = resolvedPlanTierId
      ? checkoutPage.planTiers.find((t) => t.id === resolvedPlanTierId) ?? null
      : null;

    // Build address strings
    const shippingAddr = [order.shippingAddressLine1, order.shippingCity, order.shippingState, order.shippingZip, order.shippingCountry].filter(Boolean).join(", ") || `${addressLine1}, ${city}, ${state} ${zip}, ${country}`;
    const billingAddr = order.shippingSameAsBilling
      ? "Same as shipping"
      : `${addressLine1}, ${city}, ${state} ${zip}, ${country}`;

    // Unit price for display
    const fmtDollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;
    const unitSubtotal = resolvedBasePriceCents * data.quantity;
    const planLabel = selectedTier
      ? `${selectedTier.name} (${resolvedTierInterval ?? "monthly"})`
      : selectedBillingPlan
        ? `${selectedBillingPlan.label} (${selectedBillingPlan.interval})`
        : "—";
    const planIntervalLabel = (resolvedTierInterval ?? selectedBillingPlan?.interval) === "annually" ? "year" : "month";
    const planUnitPriceCents = selectedTier
      ? ((fullRecurringPriceCents ?? 0) > 0 ? Math.round((fullRecurringPriceCents ?? 0) / Math.max(1, listingQty)) : 0)
      : (selectedBillingPlan?.priceCents ?? 0);
    const planPrice = (selectedTier || selectedBillingPlan)
      ? `${fmtDollars(planUnitPriceCents)}/${planIntervalLabel} × ${listingQty} ${listingQty === 1 ? "listing" : "listings"}`
      : "—";
    const addonsText = selectedAddons.length
      ? selectedAddons.map((a) => `${a.name} (${fmtDollars(a.priceCents)})`).join(", ")
      : "—";
    const promoText = promo && data.promoCode ? data.promoCode.toUpperCase() : "—";
    const discountParts: string[] = [];
    if (activePromo && promoWonOverTier) {
      const perUnitSavings = activePromo.priceTier.priceCents - resolvedBasePriceCents;
      discountParts.push(`Promotion: −${fmtDollars(perUnitSavings * data.quantity)} (${fmtDollars(perUnitSavings)}/ea × ${data.quantity})`);
    }
    if (promo && price.discountCents > 0) {
      discountParts.push(`Promo (device): −${fmtDollars(price.discountCents)}`);
    }
    if (promo && price.recurringDiscountCents > 0) {
      discountParts.push(`Promo (plan): −${fmtDollars(price.recurringDiscountCents)}/cycle`);
    }
    const discountText = discountParts.length > 0 ? discountParts.join(" + ") : "—";

    // Build HTML breakdown for internal notification
    const orderBreakdownHtml = `
<table style="border-collapse:collapse;width:100%;max-width:600px;font-family:sans-serif;font-size:14px;color:#333">
  <tr><td colspan="2" style="padding:8px 0;font-weight:bold;font-size:16px;border-bottom:2px solid #e5e7eb">Order Summary</td></tr>
  <tr><td style="padding:6px 0;color:#666">Product</td><td style="padding:6px 0;text-align:right">${product.title}</td></tr>
  <tr><td style="padding:6px 0;color:#666">Quantity</td><td style="padding:6px 0;text-align:right">${data.quantity}</td></tr>
  <tr><td style="padding:6px 0;color:#666">Unit price</td><td style="padding:6px 0;text-align:right">${fmtDollars(resolvedBasePriceCents)} × ${data.quantity} = ${fmtDollars(unitSubtotal)}${activePromo && promoWonOverTier ? ` (was ${fmtDollars(activePromo.priceTier.priceCents)}/ea — promo)` : ""}</td></tr>
  <tr><td style="padding:6px 0;color:#666">Billing type</td><td style="padding:6px 0;text-align:right">${planLabel}</td></tr>
  <tr><td style="padding:6px 0;color:#666">Plan price</td><td style="padding:6px 0;text-align:right">${planPrice}</td></tr>
  <tr><td style="padding:6px 0;color:#666">${(resolvedTierInterval ?? selectedBillingPlan?.interval) === "annually" ? "Annual" : "Monthly"} total</td><td style="padding:6px 0;text-align:right">${price.recurringTotalCents ? `${fmtDollars(price.recurringTotalCents - price.recurringDiscountCents)}${price.recurringDiscountCents > 0 ? ` (was ${fmtDollars(price.recurringTotalCents)})` : ""}` : "—"}</td></tr>
  <tr><td style="padding:6px 0;color:#666">Add-ons</td><td style="padding:6px 0;text-align:right">${addonsText}</td></tr>
  ${shippingCents > 0 ? `<tr><td style="padding:6px 0;color:#666">Shipping</td><td style="padding:6px 0;text-align:right">${fmtDollars(shippingCents)} (${order.shippingCarrier ?? ""} ${order.shippingService ?? ""})</td></tr>` : ""}
  <tr><td style="padding:6px 0;color:#666">Promo code</td><td style="padding:6px 0;text-align:right">${promoText}</td></tr>
  ${(promo || activePromo) ? `<tr><td style="padding:6px 0;color:#666">Discount</td><td style="padding:6px 0;text-align:right;color:#dc2626">${discountText}</td></tr>` : ""}
  <tr><td style="padding:8px 0;font-weight:bold;border-top:2px solid #e5e7eb">Total charged</td><td style="padding:8px 0;text-align:right;font-weight:bold;border-top:2px solid #e5e7eb">${fmtDollars(chargeAmountCents)}</td></tr>
  <tr><td colspan="2" style="padding:12px 0 4px;font-weight:bold;font-size:16px;border-bottom:2px solid #e5e7eb">Customer</td></tr>
  <tr><td style="padding:6px 0;color:#666">Email</td><td style="padding:6px 0;text-align:right">${order.email}</td></tr>
  <tr><td style="padding:6px 0;color:#666">Phone</td><td style="padding:6px 0;text-align:right">${order.phone}</td></tr>
  <tr><td style="padding:6px 0;color:#666">Shipping address</td><td style="padding:6px 0;text-align:right">${shippingAddr}</td></tr>
  <tr><td style="padding:6px 0;color:#666">Billing address</td><td style="padding:6px 0;text-align:right">${billingAddr}</td></tr>
</table>`.trim();

    const emailVars: Record<string, string> = {
      orderId: order.id,
      productName: product.title,
      firstName: order.firstName,
      lastName: order.lastName,
      email: order.email,
      phone: order.phone,
      amount: fmtDollars(chargeAmountCents),
      quantity: String(data.quantity),
      unitPrice: fmtDollars(resolvedBasePriceCents),
      billingType: planLabel,
      planPrice,
      recurringTotal: price.recurringTotalCents
        ? `${fmtDollars(price.recurringTotalCents - price.recurringDiscountCents)}${price.recurringDiscountCents > 0 ? ` (was ${fmtDollars(price.recurringTotalCents)})` : ""}`
        : "—",
      addons: addonsText,
      shipping: shippingCents > 0 ? `${fmtDollars(shippingCents)} (${order.shippingCarrier ?? ""} ${order.shippingService ?? ""})` : "FREE",
      promoCode: promoText,
      discount: discountText,
      billingAddress: billingAddr,
      shippingAddress: shippingAddr,
      orderBreakdown: orderBreakdownHtml,
      cardHashKey: order.cardHashKey,
    };

    // Shared with the admin "Resend" action (lib/email/send-order-confirmation.ts)
    // so both paths render and log identically instead of drifting apart.
    const customerEmailResult = await sendOrderConfirmationEmail(order.id);
    if (!customerEmailResult.success) {
      console.error("Customer confirmation email failed for order", order.id, customerEmailResult.error);
    }

    if (emailSettings.internalNotifyEmails.length) {
      const internalEmailResult = await sendEmail({
        to: emailSettings.internalNotifyEmails,
        subject: renderEmailTemplate(emailSettings.internalNotifySubject, emailVars),
        html: renderEmailTemplate(emailSettings.internalNotifyHtml, emailVars),
        apiKey: emailSettings.sendgridApiKey,
        from: emailSettings.emailFrom,
      });
      await logOrderEvent(
        order.id,
        internalEmailResult.success ? "internal_email_sent" : "internal_email_failed",
        internalEmailResult.success ? undefined : internalEmailResult.error,
      );
      if (!internalEmailResult.success) {
        console.error("Internal notification email failed for order", order.id, internalEmailResult.error);
      }
    }

    if (checkoutPage.webhookUrl) {
      const shippingWebhook = !order.shippingSameAsBilling && order.shippingAddressLine1
        ? { address: order.shippingAddressLine1, city: order.shippingCity || city, state: order.shippingState ?? state, zip: order.shippingZip || zip, country: order.shippingCountry || country }
        : { address: addressLine1, city, state, zip, country };
      const webhookResult = await sendOrderWebhook(checkoutPage.webhookUrl, {
        fname: order.firstName,
        lname: order.lastName,
        email: order.email,
        phone: order.phone,
        streetad: addressLine1,
        city,
        state,
        zipcode: zip,
        country,
        shipping_address: shippingWebhook.address,
        shipping_city: shippingWebhook.city,
        shipping_state: shippingWebhook.state,
        shipping_zipcode: shippingWebhook.zip,
        shipping_country: shippingWebhook.country,
        amount: String(chargeAmountCents / 100),
        start_date: nextMonthStr,
        pay_date: todayStr,
        invoice_Date: String(Math.floor(Date.now() / 1000)),
        autoaccountID: chargeResult.transactionId ?? "",
        promo_code: promo ? data.promoCode : "",
        is_promo_valid: promo ? "true" : "false",
        product_name: product.title,
        billing: selectedTier ? `${selectedTier.name} (${resolvedTierInterval ?? "monthly"})` : selectedBillingPlan ? selectedBillingPlan.label : (checkoutPage.billingInterval ?? ""),
        qty: String(data.quantity),
        unit_Price: String(resolvedBasePriceCents / 100),
        BumpOrder: upgradeApplied ? "true" : "false",
        rec_amount: String(price.recurringTotalCents / 100),
        shipping_amount: String(shippingCents / 100),
        shipping_carrier: order.shippingCarrier ?? "",
        shipping_service: order.shippingService ?? "",
      });
      await logOrderEvent(order.id, webhookResult.success ? "webhook_sent" : "webhook_failed", webhookResult.success ? undefined : webhookResult.error);
      if (!webhookResult.success) {
        console.error("Order webhook failed for order", order.id, webhookResult.error);
      }
    }
  } catch (err) {
    console.error("Post-payment side effects failed for order", order.id, err);
  }

  return {
    status: "success",
    redirectUrl: `${checkoutPage.successRedirectUrl}?tracking=${order.id}&amount=${(chargeAmountCents / 100).toFixed(2)}`,
  };
}
