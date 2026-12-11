"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useRef, useState } from "react";

const SELECT_CLASS =
  "appearance-none rounded-xl border border-zinc-700 bg-zinc-800 px-4 py-2 pr-9 text-sm text-zinc-100 outline-none focus:border-zinc-500 cursor-pointer";

function ChevronIcon() {
  return (
    <svg className="pointer-events-none absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
    </svg>
  );
}

export function OrderFilters({
  checkoutPages,
}: {
  checkoutPages: { id: string; title: string }[];
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [showCustom, setShowCustom] = useState(searchParams.get("range") === "custom");
  const hasFilters = searchParams.has("status") || searchParams.has("product") || searchParams.has("range");
  const fromRef = useRef<HTMLInputElement>(null);
  const toRef = useRef<HTMLInputElement>(null);

  const navigate = useCallback(
    (overrides: Record<string, string>) => {
      const params = new URLSearchParams(searchParams.toString());
      // Reset page when filters change
      params.delete("page");
      for (const [k, v] of Object.entries(overrides)) {
        if (v) params.set(k, v);
        else params.delete(k);
      }
      // Clean up from/to when not custom
      if (params.get("range") !== "custom") {
        params.delete("from");
        params.delete("to");
      }
      const qs = params.toString();
      router.push("/admin/orders" + (qs ? "?" + qs : ""));
    },
    [router, searchParams],
  );

  return (
    <div className="mb-4 flex flex-wrap items-center justify-end gap-3">
      {/* Funnel icon */}
      <svg className="h-4.5 w-4.5 text-zinc-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M3 4a1 1 0 011-1h16a1 1 0 011 1v2.586a1 1 0 01-.293.707l-6.414 6.414a1 1 0 00-.293.707V17l-4 4v-6.586a1 1 0 00-.293-.707L3.293 7.293A1 1 0 013 6.586V4z" />
      </svg>

      {/* Status */}
      <div className="relative">
        <select
          className={SELECT_CLASS}
          defaultValue={searchParams.get("status") ?? ""}
          onChange={(e) => navigate({ status: e.target.value })}
        >
          <option value="">All Statuses</option>
          <option value="pending">Pending</option>
          <option value="paid">Paid</option>
          <option value="failed">Failed</option>
        </select>
        <ChevronIcon />
      </div>

      {/* Product */}
      <div className="relative">
        <select
          className={SELECT_CLASS}
          defaultValue={searchParams.get("product") ?? ""}
          onChange={(e) => navigate({ product: e.target.value })}
        >
          <option value="">All Products</option>
          {checkoutPages.map((cp) => (
            <option key={cp.id} value={cp.id}>{cp.title}</option>
          ))}
        </select>
        <ChevronIcon />
      </div>

      {/* Date Range */}
      <div className="relative">
        <select
          className={SELECT_CLASS}
          defaultValue={searchParams.get("range") ?? ""}
          onChange={(e) => {
            const v = e.target.value;
            setShowCustom(v === "custom");
            if (v !== "custom") navigate({ range: v, from: "", to: "" });
          }}
        >
          <option value="">All Time</option>
          <option value="today">Today</option>
          <option value="7d">Last 7 Days</option>
          <option value="30d">Last 30 Days</option>
          <option value="6m">Last 6 Months</option>
          <option value="1y">Last 1 Year</option>
          <option value="custom">Custom</option>
        </select>
        <ChevronIcon />
      </div>

      {/* Custom date inputs */}
      {showCustom && (
        <>
          <input
            ref={fromRef}
            type="date"
            defaultValue={searchParams.get("from") ?? ""}
            className="rounded-xl border border-zinc-700 bg-zinc-800 px-3 py-2 text-sm text-zinc-100 outline-none focus:border-zinc-500"
            onChange={() => {
              navigate({
                range: "custom",
                from: fromRef.current?.value ?? "",
                to: toRef.current?.value ?? "",
              });
            }}
          />
          <span className="text-xs text-zinc-500">to</span>
          <input
            ref={toRef}
            type="date"
            defaultValue={searchParams.get("to") ?? ""}
            className="rounded-xl border border-zinc-700 bg-zinc-800 px-3 py-2 text-sm text-zinc-100 outline-none focus:border-zinc-500"
            onChange={() => {
              navigate({
                range: "custom",
                from: fromRef.current?.value ?? "",
                to: toRef.current?.value ?? "",
              });
            }}
          />
        </>
      )}

      {/* Clear all filters */}
      {hasFilters && (
        <Link
          href="/admin/orders"
          className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/40 bg-zinc-800 px-3 py-2 text-sm text-red-400 hover:border-red-400 hover:text-red-300 transition-colors"
        >
          <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
          Clear
        </Link>
      )}
    </div>
  );
}
