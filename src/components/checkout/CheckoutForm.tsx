"use client";

import { type ReactNode, useActionState, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { initiateOrder, saveBillingInfo, saveBillingPlan, completeCheckout, checkPromoCode, getShippingOptions, selectShippingRate } from "@/app/c/[slug]/actions";
import { OrderSuccessModal } from "@/components/checkout/OrderSuccessModal";
import { PhoneNumberField } from "@/components/checkout/PhoneNumberField";
import { CountryField } from "@/components/checkout/CountryField";
import { DEFAULT_COUNTRY_CODE } from "@/lib/checkout/countries";
import {
  initialCheckoutFormState,
  initialInitiateOrderState,
  initialBillingInfoState,
  type CheckoutFormState,
  type BillingInfoState,
} from "@/lib/checkout/types";
import { calculateOrderPrice } from "@/lib/pricing/calculate";
import { montserrat } from "@/lib/fonts";
import { detectCardBrand } from "@/lib/payments/card-brand";
import { isValidLuhn } from "@/lib/payments/luhn";
import { Check, ShieldCheck, CreditCard, Ticket, PencilLine, Minus, Plus, Tv, ThumbsUp, Settings, Truck, Zap, Lock, Clock, Phone, Home, MapPin, AlertTriangle } from "lucide-react";
import { registerChatBridge, unregisterChatBridge, getChatConversationId } from "@/components/checkout/ChatBridge";

function CardBrandIcon({ brand }: { brand: string | null }) {
  switch (brand) {
    case "visa":
      return <span className="text-xs font-black tracking-tight text-blue-800 italic">VISA</span>;
    case "mastercard":
      return (
        <span className="flex -space-x-2">
          <span className="h-4 w-4 rounded-full bg-red-500" />
          <span className="h-4 w-4 rounded-full bg-amber-400 opacity-90" />
        </span>
      );
    case "amex":
      return <span className="text-[10px] font-extrabold tracking-tight text-sky-700">AMEX</span>;
    case "discover":
      return <span className="text-[10px] font-extrabold tracking-tight text-orange-600">DISC</span>;
    default:
      return <CreditCard className="h-5 w-5 text-zinc-300" />;
  }
}

interface AddonView {
  id: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  priceCents: number;
  originalPriceCents: number | null;
}

interface UpgradeView {
  title: string;
  description: string | null;
  priceCents: number;
  recurringPriceCents: number | null;
}

interface PriceTierView {
  minQty: number;
  maxQty: number | null;
  priceCents: number;
}

interface BillingPlanView {
  id: string;
  interval: "monthly" | "annually" | "none";
  label: string;
  priceCents: number;
  chargeAtCheckout: boolean;
  isDefault: boolean;
}

interface PlanTierPriceView {
  minQty: number;
  maxQty: number | null;
  monthlyPriceCents: number;
}

interface PlanTierView {
  id: string;
  name: string;
  annualDiscountPercent: number;
  chargeAtCheckout: boolean;
  isDefault: boolean;
  prices: PlanTierPriceView[];
}

interface SkinConfig {
  colors?: { primary?: string; accent?: string };
  font?: string;
  backgroundImageUrl?: string;
  logoUrl?: string;
}

export interface ActivePromotionView {
  name: string;
  originalPriceCents: number;
  promoPriceCents: number;
  promoCode: string;
  endsAt: string | null;
  badgeText: string;
  urgencyText: string;
  autoApply: boolean;
}

export interface CheckoutPageView {
  slug: string;
  type: "normal" | "sales";
  title: string;
  productName: string;
  headline: string;
  originalPriceCents: number | null;
  heroHtml: string | null;
  heroHtmlMobile: string | null;
  mockupImageUrl: string | null;
  basePriceCents: number;
  recurringPriceCents: number | null;
  billingInterval: "monthly" | "annually" | "none";
  showPromoCode: boolean;
  skinConfig: SkinConfig;
  addons: AddonView[];
  upgrade: UpgradeView | null;
  priceTiers: PriceTierView[];
  billingPlans: BillingPlanView[];
  tieredPlansEnabled: boolean;
  planTiers: PlanTierView[];
}

function formatCents(cents: number) {
  return `$${(cents / 100).toFixed(2)}`;
}

function formatWholeDollars(cents: number) {
  return `$${Math.round(cents / 100)}`;
}

function formatCardNumberInput(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(0, 19);
  return digits.replace(/(\d{4})(?=\d)/g, "$1 ");
}

function digitsOnly(raw: string, maxLength: number): string {
  return raw.replace(/\D/g, "").slice(0, maxLength);
}

const MONTH_OPTIONS = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, "0"));
const CURRENT_YEAR = new Date().getFullYear();
const YEAR_OPTIONS = Array.from({ length: 16 }, (_, i) => String(CURRENT_YEAR + i));

async function noopBillingAction(state: BillingInfoState): Promise<BillingInfoState> {
  return state;
}
async function noopPaymentAction(state: CheckoutFormState): Promise<CheckoutFormState> {
  return state;
}

/** Given price tiers and a quantity, return the unit price in cents. */
function getUnitPrice(tiers: PriceTierView[], qty: number, fallback: number): number {
  for (const tier of tiers) {
    if (qty >= tier.minQty && (tier.maxQty == null || qty <= tier.maxQty)) {
      return tier.priceCents;
    }
  }
  return fallback;
}

/** Compute savings percentage vs the first tier's price. */
function savingsPercent(tierPrice: number, basePrice: number): number {
  if (basePrice <= 0) return 0;
  return Math.round(((basePrice - tierPrice) / basePrice) * 100);
}

/** Given a plan tier and quantity, return the monthly price in cents. */
function getTierMonthlyPrice(tier: PlanTierView, qty: number): number {
  for (const p of tier.prices) {
    if (qty >= p.minQty && (p.maxQty == null || qty <= p.maxQty)) return p.monthlyPriceCents;
  }
  return tier.prices[0]?.monthlyPriceCents ?? 0;
}

