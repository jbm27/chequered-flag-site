"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { dayNumber, formatDay, formatDayShort, ksh } from "../lib/hire";
import {
  DAILY_REVENUE_TARGET,
  MONTHS,
  MONTH_NAMES,
  UTILISATION_TARGET,
  datesInPeriod,
  group,
  monthStats,
  periodStats,
  sampleYear,
  type WorkshopDays,
  type YearData,
  invoiceStats,
} from "../lib/performance";
import { buildReport, downloadBytes, reportDocx, reportFileName, reportPdf, reportXlsx } from "../lib/performanceReport";
import { loadPdfLogo } from "../lib/bookingPdf";
import DeskAccountSheet from "./DeskAccountSheet";

// Performance analysis on the hire desk (owners only), modelled on the "Car Hire Analysis" spreadsheet:
// cars out per day against the 70% utilisation target, income per day, utilisation and income per vehicle,
// and a month-by-month summary. From and To set the period; the month tabs and year menu fill that range.
// Figures come from held and paid bookings on the desk. Income is net of 16% VAT and excludes delivery.
// Maintenance is the workshop invoice total for the same dates.

// Chart colours (light desk theme). Blue = the measure; orange = second group; ink for text and the target line.
const C = {
  bar: "#2a78d6",
  // Cars out / income per day: insurance company jobs in the desk's insurance blue, other hires grey.
  dayOther: "#9aa0a6",
  dayInsurance: "#1a56c4",
  suv: "#eb6834",
  grid: "#e7e6e2",
  axis: "#52514e",
  ink: "#0b0b0b",
  track: "#efeeea",
};

const pct = (n: number) => (Number.isFinite(n) ? Math.round(n * 100) + "%" : "–");
const compact = (n: number) => (n >= 1_000_000 ? (n / 1_000_000).toFixed(1) + "M" : n >= 10_000 ? Math.round(n / 1000) + "K" : n.toLocaleString("en-US"));

// Clean axis ticks: a step of 1, 2 or 5 × 10^n, at most 5 intervals, starting at 0.
function niceTicks(value: number) {
  const target = Math.max(value, 1) / 4;
  const p = Math.pow(10, Math.floor(Math.log10(target)));
  const step = [1, 2, 5, 10].map((m) => m * p).find((s) => s >= target) || 10 * p;
  const top = Math.ceil(Math.max(value, 1) / step) * step;
  const ticks: number[] = [];
  for (let v = 0; v <= top + step / 2; v += step) ticks.push(Math.round(v * 1000) / 1000);
  return { max: top, ticks };
}

function Tile({ label, value, note, good }: { label: string; value: string; note?: string; good?: boolean | null }) {
  return (
    <div className="min-w-0 rounded-[10px] border border-[#e5e5e5] bg-white px-4 py-3">
      <div className="text-[13px] text-[#595959]">{label}</div>
      <div className="mt-0.5 text-[22px] font-bold tabular-nums tracking-[-0.01em]">{value}</div>
      {note && (
        <div className="mt-0.5 flex items-center gap-1.5 text-xs text-[#595959]">
          {good !== undefined && good !== null && (
            <span aria-hidden="true" className={"font-bold " + (good ? "text-[#0d5a2a]" : "text-[#a50e0e]")}>
              {good ? "▲" : "▼"}
            </span>
          )}
          {note}
        </div>
      )}
    </div>
  );
}

