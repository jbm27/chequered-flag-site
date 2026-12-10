"use client";

import React, { useEffect, useMemo, useState } from "react";
import { ksh } from "../lib/hire";
import { MONTH_NAMES, monthStats, type ReportCorrection, type WorkshopDays, type YearData } from "../lib/performance";

// The accountant's sheet (Performance → Accountant's sheet, Homer 9 Dec 2026). A month like Joyce's own workbook:
// every car and day as in / out / ws with the income. Click a day to correct it. Corrections never change the
// bookings; they change the figures in the Performance section and the downloaded report, which lists them.

type Cell = { status: "in" | "out" | "ws"; income: number | null; fix: ReportCorrection | null };

const tone: Record<Cell["status"], string> = {
  out: "bg-[#d9ead3]",
  ws: "bg-[#fce5cd] font-bold",
  in: "bg-white text-[#8c8c8c]",
};

export default function DeskAccountSheet({ data, startMonth, onSaved }: { data: YearData; startMonth: number; onSaved: () => Promise<void> }) {
  const [month, setMonth] = useState(startMonth);
  const [workshop, setWorkshop] = useState<WorkshopDays | null>(null);
  const [pick, setPick] = useState<{ vehicleId: string; day: string } | null>(null);
  const [form, setForm] = useState({ status: "", income: "", comment: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let live = true;
    fetch("/api/hire/staff/performance/workshop?year=" + data.year, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => live && setWorkshop(body))
      .catch(() => live && setWorkshop(null));
    return () => {
      live = false;
    };
  }, [data.year]);

  const stats = monthStats(data, month);
  const days = Array.from({ length: stats.reportDays }, (_, i) => i);
  const startIdx = (Date.UTC(data.year, month, 1) - Date.UTC(data.year, 0, 1)) / 864e5;
  const iso = (i: number) => new Date(Date.UTC(data.year, month, i + 1)).toISOString().slice(0, 10);
  const fixes = useMemo(() => {
    const map = new Map<string, ReportCorrection>();
    (data.corrections || []).forEach((c) => map.set(c.vehicleId + "|" + c.day, c));
    return map;
  }, [data.corrections]);
  // Insurance company bookings are shown blue (Homer, 10 Dec 2026).
  const insuredSets = useMemo(
    () => Object.fromEntries(Object.entries(data.insurance || {}).map(([id, list]) => [id, new Set(list)])),
    [data.insurance],
  );
  const insured = (vehicleId: string, i: number) => Boolean(insuredSets[vehicleId]?.has(startIdx + i));
  const vehicles = [...data.vehicles].sort((a, b) => (a.category === "saloon" ? 0 : 1) - (b.category === "saloon" ? 0 : 1));

  const cellOf = (vehicleId: string, plate: string, i: number): Cell => {
    const day = iso(i);
    const fix = fixes.get(vehicleId + "|" + day) || null;
    const value = data.days[vehicleId]?.[startIdx + i];
    if (fix?.status === "ws") return { status: "ws", income: null, fix };
    if (value !== null && value !== undefined) return { status: "out", income: value, fix };
    if (!fix?.status && workshop?.byPlate[plate]?.includes(day)) return { status: "ws", income: null, fix };
    return { status: "in", income: null, fix };
  };

  function open(vehicleId: string, i: number) {
    const day = iso(i);
    const fix = fixes.get(vehicleId + "|" + day);
    setPick({ vehicleId, day });
    setForm({ status: fix?.status || "", income: fix?.income !== null && fix?.income !== undefined ? String(fix.income) : "", comment: fix?.comment || "" });
    setError("");
    setNotice("");
  }

  async function save(clear = false) {
    if (!pick) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/hire/staff/performance/corrections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(clear ? { ...pick, status: "", income: "", comment: "" } : { ...pick, ...form }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "The change could not be saved.");
      await onSaved();
      setNotice(clear ? "Correction removed: back to the booked figures." : "Saved.");
      if (clear) setForm({ status: "", income: "", comment: "" });
    } catch (err) {
      setError(err instanceof Error ? err.message : "The change could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  const picked = pick ? vehicles.find((v) => v.id === pick.vehicleId) : null;
  const pickedFix = pick ? fixes.get(pick.vehicleId + "|" + pick.day) : undefined;
  const pickedIndex = pick ? Number(pick.day.slice(8, 10)) - 1 : -1;
  const booked = pick && picked
    ? pickedFix
      ? pickedFix.booked
      : { out: data.days[picked.id]?.[startIdx + pickedIndex] != null, income: data.days[picked.id]?.[startIdx + pickedIndex] ?? null }
    : null;
  const monthFixes = (data.corrections || []).filter((c) => Number(c.day.slice(5, 7)) - 1 === month);

  return (
    <div className="mt-3 rounded-xl border border-[#e5e5e5] bg-white p-4" data-account-sheet>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <strong className="text-[16px]">Accountant&apos;s sheet</strong>
          <p className="text-[13px] text-[#595959]">
            Click any day to correct it. The bookings are not changed; the figures here, in Performance and in the report are.
            Corrected days have a yellow border. Days out on an insurance company booking are blue.
          </p>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <span className="text-[#595959]">Month</span>
          <select id="sheetMonth" value={month} onChange={(e) => { setMonth(Number(e.target.value)); setPick(null); }} className="h-10 rounded-lg border border-[#c8c8c8] bg-white px-2 text-sm">
            {MONTH_NAMES.map((name, m) =>
              monthStats(data, m).reportDays > 0 ? (
                <option key={m} value={m}>
                  {name} {data.year}
                </option>
              ) : null,
            )}
          </select>
        </label>
      </div>

      {!stats.reportDays ? (
        <p className="mt-3 text-sm text-[#595959]">No days to show for this month yet.</p>
      ) : (
        <div className="mt-3 max-h-[560px] overflow-auto rounded-lg border border-[#ecece8]">
          <table className="border-collapse text-[11px]">
            <thead className="sticky top-0 z-10 bg-[#f2f2f0]">
              <tr>
                <th className="sticky left-0 z-20 bg-[#f2f2f0] px-2 py-1.5 text-left">Vehicle</th>
                {days.map((i) => (
                  <th key={i} className="min-w-[54px] px-1 py-1.5 text-center">{i + 1}</th>
                ))}
                <th className="px-2 py-1.5 text-right">Days out</th>
                <th className="px-2 py-1.5 text-right">Income</th>
              </tr>
            </thead>
            <tbody>
              {vehicles.map((v) => {
                const cells = days.map((i) => cellOf(v.id, v.plate, i));
                return (
                  <tr key={v.id} className="border-t border-[#ecece8]">
                    <th className="sticky left-0 z-[5] whitespace-nowrap bg-white px-2 py-1 text-left font-bold">{v.plate}</th>
                    {cells.map((c, i) => {
                      const chosen = pick?.vehicleId === v.id && pick.day === iso(i);
                      return (
                        <td key={i} className="p-0.5">
                          <button
                            type="button"
                            data-cell={v.plate + "|" + (i + 1)}
                            title={c.fix ? "Corrected by " + c.fix.by + (c.fix.comment ? ": " + c.fix.comment : "") : "Click to correct"}
                            onClick={() => open(v.id, i)}
                            className={
                              "block w-full rounded px-0.5 py-0.5 text-center leading-tight " +
                              (c.status === "out" && insured(v.id, i) ? "bg-[#d2e3fc] text-[#0b3a8a]" : tone[c.status]) +
                              (c.fix ? " outline outline-2 outline-[#e0b400]" : "") +
                              (chosen ? " ring-2 ring-[#171717]" : "")
                            }
                          >
                            {c.status}
                            <span className="block text-[10px] text-[#3c3c3c]">{c.income !== null ? Math.round(c.income).toLocaleString("en-US") : " "}</span>
                          </button>
                        </td>
                      );
                    })}
                    <td className="px-2 text-right font-bold">{cells.filter((c) => c.status === "out").length}</td>
                    <td className="whitespace-nowrap px-2 text-right">{ksh(Math.round(cells.reduce((sum, c) => sum + (c.income || 0), 0)))}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {pick && picked && booked && (
        <div className="mt-3 rounded-lg border border-[#dadce0] bg-[#fafaf8] p-3 text-sm" data-correction-form>
          <strong>
            {picked.plate} {picked.model} · {new Date(pick.day + "T00:00:00Z").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}
          </strong>
          <p className="text-[13px] text-[#595959]">
            From the bookings: {booked.out ? "out, " + ksh(Math.round(booked.income || 0)) + " net of VAT" : "not out"}.
            {pickedFix ? " Corrected by " + pickedFix.by + " on " + new Date(pickedFix.at).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Africa/Nairobi" }) + "." : ""}
          </p>
          <div className="mt-2 grid gap-2.5 [grid-template-columns:repeat(auto-fit,minmax(170px,1fr))]">
            <label className="text-[13px] text-[#595959]">
              Status
              <select id="fixStatus" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value, income: e.target.value === "in" || e.target.value === "ws" ? "" : form.income })} className="mt-1 block h-10 w-full rounded-lg border border-[#c8c8c8] bg-white px-2 text-sm text-[#171717]">
                <option value="">As booked</option>
                <option value="out">out (on hire)</option>
                <option value="in">in (at the yard)</option>
                <option value="ws">ws (in the workshop)</option>
              </select>
            </label>
            <label className="text-[13px] text-[#595959]">
              Income net of VAT (KSh)
              <input
                id="fixIncome"
                inputMode="decimal"
                value={form.income}
                disabled={form.status === "in" || form.status === "ws"}
                onChange={(e) => setForm({ ...form, income: e.target.value })}
                placeholder={booked.income !== null ? "As booked: " + Math.round(booked.income) : "e.g. 2586"}
                className="mt-1 block h-10 w-full rounded-lg border border-[#c8c8c8] bg-white px-3 text-sm text-[#171717] disabled:bg-[#f2f2f0]"
              />
            </label>
            <label className="text-[13px] text-[#595959] [grid-column:span_2]">
              Comment
              <input id="fixComment" value={form.comment} onChange={(e) => setForm({ ...form, comment: e.target.value })} placeholder="e.g. invoice 23170 was for 3 days, not 2" className="mt-1 block h-10 w-full rounded-lg border border-[#c8c8c8] bg-white px-3 text-sm text-[#171717]" />
            </label>
          </div>
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <button type="button" disabled={busy} onClick={() => save()} className="inline-flex min-h-[38px] items-center rounded-lg bg-[#171717] px-4 text-[13px] font-bold text-white disabled:opacity-50">
              {busy ? "Saving…" : "Save correction"}
            </button>
            {pickedFix && (
              <button type="button" disabled={busy} onClick={() => save(true)} className="inline-flex min-h-[38px] items-center rounded-lg border border-[#dadce0] bg-white px-4 text-[13px] font-bold">
                Back to booked figures
              </button>
            )}
            <button type="button" onClick={() => setPick(null)} className="text-[13px] underline">
              Close
            </button>
            {notice && <span className="text-[13px] font-bold text-[#188038]">{notice}</span>}
            {error && <span className="text-[13px] font-bold text-[#a50e0e]">{error}</span>}
          </div>
        </div>
      )}

      {monthFixes.length > 0 && (
        <div className="mt-3">
          <strong className="text-[13px] uppercase tracking-[1px] text-[#595959]">Corrections this month ({monthFixes.length})</strong>
          <ul className="mt-1 grid gap-1 text-[13px]">
            {monthFixes.map((c) => {
              const v = data.vehicles.find((x) => x.id === c.vehicleId);
              return (
                <li key={c.vehicleId + c.day}>
                  {Number(c.day.slice(8, 10))} {MONTH_NAMES[month].slice(0, 3)} · <strong>{v?.plate || c.vehicleId}</strong> · {describe(c)}
                  {c.comment ? " · “" + c.comment + "”" : ""} <span className="text-[#595959]">({c.by})</span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

export function describe(c: ReportCorrection) {
  const was = c.booked.out ? "out " + ksh(Math.round(c.booked.income || 0)) : "not out";
  const now = c.status === "in" ? "in" : c.status === "ws" ? "ws" : "out " + ksh(Math.round(c.income ?? c.booked.income ?? 0));
  return c.status === null && c.income === null ? "comment only" : "booked " + was + " → " + now;
}