export function CheckoutForm({ checkoutPage, landingUrl, activePromotion = null, initialPropQty = 1, initialGbQty = 1, chatPanel }: { checkoutPage: CheckoutPageView; landingUrl: string; activePromotion?: ActivePromotionView | null; initialPropQty?: number; initialGbQty?: number; chatPanel?: ReactNode }) {
  const boundInitiate = initiateOrder.bind(null, checkoutPage.slug);
  const [initState, initFormAction, initPending] = useActionState(boundInitiate, initialInitiateOrderState);

  const orderId = initState.status === "success" ? (initState.orderId ?? null) : null;

  const boundSaveBilling = useMemo(() => (orderId ? saveBillingInfo.bind(null, orderId) : null), [orderId]);
  const [billingState, billingFormAction, billingPending] = useActionState(
    boundSaveBilling ?? noopBillingAction,
    initialBillingInfoState,
  );

  const boundComplete = useMemo(() => (orderId ? completeCheckout.bind(null, orderId) : null), [orderId]);
  const [completeState, completeFormAction, completePending] = useActionState(
    boundComplete ?? noopPaymentAction,
    initialCheckoutFormState,
  );

  const hasTieredPlans = checkoutPage.tieredPlansEnabled && checkoutPage.planTiers.length > 0;
  const hasPlans = checkoutPage.billingPlans.length > 0 || hasTieredPlans;

  // --- New 3-step wizard: QTY → DETAILS → PAYMENT ---
  // DETAILS has sub-pages: personal info, address, billing cycle
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3>(1);
  const [detailsSubStep, setDetailsSubStep] = useState<"personal" | "address" | "billing-cycle">("personal");

  // Auto-advance after server actions succeed
  const [lastOrderId, setLastOrderId] = useState<string | null>(null);
  if (orderId !== lastOrderId) {
    setLastOrderId(orderId);
    if (orderId) {
      setDetailsSubStep("address");
    }
  }

  // Shipping rate state — declared early so the billing
  // transition block below can kick off background fetch immediately.
  const [shippingRates, setShippingRates] = useState<Array<{ objectId: string; carrier: string; service: string; amountCents: number; currency: string; estimatedDays: number | null; attributes: string[]; carrierLogo: string | null }>>([]);
  const [shippingLoading, setShippingLoading] = useState(false);
  const [shippingError, setShippingError] = useState<string | null>(null);
  const [selectedShipping, setSelectedShipping] = useState<{ objectId: string; carrier: string; service: string; amountCents: number; estimatedDays: number | null } | null>(null);

  const [lastBillingState, setLastBillingState] = useState(billingState);
  const [billingGen, setBillingGen] = useState(0);
  if (billingState !== lastBillingState) {
    setLastBillingState(billingState);
    setBillingGen((g) => g + 1);
    if (billingState.status === "success") {
      if (hasPlans) {
        setDetailsSubStep("billing-cycle");
      } else {
        setWizardStep(3);
      }
    }
  }

  // Fetch shipping rates in background after billing address is saved
  useEffect(() => {
    if (billingState.status !== "success" || !billingState.shippingEnabled || !orderId) return;
    setShippingLoading(true);
    setShippingError(null);
    getShippingOptions(orderId).then((result) => {
      setShippingRates(result.rates);
      if (result.rates.length > 0) {
        const cheapest = result.rates.reduce((a, b) => a.amountCents <= b.amountCents ? a : b);
        setSelectedShipping({ objectId: cheapest.objectId, carrier: cheapest.carrier, service: cheapest.service, amountCents: cheapest.amountCents, estimatedDays: cheapest.estimatedDays });
        // Persist to DB: international keeps actual cost, domestic stores 0 for ETA visibility
        const persistCents = billingState.isInternational ? cheapest.amountCents : 0;
        selectShippingRate(orderId, { objectId: cheapest.objectId, carrier: cheapest.carrier, service: cheapest.service, amountCents: persistCents, quotedCents: cheapest.amountCents, estimatedDays: cheapest.estimatedDays });
      }
      if (result.error) setShippingError(result.error);
      setShippingLoading(false);
    }).catch(() => {
      setShippingError("Could not calculate shipping rates.");
      setShippingLoading(false);
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [billingGen]);

  const [lastInitState, setLastInitState] = useState(initState);
  const [initGen, setInitGen] = useState(0);
  if (initState !== lastInitState) {
    setLastInitState(initState);
    setInitGen((g) => g + 1);
  }

  const [lastCompleteState, setLastCompleteState] = useState(completeState);
  const [completeGen, setCompleteGen] = useState(0);
  if (completeState !== lastCompleteState) {
    setLastCompleteState(completeState);
    setCompleteGen((g) => g + 1);
  }

  // --- Form state ---
  const isPromoActive = activePromotion != null;
  const [quantity, setQuantity] = useState(initialGbQty);
  const [selectedAddonIds, setSelectedAddonIds] = useState<string[]>([]);
  const [upgradeSelected, setUpgradeSelected] = useState(false);
  const [listingQty, setListingQtyRaw] = useState(initialPropQty);
  const setListingQty = (updater: number | ((prev: number) => number)) => {
    setListingQtyRaw((prev) => {
      const next = typeof updater === "function" ? updater(prev) : updater;
      // GuestBoxes must always be >= Properties
      setQuantity((q) => Math.max(q, next));
      return next;
    });
  };

  const hasTiers = checkoutPage.priceTiers.length > 0;
  const baseTierPrice = hasTiers ? checkoutPage.priceTiers[0].priceCents : checkoutPage.basePriceCents;
  const tierPrice = hasTiers ? getUnitPrice(checkoutPage.priceTiers, quantity, checkoutPage.basePriceCents) : checkoutPage.basePriceCents;
  // autoApply ON: min(promo, tier) — bulk discounts can kick in
  // autoApply OFF: locked promo price — no bulk discounts
  const unitPrice = isPromoActive
    ? (activePromotion.autoApply ? Math.min(activePromotion.promoPriceCents, tierPrice) : activePromotion.promoPriceCents)
    : tierPrice;

  const defaultPlan = checkoutPage.billingPlans.find((p) => p.isDefault) ?? checkoutPage.billingPlans[0];
  const [selectedPlanId, setSelectedPlanId] = useState(defaultPlan?.id ?? "");
  const selectedPlan = checkoutPage.billingPlans.find((p) => p.id === selectedPlanId) ?? defaultPlan;

  // Tiered plan state
  const defaultTier = hasTieredPlans ? (checkoutPage.planTiers.find((t) => t.isDefault) ?? checkoutPage.planTiers[0]) : null;
  const [selectedTierId, setSelectedTierId] = useState(defaultTier?.id ?? "");
  const [selectedTierInterval, setSelectedTierInterval] = useState<"monthly" | "annually">("monthly");
  const selectedTier = hasTieredPlans ? (checkoutPage.planTiers.find((t) => t.id === selectedTierId) ?? defaultTier) : null;

  const [profileForm, setProfileForm] = useState({
    firstName: "",
    lastName: "",
    email: "",
    phoneCountry: DEFAULT_COUNTRY_CODE,
    phoneNumber: "",
  });
  const [billingForm, setBillingForm] = useState({
    addressLine1: "",
    country: "US",
    city: "",
    state: "",
    zip: "",
  });
  const [billingSameAsShipping, setBillingSameAsShipping] = useState(true);
  const [confirmedAddress, setConfirmedAddress] = useState(false);
  const [dismissedSuggestion, setDismissedSuggestion] = useState(false);
  const billingFormRef = useRef<HTMLFormElement>(null);
  const [shippingForm, setShippingForm] = useState({
    addressLine1: "",
    country: "US",
    city: "",
    state: "",
    zip: "",
    taxId: "",
  });

  // Auto-submit billing form when user accepts a suggested address
  useEffect(() => {
    if (confirmedAddress && billingFormRef.current) {
      billingFormRef.current.requestSubmit();
      setConfirmedAddress(false);
    }
  }, [confirmedAddress, billingGen]);

  const [paymentForm, setPaymentForm] = useState({
    cardNumber: "",
    expMonth: "",
    expYear: "",
    cvv: "",
    promoCode: "",
    agree: false,
  });

  const cardDigits = paymentForm.cardNumber.replace(/\D/g, "");
  const cardBrand = detectCardBrand(cardDigits);
  const cardLooksValid = cardDigits.length >= 13 && isValidLuhn(cardDigits);

  const [promoCheck, setPromoCheck] = useState<{
    status: "idle" | "checking" | "valid" | "invalid";
    message?: string;
    discount?: {
      mode?: "single" | "split";
      type?: "percent" | "fixed";
      value?: number;
      appliesTo?: string;
      perDevice?: boolean;
      device?: { type: "percent" | "fixed"; value: number } | null;
      monthly?: { type: "percent" | "fixed"; value: number } | null;
      annual?: { type: "percent" | "fixed"; value: number } | null;
    };
    appliedCode?: string;
  }>({ status: "idle" });

  // Register the chat bridge so ChatWidget can read/write form state
  useEffect(() => {
    registerChatBridge({
      wizardStep, detailsSubStep, quantity, listingQty,
      selectedPlanId, selectedTierId, selectedTierInterval,
      selectedAddonIds, upgradeSelected, orderId,
      profileForm: {
        firstName: profileForm.firstName,
        lastName: profileForm.lastName,
        email: profileForm.email,
        phone: profileForm.phoneNumber,
      },
      addressForm: billingForm,
      addressFilled: !!(shippingForm.addressLine1 && shippingForm.city && shippingForm.zip) || !!(billingForm.addressLine1 && billingForm.city && billingForm.zip),
      unitPriceCents: unitPrice,
      effectiveBasePriceCents,
      estimateTotalCents: estimate.totalCents,
      promoApplied: isPromoActive,
      promoCode: activePromotion?.promoCode ?? null,
      promoSavingsCents: isPromoActive ? (activePromotion.originalPriceCents - unitPrice) * quantity : 0,
      setWizardStep, setQuantity, setListingQty,
      setProfileField: (field: string, value: string) => {
        setProfileForm((prev) => ({ ...prev, [field]: value }));
        if (field === "phoneCountry") {
          setShippingForm((prev) => ({ ...prev, country: value }));
          setBillingForm((prev) => ({ ...prev, country: value }));
        }
      },
      setAddressField: (field: string, value: string) => {
        setBillingForm((prev) => ({ ...prev, [field]: value }));
      },
      setSelectedPlanId: (id: string) => setSelectedPlanId(id),
      setSelectedTierId: (id: string) => setSelectedTierId(id),
      setSelectedTierInterval: (interval: string) => setSelectedTierInterval(interval as "monthly" | "annually"),
      setSelectedAddonIds, setUpgradeSelected, setDetailsSubStep,
    });
    return () => unregisterChatBridge();
  });

  async function handleValidatePromo() {
    const code = paymentForm.promoCode.trim();
    if (!code) {
      setPromoCheck({ status: "invalid", message: "Enter a promo code." });
      return;
    }
    if (isPromoActive && activePromotion.promoCode.toUpperCase() === code.toUpperCase()) {
      setPromoCheck({ status: "invalid", message: "This promo is already applied to your order." });
      return;
    }
    setPromoCheck({ status: "checking" });
    const result = await checkPromoCode(checkoutPage.slug, code);
    setPromoCheck({
      status: result.valid ? "valid" : "invalid",
      message: result.message,
      discount: result.discount,
      appliedCode: result.valid ? code.toUpperCase() : undefined,
    });
  }

  function handleEditPromo() {
    setPromoCheck({ status: "idle" });
  }

  // Auto-apply promo code from ?promo=CODE URL param
  const searchParams = useSearchParams();
  const promoAutoApplied = useRef(false);
  const formCardRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const urlPromo = searchParams.get("promo");
    if (urlPromo && !promoAutoApplied.current) {
      promoAutoApplied.current = true;
      // Skip if URL promo matches the already-applied page promotion
      if (isPromoActive && activePromotion.promoCode.toUpperCase() === urlPromo.trim().toUpperCase()) return;
      setPaymentForm((f) => ({ ...f, promoCode: urlPromo }));
      // Auto-validate
      setPromoCheck({ status: "checking" });
      checkPromoCode(checkoutPage.slug, urlPromo).then((result) => {
        setPromoCheck({
          status: result.valid ? "valid" : "invalid",
          message: result.message,
          discount: result.discount,
          appliedCode: result.valid ? urlPromo.toUpperCase() : undefined,
        });
      });
    }
  }, [searchParams, checkoutPage.slug]);

  const effectiveTitle = upgradeSelected && checkoutPage.upgrade ? checkoutPage.upgrade.title : checkoutPage.productName;
  // During promotion: use min(promo, tier) — already computed in unitPrice
  const effectiveBasePriceCents = upgradeSelected && checkoutPage.upgrade ? checkoutPage.upgrade.priceCents : unitPrice;
  // Tiered plan pricing
  const tierMonthlyPriceCents = hasTieredPlans && selectedTier ? getTierMonthlyPrice(selectedTier, quantity) : 0;
  const tierAnnualPerListing = hasTieredPlans && selectedTier
    ? Math.round(tierMonthlyPriceCents * 12 * (1 - selectedTier.annualDiscountPercent / 100))
    : 0;

  // Unified: whether recurring is charged at checkout
  // Tiered plans: only annual is charged upfront, monthly is never charged at checkout
  const chargeRecurringNow = hasTieredPlans
    ? selectedTierInterval === "annually"
    : (selectedPlan?.chargeAtCheckout ?? false);

  const planListingMultiplier = (hasTieredPlans || (hasPlans && selectedPlan)) ? listingQty : 1;

  // The plan price for display / promo calc (always the full recurring amount)
  const displayRecurringPriceCents = hasTieredPlans
    ? (selectedTierInterval === "annually" ? tierAnnualPerListing * listingQty : tierMonthlyPriceCents * listingQty)
    : hasPlans && selectedPlan
      ? selectedPlan.priceCents * planListingMultiplier
      : upgradeSelected && checkoutPage.upgrade
        ? checkoutPage.upgrade.recurringPriceCents
        : checkoutPage.recurringPriceCents;

  const selectedAddons = useMemo(
    () => checkoutPage.addons.filter((a) => selectedAddonIds.includes(a.id)),
    [checkoutPage.addons, selectedAddonIds],
  );

  const appliedPromo = promoCheck.status === "valid" ? (promoCheck.discount ?? null) : null;
  const selectedBillingInterval = hasTieredPlans ? selectedTierInterval : (selectedPlan?.interval ?? null);
  const promoForCalc = appliedPromo
    ? appliedPromo.mode === "split"
      ? { mode: "split" as const, device: appliedPromo.device ?? null, monthly: appliedPromo.monthly ?? null, annual: appliedPromo.annual ?? null, perDevice: appliedPromo.perDevice }
      : { type: appliedPromo.type!, value: appliedPromo.value!, appliesTo: appliedPromo.appliesTo as any, perDevice: appliedPromo.perDevice }
    : null;
  const estimate = useMemo(
    () =>
      calculateOrderPrice({
        basePriceCents: effectiveBasePriceCents,
        quantity,
        addons: selectedAddons.map((a) => ({ priceCents: a.priceCents })),
        recurringPriceCents: displayRecurringPriceCents,
        promo: promoForCalc,
        selectedInterval: selectedBillingInterval,
        recurringQuantity: planListingMultiplier,
      }),
    [quantity, listingQty, selectedAddons, effectiveBasePriceCents, displayRecurringPriceCents, appliedPromo, selectedBillingInterval],
  );

  const promoDisplayMessage = useMemo(() => {
    if (!appliedPromo) return promoCheck.message ?? "";
    const perDev = !!appliedPromo.perDevice;
    const fmt = (type: string, value: number) =>
      type === "percent" ? `${value}%` : `$${(value / 100).toFixed(2)}${perDev ? "/each" : ""}`;
    const interval = selectedBillingInterval === "annually" ? "annual" : selectedBillingInterval;

    if (appliedPromo.mode === "split") {
      const parts: string[] = [];
      if (appliedPromo.device) parts.push(`${fmt(appliedPromo.device.type, appliedPromo.device.value)} off device`);
      if (interval === "monthly" && appliedPromo.monthly) parts.push(`${fmt(appliedPromo.monthly.type, appliedPromo.monthly.value)} off monthly`);
      if (interval === "annual" && appliedPromo.annual) parts.push(`${fmt(appliedPromo.annual.type, appliedPromo.annual.value)} off annual`);
      return parts.length > 0 ? `Valid — ${parts.join(" + ")}` : "Valid";
    }

    // Single mode — build dynamic label based on selected interval
    const appliesTo = appliedPromo.appliesTo ?? "device";
    const targetsDevice = ["device", "device_monthly", "device_annual", "all"].includes(appliesTo);
    const targetsMonthly = ["monthly", "device_monthly", "monthly_annual", "all"].includes(appliesTo) && interval === "monthly";
    const targetsAnnual = ["annual", "device_annual", "monthly_annual", "all"].includes(appliesTo) && interval === "annual";
    const label = fmt(appliedPromo.type!, appliedPromo.value!);
    const targets: string[] = [];
    if (targetsDevice) targets.push("device");
    if (targetsMonthly) targets.push("monthly");
    if (targetsAnnual) targets.push("annual");
    return targets.length > 0 ? `Valid — ${label} off ${targets.join(" + ")}` : "Valid";
  }, [appliedPromo, selectedBillingInterval, promoCheck.message]);

  const shippingCents = billingState.isInternational ? (selectedShipping?.amountCents ?? 0) : 0;

  const primaryColor = checkoutPage.skinConfig.colors?.primary ?? "#0d1b2a";
  const accentColor = checkoutPage.skinConfig.colors?.accent ?? "#00b4d8";

  function toggleAddon(id: string, include: boolean) {
    setSelectedAddonIds((prev) => {
      if (include) return prev.includes(id) ? prev : [...prev, id];
      return prev.filter((a) => a !== id);
    });
  }

  const recurringLabel = (hasTieredPlans ? selectedTierInterval : selectedPlan?.interval) === "annually" ? "yr" : "mo";

  // =====================================================================
  // STEP 1: QTY
  // =====================================================================
  function renderQtyStep() {
    // unitPrice already accounts for min(promo, tier)
    const promoUnitPrice = unitPrice;
    const orderTotal = promoUnitPrice * quantity;
    return (
      <div className="space-y-6">
        <h2 className={`${montserrat.className} text-xl font-bold text-zinc-900 sm:text-2xl`}>SUBMIT YOUR ORDER</h2>

        {/* Limited Time Promotion banner — replaces tier badges */}
        {isPromoActive && (() => {
          const effectivePromoPriceCents = activePromotion.autoApply ? Math.min(activePromotion.promoPriceCents, tierPrice) : activePromotion.promoPriceCents;
          const savePercent = Math.round(((activePromotion.originalPriceCents - effectivePromoPriceCents) / activePromotion.originalPriceCents) * 100);
          return (
            <div className="relative overflow-hidden rounded-xl border-2 border-orange-400 bg-gradient-to-br from-orange-50 via-amber-50 to-yellow-50 px-3 pb-3 pt-6 text-center shadow-lg sm:rounded-2xl sm:px-5 sm:pb-5 sm:pt-8">
              {/* Animated shimmer overlay */}
              <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(110deg,transparent_25%,rgba(255,255,255,0.6)_50%,transparent_75%)] bg-[length:250%_100%] animate-[shimmer_3s_ease-in-out_infinite]" />

              {/* Top ribbon */}
              <div className="absolute -left-1 -top-1 z-10">
                <div className="flex items-center gap-0.5 rounded-br-lg rounded-tl-lg bg-gradient-to-r from-red-600 to-orange-500 px-2.5 py-1 text-[10px] font-extrabold tracking-widest text-white uppercase shadow-md sm:gap-1 sm:rounded-br-xl sm:rounded-tl-xl sm:px-4 sm:py-1.5 sm:text-xs">
                  <Zap className="h-3 w-3 fill-yellow-300 text-yellow-300 sm:h-3.5 sm:w-3.5" />
                  {activePromotion.badgeText || "Limited Time"}
                </div>
              </div>

              {/* Save badge */}
              {savePercent > 0 && (
                <div className="absolute -right-1 -top-1 z-10">
                  <div className="rounded-bl-lg rounded-tr-lg bg-emerald-500 px-2 py-1 text-[10px] font-extrabold text-white shadow-md sm:rounded-bl-xl sm:rounded-tr-xl sm:px-3 sm:py-1.5 sm:text-xs">
                    SAVE {savePercent}%
                  </div>
                </div>
              )}

              {/* Price display */}
              <div className="mt-1 flex items-baseline justify-center gap-1.5 sm:mt-2 sm:gap-2">
                <span className="text-base font-semibold text-zinc-400 line-through decoration-red-400 decoration-2 sm:text-xl">
                  {formatWholeDollars(activePromotion.originalPriceCents)}
                </span>
                <span className="text-3xl font-black text-zinc-900 sm:text-5xl">
                  {formatWholeDollars(effectivePromoPriceCents)}
                </span>
                <span className="text-xs font-medium text-zinc-500 sm:text-sm">/each</span>
              </div>

              <p className="mt-1 text-xs font-medium text-zinc-600 sm:mt-1.5 sm:text-sm">{checkoutPage.productName}</p>

              {/* Urgency nudge */}
              <div className="mt-2 inline-flex items-center gap-1 rounded-full bg-red-100 px-2.5 py-0.5 text-[10px] font-bold text-red-700 sm:mt-3 sm:gap-1.5 sm:px-3 sm:py-1 sm:text-xs">
                <span className="relative flex h-1.5 w-1.5 sm:h-2 sm:w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-500 opacity-75" />
                  <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-red-600 sm:h-2 sm:w-2" />
                </span>
                {activePromotion.urgencyText || "Offer ends soon \u2014 don\u2019t miss out!"}
              </div>
            </div>
          );
        })()}

        {/* Tier badges — hidden during promotion */}
        {!isPromoActive && hasTiers && checkoutPage.priceTiers.filter((t) => t.minQty > 1).length > 0 && (
          <div className="flex flex-wrap gap-3">
            {checkoutPage.priceTiers
              .filter((t) => t.minQty > 1)
              .map((tier) => {
                const savings = savingsPercent(tier.priceCents, baseTierPrice);
                const label = `${tier.minQty}+`;
                const isTierActive = quantity >= tier.minQty && (tier.maxQty == null || quantity <= tier.maxQty);
                return (
                  <button
                    key={tier.minQty}
                    type="button"
                    onClick={() => setQuantity(tier.minQty)}
                    className={`group relative flex-1 overflow-hidden rounded-xl border-2 px-3 py-2.5 text-center transition-all ${
                      isTierActive
                        ? "border-cyan-500 bg-gradient-to-b from-cyan-50 to-white shadow-lg shadow-cyan-500/10"
                        : "border-zinc-200 bg-white hover:border-cyan-400 hover:shadow-md"
                    }`}
                  >
                    {isTierActive && (
                      <div className="absolute inset-x-0 top-0 h-0.5 bg-gradient-to-r from-cyan-400 to-blue-500" />
                    )}
                    <div className={`text-sm font-semibold ${isTierActive ? "text-cyan-600" : "text-zinc-500"}`}>
                      {label} GuestBoxes
                    </div>
                    <div className={`text-2xl font-extrabold ${isTierActive ? "text-zinc-900" : "text-zinc-700"}`}>
                      {formatWholeDollars(tier.priceCents)}
                    </div>
                    {savings > 0 && (
                      <div className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-bold ${
                        isTierActive
                          ? "bg-cyan-100 text-cyan-700"
                          : "bg-zinc-100 text-zinc-500 group-hover:bg-cyan-50 group-hover:text-cyan-600"
                      }`}>
                        SAVE {savings}%
                      </div>
                    )}
                  </button>
                );
              })}
          </div>
        )}

        {/* Properties & TVs cards */}
        <div className="grid grid-cols-1 gap-3">
          {/* Properties card */}
          <div className="flex items-center gap-3 rounded-2xl border-2 bg-gradient-to-b from-cyan-50/40 to-white px-3 py-3 shadow-sm sm:px-5 sm:py-4" style={{ borderColor: `${accentColor}30` }}>
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full sm:h-12 sm:w-12" style={{ backgroundColor: `${accentColor}15` }}>
              <Home className="h-5 w-5 sm:h-6 sm:w-6" style={{ color: accentColor }} />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-extrabold tracking-tight text-zinc-900 sm:text-base">Properties</p>
              <p className="text-[11px] leading-tight text-zinc-400 sm:text-xs">How many do you manage?</p>
            </div>
            <div className="flex items-center overflow-hidden rounded-xl shadow-sm" style={{ border: `1px solid ${accentColor}25` }}>
              <button
                type="button"
                onClick={() => setListingQty((q) => Math.max(1, q - 1))}
                className="flex h-10 w-10 items-center justify-center transition-colors sm:h-11 sm:w-11"
                style={{ backgroundColor: `${accentColor}12`, color: `${accentColor}90` }}
                onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = `${accentColor}22`; }}
                onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = `${accentColor}12`; }}
              >
                <Minus className="h-4 w-4" />
              </button>
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                value={listingQty}
                onChange={(e) => {
                  const v = parseInt(e.target.value, 10);
                  if (!isNaN(v) && v >= 1) setListingQty(v);
                }}
                className="h-10 w-10 min-w-0 bg-white text-center text-base font-extrabold text-zinc-900 focus:outline-none sm:h-11 sm:w-12 sm:text-lg"
                style={{ borderLeft: `1px solid ${accentColor}25`, borderRight: `1px solid ${accentColor}25` }}
              />
              <button
                type="button"
                onClick={() => setListingQty((q) => q + 1)}
                className="flex h-10 w-10 items-center justify-center text-white transition-colors sm:h-11 sm:w-11"
                style={{ backgroundColor: accentColor }}
                onMouseEnter={(e) => { e.currentTarget.style.filter = "brightness(1.1)"; }}
                onMouseLeave={(e) => { e.currentTarget.style.filter = ""; }}
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* GuestBoxes card */}
          <div className="flex items-center gap-3 rounded-2xl border-2 bg-gradient-to-b from-cyan-50/40 to-white px-3 py-3 shadow-sm sm:px-5 sm:py-4" style={{ borderColor: `${accentColor}30` }}>
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full sm:h-12 sm:w-12" style={{ backgroundColor: `${accentColor}15` }}>
              <Tv className="h-5 w-5 sm:h-6 sm:w-6" style={{ color: accentColor }} />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-extrabold tracking-tight text-zinc-900 sm:text-base">GuestBoxes</p>
              <p className="text-[11px] leading-tight text-zinc-400 sm:text-xs">How many do you need?</p>
            </div>
            <div className="flex items-center overflow-hidden rounded-xl shadow-sm" style={{ border: `1px solid ${accentColor}25` }}>
              <button
                type="button"
                onClick={() => setQuantity((q) => Math.max(listingQty, q - 1))}
                className="flex h-10 w-10 items-center justify-center transition-colors sm:h-11 sm:w-11"
                style={{ backgroundColor: `${accentColor}12`, color: `${accentColor}90` }}
                onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = `${accentColor}22`; }}
                onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = `${accentColor}12`; }}
              >
                <Minus className="h-4 w-4" />
              </button>
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                value={quantity}
                onChange={(e) => {
                  const v = parseInt(e.target.value, 10);
                  if (!isNaN(v) && v >= listingQty) setQuantity(v);
                }}
                className="h-10 w-10 min-w-0 bg-white text-center text-base font-extrabold text-zinc-900 focus:outline-none sm:h-11 sm:w-12 sm:text-lg"
                style={{ borderLeft: `1px solid ${accentColor}25`, borderRight: `1px solid ${accentColor}25` }}
              />
              <button
                type="button"
                onClick={() => setQuantity((q) => q + 1)}
                className="flex h-10 w-10 items-center justify-center text-white transition-colors sm:h-11 sm:w-11"
                style={{ backgroundColor: accentColor }}
                onMouseEnter={(e) => { e.currentTarget.style.filter = "brightness(1.1)"; }}
                onMouseLeave={(e) => { e.currentTarget.style.filter = ""; }}
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>

        {/* How it works info */}
        <div className="flex gap-2 rounded-lg bg-blue-50/80 px-2.5 py-2 sm:gap-3 sm:rounded-xl sm:px-4 sm:py-3.5">
          <div className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-blue-500 text-[9px] font-bold text-white sm:h-7 sm:w-7 sm:text-sm">i</div>
          <div className="min-w-0 text-[10px] leading-snug text-zinc-600 sm:text-sm sm:leading-relaxed">
            <p className="font-bold text-zinc-800">How it works:</p>
            <ul className="mt-0.5 list-disc space-y-0 pl-3 sm:space-y-0.5 sm:pl-4">
              <li>1 <span className="font-bold text-zinc-800">Property</span> = one rental home, unit, or listing.</li>
              <li>Multiple properties? Add more devices now or later.</li>
              <li>Extra devices are {formatWholeDollars(promoUnitPrice)} each.</li>
            </ul>
          </div>
        </div>

        {/* Order total bar */}
        <div className="flex items-center justify-between rounded-full px-6 py-3" style={{ backgroundColor: primaryColor }}>
          <span className="text-sm font-semibold text-white/90">Order Total:</span>
          <span className="text-2xl font-bold text-white">{formatWholeDollars(orderTotal)}</span>
        </div>
        <p className="-mt-4 text-center text-sm text-zinc-500">
          {formatWholeDollars(promoUnitPrice)} per device
          {isPromoActive && promoUnitPrice < activePromotion.originalPriceCents && <span className="ml-1 text-zinc-400 line-through">{formatWholeDollars(activePromotion.originalPriceCents)}</span>}
          {hasTieredPlans
            ? " | First Month FREE"
            : selectedPlan ? (selectedPlan.interval === "monthly" ? " | First Month FREE" : ` | ${formatWholeDollars(selectedPlan.priceCents)}/${recurringLabel} per property`) : ""}
        </p>
        <div className="-mt-1 flex items-center justify-evenly rounded-full bg-gradient-to-r from-emerald-50 to-teal-50 px-2 py-2 text-emerald-700 shadow-sm ring-1 ring-emerald-200/60">
          <span className="flex flex-col items-center gap-0.5">
            <Truck className="h-4 w-4" />
            <span className="text-[10px] font-extrabold leading-tight tracking-wide">FREE SHIPPING</span>
          </span>
          <span className="h-8 w-px bg-emerald-200" />
          <span className="flex flex-col items-center gap-0.5">
            <Check className="h-4 w-4" />
            <span className="text-[10px] font-extrabold leading-tight tracking-wide">NO TAX</span>
          </span>
          <span className="h-8 w-px bg-emerald-200" />
          <span className="flex flex-col items-center gap-0.5">
            <ShieldCheck className="h-4 w-4" />
            <span className="text-[10px] font-extrabold leading-tight tracking-wide">NO EXTRA FEES</span>
          </span>
        </div>

        {/* 30-Day Money-Back Guarantee — 3D gold pill with shimmer */}
        <div className="flex justify-center">
          <div
            className="relative inline-flex items-center gap-2 overflow-hidden rounded-full px-5 py-2 sm:gap-2.5 sm:px-7 sm:py-2.5"
            style={{
              background: "linear-gradient(180deg, #e8c547 0%, #d4a832 40%, #b8922a 70%, #9a7a22 100%)",
              border: "2px solid #8b6914",
              boxShadow: "inset 0 2px 3px rgba(255,255,220,0.5), inset 0 -3px 5px rgba(0,0,0,0.2), 0 4px 10px rgba(0,0,0,0.3)",
            }}
          >
            <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(110deg,transparent_25%,rgba(255,255,255,0.4)_50%,transparent_75%)] bg-[length:250%_100%] animate-[shimmer_3s_ease-in-out_infinite]" />
            <span
              className="relative flex h-5 w-5 shrink-0 items-center justify-center rounded-full"
              style={{
                background: "linear-gradient(180deg, #5a4a1a 0%, #3d3210 100%)",
                border: "2px solid #2a2208",
                boxShadow: "inset 0 1px 2px rgba(255,255,200,0.2)",
              }}
            >
              <Check className="h-3 w-3 text-amber-300" />
            </span>
            <span
              className="relative text-xs font-black tracking-[0.15em] uppercase sm:text-sm"
              style={{ color: "#2a1f00", textShadow: "0 1px 0 rgba(255,255,200,0.4)" }}
            >
              30-Day Money-Back Guarantee
            </span>
          </div>
        </div>

        {/* Next button */}
        <button
          type="button"
          onClick={() => setWizardStep(2)}
          className="flex w-full items-center justify-center gap-2 rounded-full py-3.5 text-lg font-bold text-white transition hover:brightness-110"
          style={{ backgroundColor: accentColor }}
        >
          Next <span aria-hidden>→</span>
        </button>
      </div>
    );
  }

  // =====================================================================
  // STEP 2: DETAILS — sub-steps: personal → address → billing cycle
  // =====================================================================
  function renderDetailsStep() {
    return (
      <div className="space-y-4">
        <h2 className={`${montserrat.className} text-xl font-bold text-zinc-900 sm:text-2xl`}>SUBMIT YOUR ORDER</h2>

        {detailsSubStep === "personal" && renderPersonalSubStep()}
        {detailsSubStep === "address" && renderAddressSubStep()}
        {detailsSubStep === "billing-cycle" && renderBillingCycleSubStep()}
      </div>
    );
  }

  function renderPersonalSubStep() {
    return (
      <>
        {initState.status === "error" && initState.message && (
          <div className="mb-4 rounded-lg border border-red-300 bg-red-50 p-4 text-red-800">{initState.message}</div>
        )}
        <form key={initGen} action={initFormAction} className="space-y-4">
          <input type="hidden" name="landingUrl" value={landingUrl} />
          <input type="hidden" name="quantity" value={quantity} />
          <div className="grid grid-cols-2 gap-3">
            <Field
              name="firstName"
              label="First Name"
              value={profileForm.firstName}
              onChange={(v) => setProfileForm((p) => ({ ...p, firstName: v }))}
              errors={initState.fieldErrors?.firstName}
              placeholder="John"
            />
            <Field
              name="lastName"
              label="Last Name"
              value={profileForm.lastName}
              onChange={(v) => setProfileForm((p) => ({ ...p, lastName: v }))}
              errors={initState.fieldErrors?.lastName}
              placeholder="Smith"
            />
          </div>
          <Field
            name="email"
            label="Email Address"
            type="email"
            value={profileForm.email}
            onChange={(v) => setProfileForm((p) => ({ ...p, email: v }))}
            errors={initState.fieldErrors?.email}
            placeholder="you@example.com"
          />
          <PhoneNumberField
            country={profileForm.phoneCountry}
            onCountryChange={(v) => setProfileForm((p) => ({ ...p, phoneCountry: v }))}
            number={profileForm.phoneNumber}
            onNumberChange={(v) => setProfileForm((p) => ({ ...p, phoneNumber: v }))}
            errors={initState.fieldErrors?.phone}
          />

          <div className="flex gap-3 pt-2">
            <button
              type="button"
              onClick={() => setWizardStep(1)}
              className="flex-1 rounded-full bg-zinc-200 py-3 font-bold text-zinc-700 transition-colors hover:bg-zinc-300"
            >
              Previous
            </button>
            {orderId ? (
              <button
                type="button"
                onClick={() => setDetailsSubStep("address")}
                className="flex-1 rounded-full py-3 font-bold text-white transition hover:brightness-110"
                style={{ backgroundColor: accentColor }}
              >
                Next
              </button>
            ) : (
              <button
                type="submit"
                disabled={initPending}
                className="flex-1 rounded-full py-3 font-bold text-white transition hover:brightness-110 disabled:opacity-60"
                style={{ backgroundColor: accentColor }}
              >
                Next
              </button>
            )}
          </div>
        </form>
      </>
    );
  }

  function handleUseSuggestedAddress() {
    const suggested = billingState.suggestedAddress;
    if (!suggested) return;
    setShippingForm((prev) => ({
      ...prev,
      addressLine1: suggested.street1,
      city: suggested.city,
      state: suggested.state,
      zip: suggested.zip,
      country: suggested.country,
    }));
    setConfirmedAddress(true);
    // Bump form key to re-render with new values, then auto-submit
    setBillingGen((g) => g + 1);
  }

  function renderAddressSubStep() {
    return (
      <>
        {billingState.status === "error" && billingState.message && (
          <div className="mb-4 rounded-lg border border-red-300 bg-red-50 p-4 text-red-800">{billingState.message}</div>
        )}

        {/* Address suggestion from Shippo */}
        {billingState.status === "address_suggestion" && billingState.suggestedAddress && !dismissedSuggestion && (
          <div className="mb-4 rounded-lg border border-blue-300 bg-blue-50 p-4">
            <p className="mb-2 flex items-center gap-1.5 text-sm font-bold text-blue-800">
              <MapPin className="h-4 w-4" /> Did you mean this address?
            </p>
            <div className="mb-3 rounded-md bg-white p-3 text-sm text-blue-900">
              <p>{billingState.suggestedAddress.street1}</p>
              <p>{billingState.suggestedAddress.city}, {billingState.suggestedAddress.state} {billingState.suggestedAddress.zip}</p>
              <p>{billingState.suggestedAddress.country}</p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleUseSuggestedAddress}
                className="flex-1 rounded-full py-2.5 text-sm font-bold text-white transition hover:brightness-110"
                style={{ backgroundColor: accentColor }}
              >
                Use Suggested Address
              </button>
              <button
                type="button"
                onClick={() => { setConfirmedAddress(true); setDismissedSuggestion(true); setBillingGen((g) => g + 1); }}
                className="flex-1 rounded-full bg-zinc-200 py-2.5 text-sm font-bold text-zinc-700 transition-colors hover:bg-zinc-300"
              >
                Keep My Address
              </button>
            </div>
          </div>
        )}



        <form ref={billingFormRef} key={billingGen} action={billingFormAction} className="space-y-4">
          <input type="hidden" name="billingSameAsShipping" value={billingSameAsShipping ? "on" : ""} />
          <input type="hidden" name="confirmedAddress" value={confirmedAddress || billingState.status === "address_suggestion" ? "true" : ""} />
          {!billingSameAsShipping && (
            <>
              <input type="hidden" name="billingAddressLine1" value={billingForm.addressLine1} />
              <input type="hidden" name="billingCountry" value={billingForm.country} />
              <input type="hidden" name="billingCity" value={billingForm.city} />
              <input type="hidden" name="billingState" value={billingForm.state} />
              <input type="hidden" name="billingZip" value={billingForm.zip} />
            </>
          )}

          {/* Shipping address — primary, where the device ships */}
          <div className="-mt-2 mb-1">
            <span className="inline-block rounded-full bg-emerald-50 px-3 py-1.5 text-xs sm:text-sm sm:px-4 font-extrabold text-emerald-600">
              <Truck className="mr-1.5 inline h-4 w-4 align-text-bottom" />
              This is where your GuestBox device(s) will be shipped.
            </span>
          </div>

          <Field
            name="addressLine1"
            label="Street Address"
            value={shippingForm.addressLine1}
            onChange={(v) => setShippingForm((s) => ({ ...s, addressLine1: v }))}
            errors={billingState.fieldErrors?.addressLine1}
            placeholder="123 Main St"
          />
          <CountryField
            name="country"
            label="Country"
            value={shippingForm.country}
            onChange={(v) => setShippingForm((s) => ({ ...s, country: v }))}
            errors={billingState.fieldErrors?.country}
          />
          <Field
            name="city"
            label="City"
            value={shippingForm.city}
            onChange={(v) => setShippingForm((s) => ({ ...s, city: v }))}
            errors={billingState.fieldErrors?.city}
            placeholder="New York"
          />
          <div className="grid grid-cols-2 gap-3">
            <Field
              name="state"
              label="State / Province"
              value={shippingForm.state}
              onChange={(v) => setShippingForm((s) => ({ ...s, state: v }))}
              errors={billingState.fieldErrors?.state}
              placeholder="New York"
            />
            <Field
              name="zip"
              label="Zip Code"
              value={shippingForm.zip}
              onChange={(v) => setShippingForm((s) => ({ ...s, zip: v }))}
              errors={billingState.fieldErrors?.zip}
              placeholder="10001"
            />
          </div>

          {/* Tax ID for Mexico */}
          {shippingForm.country === "MX" && (
            <Field
              name="taxId"
              label="Tax ID (RFC/CURP)"
              value={shippingForm.taxId ?? ""}
              onChange={(v) => setShippingForm((s) => ({ ...s, taxId: v }))}
              errors={billingState.fieldErrors?.taxId}
              placeholder="XAXX010101000"
            />
          )}

          {/* Billing same as shipping */}
          <label className="flex items-center gap-2 text-sm font-bold text-zinc-800">
            <input
              type="checkbox"
              checked={billingSameAsShipping}
              onChange={(e) => setBillingSameAsShipping(e.target.checked)}
              className="h-4 w-4 rounded border-zinc-300"
            />
            Billing address same as shipping
          </label>

          {/* Separate billing address */}
          {!billingSameAsShipping && (
            <div className="space-y-4 rounded-lg border border-zinc-200 bg-zinc-50 p-4">
              <p className="text-sm font-semibold text-zinc-700">Billing Address</p>
              <Field
                name="billingAddressLine1_display"
                label="Street Address"
                value={billingForm.addressLine1}
                onChange={(v) => setBillingForm((b) => ({ ...b, addressLine1: v }))}
                placeholder="456 Oak Ave"
              />
              <CountryField
                name="billingCountry_display"
                label="Country"
                value={billingForm.country}
                onChange={(v) => setBillingForm((b) => ({ ...b, country: v }))}
              />
              <Field
                name="billingCity_display"
                label="City"
                value={billingForm.city}
                onChange={(v) => setBillingForm((b) => ({ ...b, city: v }))}
                placeholder="Los Angeles"
              />
              <div className="grid grid-cols-2 gap-3">
                <Field
                  name="billingState_display"
                  label="State / Province"
                  value={billingForm.state}
                  onChange={(v) => setBillingForm((b) => ({ ...b, state: v }))}
                  placeholder="California"
                />
                <Field
                  name="billingZip_display"
                  label="Zip Code"
                  value={billingForm.zip}
                  onChange={(v) => setBillingForm((b) => ({ ...b, zip: v }))}
                  placeholder="90001"
                />
              </div>
            </div>
          )}

          <div className="flex gap-3 pt-2">
            <button
              type="button"
              onClick={() => setDetailsSubStep("personal")}
              className="flex-1 rounded-full bg-zinc-200 py-3 font-bold text-zinc-700 transition-colors hover:bg-zinc-300"
            >
              Previous
            </button>
            <button
              type="submit"
              disabled={billingPending}
              className="flex-1 rounded-full py-3 font-bold text-white transition hover:brightness-110 disabled:opacity-60"
              style={{ backgroundColor: accentColor }}
            >
              Next
            </button>
          </div>
        </form>
      </>
    );
  }

  // Derive the two shipping options to show: cheapest (first by price) and fastest (fewest days)
  const shippingOptions = useMemo(() => {
    if (shippingRates.length === 0) return [];
    const cheapest = shippingRates[0]; // already sorted by amountCents asc
    const fastest = shippingRates.reduce((best, r) =>
      r.estimatedDays != null && (best.estimatedDays == null || r.estimatedDays < best.estimatedDays) ? r : best,
      shippingRates[0],
    );
    // Dedupe if same rate
    if (cheapest.objectId === fastest.objectId) return [cheapest];
    // Cheapest first
    return [cheapest, fastest];
  }, [shippingRates]);

  // Auto-select cheapest when rates arrive
  if (shippingOptions.length > 0 && !selectedShipping) {
    setSelectedShipping(shippingOptions[0]);
  }

  // Persist selection to DB whenever it changes (fire-and-forget)
  const [lastSavedShippingId, setLastSavedShippingId] = useState<string | null>(null);
  if (selectedShipping && orderId && selectedShipping.objectId !== lastSavedShippingId) {
    setLastSavedShippingId(selectedShipping.objectId);
    const persistCents = billingState.isInternational ? selectedShipping.amountCents : 0;
    selectShippingRate(orderId, {
      objectId: selectedShipping.objectId,
      carrier: selectedShipping.carrier,
      service: selectedShipping.service,
      amountCents: persistCents,
      quotedCents: selectedShipping.amountCents,
      estimatedDays: selectedShipping.estimatedDays,
    });
  }

  function renderBillingCycleSubStep() {
    if (!hasPlans) {
      return null;
    }

    // --- Tiered plans flow ---
    if (hasTieredPlans) {
      return (
        <div className="space-y-5">
          <div>
            <p className="text-lg font-bold text-zinc-900">Choose Your Plan</p>
          </div>

          {/* Tier selector — single row */}
          <div className="overflow-hidden rounded-xl sm:rounded-2xl border-2 border-zinc-200 shadow-sm">
            <div className="flex">
              {checkoutPage.planTiers.map((tier, idx) => {
                const isSelected = selectedTierId === tier.id;
                const monthlyPrice = getTierMonthlyPrice(tier, quantity);
                return (
                  <button
                    key={tier.id}
                    type="button"
                    onClick={() => setSelectedTierId(tier.id)}
                    className={`relative flex flex-1 cursor-pointer flex-col items-center gap-0.5 sm:gap-1 pb-2.5 pt-3 sm:pb-4 sm:pt-5 transition-all duration-200 ${
                      idx > 0 ? "border-l border-zinc-200" : ""
                    } ${isSelected ? "bg-white" : "bg-white hover:bg-zinc-50"}`}
                  >
                    {/* Active top accent bar */}
                    <div
                      className={`absolute inset-x-0 top-0 transition-all duration-200 ${isSelected ? "h-1 opacity-100" : "h-0 opacity-0"}`}
                      style={{ backgroundColor: accentColor }}
                    />
                    <span className={`mb-0.5 flex h-4 w-4 sm:h-5 sm:w-5 items-center justify-center rounded-full border-2 transition-all ${
                      isSelected ? "border-blue-500 bg-blue-500" : "border-zinc-300"
                    }`}>
                      {isSelected && <Check className="h-2.5 w-2.5 sm:h-3 sm:w-3 text-white" />}
                    </span>
                    <span className={`text-[10px] sm:text-xs font-extrabold uppercase tracking-wider sm:tracking-widest transition-colors ${
                      isSelected ? "text-zinc-900" : "text-zinc-500"
                    }`}>{tier.name}</span>
                    {tier.name.toUpperCase() === "GOLD" && <span className="text-[9px] sm:text-[11px] font-medium text-zinc-400">Welcome &amp; guide</span>}
                    {tier.name.toUpperCase() === "PLATINUM" && <span className="text-[9px] sm:text-[11px] font-medium text-zinc-400">Earn with upsells</span>}
                    {tier.name.toUpperCase() === "DIAMOND" && <span className="text-[9px] sm:text-[11px] font-medium text-zinc-400">Maximize revenue</span>}
                    <div className="flex items-baseline">
                      <span className={`text-lg sm:text-2xl font-black transition-colors ${
                        isSelected ? "text-zinc-900" : "text-zinc-700"
                      }`}>{formatWholeDollars(monthlyPrice)}</span>
                      <span className="text-[10px] sm:text-xs font-medium text-zinc-400">/mo</span>
                    </div>
                    <span className="text-[9px] sm:text-[10px] font-medium text-zinc-400">(per property/unit)</span>
                    <input type="radio" name="planTier" checked={isSelected} onChange={() => setSelectedTierId(tier.id)} className="sr-only" />
                  </button>
                );
              })}
            </div>
          </div>

          {/* Monthly / Annual toggle */}
          {selectedTier && (() => {
            const moTotal = tierMonthlyPriceCents * listingQty;
            const yrPerListing = tierAnnualPerListing;
            const yrFullPerListing = tierMonthlyPriceCents * 12;
            const savePct = selectedTier.annualDiscountPercent;
            return (
              <div className="space-y-3">
                <p className="text-sm font-bold text-zinc-700">Billing Cycle</p>

                {/* Monthly option */}
                <label
                  className={`relative block cursor-pointer rounded-2xl border-2 p-3 sm:p-5 transition-all ${
                    selectedTierInterval === "monthly"
                      ? "border-blue-500 bg-blue-50/40 shadow-lg shadow-blue-500/10 ring-1 ring-blue-500/20"
                      : "border-zinc-200 bg-white hover:border-zinc-300 hover:shadow-sm"
                  }`}
                  onClick={() => setSelectedTierInterval("monthly")}
                >
                  <div className="flex items-center gap-3">
                    <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${
                      selectedTierInterval === "monthly" ? "border-blue-500 bg-blue-500" : "border-zinc-300"
                    }`}>
                      {selectedTierInterval === "monthly" && <Check className="h-3 w-3 text-white" />}
                    </span>
                    <div className="flex-1">
                      <div className="flex items-center justify-between">
                        <span className="text-base font-bold text-zinc-900">Monthly</span>
                        <div className="text-right">
                          <span className="text-2xl font-extrabold text-zinc-900">{formatWholeDollars(moTotal)}</span>
                          <span className="text-sm text-zinc-400">/mo</span>
                        </div>
                      </div>
                    </div>
                  </div>
                  {listingQty > 1 && (
                    <div className="mt-2 rounded-lg bg-zinc-100 px-3 py-1.5 text-xs text-zinc-500">
                      {formatWholeDollars(tierMonthlyPriceCents)}/mo × {listingQty} properties = {formatWholeDollars(moTotal)}/mo
                    </div>
                  )}
                  <div className="mt-1.5 space-y-0.5">
                    {(selectedTier?.name?.toUpperCase() === "GOLD" ? [
                      "Branded TV welcome screen for every guest",
                      "Digital guidebook with local spots",
                      "Automatic check-in & check-out synced to your booking platform",
                    ] : selectedTier?.name?.toUpperCase() === "PLATINUM" ? [
                      "Everything in Gold, plus paid upsells from the TV",
                      "Local partner ads & smart-lock TV activation",
                      "Team logins for your staff",
                    ] : selectedTier?.name?.toUpperCase() === "DIAMOND" ? [
                      "Everything in Platinum, plus video guides",
                      "Commissions on tours & activities, sellable ad packages",
                      "Wi-Fi guest capture & full analytics",
                    ] : [
                      `Access all ${selectedTier?.name ?? "standard"} features`,
                    ]).map((feat, i) => (
                      <div key={i} className="flex items-start gap-1.5 text-xs sm:text-sm sm:gap-2 text-zinc-600">
                        <Check className="h-3.5 w-3.5 shrink-0 text-emerald-500 mt-0.5" /> {feat}
                      </div>
                    ))}
                  </div>
                </label>

                {/* Annual option (only if discount > 0) */}
                {savePct > 0 && (
                  <div className="relative">
                    <label
                      className={`relative block cursor-pointer rounded-2xl border-2 p-3 sm:p-5 transition-all ${
                        selectedTierInterval === "annually"
                          ? "border-blue-500 bg-blue-50/40 shadow-lg shadow-blue-500/10 ring-1 ring-blue-500/20"
                          : "border-zinc-200 bg-white hover:border-zinc-300 hover:shadow-sm"
                      }`}
                      onClick={() => setSelectedTierInterval("annually")}
                    >
                      <div className="mb-3 flex flex-col gap-1.5 rounded-xl border border-dashed border-emerald-300 bg-emerald-50/50 px-2 py-1.5 sm:flex-row sm:items-center sm:gap-2 sm:px-2.5">
                        <div className="flex items-center gap-1.5">
                          <Clock className="h-5 w-5 shrink-0 text-emerald-600" />
                          <span className="text-sm font-bold text-zinc-900">Limited Time Offer</span>
                        </div>
                        <span
                          className="inline-block whitespace-nowrap rounded-xl px-2.5 py-1.5 text-xs leading-snug font-extrabold tracking-wide text-white uppercase shadow-lg sm:rounded-full sm:text-[11px] sm:px-3.5 sm:py-1"
                          style={{ backgroundColor: accentColor }}
                        >
                          OPTIONAL — <span className="text-yellow-300">SAVE {savePct}%</span> ANNUALLY!
                        </span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${
                          selectedTierInterval === "annually" ? "border-blue-500 bg-blue-500" : "border-zinc-300"
                        }`}>
                          {selectedTierInterval === "annually" && <Check className="h-3 w-3 text-white" />}
                        </span>
                        <div className="flex-1">
                          <div className="flex items-center justify-between">
                            <span className="text-base font-bold text-zinc-900">Annual</span>
                            <div className="translate-y-2.5 text-right">
                              <span className="text-2xl font-extrabold text-zinc-900">{formatWholeDollars(yrPerListing * listingQty)}</span>
                              <span className="text-sm text-zinc-400">/year</span>
                              <div className="text-xs text-zinc-400 line-through">{formatWholeDollars(yrFullPerListing * listingQty)}/year</div>
                            </div>
                          </div>
                        </div>
                      </div>
                      <div className="mt-2 rounded-lg bg-zinc-100 px-3 py-1.5 text-xs text-zinc-500">
                        {listingQty > 1
                          ? <>{formatWholeDollars(yrPerListing)}/yr × {listingQty} properties = {formatWholeDollars(yrPerListing * listingQty)}/yr</>
                          : <>{formatWholeDollars(tierMonthlyPriceCents)}/mo × 12 − {savePct}% = {formatWholeDollars(yrPerListing)}/yr per property</>}
                      </div>
                      <div className="-mt-0.5 space-y-0.5">
                        {(selectedTier?.name?.toUpperCase() === "GOLD" ? [
                          "Branded TV welcome screen for every guest",
                          "Digital guidebook with local spots",
                          "Automatic check-in & check-out synced to your booking platform",
                        ] : selectedTier?.name?.toUpperCase() === "PLATINUM" ? [
                          "Everything in Gold, plus paid upsells from the TV",
                          "Local partner ads & smart-lock TV activation",
                          "Team logins for your staff",
                        ] : selectedTier?.name?.toUpperCase() === "DIAMOND" ? [
                          "Everything in Platinum, plus video guides",
                          "Commissions on tours & activities, sellable ad packages",
                          "Wi-Fi guest capture & full analytics",
                        ] : [
                          `Access all ${selectedTier?.name ?? "standard"} features`,
                        ]).map((feat, i) => (
                          <div key={i} className="flex items-start gap-1.5 text-xs sm:text-sm sm:gap-2 text-zinc-600">
                            <Check className="h-3.5 w-3.5 shrink-0 text-emerald-500 mt-0.5" /> {feat}
                          </div>
                        ))}
                        <div className="flex items-start gap-1.5 text-xs sm:text-sm sm:gap-2 text-zinc-600">
                          <Check className="h-3.5 w-3.5 shrink-0 text-emerald-500 mt-0.5" /> Save {formatWholeDollars((yrFullPerListing - yrPerListing) * listingQty)}/year
                          <span className="ml-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-extrabold text-emerald-600">
                            {formatWholeDollars((yrFullPerListing - yrPerListing) * listingQty)} OFF
                          </span>
                        </div>
                      </div>
                    </label>
                  </div>
                )}
              </div>
            );
          })()}


          <div className="text-center">
            <span className="inline-block rounded-full bg-emerald-50 px-3 py-1.5 text-xs sm:text-sm sm:px-4 font-extrabold text-emerald-600">
              {selectedTierInterval === "annually"
                ? "✓ Annual plans are billed upfront to secure the discounted rates."
                : "✓ Your first month is FREE!"}
            </span>
          </div>

          {/* Skip plan selection */}
          <div className="rounded-2xl border border-white/20 bg-blue-900/80 backdrop-blur-md shadow-lg px-5 py-4 text-center space-y-3">
            <p className="text-sm sm:text-base font-semibold text-white/90">
              Not sure which plan is right for you? Skip this for now — you can always choose or change your plan later.
            </p>
            <button
              type="button"
              onClick={async () => {
                if (orderId) await saveBillingPlan(orderId, null, listingQty, selectedTierId, selectedTierInterval);
                setWizardStep(3);
              }}
              className="rounded-full bg-white/20 border border-white/30 px-6 py-2 text-sm font-bold text-white transition hover:bg-white/30"
            >
              Skip & Continue
            </button>
          </div>

          <div className="flex gap-3 pt-2">
            <button type="button" onClick={() => setDetailsSubStep("address")} className="flex-1 rounded-full bg-zinc-200 py-3 font-bold text-zinc-700 transition-colors hover:bg-zinc-300">
              Previous
            </button>
            <button
              type="button"
              onClick={async () => {
                if (orderId) await saveBillingPlan(orderId, null, listingQty, selectedTierId, selectedTierInterval);
                setWizardStep(3);
              }}
              className="flex-1 rounded-full py-3 font-bold text-white transition hover:brightness-110"
              style={{ backgroundColor: accentColor }}
            >
              Next
            </button>
          </div>
        </div>
      );
    }

    // --- Standard billing plans flow ---
    // Annual plan for showing strikethrough savings
    const annualPlan = checkoutPage.billingPlans.find((p) => p.interval === "annually");
    const monthlyPlan = checkoutPage.billingPlans.find((p) => p.interval === "monthly");
    const annualSavings = monthlyPlan && annualPlan
      ? (monthlyPlan.priceCents * 12) - annualPlan.priceCents
      : 0;
    const monthlyAsAnnual = monthlyPlan ? monthlyPlan.priceCents * 12 : 0;

    return (
      <div className="space-y-5">
        <div>
          <p className="text-lg font-bold text-zinc-900">Choose Your Subscription Option</p>
        </div>

        {/* Monthly plan card */}
        {monthlyPlan && (() => {
          const isSelected = selectedPlanId === monthlyPlan.id;
          return (
            <label
              className={`relative block cursor-pointer rounded-2xl border-2 p-3 sm:p-5 transition-all ${
                isSelected
                  ? "border-blue-500 bg-blue-50/40 shadow-lg shadow-blue-500/10 ring-1 ring-blue-500/20"
                  : "border-zinc-200 bg-white hover:border-zinc-300 hover:shadow-sm"
              }`}
              onClick={() => setSelectedPlanId(monthlyPlan.id)}
            >
              <div className="flex items-center gap-2 sm:gap-3">
                <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition-all ${
                  isSelected ? "border-blue-500 bg-blue-500" : "border-zinc-300"
                }`}>
                  {isSelected && <Check className="h-3 w-3 text-white" />}
                </span>
                <input type="radio" name="billingPlan" checked={isSelected} onChange={() => setSelectedPlanId(monthlyPlan.id)} className="sr-only" />
                <div className="flex-1">
                  <div className="flex items-center justify-between">
                    <span className="text-base font-bold text-zinc-900">{monthlyPlan.label}</span>
                    <div className="text-right">
                      <span className="text-2xl font-extrabold text-zinc-900">{formatWholeDollars(monthlyPlan.priceCents * listingQty)}</span>
                      <span className="text-sm text-zinc-400">/month</span>
                    </div>
                  </div>
                </div>
              </div>
              {listingQty > 1 && (
                <div className="mt-2 rounded-lg bg-zinc-100 px-3 py-1.5 text-xs text-zinc-500">
                  {formatWholeDollars(monthlyPlan.priceCents)}/mo × {listingQty} properties = {formatWholeDollars(monthlyPlan.priceCents * listingQty)}/mo
                </div>
              )}
              <div className="space-y-1">
                <div className="flex items-center gap-1.5 text-xs sm:text-sm sm:gap-2 text-zinc-600">
                  <Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" /> Access all standard features
                </div>
                <div className="flex items-center gap-1.5 text-xs sm:text-sm sm:gap-2 text-zinc-600">
                  <Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" /> Supports multiple TVs per property
                </div>
              </div>
            </label>
          );
        })()}

        {/* Annual plan card */}
        {annualPlan && (() => {
          const isSelected = selectedPlanId === annualPlan.id;
          const savePct = annualSavings > 0 ? Math.round((annualSavings / monthlyAsAnnual) * 100) : 0;
          return (
            <div className="relative">
              <label
                className={`relative block cursor-pointer rounded-2xl border-2 p-3 sm:p-5 transition-all ${
                  isSelected
                    ? "border-blue-500 bg-blue-50/40 shadow-lg shadow-blue-500/10 ring-1 ring-blue-500/20"
                    : "border-zinc-200 bg-white hover:border-zinc-300 hover:shadow-sm"
                }`}
                onClick={() => setSelectedPlanId(annualPlan.id)}
              >
                {annualSavings > 0 && (
                  <div className="mb-3 flex flex-col gap-1.5 rounded-xl border border-dashed border-emerald-300 bg-emerald-50/50 px-2 py-1.5 sm:flex-row sm:items-center sm:gap-2 sm:px-2.5">
                    <div className="flex items-center gap-1.5">
                      <Clock className="h-5 w-5 shrink-0 text-emerald-600" />
                      <span className="text-sm font-bold text-zinc-900">Limited Time Offer</span>
                    </div>
                    <span
                      className="inline-block whitespace-nowrap rounded-xl px-2.5 py-1.5 text-xs leading-snug font-extrabold tracking-wide text-white uppercase shadow-lg sm:rounded-full sm:text-[11px] sm:px-3.5 sm:py-1"
                      style={{ backgroundColor: accentColor }}
                    >
                      OPTIONAL — <span className="text-yellow-300">SAVE {savePct}%</span> ANNUALLY!
                    </span>
                  </div>
                )}
                <div className="flex items-center gap-3">
                  <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition-all ${
                    isSelected ? "border-blue-500 bg-blue-500" : "border-zinc-300"
                  }`}>
                    {isSelected && <Check className="h-3 w-3 text-white" />}
                  </span>
                  <input type="radio" name="billingPlan" checked={isSelected} onChange={() => setSelectedPlanId(annualPlan.id)} className="sr-only" />
                  <div className="flex-1">
                    <div className="flex items-center justify-between">
                      <span className="text-base font-bold text-zinc-900">{annualPlan.label}</span>
                      <div className="translate-y-2.5 text-right">
                        <span className="text-2xl font-extrabold text-zinc-900">{formatWholeDollars(annualPlan.priceCents * listingQty)}</span>
                        <span className="text-sm text-zinc-400">/year</span>
                        {monthlyAsAnnual > 0 && (
                          <div className="text-xs text-zinc-400 line-through">{formatWholeDollars(monthlyAsAnnual * listingQty)}/year</div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
                {listingQty > 1 && (
                  <div className="mt-2 rounded-lg bg-zinc-100 px-3 py-1.5 text-xs text-zinc-500">
                    {formatWholeDollars(annualPlan.priceCents)}/yr × {listingQty} properties = {formatWholeDollars(annualPlan.priceCents * listingQty)}/yr
                  </div>
                )}
                <div className="-mt-1 space-y-0.5">
                  <div className="flex items-center gap-1.5 text-xs sm:text-sm sm:gap-2 text-zinc-600">
                    <Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" /> Priority support
                  </div>
                  <div className="flex items-center gap-1.5 text-xs sm:text-sm sm:gap-2 text-zinc-600">
                    <Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" /> Save {formatWholeDollars(annualSavings * listingQty)}/year
                    {annualSavings > 0 && (
                      <span className="ml-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-extrabold text-emerald-600">
                        {formatWholeDollars(annualSavings)} OFF
                      </span>
                    )}
                  </div>
                </div>
              </label>
            </div>
          );
        })()}

        {/* Remaining plans (if any beyond monthly/annual) */}
        {checkoutPage.billingPlans.filter((p) => p.interval !== "monthly" && p.interval !== "annually").map((plan) => {
          const isSelected = selectedPlanId === plan.id;
          return (
            <label
              key={plan.id}
              className={`relative block cursor-pointer rounded-2xl border-2 p-5 transition-all ${
                isSelected
                  ? "border-blue-500 bg-blue-50/40 shadow-lg shadow-blue-500/10 ring-1 ring-blue-500/20"
                  : "border-zinc-200 bg-white hover:border-zinc-300 hover:shadow-sm"
              }`}
              onClick={() => setSelectedPlanId(plan.id)}
            >
              <div className="flex items-center gap-3">
                <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition-all ${
                  isSelected ? "border-blue-500 bg-blue-500" : "border-zinc-300"
                }`}>
                  {isSelected && <Check className="h-3 w-3 text-white" />}
                </span>
                <input type="radio" name="billingPlan" checked={isSelected} onChange={() => setSelectedPlanId(plan.id)} className="sr-only" />
                <div className="flex-1">
                  <div className="flex items-center justify-between">
                    <span className="text-base font-bold text-zinc-900">{plan.label}</span>
                    <div className="text-right">
                      <span className="text-2xl font-extrabold text-zinc-900">{formatWholeDollars(plan.priceCents)}</span>
                    </div>
                  </div>
                </div>
              </div>
            </label>
          );
        })}


        <div className="text-center">
        <span className="inline-block rounded-full bg-emerald-50 px-3 py-1.5 text-xs sm:text-sm sm:px-4 font-extrabold text-emerald-600">
          {selectedPlan?.interval === "annually"
            ? "✓ Annual plans are billed upfront to secure the discounted rates."
            : "✓ Your first month is FREE!"}
        </span>
        </div>

        <div className="flex gap-3 pt-2">
          <button
            type="button"
            onClick={() => setDetailsSubStep("address")}
            className="flex-1 rounded-full bg-zinc-200 py-3 font-bold text-zinc-700 transition-colors hover:bg-zinc-300"
          >
            Previous
          </button>
          <button
            type="button"
            onClick={async () => {
              if (orderId) await saveBillingPlan(orderId, selectedPlanId, listingQty);
              setWizardStep(3);
            }}
            className="flex-1 rounded-full py-3 font-bold text-white transition hover:brightness-110"
            style={{ backgroundColor: accentColor }}
          >
            Next
          </button>
        </div>
      </div>
    );
  }

  // =====================================================================
  // STEP 3: PAYMENT
  // =====================================================================
  function renderPaymentStep() {
    return (
      <div>
        <form key={completeGen} action={completeFormAction} className="space-y-6">
          {selectedAddonIds.map((id) => (
            <input key={id} type="hidden" name="addonIds" value={id} />
          ))}
          {upgradeSelected && <input type="hidden" name="upgradeSelected" value="on" />}
          <input type="hidden" name="quantity" value={quantity} />
          <input type="hidden" name="listingQty" value={listingQty} />
          {hasTieredPlans && selectedTierId && <input type="hidden" name="planTierId" value={selectedTierId} />}
          {hasTieredPlans && <input type="hidden" name="tierInterval" value={selectedTierInterval} />}
          {!hasTieredPlans && selectedPlanId && <input type="hidden" name="billingPlanId" value={selectedPlanId} />}
          <input type="hidden" name="chatConversationId" value={getChatConversationId() ?? ""} />

          <section className="space-y-3">
            <Field
              name="cardNumber"
              label="Credit Card Number"
              value={paymentForm.cardNumber}
              onChange={(v) => setPaymentForm((f) => ({ ...f, cardNumber: formatCardNumberInput(v) }))}
              errors={completeState.fieldErrors?.cardNumber}
              maxLength={23}
              inputMode="numeric"
              placeholder="1234 5678 9012 3456"
              trailing={
                <span className="flex items-center gap-1.5">
                  <CardBrandIcon brand={cardBrand} />
                  {cardLooksValid && <Check className="h-4 w-4 shrink-0 text-emerald-600" />}
                </span>
              }
            />
            <div className="grid grid-cols-3 gap-3">
              <SelectField
                name="expMonth"
                label="Exp. Month"
                value={paymentForm.expMonth}
                onChange={(v) => setPaymentForm((f) => ({ ...f, expMonth: v }))}
                options={MONTH_OPTIONS.map((m) => ({ value: m, label: m }))}
                errors={completeState.fieldErrors?.expMonth}
                placeholder="MM"
              />
              <SelectField
                name="expYear"
                label="Exp. Year"
                value={paymentForm.expYear}
                onChange={(v) => setPaymentForm((f) => ({ ...f, expYear: v }))}
                options={YEAR_OPTIONS.map((y) => ({ value: y, label: y }))}
                errors={completeState.fieldErrors?.expYear}
                placeholder="YYYY"
              />
              <Field
                name="cvv"
                label="CVV"
                value={paymentForm.cvv}
                onChange={(v) => setPaymentForm((f) => ({ ...f, cvv: digitsOnly(v, 4) }))}
                errors={completeState.fieldErrors?.cvv}
                maxLength={4}
                inputMode="numeric"
                placeholder="123"
              />
            </div>
          </section>

          <div className="flex flex-col items-center gap-3 rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2.5 sm:flex-row sm:flex-wrap sm:justify-between">
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              <CardBrandPill label="Visa">VISA</CardBrandPill>
              <CardBrandPill label="Mastercard">
                <span className="flex -space-x-2">
                  <span className="h-3.5 w-3.5 rounded-full bg-red-500" />
                  <span className="h-3.5 w-3.5 rounded-full bg-amber-400 opacity-90" />
                </span>
              </CardBrandPill>
              <CardBrandPill label="American Express">AMEX</CardBrandPill>
              <CardBrandPill label="Discover">DISC∅VER</CardBrandPill>
            </div>
            <div className="flex items-center gap-1.5">
              <ShieldCheck className="h-5 w-5 shrink-0 text-emerald-600" />
              <div className="leading-tight">
                <div className="text-xs font-semibold text-zinc-700">Secure order</div>
                <div className="text-[10px] text-zinc-500">256-bit encryption</div>
              </div>
            </div>
          </div>

          {/* Shipping — international: rate picker; domestic: ETA-only info line */}
          {billingState.isInternational ? (
            <section className="space-y-2">
              <p className="text-sm font-semibold text-zinc-700 flex items-center gap-1.5"><Truck className="h-4 w-4" /> Shipping Method</p>
              {shippingLoading && (
                <div className="flex items-center gap-3 rounded-lg border border-zinc-200 bg-zinc-50 p-4">
                  <div className="h-4 w-4 animate-spin rounded-full border-2 border-zinc-300 border-t-zinc-600" />
                  <span className="text-sm text-zinc-600">Calculating shipping rates...</span>
                </div>
              )}
              {shippingError && (
                <div className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800">{shippingError}</div>
              )}
              {!shippingLoading && shippingOptions.length > 0 && shippingOptions.map((rate) => {
                const isSelected = selectedShipping?.objectId === rate.objectId;
                const isCheapest = rate.objectId === shippingRates[0]?.objectId;
                return (
                  <button
                    key={rate.objectId}
                    type="button"
                    onClick={() => setSelectedShipping(rate)}
                    className={`flex w-full items-center gap-3 rounded-lg border-2 p-3 text-left transition-all ${
                      isSelected
                        ? "border-indigo-500 bg-indigo-50/40"
                        : "border-zinc-200 hover:border-zinc-300 hover:bg-zinc-50"
                    }`}
                  >
                    <div className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 ${
                      isSelected ? "border-indigo-500 bg-indigo-500" : "border-zinc-300"
                    }`}>
                      {isSelected && <Check className="h-2.5 w-2.5 text-white" />}
                    </div>
                    {rate.carrierLogo && (
                      <img src={rate.carrierLogo} alt={rate.carrier} className="h-7 w-7 shrink-0 rounded object-contain" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1">
                        <span className="text-xs font-bold text-zinc-900 line-clamp-2">{rate.carrier} — {rate.service}</span>
                        <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-bold ${isCheapest ? "bg-emerald-100 text-emerald-700" : "bg-blue-100 text-blue-700"}`}>
                          {isCheapest ? "Cheapest" : "Fastest"}
                        </span>
                      </div>
                      {rate.estimatedDays != null && (
                        <div className="text-[11px] text-zinc-500">Est. {rate.estimatedDays} business day{rate.estimatedDays !== 1 ? "s" : ""}</div>
                      )}
                    </div>
                    <div className="shrink-0 text-xs font-bold text-zinc-900">${(rate.amountCents / 100).toFixed(2)}</div>
                  </button>
                );
              })}
              {!shippingLoading && !shippingError && shippingOptions.length === 0 && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800">
                  No shipping rates available. Please verify your address.
                </div>
              )}
            </section>
          ) : billingState.shippingEnabled ? (
            <section className="space-y-2">
              <p className="text-sm font-semibold text-zinc-700 flex items-center gap-1.5"><Truck className="h-4 w-4" /> Shipping</p>
              {shippingLoading && (
                <div className="flex items-center gap-3 rounded-lg border border-zinc-200 bg-zinc-50 p-4">
                  <div className="h-4 w-4 animate-spin rounded-full border-2 border-zinc-300 border-t-zinc-600" />
                  <span className="text-sm text-zinc-600">Calculating delivery estimate...</span>
                </div>
              )}
              {!shippingLoading && shippingRates.length > 0 && (() => {
                const cheapest = shippingRates[0];
                return (
                  <div className="flex items-center gap-3 rounded-lg border border-emerald-200 bg-emerald-50/60 p-3">
                    {cheapest.carrierLogo && (
                      <img src={cheapest.carrierLogo} alt={cheapest.carrier} className="h-7 w-7 shrink-0 rounded object-contain" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold text-emerald-800">FREE Shipping</div>
                      {cheapest.estimatedDays != null && (
                        <div className="text-xs text-zinc-600">Est. delivery: {cheapest.estimatedDays} business day{cheapest.estimatedDays !== 1 ? "s" : ""} ({cheapest.carrier} {cheapest.service})</div>
                      )}
                    </div>
                  </div>
                );
              })()}
            </section>
          ) : null}

          {/* Add-ons inline */}
          {checkoutPage.addons.length > 0 && (
            <section className="space-y-2">
              <p className="text-sm font-semibold text-zinc-700">Add-ons</p>
              {checkoutPage.addons.map((addon) => {
                const checked = selectedAddonIds.includes(addon.id);
                return (
                  <label
                    key={addon.id}
                    className={`flex cursor-pointer items-center gap-3 rounded-lg border p-3 transition-colors hover:bg-zinc-50 ${
                      checked ? "border-emerald-400 bg-emerald-50" : "border-zinc-200"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => toggleAddon(addon.id, e.target.checked)}
                    />
                    <span className="flex-1 text-sm font-medium text-zinc-800">{addon.name}</span>
                    <span className="text-sm font-bold text-zinc-700">{formatCents(addon.priceCents)}</span>
                  </label>
                );
              })}
            </section>
          )}

          {/* Upgrade */}
          {checkoutPage.upgrade && (
            <section className="space-y-2">
              <label
                className={`flex cursor-pointer items-center gap-3 rounded-lg border p-3 transition-colors hover:bg-zinc-50 ${
                  upgradeSelected ? "border-emerald-400 bg-emerald-50" : "border-zinc-200"
                }`}
              >
                <input
                  type="checkbox"
                  checked={upgradeSelected}
                  onChange={(e) => setUpgradeSelected(e.target.checked)}
                />
                <div className="flex-1">
                  <span className="text-sm font-medium text-zinc-800">Upgrade to {checkoutPage.upgrade.title}</span>
                  {checkoutPage.upgrade.description && (
                    <p className="text-xs text-zinc-500">{checkoutPage.upgrade.description}</p>
                  )}
                </div>
                <span className="text-sm font-bold text-zinc-700">{formatCents(checkoutPage.upgrade.priceCents)}</span>
              </label>
            </section>
          )}

          {(checkoutPage.showPromoCode || isPromoActive) && (
            <section className="space-y-3">
              {/* Show the promotion's code as already applied when active */}
              {isPromoActive && (
                <div className="flex items-center gap-3 rounded-lg border border-amber-300 bg-gradient-to-r from-amber-50 to-yellow-50 px-4 py-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-600">
                    <Ticket className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate font-mono text-sm font-bold tracking-wide text-amber-800">
                        {activePromotion.promoCode}
                      </span>
                      <Check className="h-4 w-4 shrink-0 text-amber-600" />
                    </div>
                    <div className="text-xs font-medium text-amber-700">Promotion applied — saving {formatCents((activePromotion.originalPriceCents - unitPrice) * quantity)}</div>
                  </div>
                </div>
              )}

              {/* Extra promo code input (or regular promo when no promotion) */}
              {promoCheck.status === "valid" ? (
                <div className="rounded-lg border border-emerald-300 bg-gradient-to-r from-emerald-50 to-white px-4 py-3">
                  <input type="hidden" name="promoCode" value={promoCheck.appliedCode ?? ""} />
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
                        <Ticket className="h-5 w-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate font-mono text-sm font-bold tracking-wide text-emerald-800">
                            {promoCheck.appliedCode}
                          </span>
                          <Check className="h-4 w-4 shrink-0 text-emerald-600" />
                        </div>
                        <div className="text-xs font-medium text-emerald-700">{promoDisplayMessage} applied</div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleEditPromo}
                      className="flex shrink-0 items-center gap-1 rounded px-2 py-1.5 text-sm font-bold text-emerald-700 transition-colors hover:bg-emerald-100"
                    >
                      <PencilLine className="h-3.5 w-3.5" /> Change
                    </button>
                  </div>
                  {estimate.recurringTotalCents > 0 && estimate.recurringDiscountCents > 0 && (
                    <div className="mt-2 flex items-center justify-between border-t border-emerald-200 pt-2 text-sm">
                      <span className="text-emerald-700">{selectedBillingInterval === "annually" ? "Annual" : "Monthly"} plan <span className="text-emerald-500 line-through">{formatCents(estimate.recurringTotalCents)}/{recurringLabel}</span></span>
                      <span className="font-semibold text-emerald-700">{formatCents(estimate.recurringTotalCents - estimate.recurringDiscountCents)}/{recurringLabel}</span>
                    </div>
                  )}
                </div>
              ) : (
                <>
                  <div className="flex items-end gap-2">
                    <div className="flex-1">
                      <Field
                        name="promoCode"
                        label="Promo Code (optional)"
                        value={paymentForm.promoCode}
                        onChange={(v) => {
                          setPaymentForm((f) => ({ ...f, promoCode: v }));
                          if (promoCheck.status !== "idle") setPromoCheck({ status: "idle" });
                        }}
                        errors={completeState.fieldErrors?.promoCode}
                        trailing={<Ticket className="h-4 w-4 text-zinc-300" />}
                        placeholder="SAVE20"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={handleValidatePromo}
                      disabled={promoCheck.status === "checking"}
                      className="h-10 shrink-0 rounded border border-zinc-300 px-4 text-sm font-bold text-zinc-700 transition-colors hover:bg-zinc-50 disabled:opacity-60"
                    >
                      {promoCheck.status === "checking" ? "Checking…" : "Apply"}
                    </button>
                  </div>
                  {promoCheck.status === "invalid" && <p className="mt-1.5 text-sm text-red-600">{promoCheck.message}</p>}
                </>
              )}
            </section>
          )}

          <div className="rounded-lg p-4 text-white" style={{ backgroundColor: primaryColor }}>
            <div className="mb-2 text-sm font-semibold tracking-wide uppercase opacity-90">Order Summary</div>
            <div className="space-y-1 text-sm opacity-90">
              {/* Device line */}
              {isPromoActive && unitPrice < activePromotion.originalPriceCents ? (
                <div className="flex items-baseline justify-between">
                  <span>{quantity}× {effectiveTitle} @ {formatWholeDollars(unitPrice)}/ea</span>
                  <div className="ml-2 flex items-baseline gap-2">
                    <span className="text-xs text-white/50 line-through">{formatCents(activePromotion.originalPriceCents * quantity)}</span>
                    <span className="font-medium">{formatCents(unitPrice * quantity)}</span>
                  </div>
                </div>
              ) : (
                <div className="flex justify-between">
                  <span>{quantity}× {effectiveTitle} @ {formatWholeDollars(unitPrice)}/ea</span>
                  <span className="font-medium">{formatCents(unitPrice * quantity)}</span>
                </div>
              )}
              {/* Billing plan / listing line */}
              {chargeRecurringNow && (() => {
                const rUnitPrice = hasTieredPlans
                  ? (selectedTierInterval === "annually" ? tierAnnualPerListing : tierMonthlyPriceCents)
                  : (selectedPlan?.priceCents ?? 0);
                const rLabel = hasTieredPlans
                  ? `${selectedTier?.name ?? "Plan"} ${selectedTierInterval === "annually" ? "Annual" : "Monthly"}`
                  : (selectedPlan?.label ?? "");
                return (
                  <div className="flex justify-between">
                    <span>+ {rLabel} ({planListingMultiplier} {planListingMultiplier === 1 ? "property" : "properties"} × {formatWholeDollars(rUnitPrice)}/{recurringLabel})</span>
                    <span className="font-medium">{formatWholeDollars(rUnitPrice * planListingMultiplier)}</span>
                  </div>
                );
              })()}
              {/* Add-ons */}
              {selectedAddons.map((a) => (
                <div key={a.id} className="flex justify-between">
                  <span>+ {a.name}</span>
                  <span className="font-medium">{formatCents(a.priceCents)}</span>
                </div>
              ))}
            </div>
            {(isPromoActive || estimate.discountCents > 0 || (chargeRecurringNow && estimate.recurringDiscountCents > 0)) ? (() => {
              const promoSavingsCents = isPromoActive
                ? (activePromotion.originalPriceCents - unitPrice) * quantity
                : 0;
              const displaySubtotal = chargeRecurringNow
                ? estimate.subtotalCents + estimate.recurringTotalCents
                : estimate.subtotalCents;
              return (
                <div className="mt-2 space-y-0.5 border-t border-white/15 pt-2 text-sm">
                  {(isPromoActive || estimate.discountCents > 0 || (chargeRecurringNow && estimate.recurringDiscountCents > 0)) && (
                    <div className="flex justify-between opacity-80">
                      <span>Subtotal</span>
                      <span>{formatCents(displaySubtotal)}</span>
                    </div>
                  )}
                  {/* {isPromoActive && (
                    <div className="flex justify-between text-emerald-400">
                      <span className="flex items-center gap-1">
                        <Ticket className="h-3.5 w-3.5" /> Promotion savings
                      </span>
                      <span className="font-semibold">-{formatCents(promoSavingsCents)}</span>
                    </div>
                  )} */}
                  {(estimate.discountCents > 0 || (chargeRecurringNow && estimate.recurringDiscountCents > 0)) && (
                    <div className="flex justify-between">
                      <span className="flex items-center gap-1 opacity-90">
                        <Ticket className="h-3.5 w-3.5" /> Promo ({promoCheck.appliedCode})
                      </span>
                      <span className="font-semibold text-emerald-400">-{formatCents(
                        chargeRecurringNow
                          ? estimate.discountCents + estimate.recurringDiscountCents
                          : estimate.discountCents
                      )}</span>
                    </div>
                  )}
                </div>
              );
            })() : null}
            {shippingCents > 0 && (
              <div className="mt-1 flex justify-between text-sm opacity-90">
                <span>Shipping ({selectedShipping?.carrier} {selectedShipping?.service})</span>
                <span>{formatCents(shippingCents)}</span>
              </div>
            )}
            <div className="mt-2 flex justify-between border-t border-white/15 pt-2 text-lg font-semibold">
              <span>Total</span>
              <span>{formatCents(
                (chargeRecurringNow
                  ? estimate.totalCents + estimate.recurringTotalCents - estimate.recurringDiscountCents
                  : estimate.totalCents) + shippingCents
              )}</span>
            </div>
          </div>

          <div>
            <label className="flex items-center gap-2 text-sm font-bold">
              <input
                type="checkbox"
                name="agree"
                checked={paymentForm.agree}
                onChange={(e) => setPaymentForm((f) => ({ ...f, agree: e.target.checked }))}
              />
              Agree to{" "}
              <a
                href="https://guestbox.tv/terms-of-service/"
                target="_blank"
                rel="noopener noreferrer"
                className="text-blue-600 underline transition-colors hover:text-blue-800"
              >
                Terms &amp; Conditions
              </a>
            </label>
            {completeState.fieldErrors?.agree && (
              <p className="mt-1 text-sm text-red-600">{completeState.fieldErrors.agree[0]}</p>
            )}
          </div>

          {completeState.status === "error" && completeState.message && (
            <div className="rounded-lg border border-red-300 bg-red-50 p-4 text-red-800">{completeState.message}</div>
          )}

          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => {
                setWizardStep(2);
                setDetailsSubStep(hasPlans ? "billing-cycle" : "address");
              }}
              className="flex-1 rounded-full bg-zinc-200 py-3 font-bold text-zinc-700 transition-colors hover:bg-zinc-300"
            >
              Previous
            </button>
            <button
              type="submit"
              disabled={completePending}
              className="flex-1 rounded-full py-3 font-bold text-white transition hover:brightness-110 active:brightness-95 disabled:opacity-60"
              style={{ backgroundColor: accentColor }}
            >
              {completePending ? "Processing…" : "Submit"}
            </button>
          </div>
        </form>
      </div>
    );
  }

  // =====================================================================
  // LAYOUT
  // =====================================================================
  const hasHero = !!checkoutPage.skinConfig.backgroundImageUrl;

  const stepContent = (
    <>
      {wizardStep === 1 && renderQtyStep()}
      {wizardStep === 2 && renderDetailsStep()}
      {wizardStep === 3 && renderPaymentStep()}

    </>
  );

  if (!hasHero) {
    return (
      <div className={`${montserrat.className} mx-auto max-w-2xl px-4 py-10`}>
        <StepIndicator step={wizardStep} accentColor={accentColor} />
        <div className="mt-10">{stepContent}</div>
        {completeState.status === "success" && completeState.redirectUrl && (
          <OrderSuccessModal redirectUrl={completeState.redirectUrl} accentColor={accentColor} />
        )}
      </div>
    );
  }

  return (
    <div className={`${montserrat.className} ${chatPanel ? "bg-[#060e18] lg:flex lg:h-screen lg:gap-3 lg:p-3" : ""}`}>
      {chatPanel && (
        <div className="shrink-0 p-1 lg:sticky lg:top-3 lg:self-start lg:h-[min(858px,calc(100vh-1.5rem))] lg:rounded-2xl lg:w-[460px] lg:p-0">{chatPanel}</div>
      )}
      <div className={chatPanel ? "min-w-0 flex-1 lg:overflow-y-auto lg:overflow-x-hidden lg:rounded-2xl" : ""}>

      {/* Top announcement bar */}
      <div className="flex items-center justify-center gap-3 bg-gradient-to-r from-cyan-600 to-cyan-500 px-4 py-3 text-center text-base font-semibold text-white sm:py-3.5 sm:text-lg">
        <span>Have Questions?</span>
        <a
          href="https://guestbox.tv/schedule-live-demo"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-2 rounded-full bg-white px-5 py-1.5 text-sm font-extrabold uppercase tracking-wide text-cyan-700 shadow-md transition-transform hover:scale-105"
        >
          <Phone className="h-4 w-4" />
          Schedule Call
        </a>
      </div>

      {/* Zone 1: Header + checkout form — gradient + overlay */}
      <div className="relative">
        <div className="absolute inset-0 -z-20" style={{ background: "radial-gradient(ellipse at center, #05AEEF, #000000)" }} />
        <div className="absolute inset-0 -z-10 bg-black/75" />

      {/* Top bar: logo + secure checkout badge */}
      <div className="relative z-10 flex items-center justify-between gap-3 px-4 py-3 sm:px-10 sm:py-4">
        {checkoutPage.skinConfig.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={checkoutPage.skinConfig.logoUrl} alt="GuestBox" className="h-8 w-auto shrink-0 sm:h-12" />
        ) : (
          <span className="text-lg font-bold text-white sm:text-xl">GuestBox</span>
        )}
        <div className="flex shrink-0 items-center gap-2 rounded-lg border border-white/20 bg-white/5 px-3 py-1.5 backdrop-blur-sm sm:gap-3 sm:px-5 sm:py-2.5">
          <ShieldCheck className="h-5 w-5 text-white sm:h-7 sm:w-7" />
          <div className="leading-tight">
            <div className="text-xs font-semibold text-white sm:text-sm">Secure Checkout</div>
            <div className="text-[10px] text-cyan-400 sm:text-xs">Encrypted &amp; Safe</div>
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-2xl px-4 pb-10 pt-4">

        {checkoutPage.heroHtml ? (
          <>
            <div
              className={`${montserrat.className} mb-8 text-white ${checkoutPage.heroHtmlMobile ? "hidden sm:block" : ""}`}
              dangerouslySetInnerHTML={{ __html: checkoutPage.heroHtml }}
            />
            {checkoutPage.heroHtmlMobile && (
              <div
                className={`${montserrat.className} mb-8 text-white sm:hidden`}
                dangerouslySetInnerHTML={{ __html: checkoutPage.heroHtmlMobile }}
              />
            )}
          </>
        ) : (
          <div className="mb-8 text-center">
            <p className="mb-3 text-sm font-semibold uppercase tracking-[0.2em] sm:text-base" style={{ color: accentColor }}>
              ORDER NOW
            </p>
            <h1 className="text-3xl font-extrabold uppercase leading-tight text-white sm:text-5xl">
              TURN YOUR PROPERTY INTO A{" "}
              <span style={{ color: accentColor }}>REVENUE MACHINE</span>
            </h1>

            {checkoutPage.originalPriceCents != null && (
              <p className="mt-4 text-lg font-bold text-white sm:text-xl">
                Waived Setup Fee: Normally{" "}
                <span className="line-through opacity-80">{formatWholeDollars(checkoutPage.originalPriceCents)}</span>
              </p>
            )}

            <p className="mt-2 text-xl font-bold sm:text-2xl" style={{ color: accentColor }}>
              ONLY {formatWholeDollars(effectiveBasePriceCents)} today
            </p>

            {displayRecurringPriceCents != null && displayRecurringPriceCents > 0 && (
              <p className="mt-1 text-sm text-white/90">
                {formatWholeDollars(displayRecurringPriceCents)} /{recurringLabel === "yr" ? "YEAR" : "MONTH"}
              </p>
            )}
          </div>
        )}

        <StepIndicator step={wizardStep} accentColor={accentColor} />

        <div className="mt-8">
          <div ref={formCardRef} className="rounded-2xl bg-white p-6 shadow-xl sm:p-8">
            {stepContent}
          </div>
        </div>
      </div>
      </div>{/* end Zone 1 */}

      {/* Zone 2: Features + footer — same gradient + overlay */}
      <div className="relative">
        <div className="absolute inset-0 -z-20" style={{ background: "radial-gradient(ellipse at center, #05AEEF, #000000)" }} />
        <div className="absolute inset-0 -z-10 bg-black/75" />

      {/* Features section */}
      <div className="px-6 pt-16 pb-12 sm:px-10 lg:px-16 xl:px-24">
        <div className="mx-auto max-w-3xl">
          {/* Mockup images — temporarily disabled
          {checkoutPage.mockupImageUrl && (
            <div className={chatPanel ? "mx-auto max-w-lg" : "w-full lg:w-1/2"}>
              <img src={checkoutPage.mockupImageUrl} alt="" className="w-full" />
            </div>
          )}
          */}

          {/* Text + feature grid */}
          <div>
            <h2 className={`${montserrat.className} mb-4 text-xl font-extrabold tracking-tight text-white sm:text-4xl`}>
              EVERYTHING YOU NEED TO{" "}
              <span style={{ color: accentColor }}>ELEVATE</span> EVERY STAY
            </h2>
            <p className="mb-8 text-sm leading-relaxed text-white/80 sm:text-base">
              GuestBox transforms any property TV into an intelligent guest experience hub. From
              streaming apps and local recommendations to personalized welcome screens and
              revenue-generating promotions, everything guests need is available in one beautifully
              designed interface.
            </p>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {[
                { icon: Tv, title: "Monetize TVs", sub: "Increase your revenue" },
                { icon: ThumbsUp, title: "Delight Every Guest", sub: "Premium entertainment" },
                { icon: Settings, title: "Fully Managed", sub: "We handle everything" },
                { icon: Truck, title: "In-Stock", sub: "Ships Immediately" },
                { icon: Zap, title: "Setup In Minutes", sub: "Plug and play" },
                { icon: Lock, title: "Secure Checkout", sub: "Your data is protected" },
              ].map((f) => (
                <div key={f.title} className="flex items-center gap-2.5 rounded-lg border border-white/10 bg-white/5 px-3 py-3 backdrop-blur-sm">
                  <f.icon className="h-5 w-5 shrink-0 text-white/70" />
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-white sm:text-sm">{f.title}</div>
                    <div className="text-[10px] text-white/50 sm:text-xs">{f.sub}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="py-4 text-center text-xs text-white/60">
© {new Date().getFullYear()} GuestBox Inc. All rights reserved. |{" "}
        <a href="https://guestbox.tv/contact" className="underline transition-colors hover:text-white">
          Contact Us
        </a>
      </div>
      </div>{/* end Zone 2 */}

      {completeState.status === "success" && completeState.redirectUrl && (
        <OrderSuccessModal redirectUrl={completeState.redirectUrl} accentColor={accentColor} />
      )}
      </div>{/* end content wrapper */}
    </div>
  );
}

function StepIndicator({ step, accentColor }: { step: 1 | 2 | 3; accentColor: string }) {
  const steps: { number: 1 | 2 | 3; label: string }[] = [
    { number: 1, label: "QTY" },
    { number: 2, label: "DETAILS" },
    { number: 3, label: "PAYMENT" },
  ];

  return (
    <div className="mx-auto flex w-full items-start justify-center">
      {steps.map((s, i) => {
        const isFirst = i === 0;
        const isLast = i === steps.length - 1;
        return (
          <div key={s.number} className={`flex items-start ${i < steps.length - 1 ? "flex-1" : ""}`}>
            <div
              className={`relative flex h-9 shrink-0 ${
                isFirst ? "w-12 justify-end" : isLast ? "w-12 justify-start" : "w-9"
              }`}
            >
              <div
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-base font-bold text-white"
                style={{ backgroundColor: s.number <= step ? accentColor : "rgba(255,255,255,0.25)" }}
              >
                {s.number}
              </div>
              <span
                className="absolute top-full mt-1.5 left-1/2 -translate-x-1/2 text-sm font-medium tracking-wide whitespace-nowrap text-white/90"
              >
                {s.label}
              </span>
            </div>
            {i < steps.length - 1 && (
              <div
                className="mt-[17px] h-0.5 flex-1"
                style={{ backgroundColor: s.number < step ? accentColor : "rgba(255,255,255,0.25)" }}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

function CardBrandPill({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div
      title={label}
      aria-label={label}
      className="flex h-8 min-w-[3.25rem] items-center justify-center rounded-md border border-zinc-300 bg-white px-2 text-[10px] font-bold tracking-wide text-zinc-500"
    >
      {children}
    </div>
  );
}

function Field({
  name,
  label,
  type = "text",
  value,
  onChange,
  errors,
  maxLength,
  inputMode,
  trailing,
  placeholder,
}: {
  name: string;
  label: string;
  type?: string;
  value: string;
  onChange: (value: string) => void;
  errors?: string[];
  maxLength?: number;
  inputMode?: "numeric";
  trailing?: React.ReactNode;
  placeholder?: string;
}) {
  return (
    <div>
      <label htmlFor={name} className="mb-1 block text-sm text-[#18181a]">
        {label}
      </label>
      <div className="relative">
        <input
          id={name}
          name={name}
          type={type}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          maxLength={maxLength}
          inputMode={inputMode}
          placeholder={placeholder}
          className={`h-10 w-full rounded border px-3 transition-colors focus:border-zinc-400 focus:outline-none ${trailing ? "pr-10" : ""}`}
        />
        {trailing && <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center pr-3">{trailing}</div>}
      </div>
      {errors?.[0] && <p className="mt-1 text-sm text-red-600">{errors[0]}</p>}
    </div>
  );
}

function SelectField({
  name,
  label,
  value,
  onChange,
  options,
  errors,
  placeholder,
}: {
  name: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  errors?: string[];
  placeholder?: string;
}) {
  return (
    <div>
      <label htmlFor={name} className="mb-1 block text-sm text-[#18181a]">
        {label}
      </label>
      <select
        id={name}
        name={name}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-10 w-full rounded border bg-white px-3 transition-colors focus:border-zinc-400 focus:outline-none"
      >
        {placeholder && (
          <option value="" disabled hidden>
            {placeholder}
          </option>
        )}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {errors?.[0] && <p className="mt-1 text-sm text-red-600">{errors[0]}</p>}
    </div>
  );
}