// Column chart of one measure per day of the month, with an optional labelled reference line.
function DayColumns({
  title,
  subtitle,
  values,
  format,
  axisFormat,
  reference,
  reportDays,
  monthLabel,
  pointLabel,
  axisLabel,
  detail,
  insurance,
  insuranceFormat,
}: {
  title: string;
  subtitle: string;
  values: number[];
  // The part of each day's value from insurance company jobs, shown blue at the foot of the column.
  insurance?: number[];
  insuranceFormat?: (n: number) => string;
  format: (n: number) => string;
  axisFormat: (n: number) => string;
  reference?: { value: number; label: string };
  reportDays: number;
  monthLabel: string;
  pointLabel: (index: number) => string;
  axisLabel: (index: number) => string;
  detail: (index: number) => string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 720;
  const H = 210;
  const pad = { l: 44, r: 12, t: 14, b: 26 };
  const plotW = W - pad.l - pad.r;
  const plotH = H - pad.t - pad.b;
  const { max, ticks } = niceTicks(Math.max(...values, reference?.value || 0, 1));
  const slot = plotW / values.length;
  const bw = Math.min(16, slot - 2);
  const y = (v: number) => pad.t + plotH - (v / max) * plotH;

  return (
    <figure className="min-w-0 rounded-[10px] border border-[#e5e5e5] bg-white p-4">
      <figcaption>
        <strong className="block text-[15px]">{title}</strong>
        <span className="text-[13px] text-[#595959]">{subtitle}</span>
        {insurance && (
          <span className="mt-1 flex flex-wrap gap-3 text-xs text-[#595959]" data-insurance-legend>
            <span className="flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: C.dayInsurance }} /> Insurance jobs
            </span>
            <span className="flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: C.dayOther }} /> Other hires
            </span>
          </span>
        )}
      </figcaption>
      <div className="relative mt-2 overflow-x-auto">
        <svg viewBox={"0 0 " + W + " " + H} className="block h-auto w-full min-w-[560px]" role="img" aria-label={title + ", " + monthLabel}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke={C.grid} strokeWidth={1} />
              <text x={pad.l - 6} y={y(t) + 4} textAnchor="end" fontSize={11} fill={C.axis}>
                {axisFormat(t)}
              </text>
            </g>
          ))}
          {values.map((v, i) => {
            const x = pad.l + i * slot + (slot - bw) / 2;
            const h = Math.max(0, (v / max) * plotH);
            const future = i >= reportDays;
            const r = Math.min(4, h / 2, bw / 2);
            const top = pad.t + plotH - h;
            const ins = Math.min(h, Math.max(0, ((insurance?.[i] || 0) / max) * plotH));
            return (
              <g key={i}>
                {h > 0 && (
                  <path
                    d={
                      "M" + x + "," + (pad.t + plotH) +
                      " V" + (top + r) +
                      " Q" + x + "," + top + " " + (x + r) + "," + top +
                      " H" + (x + bw - r) +
                      " Q" + (x + bw) + "," + top + " " + (x + bw) + "," + (top + r) +
                      " V" + (pad.t + plotH) + " Z"
                    }
                    fill={insurance ? C.dayOther : C.bar}
                    opacity={hover === null || hover === i ? 1 : 0.45}
                  />
                )}
                {ins > 0 && (
                  <path
                    data-insurance-bar
                    d={
                      ins >= h - 0.01
                        ? "M" + x + "," + (pad.t + plotH) + " V" + (top + r) + " Q" + x + "," + top + " " + (x + r) + "," + top +
                          " H" + (x + bw - r) + " Q" + (x + bw) + "," + top + " " + (x + bw) + "," + (top + r) + " V" + (pad.t + plotH) + " Z"
                        : "M" + x + "," + (pad.t + plotH) + " V" + (pad.t + plotH - ins) + " H" + (x + bw) + " V" + (pad.t + plotH) + " Z"
                    }
                    fill={C.dayInsurance}
                    opacity={hover === null || hover === i ? 1 : 0.45}
                  />
                )}
                {(values.length > 45
                  ? axisLabel(i).startsWith("1 ") || i === values.length - 1
                  : i === 0 || (i + 1) % 5 === 0) && (
                  <text x={x + bw / 2} y={H - 8} textAnchor="middle" fontSize={11} fill={C.axis}>
                    {axisLabel(i)}
                  </text>
                )}
                {!future && (
                  <rect
                    x={pad.l + i * slot}
                    y={pad.t}
                    width={slot}
                    height={plotH}
                    fill="transparent"
                    onMouseEnter={() => setHover(i)}
                    onMouseLeave={() => setHover(null)}
                  />
                )}
              </g>
            );
          })}
          {reference && (
            <g pointerEvents="none">
              <line x1={pad.l} x2={W - pad.r} y1={y(reference.value)} y2={y(reference.value)} stroke={C.ink} strokeWidth={1.5} />
              <text x={W - pad.r} y={y(reference.value) - 5} textAnchor="end" fontSize={11} fontWeight={700} fill={C.ink}>
                {reference.label}
              </text>
            </g>
          )}
        </svg>
        {hover !== null && (
          <div
            role="status"
            className="pointer-events-none absolute top-1 z-10 min-w-[150px] -translate-x-1/2 rounded-lg border border-[#e5e5e5] bg-white px-3 py-2 text-xs shadow-md"
            style={{ left: ((pad.l + (hover + 0.5) * slot) / W) * 100 + "%" }}
          >
            <strong className="block">{pointLabel(hover)}</strong>
            <span className="block tabular-nums">{format(values[hover])}</span>
            {insurance && insuranceFormat ? (
              <span className="block font-bold text-[#174ea6]">{insuranceFormat(insurance[hover] || 0)}</span>
            ) : null}
            <span className="block text-[#595959]">{detail(hover)}</span>
          </div>
        )}
      </div>
    </figure>
  );
}

