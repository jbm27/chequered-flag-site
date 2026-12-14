"use client";

import { useEffect, useState } from "react";

type Period = "month" | "lastMonth" | "year" | "all";
type Stat = { period: Period; website: number; desk: number };

const PERIODS: { id: Period; label: string }[] = [
  { id: "month", label: "This month" },
  { id: "lastMonth", label: "Last month" },
  { id: "year", label: "This year" },
  { id: "all", label: "All time" },
];

// How many bookings came through the website and how many were added on the back end (Homer, 10 Dec 2026).
// Just a count to look at; it changes nothing. Cancelled bookings and quote requests are not counted.
export default function DeskSourceStats({ refreshKey }: { refreshKey: string }) {
  const [stats, setStats] = useState<Stat[] | null>(null);
  const [period, setPeriod] = useState<Period>("month");

  useEffect(() => {
    let live = true;
    fetch("/api/hire/staff/bookings/sources")
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => live && body?.stats && setStats(body.stats))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [refreshKey]);

  if (!stats) return null;
  const row = stats.find((s) => s.period === period) || { website: 0, desk: 0 };
  const total = row.website + row.desk;
  const pct = (n: number) => (total ? Math.round((n / total) * 100) : 0);

  return (
    <div data-source-stats className="mb-4 rounded-xl border border-[#dadce0] bg-[#fafafa] p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className="text-sm">Booked through</strong>
        <div className="flex flex-wrap gap-1.5">
          {PERIODS.map((p) => (
            <button
              key={p.id}
              type="button"
              aria-pressed={period === p.id}
              onClick={() => setPeriod(p.id)}
              className={
                "min-h-[30px] rounded-full border border-[#dadce0] px-3 text-xs font-bold " +
                (period === p.id ? "bg-[#171717] text-white" : "bg-white text-[#171717]")
              }
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-baseline gap-x-8 gap-y-2 text-sm">
        <span data-source-website>
          <span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-full bg-[#1a56c4] align-middle" />
          Website <strong className="text-lg">{row.website}</strong> <span className="text-[#595959]">({pct(row.website)}%)</span>
        </span>
        <span data-source-desk>
          <span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-full bg-[#80868b] align-middle" />
          Back end <strong className="text-lg">{row.desk}</strong> <span className="text-[#595959]">({pct(row.desk)}%)</span>
        </span>
        <span className="text-[#595959]">
          Total <strong className="text-[#171717]">{total}</strong>
        </span>
      </div>
      {total > 0 && (
        <div className="mt-2.5 flex h-2 overflow-hidden rounded-full bg-[#eef0f2]" aria-hidden>
          <div className="bg-[#1a56c4]" style={{ width: pct(row.website) + "%" }} />
          <div className="bg-[#80868b]" style={{ width: pct(row.desk) + "%" }} />
        </div>
      )}
      <p className="mt-2 text-xs text-[#595959]">Counted by the day the booking was made. Cancelled bookings and quote requests are not counted.</p>
    </div>
  );
}
