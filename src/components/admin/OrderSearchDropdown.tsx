"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Search, X, Monitor } from "lucide-react";

interface Result {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  status: string;
  amountCents: number | null;
  createdAt: string;
  quantity: number | null;
}

const STATUS_ORDER: Record<string, number> = { paid: 0, pending: 1, failed: 2 };
const STATUS_STYLE: Record<string, string> = {
  paid: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-400",
  pending: "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-400",
  failed: "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-400",
};

function groupAndSort(results: Result[]): { label: string; items: Result[] }[] {
  const groups: Record<string, Result[]> = {};
  for (const r of results) {
    const key = r.status || "other";
    (groups[key] ??= []).push(r);
  }
  return Object.entries(groups)
    .sort(([a], [b]) => (STATUS_ORDER[a] ?? 99) - (STATUS_ORDER[b] ?? 99))
    .map(([label, items]) => ({
      label,
      items: items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()),
    }));
}

function formatDate(iso: string) {
  const d = new Date(iso);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export function OrderSearchDropdown() {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Result[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const router = useRouter();
  const ref = useRef<HTMLDivElement>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    clearTimeout(timerRef.current);
    if (query.trim().length < 2) {
      setResults([]);
      setOpen(false);
      return;
    }
    setLoading(true);
    timerRef.current = setTimeout(async () => {
      try {
        const res = await fetch(`/api/admin/orders/search?q=${encodeURIComponent(query.trim())}`);
        const data = await res.json();
        setResults(data);
        setOpen(true);
      } catch {
        setResults([]);
      } finally {
        setLoading(false);
      }
    }, 300);
    return () => clearTimeout(timerRef.current);
  }, [query]);

  useEffect(() => {
    function handle(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", handle);
    return () => document.removeEventListener("mousedown", handle);
  }, []);

  function pick(id: string) {
    setOpen(false);
    setQuery("");
    router.push(`/admin/orders/${id}`);
  }

  const grouped = groupAndSort(results);

  return (
    <div ref={ref} className="relative">
      <div className="flex items-center gap-2 rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-1.5 dark:border-zinc-700 dark:bg-zinc-800">
        <Search className="h-4 w-4 text-zinc-400" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => results.length > 0 && setOpen(true)}
          placeholder="Search orders..."
          className="w-72 bg-transparent text-sm text-zinc-900 outline-none placeholder:text-zinc-400 dark:text-zinc-100 dark:placeholder:text-zinc-500"
        />
        {query && (
          <button type="button" onClick={() => { setQuery(""); setResults([]); setOpen(false); }} className="text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-300">
            <X className="h-3.5 w-3.5" />
          </button>
        )}
        {loading && <div className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-zinc-300 border-t-zinc-600 dark:border-zinc-600 dark:border-t-zinc-300" />}
      </div>

      {open && (
        <div className="absolute right-0 top-full z-50 mt-1.5 w-[28rem] overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-xl dark:border-zinc-700 dark:bg-zinc-900">
          {results.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-zinc-500">No orders found</p>
          ) : (
            <div className="max-h-[26rem] overflow-y-auto">
              {grouped.map((group) => (
                <div key={group.label}>
                  <div className="sticky top-0 border-b border-zinc-100 bg-zinc-50/90 px-4 py-1.5 backdrop-blur-sm dark:border-zinc-800 dark:bg-zinc-800/90">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
                      {group.label} ({group.items.length})
                    </span>
                  </div>
                  {group.items.map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      onClick={() => pick(o.id)}
                      className="flex w-full items-center gap-3 border-b border-zinc-50 px-4 py-3 text-left transition hover:bg-zinc-50 last:border-0 dark:border-zinc-800/60 dark:hover:bg-zinc-800/70"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <p className="truncate text-sm font-medium text-zinc-900 dark:text-zinc-100">
                            {o.firstName} {o.lastName}
                          </p>
                          <span className={`inline-flex shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold leading-none ${STATUS_STYLE[o.status] ?? "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400"}`}>
                            {o.status}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate text-xs text-zinc-500 dark:text-zinc-400">{o.email}</p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                          {o.amountCents != null ? `$${(o.amountCents / 100).toFixed(2)}` : "—"}
                        </p>
                        <div className="mt-0.5 flex items-center justify-end gap-2 text-[11px] text-zinc-400 dark:text-zinc-500">
                          {o.quantity != null && (
                            <span className="inline-flex items-center gap-0.5">
                              <Monitor className="h-3 w-3" />{o.quantity}
                            </span>
                          )}
                          <span>{formatDate(o.createdAt)}</span>
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