function monthPeriod(year: number, month: number, today: string) {
  const mm = String(month + 1).padStart(2, "0");
  const start = year + "-" + mm + "-01";
  const dim = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  let end = year + "-" + mm + "-" + String(dim).padStart(2, "0");
  if (end > today) end = today;
  return { start, end: end < start ? start : end };
}

function kshExact(n: number) {
  return "KSh " + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

type PlateCost = { total: number; invoices: number };

type MaintState =
  | { state: "loading" }
  | { state: "ok"; total: number; invoices: number; byPlate: Record<string, PlateCost | null> }
  | { state: "unavailable"; byPlate: Record<string, PlateCost | null> }
  | { state: "error" };

function plateCosts(body: { byPlate?: unknown } | null) {
  const byPlate: Record<string, PlateCost | null> = {};
  if (!body || !body.byPlate || typeof body.byPlate !== "object") return byPlate;
  for (const [plate, value] of Object.entries(body.byPlate)) {
    if (value && typeof value === "object" && typeof (value as PlateCost).total === "number") {
      const row = value as PlateCost;
      byPlate[plate] = { total: row.total, invoices: Number(row.invoices) || 0 };
    } else {
      byPlate[plate] = null;
    }
  }
  return byPlate;
}

export default function DeskPerformance({ today, canCorrect = false }: { today: string; canCorrect?: boolean }) {
  const thisYear = Number(today.slice(0, 4));
  const opening = monthPeriod(thisYear, Number(today.slice(5, 7)) - 1, today);
  const [from, setFrom] = useState(opening.start);
  const [to, setTo] = useState(opening.end);
  const [years, setYears] = useState<Record<number, YearData>>({});
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [sample, setSample] = useState(false);
  const [maint, setMaint] = useState<MaintState>({ state: "loading" });
  const [showExport, setShowExport] = useState(false);
  const [showSheet, setShowSheet] = useState(false);
  const [exportMonths, setExportMonths] = useState<number[]>([]);
  const [exportFormat, setExportFormat] = useState<"pdf" | "docx" | "xlsx">("pdf");
  const [exporting, setExporting] = useState(false);
  const loadedYears = useRef<Record<number, YearData>>({});

  const year = Number(from.slice(0, 4)) || thisYear;
  const month = Math.max(0, Number(from.slice(5, 7)) - 1);
  const fromN = dayNumber(from);
  const toN = dayNumber(to);
  const tooLong = fromN !== null && toN !== null && toN >= fromN && toN - fromN + 1 > 366;
  const yearOptions = Array.from(new Set([year, thisYear - 1, thisYear])).filter((y) => y >= 2020 && y <= thisYear).sort();
  const needed = useMemo(() => {
    const dates = datesInPeriod(from, to);
    const list = Array.from(new Set(dates.map((iso) => Number(iso.slice(0, 4)))));
    return list.length ? list : [year];
  }, [from, to, year]);

  useEffect(() => {
    if (from > to || tooLong) {
      setLoading(false);
      return;
    }
    const missing = needed.filter((y) => !loadedYears.current[y]);
    if (!missing.length) {
      setLoading(false);
      return;
    }
    let live = true;
    setLoading(true);
    setError("");
    Promise.all(
      missing.map(async (y) => {
        const response = await fetch("/api/hire/staff/performance?year=" + y, { cache: "no-store" });
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "Performance could not be loaded.");
        return [y, body as YearData] as const;
      }),
    )
      .then((rows) => {
        if (!live) return;
        rows.forEach(([y, body]) => {
          loadedYears.current[y] = body;
        });
        setYears({ ...loadedYears.current });
      })
      .catch((err) => live && setError(err instanceof Error ? err.message : "Performance could not be loaded."))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [needed, from, to, tooLong]);

  useEffect(() => {
    if (from > to || !datesInPeriod(from, to).length) {
      setMaint({ state: "error" });
      return;
    }
    let live = true;
    setMaint({ state: "loading" });
    fetch("/api/hire/staff/performance/maintenance?from=" + from + "&to=" + to, { cache: "no-store" })
      .then(async (response) => {
        const body = await response.json().catch(() => null);
        if (!live) return;
        if (!response.ok || !body) {
          setMaint({ state: "error" });
          return;
        }
        const byPlate = plateCosts(body);
        if (body.state === "ok") {
          setMaint({ state: "ok", total: Number(body.total) || 0, invoices: Number(body.invoices) || 0, byPlate });
          return;
        }
        setMaint({ state: "unavailable", byPlate });
      })
      .catch(() => live && setMaint({ state: "unavailable", byPlate: {} }));
    return () => {
      live = false;
    };
  }, [from, to]);

  const shownYears = useMemo(() => {
    if (!sample) return years;
    const next: Record<number, YearData> = {};
    Object.entries(years).forEach(([key, value]) => {
      next[Number(key)] = sampleYear(value);
    });
    return next;
  }, [years, sample]);
  const shown = shownYears[year] && shownYears[year].year === year ? shownYears[year] : null;
  const months = useMemo(() => (shown ? MONTHS.map((_, m) => monthStats(shown, m)) : []), [shown]);
  const stats = tooLong ? null : periodStats(shownYears, from, to);
  // Invoiced, and earned but not invoiced yet: real bookings only (not the sample figures).
  const billing = tooLong || sample ? null : invoiceStats(years, from, to);
  // Booked ahead: all held or paid hires after today (paid or not yet). Real bookings only, so 0 with sample figures.
  const bookedAhead = (!sample && Object.values(years).find((y) => y.bookedAhead)?.bookedAhead) || { income: 0, days: 0, last: null };

  function chooseMonth(y: number, m: number) {
    const next = monthPeriod(y, m, today);
    if (next.start > today) return;
    setFrom(next.start);
    setTo(next.end);
  }

  const periodLabel = from === to ? formatDayShort(from) + " " + from.slice(0, 4) : formatDayShort(from) + " " + from.slice(0, 4) + " – " + formatDayShort(to) + " " + to.slice(0, 4);
  const fleet = stats ? stats.counts.saloon + stats.counts.suv : 0;
  const targetCars = Math.round(fleet * UTILISATION_TARGET * 10) / 10;
  const vsTarget = stats && stats.targetIncome ? stats.income / stats.targetIncome : NaN;
  const rows = stats ? [...stats.perVehicle].sort((a, b) => b.days - a.days || b.income - a.income) : [];
  const targetToDate = stats ? stats.reportDays * UTILISATION_TARGET : 0;
  const notStarted = !stats || stats.reportDays === 0;
  const maintNote =
    maint.state === "ok"
      ? maint.invoices + (maint.invoices === 1 ? " workshop invoice" : " workshop invoices") + (sample ? " · real workshop invoices" : "")
      : maint.state === "loading"
        ? "Reading workshop invoices"
        : maint.state === "error"
          ? "Could not load workshop invoices"
          : "Workshop unavailable";

  function maintenanceFor(plate: string) {
    if (maint.state === "loading") return "…";
    if (maint.state === "error") return "–";
    const row = maint.byPlate[plate];
    if (!row) return "Unavailable";
    return kshExact(row.total);
  }

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="text-xl font-bold">{periodLabel}</div>
          <div className="text-[13px] text-[#595959]">
            {!stats
              ? tooLong
                ? "Choose a period of up to a year."
                : loading
                  ? "Loading performance…"
                  : from > to
                    ? "The start date is after the end date."
                    : "No figures yet."
              : notStarted
                ? "This period has not started yet."
                : stats.reportDays < stats.dim
                  ? "Up to today (" + stats.reportDays + " of " + stats.dim + " days)"
                  : stats.dim === 1
                    ? "1 day"
                    : stats.dim + " days"}
            {stats ? " · " + fleet + " vehicles · target " + pct(UTILISATION_TARGET) + " utilisation" : ""}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-4">
        <button
          type="button"
          aria-expanded={showExport}
          onClick={() => {
            setShowExport((v) => !v);
            setExportMonths((list) => (list.length ? list : [month]));
          }}
          className="inline-flex min-h-[40px] items-center rounded-lg bg-[#171717] px-4 text-[13px] font-bold text-white"
        >
          Download report
        </button>
        {canCorrect && (
          <button
            type="button"
            aria-expanded={showSheet}
            disabled={sample || !years[year]}
            title={sample ? "Untick sample figures to correct the real figures" : undefined}
            onClick={() => setShowSheet((v) => !v)}
            className="inline-flex min-h-[40px] items-center rounded-lg border border-[#171717] bg-white px-4 text-[13px] font-bold text-[#171717] disabled:opacity-40"
          >
            Accountant&apos;s sheet
          </button>
        )}
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input id="perfSample" type="checkbox" checked={sample} onChange={(e) => setSample(e.target.checked)} className="h-5 w-5" />
          Show sample figures
        </label>
        <label className="flex items-center gap-2 text-sm">
          <span className="text-[#595959]">Year</span>
          <select
            value={year}
            onChange={(e) => chooseMonth(Number(e.target.value), month)}
            className="h-10 rounded-lg border border-[#c8c8c8] bg-white px-2 text-sm"
          >
            {yearOptions.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        </label>
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-sm">
          <span className="text-[#595959]">From</span>
          <input
            type="date"
            value={from}
            max={today}
            onChange={(e) => e.target.value && setFrom(e.target.value)}
            className="h-10 rounded-lg border border-[#c8c8c8] bg-white px-2 text-sm"
          />
        </label>
        <label className="grid gap-1 text-sm">
          <span className="text-[#595959]">To</span>
          <input
            type="date"
            value={to}
            min={from}
            max={today}
            onChange={(e) => e.target.value && setTo(e.target.value)}
            className="h-10 rounded-lg border border-[#c8c8c8] bg-white px-2 text-sm"
          />
        </label>
      </div>

      {error && <p className="text-sm font-bold text-[#a50e0e]">{error}</p>}

      {showSheet && !sample && years[year] && (
        <DeskAccountSheet
          data={years[year]}
          startMonth={year < thisYear ? month : Math.min(month, Number(today.slice(5, 7)) - 1)}
          onSaved={async () => {
            const response = await fetch("/api/hire/staff/performance?year=" + year, { cache: "no-store" });
            const body = await response.json();
            if (response.ok) {
              loadedYears.current[year] = body as YearData;
              setYears({ ...loadedYears.current });
            }
          }}
        />
      )}
      {showExport && (
        <div className="rounded-[10px] border border-[#171717] bg-white p-4">
          <strong className="block text-[15px]">Download a report</strong>
          <p className="mt-0.5 text-[13px] text-[#595959]">
            Each month has a summary against target, revenue as the month goes on (day by day, with the running total
            against the target to date) and figures by vehicle. Choose more than one month to get an overview too.
          </p>
          <fieldset className="mt-3">
            <legend className="mb-1.5 text-[13px] font-semibold">Months ({year})</legend>
            <div className="flex flex-wrap gap-1.5">
              {MONTHS.map((label, m) => {
                const available = Boolean(months[m] && months[m].reportDays > 0);
                const on = exportMonths.includes(m);
                return (
                  <label
                    key={label}
                    className={
                      "inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-[13px] font-bold " +
                      (!available
                        ? "cursor-not-allowed border-[#e5e5e5] text-[#b5b5b0]"
                        : on
                          ? "border-[#171717] bg-[#171717] text-white"
                          : "border-[#dadce0] bg-white text-[#171717]")
                    }
                  >
                    <input
                      type="checkbox"
                      className="sr-only"
                      disabled={!available}
                      checked={on}
                      onChange={() => setExportMonths((list) => (on ? list.filter((x) => x !== m) : [...list, m]))}
                    />
                    {label}
                  </label>
                );
              })}
            </div>
            <div className="mt-2 flex flex-wrap gap-3 text-[13px]">
              <button type="button" className="font-semibold underline" onClick={() => setExportMonths([month])}>
                Just {MONTH_NAMES[month]}
              </button>
              <button
                type="button"
                className="font-semibold underline"
                onClick={() => setExportMonths(months.filter((m) => m.reportDays > 0).map((m) => m.month))}
              >
                All months so far
              </button>
              <button type="button" className="font-semibold underline" onClick={() => setExportMonths([])}>
                Clear
              </button>
            </div>
          </fieldset>
          <fieldset className="mt-3">
            <legend className="mb-1.5 text-[13px] font-semibold">Format</legend>
            <div className="flex flex-wrap gap-4 text-sm">
              {(
                [
                  ["pdf", "PDF"],
                  ["docx", "Word (.docx)"],
                  ["xlsx", "Excel (.xlsx)"],
                ] as const
              ).map(([id, label]) => (
                <label key={id} className="flex items-center gap-2">
                  <input type="radio" name="perfFormat" checked={exportFormat === id} onChange={() => setExportFormat(id)} className="h-4 w-4" />
                  {label}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={!exportMonths.length || exporting || !shown}
              onClick={async () => {
                if (!shown) return;
                setExporting(true);
                try {
                  // Workshop (ws) days come from the workshop system. If it cannot be reached the report still downloads.
                  let workshop: WorkshopDays | undefined;
                  try {
                    const res = await fetch("/api/hire/staff/performance/workshop?year=" + shown.year, { cache: "no-store" });
                    if (res.ok) workshop = (await res.json()) as WorkshopDays;
                  } catch {
                    workshop = undefined;
                  }
                  const report = buildReport(shown, exportMonths, sample, workshop);
                  if (exportFormat === "pdf") {
                    downloadBytes(reportPdf(report, await loadPdfLogo()), reportFileName(report, "pdf"), "application/pdf");
                  } else if (exportFormat === "docx") {
                    downloadBytes(
                      reportDocx(report),
                      reportFileName(report, "docx"),
                      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                    );
                  } else {
                    downloadBytes(
                      reportXlsx(report),
                      reportFileName(report, "xlsx"),
                      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    );
                  }
                } finally {
                  setExporting(false);
                }
              }}
              className="inline-flex min-h-[40px] items-center rounded-lg bg-[#188038] px-4 text-[13px] font-bold text-white disabled:opacity-40"
            >
              {exporting
                ? "Preparing…"
                : "Download " +
                  (exportMonths.length === 1 ? MONTH_NAMES[exportMonths[0]] : exportMonths.length + " months") +
                  " as " +
                  (exportFormat === "pdf" ? "PDF" : exportFormat === "docx" ? "Word" : "Excel")}
            </button>
            {sample && <span className="text-[13px] font-bold text-[#7a3e00]">Sample figures are on: the file will be marked SAMPLE.</span>}
          </div>
        </div>
      )}

      {sample ? (
        <p role="status" className="rounded-lg border border-[#f9d46b] bg-[#feefc3] px-3.5 py-2.5 text-sm font-bold text-[#5f4400]">
          Sample hire figures, not real. These are made up so you can see how the section looks. The maintenance total
          is still the real workshop invoices. Untick &quot;Show sample figures&quot; to see the real hire figures.
        </p>
      ) : (
        stats && stats.hireDays === 0 && stats.reportDays > 0 && (
          <p className="rounded-lg bg-[#f5f5f3] px-3.5 py-2.5 text-sm text-[#595959]">
            No hire days in this period. Figures appear here as bookings are held and paid. Tick &quot;Show sample figures&quot;
            to see how the section looks with a full year.
          </p>
        )
      )}

      {!stats ? (
        <p className="text-sm text-[#595959]">
          {tooLong ? "Choose a period of up to a year." : loading ? "Loading performance…" : "Choose a period to see the figures."}
        </p>
      ) : (
      <>

      <div className="grid gap-2.5 [grid-template-columns:repeat(auto-fit,minmax(170px,1fr))]">
        <Tile
          label="Income, net of VAT"
          value={ksh(Math.round(stats.income))}
          note={Number.isFinite(vsTarget) ? pct(vsTarget) + " of target revenue" : "No target yet"}
          good={Number.isFinite(vsTarget) ? vsTarget >= 1 : null}
        />
        <Tile
          label="Booked ahead, net of VAT"
          value={ksh(bookedAhead.income)}
          note={
            bookedAhead.days
              ? bookedAhead.days.toLocaleString("en-US") +
                (bookedAhead.days === 1 ? " hire day" : " hire days") +
                " after today" +
                (bookedAhead.last ? ", to " + formatDayShort(bookedAhead.last) : "") +
                ". Not in the income yet"
              : "No hires booked after today"
          }
        />
        <Tile
          label="Invoiced, net of VAT"
          value={billing ? ksh(Math.round(billing.invoiced)) : "–"}
          note={
            !billing
              ? sample
                ? "Real bookings only"
                : "Loading…"
              : billing.invoicingStart
                ? "By final invoice date, like the accounts. Insurance companies are invoiced when the car is back"
                : "Starts once final invoices have numbers"
          }
        />
        <Tile
          label="Earned, not invoiced yet"
          value={billing ? ksh(Math.round(billing.unbilled)) : "–"}
          note={
            !billing
              ? undefined
              : billing.unbilledDays
                ? billing.unbilledDays.toLocaleString("en-US") +
                  (billing.unbilledDays === 1 ? " hire day" : " hire days") +
                  " to " +
                  formatDayShort(billing.asOf) +
                  " with no final invoice yet" +
                  (billing.unbilledInsurance ? " (" + ksh(Math.round(billing.unbilledInsurance)) + " insurance)" : "")
                : "Every hire day to " + formatDayShort(billing.asOf) + " is invoiced"
          }
        />
        <Tile label="Hire days" value={stats.hireDays.toLocaleString("en-US")} note={"Across " + fleet + " vehicles"} />
        <Tile
          label="Insurance jobs"
          value={stats.insuranceDays.toLocaleString("en-US") + (stats.insuranceDays === 1 ? " day" : " days")}
          note={
            stats.insuranceDays
              ? ksh(Math.round(stats.insuranceIncome)) + " of the income, net of VAT. Highlighted blue below"
              : "No cars out on insurance company bookings"
          }
        />
        <Tile
          label="Average income per hire day"
          value={stats.hireDays ? ksh(Math.round(stats.income / stats.hireDays)) : "–"}
        />
        <Tile
          label="Saloon utilisation"
          value={pct(stats.util.saloon)}
          note={"Target " + pct(UTILISATION_TARGET) + " · " + stats.counts.saloon + " saloons"}
          good={Number.isFinite(stats.util.saloon) ? stats.util.saloon >= UTILISATION_TARGET : null}
        />
        <Tile
          label="SUV & 4x4 utilisation"
          value={pct(stats.util.suv)}
          note={"Target " + pct(UTILISATION_TARGET) + " · " + stats.counts.suv + " vehicles"}
          good={Number.isFinite(stats.util.suv) ? stats.util.suv >= UTILISATION_TARGET : null}
        />
        <Tile
          label="Maintenance"
          value={maint.state === "ok" ? kshExact(maint.total) : maint.state === "loading" ? "…" : "Unavailable"}
          note={maintNote}
        />
      </div>

      <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(460px,100%),1fr))]">
        <DayColumns
          title="Cars out per day"
          subtitle={"Against the " + pct(UTILISATION_TARGET) + " target of " + targetCars + " cars a day"}
          values={stats.perDay.map((d) => d.cars)}
          insurance={stats.perDay.map((d) => d.insCars)}
          insuranceFormat={(n) => n + (n === 1 ? " on an insurance job" : " on insurance jobs")}
          format={(n) => n + " of " + fleet + " cars out"}
          axisFormat={(n) => String(Math.round(n))}
          reference={{ value: targetCars, label: "Target " + targetCars }}
          reportDays={stats.reportDays}
          monthLabel={periodLabel}
          pointLabel={(i) => formatDay(stats.dates[i])}
          axisLabel={(i) => (stats.dates.length > 45 ? formatDayShort(stats.dates[i]) : String(Number(stats.dates[i].slice(8, 10))))}
          detail={(i) => ksh(Math.round(stats.perDay[i].income)) + " income"}
        />
        <DayColumns
          title="Income per day, net of VAT"
          subtitle="Hire and collision damage waiver, spread over each hire's days"
          values={stats.perDay.map((d) => Math.round(d.income))}
          insurance={stats.perDay.map((d) => Math.round(d.insIncome))}
          insuranceFormat={(n) => ksh(n) + " from insurance jobs"}
          format={(n) => ksh(n)}
          axisFormat={compact}
          reportDays={stats.reportDays}
          monthLabel={periodLabel}
          pointLabel={(i) => formatDay(stats.dates[i])}
          axisLabel={(i) => (stats.dates.length > 45 ? formatDayShort(stats.dates[i]) : String(Number(stats.dates[i].slice(8, 10))))}
          detail={(i) => stats.perDay[i].cars + " cars out"}
        />
      </div>

      <div className="min-w-0 rounded-[10px] border border-[#e5e5e5] bg-white p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <strong className="text-[15px]">By vehicle</strong>
          <span className="flex flex-wrap items-center gap-3 text-xs text-[#595959]">
            <span className="flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: C.bar }} /> Saloon
            </span>
            <span className="flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: C.suv }} /> SUV & 4x4
            </span>
            <span className="flex items-center gap-1.5">
              <span className="inline-block h-3 w-0.5" style={{ background: C.ink }} /> Target to date ({Math.round(targetToDate * 10) / 10} days)
            </span>
          </span>
        </div>
        <div className="relative mt-2 overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-[#e5e5e5] text-[13px] text-[#595959]">
                <th className="px-2 py-1.5 font-semibold">Vehicle</th>
                <th className="px-2 py-1.5 font-semibold">Days out</th>
                <th className="w-[28%] px-2 py-1.5 font-semibold">Utilisation</th>
                <th className="px-2 py-1.5 text-right font-semibold">Income</th>
                <th className="px-2 py-1.5 text-right font-semibold">Per hire day</th>
                <th className="px-2 py-1.5 text-right font-semibold">Maintenance</th>
                <th className="px-2 py-1.5 text-right font-semibold">Odometer</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ v, days, income, insuranceDays }) => {
                const u = stats.reportDays ? days / stats.reportDays : 0;
                const color = group(v.category) === "saloon" ? C.bar : C.suv;
                return (
                  <tr key={v.id} data-perf-row={v.plate} className={"border-b border-[#f0efec] align-middle" + (insuranceDays ? " bg-[#eef3fd]" : "")}>
                    <td className="px-2 py-1.5">
                      <strong>{v.plate}</strong> <span className="text-[#595959]">{v.model}</span>
                      {insuranceDays > 0 && (
                        <span data-insurance-days className="ml-1.5 whitespace-nowrap rounded-[10px] border border-[#aecbfa] bg-[#e8f0fe] px-2 py-0.5 text-[11px] font-bold text-[#174ea6]">
                          Insurance · {insuranceDays} {insuranceDays === 1 ? "day" : "days"}
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-1.5 tabular-nums">{days}</td>
                    <td className="px-2 py-1.5">
                      <div className="flex items-center gap-2" title={days + " of " + stats.reportDays + " days"}>
                        <div className="relative h-2.5 flex-1 rounded-full" style={{ background: C.track }}>
                          <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: Math.min(100, u * 100) + "%", background: color }} />
                          {stats.reportDays > 0 && (
                            <div
                              className="absolute -top-1 h-[18px] w-0.5"
                              style={{ left: UTILISATION_TARGET * 100 + "%", background: C.ink }}
                              aria-hidden="true"
                            />
                          )}
                        </div>
                        <span className="w-10 text-right text-[13px] tabular-nums">{stats.reportDays ? pct(u) : "–"}</span>
                      </div>
                    </td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{ksh(Math.round(income))}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{days ? ksh(Math.round(income / days)) : "–"}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{maintenanceFor(v.plate)}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums text-[#595959]">{v.km ? v.km.toLocaleString("en-US") + " km" : "–"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div className="min-w-0 rounded-[10px] border border-[#e5e5e5] bg-white p-4">
        <strong className="text-[15px]">{year} by month</strong>
        <div className="relative mt-2 overflow-x-auto">
          <table className="w-full min-w-[620px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-[#e5e5e5] text-[13px] text-[#595959]">
                <th className="px-2 py-1.5 font-semibold">Month</th>
                <th className="px-2 py-1.5 text-right font-semibold">Income, net of VAT</th>
                <th className="px-2 py-1.5 text-right font-semibold">Hire days</th>
                <th className="px-2 py-1.5 text-right font-semibold">Per hire day</th>
                <th className="px-2 py-1.5 text-right font-semibold">Saloons</th>
                <th className="px-2 py-1.5 text-right font-semibold">SUV & 4x4</th>
              </tr>
            </thead>
            <tbody>
              {months.map((m) => (
                <tr
                  key={m.month}
                  onClick={() => m.reportDays && chooseMonth(year, m.month)}
                  className={
                    "border-b border-[#f0efec] " +
                    (monthPeriod(year, m.month, today).start === from && monthPeriod(year, m.month, today).end === to
                      ? "bg-[#f5f5f3] font-bold"
                      : m.reportDays
                        ? "cursor-pointer hover:bg-[#fafaf8]"
                        : "text-[#9a9a9a]")
                  }
                >
                  <td className="px-2 py-1.5">{MONTH_NAMES[m.month]}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{m.reportDays ? ksh(Math.round(m.income)) : "–"}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{m.reportDays ? m.hireDays : "–"}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{m.hireDays ? ksh(Math.round(m.income / m.hireDays)) : "–"}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{m.reportDays ? pct(m.util.saloon) : "–"}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{m.reportDays ? pct(m.util.suv) : "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Month tabs, like the spreadsheet's sheet tabs */}
      <div className="flex flex-wrap gap-1.5 border-t border-[#e5e5e5] pt-3" role="tablist" aria-label="Choose a month">
        {MONTHS.map((label, m) => {
          const disabled = !months[m] || months[m].reportDays === 0;
          return (
            <button
              key={label}
              type="button"
              role="tab"
              aria-selected={monthPeriod(year, m, today).start === from && monthPeriod(year, m, today).end === to}
              disabled={disabled}
              onClick={() => chooseMonth(year, m)}
              className={
                "min-h-[36px] min-w-[52px] rounded-md border px-3 text-[13px] font-bold " +
                (monthPeriod(year, m, today).start === from && monthPeriod(year, m, today).end === to
                  ? "border-[#171717] bg-[#171717] text-white"
                  : disabled
                    ? "cursor-not-allowed border-[#e5e5e5] bg-white text-[#b5b5b0]"
                    : "border-[#dadce0] bg-white text-[#171717] hover:bg-[#f5f5f3]")
              }
            >
              {label}
            </button>
          );
        })}
      </div>
      </>
      )}
      <p className="text-xs text-[#595959]">
        From held and paid bookings on this desk. Income is the hire and collision damage waiver charges net of 16% VAT, spread over the
        hire days; delivery charges are not included. Maintenance is the workshop invoice total for cars in the hire fleet, counted on
        the day each job left the workshop (or the day it came in, if it has not left). Utilisation is days out divided by vehicles × days
        so far, and still includes days a car was in the workshop. Targets: {pct(UTILISATION_TARGET)} utilisation, {ksh(DAILY_REVENUE_TARGET.saloon)} a day per
        saloon and {ksh(DAILY_REVENUE_TARGET.suv)} per SUV or 4x4, as in the hire analysis spreadsheet.
      </p>
    </div>
  );
}
