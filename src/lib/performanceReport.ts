// Performance report downloads (owners only): PDF, Word (.docx) or Excel (.xlsx) for the chosen months.
// A summary of the chosen months comes first, then each month as in the accountant's workbook: usage calendar,
// income by vehicle and day, and performance statistics. Built in the browser.

import { assemblePdf, escape, widthOf, wrap, type BookingPdfData } from "./bookingPdf";
import { COMPANY, CONTACT } from "./contact";
import { zip } from "./zip";
import { CHART_COLORS, chartPng, chartXml, drawChart, drawingXml, type Chart, type Painter } from "./reportCharts";
import {
  DAILY_REVENUE_TARGET,
  MONTH_NAMES,
  MONTHS,
  UTILISATION_TARGET,
  group,
  invoiceStats,
  monthStats,
  type MonthStats,
  type PerfVehicle,
  type WorkshopDays,
  type YearData,
} from "./performance";

type Num = { n: number; f: "ksh" | "int" | "pct" | "dec" };
type Cell = string | Num | null;
// compact: a wide day-by-day grid (small print, narrow day columns).
type Table = { columns: string[]; rows: Cell[][]; totals?: Cell[][]; compact?: boolean };
type Section = { heading: string; note?: string; table: Table };
type Block = { name: string; heading: string; subtitle: string; sections: Section[]; wide?: boolean; charts?: Chart[] };
export type Report = { title: string; subtitle: string; sample: boolean; generated: string; blocks: Block[] };

const ksh = (n: number): Num => ({ n: Math.round(n), f: "ksh" });
const int = (n: number): Num => ({ n: Math.round(n), f: "int" });
const dec = (n: number): Num => ({ n: Math.round(n * 10) / 10, f: "dec" });
const pct = (n: number): Cell => (Number.isFinite(n) ? { n, f: "pct" } : "–");

export function cellText(cell: Cell) {
  if (cell === null) return "";
  if (typeof cell === "string") return cell;
  if (cell.f === "pct") return Math.round(cell.n * 100) + "%";
  if (cell.f === "ksh") return "KSh " + cell.n.toLocaleString("en-US");
  if (cell.f === "dec") return cell.n.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  return cell.n.toLocaleString("en-US");
}

function monthTitle(s: MonthStats, year: number) {
  const name = MONTH_NAMES[s.month] + " " + year;
  return s.reportDays < s.dim ? name + " (to " + s.reportDays + " " + MONTH_NAMES[s.month] + ")" : name;
}

// Monthly report laid out like the accountant's "Car Hire Analysis" workbook (Homer, 8 Dec 2026): a usage calendar
// (in / out / ws for every vehicle and day), the income each vehicle made each day net of VAT, then the
// performance statistics against target. Hire days and income come straight from the bookings, so nothing is typed
// in twice; "ws" days come from the workshop system's job cards.
function vehicleLabel(v: PerfVehicle) {
  return v.plate + " " + v.model;
}

function monthBlock(data: YearData, s: MonthStats, workshop?: WorkshopDays): Block {
  const fleet = s.counts.saloon + s.counts.suv;
  const startIdx = (Date.UTC(data.year, s.month, 1) - Date.UTC(data.year, 0, 1)) / 864e5;
  const iso = (i: number) => new Date(Date.UTC(data.year, s.month, i + 1)).toISOString().slice(0, 10);
  const ordered = [...s.perVehicle].sort((a, b) => (group(a.v.category) === group(b.v.category) ? 0 : group(a.v.category) === "saloon" ? -1 : 1));
  // Workshop days from the job cards, then the accountant's corrections on top (in / out / ws for a day).
  const fixes = new Map((data.corrections || []).map((c) => [c.vehicleId + "|" + c.day, c]));
  const wsSet = (v: PerfVehicle) => {
    const set = new Set(workshop?.byPlate[v.plate] || []);
    for (const c of data.corrections || []) {
      if (c.vehicleId !== v.id) continue;
      if (c.status === "ws") set.add(c.day);
      else if (c.status) set.delete(c.day);
    }
    return set;
  };
  const mark = (v: PerfVehicle, i: number, text: string) => (fixes.has(v.id + "|" + iso(i)) ? text + "*" : text);
  const dayCols = Array.from({ length: s.dim }, (_, i) => String(i + 1));
  const targetToDate = UTILISATION_TARGET * s.reportDays;

  // Usage calendar
  const wsDays = { saloon: 0, suv: 0 };
  const outDays = { saloon: 0, suv: 0 };
  const perDayOut = Array.from({ length: s.dim }, () => 0);
  const usageRows: Cell[][] = ordered.map(({ v }) => {
    const list = data.days[v.id] || [];
    const ws = wsSet(v);
    let out = 0;
    let shop = 0;
    const cells: Cell[] = dayCols.map((_, i) => {
      if (i >= s.reportDays) return null;
      const value = list[startIdx + i];
      if (value !== null && value !== undefined) {
        out += 1;
        perDayOut[i] += 1;
        return mark(v, i, "out");
      }
      if (ws.has(iso(i))) {
        shop += 1;
        return mark(v, i, "ws");
      }
      return mark(v, i, "in");
    });
    wsDays[group(v.category)] += shop;
    outDays[group(v.category)] += out;
    return [vehicleLabel(v), ...cells, int(shop), int(out), dec(targetToDate)];
  });
  const blanks = (n: number) => Array.from({ length: n }, () => null as Cell);
  const usage: Table = {
    columns: ["Vehicle", ...dayCols, "Days in w/s", "Days out", "Target to date"],
    rows: usageRows,
    totals: [
      ["Total days out / day", ...perDayOut.map((n, i) => (i < s.reportDays ? int(n) : null)), int(wsDays.saloon + wsDays.suv), int(s.hireDays), dec(targetToDate * fleet)],
      ["Saloon car totals", ...blanks(s.dim), int(wsDays.saloon), int(outDays.saloon), dec(targetToDate * s.counts.saloon)],
      ["4x4 & SUV totals", ...blanks(s.dim), int(wsDays.suv), int(outDays.suv), dec(targetToDate * s.counts.suv)],
    ],
    compact: true,
  };

  // Income net of VAT, by vehicle and day
  const income: Table = {
    columns: ["Vehicle", ...dayCols, "Revenue per vehicle", "KM last recorded"],
    rows: ordered.map(({ v, income: total }) => {
      const list = data.days[v.id] || [];
      const cells: Cell[] = dayCols.map((_, i) => {
        const value = i < s.reportDays ? list[startIdx + i] : null;
        return value === null || value === undefined ? null : int(value);
      });
      return [vehicleLabel(v), ...cells, int(total), v.km === null ? null : int(v.km)];
    }),
    totals: [["Total", ...s.perDay.map((d, i) => (i < s.reportDays ? int(d.income) : null)), int(s.income), null]],
    compact: true,
  };

  // Performance statistics
  const statRow = (label: string, k: "saloon" | "suv"): Cell[] => {
    const count = s.counts[k];
    const target = DAILY_REVENUE_TARGET[k] * count * UTILISATION_TARGET * s.reportDays;
    const revenue = s.perVehicle.filter((row) => group(row.v.category) === k).reduce((sum, row) => sum + row.income, 0);
    const days = outDays[k];
    return [label, int(count), ksh(DAILY_REVENUE_TARGET[k]), ksh(target), ksh(revenue), pct(target ? revenue / target : NaN), int(days), pct(s.util[k]), days ? ksh(revenue / days) : "–", int(wsDays[k])];
  };
  const stats: Table = {
    columns: ["Vehicles", "No", "Daily revenue target", "Revenue target to date", "Revenue to date", "% of target revenue", "No of hire days", "Utilisation %", "Ave daily revenue", "Days in w/s"],
    rows: [statRow("Saloons", "saloon"), statRow("SUV & 4x4", "suv")],
    totals: [
      ["Total", int(fleet), null, ksh(s.targetIncome), ksh(s.income), pct(s.targetIncome ? s.income / s.targetIncome : NaN), int(s.hireDays), pct(s.util.all), s.hireDays ? ksh(s.income / s.hireDays) : "–", int(wsDays.saloon + wsDays.suv)],
    ],
  };

  const dayTarget = (DAILY_REVENUE_TARGET.saloon * s.counts.saloon + DAILY_REVENUE_TARGET.suv * s.counts.suv) * UTILISATION_TARGET;
  const toDate = <T,>(f: (i: number) => T) => dayCols.map((_, i) => (i < s.reportDays ? f(i) : null));
  const charts: Chart[] = [
    {
      title: "Cars out each day",
      categories: dayCols,
      bars: [{ name: "Cars out", values: toDate((i) => perDayOut[i]), color: CHART_COLORS.first }],
      target: { name: "Target (" + Math.round(UTILISATION_TARGET * 100) + "% of the fleet)", values: toDate(() => Math.round(fleet * UTILISATION_TARGET * 10) / 10) },
      fmt: "int",
    },
    {
      title: "Income each day, net of VAT",
      categories: dayCols,
      bars: [{ name: "Income", values: toDate((i) => Math.round(s.perDay[i].income)), color: CHART_COLORS.first }],
      target: { name: "Daily target", values: toDate(() => Math.round(dayTarget)) },
      fmt: "ksh",
    },
    {
      title: "Days out by vehicle",
      categories: ordered.map(({ v }) => v.plate),
      bars: [
        { name: "Saloons", values: usageRows.map((row, i) => (group(ordered[i].v.category) === "saloon" ? (row[s.dim + 2] as Num).n : null)), color: CHART_COLORS.first },
        { name: "SUV & 4x4", values: usageRows.map((row, i) => (group(ordered[i].v.category) === "suv" ? (row[s.dim + 2] as Num).n : null)), color: CHART_COLORS.second },
      ],
      target: { name: "Target to date", values: ordered.map(() => Math.round(targetToDate * 10) / 10) },
      fmt: "int",
      wide: true,
      overlap: true,
    },
  ];

  const monthFixes = (data.corrections || []).filter((c) => Number(c.day.slice(5, 7)) - 1 === s.month && Number(c.day.slice(0, 4)) === data.year);
  const plateOf = (id: string) => data.vehicles.find((v) => v.id === id)?.plate || id;
  const fixTable: Table = {
    columns: ["Date", "Vehicle", "From the bookings", "Changed to", "Comment", "By"],
    rows: monthFixes.map((c) => [
      Number(c.day.slice(8, 10)) + " " + MONTHS[s.month],
      plateOf(c.vehicleId),
      c.booked.out ? "out, " + cellText(ksh(c.booked.income || 0)) : "not out",
      c.status === "in" || c.status === "ws" ? c.status : c.status === null && c.income === null ? "(comment only)" : "out, " + cellText(ksh(c.income ?? c.booked.income ?? 0)),
      c.comment || "",
      c.by,
    ]),
  };

  const workshopNote =
    !workshop
      ? " Workshop days were not included in this download."
      : workshop.state === "unavailable"
        ? " The workshop system could not be reached for some vehicles, so their w/s days may be missing."
        : "";
  return {
    name: MONTHS[s.month] + " " + data.year,
    heading: monthTitle(s, data.year),
    subtitle:
      "Day of report: " + s.reportDays + " of " + s.dim + " · " + fleet + " vehicles · utilisation target " + Math.round(UTILISATION_TARGET * 100) + "%" +
      " (" + (Math.round(fleet * UTILISATION_TARGET * 10) / 10) + " vehicles out a day)",
    wide: true,
    charts,
    sections: [
      {
        heading: "Car hire usage calendar",
        note: "out = on hire, in = at the yard, ws = in the workshop." + workshopNote,
        table: usage,
      },
      {
        heading: "Income net of VAT (actual invoices)",
        note: "Hire and collision damage waiver from each booking, net of 16% VAT, spread over its hire days. Delivery is not included.",
        table: income,
      },
      ...(monthFixes.length
        ? [{ heading: "Corrections by the accountant", note: "Days marked * in the calendar were corrected on the desk (Accountant's sheet). The bookings themselves are unchanged.", table: fixTable }]
        : []),
      {
        heading: "Performance statistics",
        note: "Targets: KSh 2,500 a day per saloon and KSh 8,500 a day per SUV or 4x4, at " + Math.round(UTILISATION_TARGET * 100) + "% utilisation.",
        table: stats,
      },
    ],
  };
}

// Earned (the income above) next to invoiced (Homer, 10 Dec 2026), so the report can be matched to the accounts.
function billingSection(data: YearData, stats: MonthStats[], sample: boolean): Section[] {
  if (sample || !data.invoicingStart) return [];
  const pad = (n: number) => String(n).padStart(2, "0");
  const rows = stats.map((s) => {
    const from = data.year + "-" + pad(s.month + 1) + "-01";
    const to = data.year + "-" + pad(s.month + 1) + "-" + pad(s.dim);
    const b = invoiceStats({ [data.year]: data }, from, to);
    return [
      monthTitle(s, data.year),
      ksh(s.income),
      b ? ksh(b.invoiced) : "–",
      b ? ksh(b.unbilled) : "–",
      b ? int(b.unbilledDays) : "–",
      int(s.insuranceDays),
      ksh(s.insuranceIncome),
    ] as Cell[];
  });
  return [
    {
      heading: "Earned and invoiced",
      note:
        "Earned counts each day a car is out. Invoiced counts the final invoice date, as the accounts do; insurance companies are invoiced when the car comes back, so a hire over a month end is earned in both months but invoiced in the second. Earned, not invoiced yet is at the month end (or today). All net of VAT, without delivery charges.",
      table: {
        columns: ["Month", "Earned", "Invoiced", "Earned, not invoiced yet", "Days not invoiced", "Insurance days", "Insurance earned"],
        rows,
      },
    },
  ];
}

export function buildReport(data: YearData, months: number[], sample: boolean, workshop?: WorkshopDays): Report {
  const stats = months
    .slice()
    .sort((a, b) => a - b)
    .map((m) => monthStats(data, m))
    .filter((s) => s.reportDays > 0);
  const blocks = stats.map((s) => monthBlock(data, s, workshop));
  if (stats.length) {
    const sum = (f: (s: MonthStats) => number) => stats.reduce((acc, s) => acc + f(s), 0);
    const income = sum((s) => s.income);
    const target = sum((s) => s.targetIncome);
    const days = sum((s) => s.hireDays);
    const capacity = (k: "saloon" | "suv") => sum((s) => s.counts[k] * s.reportDays);
    const daysBy = (k: "saloon" | "suv") =>
      sum((s) => s.perVehicle.filter((row) => group(row.v.category) === k).reduce((acc, row) => acc + row.days, 0));
    const monthNames = stats.map((s) => MONTHS[s.month]);
    blocks.unshift({
      name: "Summary",
      heading: "Summary",
      subtitle: stats.map((s) => MONTHS[s.month]).join(", ") + " " + data.year,
      charts: [
        {
          title: "Car hire income by month, net of VAT",
          categories: monthNames,
          bars: [{ name: "Income", values: stats.map((s) => Math.round(s.income)), color: CHART_COLORS.first }],
          target: { name: "Target", values: stats.map((s) => Math.round(s.targetIncome)) },
          fmt: "ksh",
        },
        {
          title: "Days out by month",
          categories: monthNames,
          bars: [{ name: "Days out", values: stats.map((s) => s.hireDays), color: CHART_COLORS.first }],
          fmt: "int",
        },
        {
          title: "Vehicle utilisation by month",
          categories: monthNames,
          bars: [
            { name: "Saloons", values: stats.map((s) => (Number.isFinite(s.util.saloon) ? s.util.saloon : null)), color: CHART_COLORS.first },
            { name: "SUV & 4x4", values: stats.map((s) => (Number.isFinite(s.util.suv) ? s.util.suv : null)), color: CHART_COLORS.second },
          ],
          target: { name: "Target " + Math.round(UTILISATION_TARGET * 100) + "%", values: stats.map(() => UTILISATION_TARGET) },
          fmt: "pct",
          wide: true,
        },
      ],
      sections: [
        {
          heading: "Month by month",
          table: {
            columns: ["Month", "Total car hire income", "Total days out", "Average income per hire day", "Saloons utilisation", "SUV utilisation", "Target income", "% of target"],
            rows: stats.map((s) => [
              monthTitle(s, data.year),
              ksh(s.income),
              int(s.hireDays),
              s.hireDays ? ksh(s.income / s.hireDays) : "–",
              pct(s.util.saloon),
              pct(s.util.suv),
              ksh(s.targetIncome),
              pct(s.targetIncome ? s.income / s.targetIncome : NaN),
            ]),
            totals: stats.length > 1 ? [[
              "Total",
              ksh(income),
              int(days),
              days ? ksh(income / days) : "–",
              pct(capacity("saloon") ? daysBy("saloon") / capacity("saloon") : NaN),
              pct(capacity("suv") ? daysBy("suv") / capacity("suv") : NaN),
              ksh(target),
              pct(target ? income / target : NaN),
            ]] : undefined,
          },
        },
        ...billingSection(data, stats, sample),
      ],
    });
  }
  const consecutive = stats.every((s, i) => i === 0 || s.month === stats[i - 1].month + 1);
  const label =
    stats.length === 1
      ? monthTitle(stats[0], data.year)
      : !stats.length
        ? ""
        : consecutive
          ? MONTHS[stats[0].month] + " to " + MONTHS[stats[stats.length - 1].month] + " " + data.year
          : stats.map((s) => MONTHS[s.month]).join(", ") + " " + data.year;
  return {
    title: "Car hire performance",
    subtitle: label,
    sample,
    generated: new Date().toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Nairobi" }),
    blocks,
  };
}

export function reportFileName(report: Report, ext: string) {
  return ("Chequered-Flag-performance-" + report.subtitle.replace(/\(.*?\)/g, "").replace(/,/g, "").trim().replace(/\s+/g, "-") + (report.sample ? "-SAMPLE" : "") + "." + ext).replace(/-+/g, "-");
}

const NOTE =
  "From held and paid bookings on the hire desk. Income is the hire and collision damage waiver charges net of 16% VAT, spread over the hire days; delivery charges are not included. Utilisation is days out divided by vehicles × days. Workshop (ws) days are read from the workshop system's job cards, date in to date out; a day on hire counts as out.";
const SAMPLE = "SAMPLE FIGURES - NOT REAL. Made up to show the layout.";

// ---------- Excel (.xlsx) ----------

function xml(text: string) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function colName(index: number) {
  let name = "";
  let n = index + 1;
  while (n > 0) {
    const r = (n - 1) % 26;
    name = String.fromCharCode(65 + r) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

// Styles: 0 normal, 1 bold, 2 KSh, 3 %, 4 whole number, 5 header, 6 title, 7 bold KSh, 8 bold %, 9 bold number,
// 10 grey note, 11 header (wrapped, centred), 12 "out", 13 "ws", 14 "in", 15 one decimal, 16 bold one decimal
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="2"><numFmt numFmtId="164" formatCode="&quot;KSh &quot;#,##0"/><numFmt numFmtId="165" formatCode="0.0"/></numFmts>
<fonts count="5"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="15"/><name val="Calibri"/></font><font><i/><sz val="10"/><color rgb="FF595959"/><name val="Calibri"/></font><font><sz val="11"/><color rgb="FF8C8C8C"/><name val="Calibri"/></font></fonts>
<fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF2F2F0"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFD9EAD3"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFCE5CD"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FF999999"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="17">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="9" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="164" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
<xf numFmtId="9" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
<xf numFmtId="3" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="0" fillId="3" borderId="0" xfId="0" applyFill="1" applyAlignment="1"><alignment horizontal="center"/></xf>
<xf numFmtId="0" fontId="1" fillId="4" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center"/></xf>
<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center"/></xf>
<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="165" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

type Anchor = { fromCol: number; fromRow: number; toCol: number; toRow: number };

function sheetXml(report: Report, block: Block): { xml: string; anchors: Anchor[] } {
  const rows: string[] = [];
  const merges: string[] = [];
  let r = 0;
  // On a wide (day-by-day) sheet the columns are narrow, so ordinary tables spread each column over three cells.
  const span = block.wide ? 3 : 1;
  const put = (cells: { v: Cell; s: number }[], spread = 1, height?: number) => {
    r += 1;
    const xmlCells = cells
      .map((c, i) => {
        const col = i === 0 ? 0 : 1 + (i - 1) * spread;
        const ref = colName(col) + r;
        if (spread > 1 && i > 0) merges.push(`<mergeCell ref="${ref}:${colName(col + spread - 1)}${r}"/>`);
        if (c.v === null || c.v === "") return c.s === 5 || c.s === 11 ? `<c r="${ref}" s="${c.s}"/>` : "";
        if (typeof c.v === "string") return `<c r="${ref}" t="inlineStr" s="${c.s}"><is><t xml:space="preserve">${xml(c.v)}</t></is></c>`;
        return `<c r="${ref}" s="${c.s}"><v>${c.v.f === "pct" ? c.v.n.toFixed(4) : c.v.n}</v></c>`;
      })
      .join("");
    rows.push(`<row r="${r}"${height ? ` ht="${height}" customHeight="1"` : ""}>${xmlCells}</row>`);
  };
  const style = (cell: Cell, bold: boolean) => {
    const plain = typeof cell === "string" ? cell.replace(/\*$/, "") : cell;
    if (plain === "out") return 12;
    if (plain === "ws") return 13;
    if (plain === "in") return 14;
    if (!cell || typeof cell === "string") return bold ? 1 : 0;
    if (cell.f === "ksh") return bold ? 7 : 2;
    if (cell.f === "pct") return bold ? 8 : 3;
    if (cell.f === "dec") return bold ? 16 : 15;
    return bold ? 9 : 4;
  };

  put([{ v: report.title + " · " + block.heading, s: 6 }]);
  put([{ v: block.subtitle, s: 0 }]);
  if (report.sample) put([{ v: SAMPLE, s: 1 }]);
  put([]);
  let dayCount = 0;
  for (const section of block.sections) {
    const t = section.table;
    const spread = t.compact ? 1 : span;
    if (t.compact) dayCount = Math.max(dayCount, t.columns.filter((c) => /^\d+$/.test(c)).length);
    put([{ v: section.heading, s: 1 }]);
    if (section.note) put([{ v: section.note, s: 10 }]);
    put(t.columns.map((label, i) => ({ v: label, s: block.wide && i > 0 ? 11 : 5 })), spread, block.wide ? 30 : undefined);
    for (const row of t.rows) put(row.map((cell) => ({ v: cell, s: style(cell, false) })), spread);
    for (const row of t.totals || []) put(row.map((cell) => ({ v: cell, s: style(cell, true) })), spread);
    put([]);
  }
  put([{ v: NOTE, s: 10 }]);
  put([{ v: "The Chequered Flag Ltd · made " + report.generated + " · confidential", s: 10 }]);
  // Charts below everything: two side by side, a wide one across the whole width.
  const anchors: Anchor[] = [];
  if (block.charts?.length) {
    put([]);
    put([{ v: "Charts", s: 1 }]);
    const lastCol = block.wide ? 1 + dayCount + 3 : 8;
    const half = Math.round(lastCol / 2);
    let row = r + 1;
    let side = 0;
    for (const chart of block.charts) {
      if (chart.wide && side === 1) {
        row += 20;
        side = 0;
      }
      if (chart.wide) {
        anchors.push({ fromCol: 0, fromRow: row, toCol: lastCol, toRow: row + 20 });
        row += 21;
        continue;
      }
      anchors.push({ fromCol: side ? half : 0, fromRow: row, toCol: side ? lastCol : half, toRow: row + 20 });
      if (side) row += 21;
      side = side ? 0 : 1;
    }
  }
  const widths = block.wide
    ? [26, ...Array.from({ length: dayCount }, () => 8.5), 11, 11, 11]
    : [30, 18, 18, 18, 16, 16, 14, 14];
  const xmlText = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>${
    block.wide ? '<sheetViews><sheetView workbookViewId="0"><pane xSplit="1" topLeftCell="B1" activePane="topRight" state="frozen"/></sheetView></sheetViews>' : ""
  }<cols>${widths
    .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
    .join("")}</cols><sheetData>${rows.join("")}</sheetData>${
    merges.length ? `<mergeCells count="${merges.length}">${merges.join("")}</mergeCells>` : ""
  }<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>${anchors.length ? '<drawing r:id="rId1"/>' : ""}</worksheet>`;
  return { xml: xmlText, anchors };
}

export function reportXlsx(report: Report): Uint8Array {
  let chartNo = 0;
  const sheets = report.blocks.map((block, i) => {
    const { xml: sheet, anchors } = sheetXml(report, block);
    const charts = (block.charts || []).slice(0, anchors.length).map((chart) => ({ chart, n: ++chartNo }));
    return { name: block.name.replace(/[\\/?*[\]:]/g, "").slice(0, 31), xml: sheet, id: i + 1, anchors, charts };
  });
  const drawn = sheets.filter((s) => s.charts.length);
  const chartFiles = drawn.flatMap((s) => [
    { name: "xl/worksheets/_rels/sheet" + s.id + ".xml.rels", text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing${s.id}.xml"/></Relationships>` },
    { name: "xl/drawings/drawing" + s.id + ".xml", text: drawingXml(s.anchors) },
    { name: "xl/drawings/_rels/drawing" + s.id + ".xml.rels", text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${s.charts
      .map((c, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart${c.n}.xml"/>`)
      .join("")}</Relationships>` },
    ...s.charts.map((c) => ({ name: "xl/charts/chart" + c.n + ".xml", text: chartXml(c.chart) })),
  ]);
  const chartTypes =
    drawn.map((s) => `<Override PartName="/xl/drawings/drawing${s.id}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`).join("") +
    drawn.flatMap((s) => s.charts).map((c) => `<Override PartName="/xl/charts/chart${c.n}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`).join("");
  return zip([
    {
      name: "[Content_Types].xml",
      text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets
        .map((s) => `<Override PartName="/xl/worksheets/sheet${s.id}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
        .join("")}${chartTypes}</Types>`,
    },
    {
      name: "_rels/.rels",
      text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    },
    {
      name: "xl/workbook.xml",
      text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets
        .map((s) => `<sheet name="${xml(s.name)}" sheetId="${s.id}" r:id="rId${s.id}"/>`)
        .join("")}</sheets></workbook>`,
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets
        .map((s) => `<Relationship Id="rId${s.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${s.id}.xml"/>`)
        .join("")}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    },
    { name: "xl/styles.xml", text: STYLES },
    ...sheets.map((s) => ({ name: "xl/worksheets/sheet" + s.id + ".xml", text: s.xml })),
    ...chartFiles,
  ]);
}

// ---------- Word (.docx) ----------

function run(text: string, opts: { bold?: boolean; size?: number; color?: string; italic?: boolean } = {}) {
  const props =
    (opts.bold ? "<w:b/>" : "") + (opts.italic ? "<w:i/>" : "") + (opts.color ? `<w:color w:val="${opts.color}"/>` : "") + (opts.size ? `<w:sz w:val="${opts.size}"/>` : "");
  return `<w:r>${props ? "<w:rPr>" + props + "</w:rPr>" : ""}<w:t xml:space="preserve">${xml(text)}</w:t></w:r>`;
}

function para(content: string, opts: { after?: number; before?: number; align?: "right" | "left" | "center"; pageBreak?: boolean } = {}) {
  const ppr =
    `<w:pPr>${opts.pageBreak ? "<w:pageBreakBefore/>" : ""}<w:spacing w:before="${opts.before ?? 0}" w:after="${opts.after ?? 80}"/>` +
    (opts.align === "right" ? '<w:jc w:val="right"/>' : opts.align === "center" ? '<w:jc w:val="center"/>' : "") + "</w:pPr>";
  return `<w:p>${ppr}${content}</w:p>`;
}

function docTable(table: Table) {
  const n = table.columns.length;
  const compact = Boolean(table.compact);
  let widths: number[];
  if (compact) {
    // Day columns narrow, the totals at the end a little wider.
    const first = 1500;
    const isDay = table.columns.map((c, i) => i > 0 && /^\d+$/.test(c));
    const units = isDay.reduce((sum, day, i) => sum + (i === 0 ? 0 : day ? 1 : 2.4), 0);
    const unit = (14570 - first) / units;
    widths = table.columns.map((_, i) => (i === 0 ? first : Math.floor(isDay[i] ? unit : unit * 2.4)));
  } else {
    const first = n > 6 ? 3000 : 3600;
    const rest = Math.floor((14570 - first) / (n - 1));
    widths = [first, ...Array.from({ length: n - 1 }, () => rest)];
  }
  const size = compact ? 10 : 18;
  const fill = (c: Cell, head?: boolean) => {
    const plain = typeof c === "string" ? c.replace(/\*$/, "") : c;
    return head ? "F2F2F0" : plain === "out" ? "D9EAD3" : plain === "ws" ? "FCE5CD" : "";
  };
  const cell = (c: Cell, i: number, opts: { bold?: boolean; head?: boolean }) => {
    const shade = fill(c, opts.head);
    const centre = compact && i > 0;
    return (
      `<w:tc><w:tcPr><w:tcW w:w="${widths[i]}" w:type="dxa"/>${shade ? `<w:shd w:val="clear" w:color="auto" w:fill="${shade}"/>` : ""}</w:tcPr>` +
      para(run(cellText(c), { bold: opts.bold || opts.head || c === "ws", size, color: c === "in" ? "8C8C8C" : undefined }), {
        after: 0,
        align: centre ? "center" : i > 0 && (opts.head || (c !== null && typeof c !== "string")) ? "right" : "left",
      }) +
      "</w:tc>"
    );
  };
  const row = (cells: Cell[], opts: { bold?: boolean; head?: boolean }) =>
    `<w:tr>${opts.head ? "<w:trPr><w:tblHeader/></w:trPr>" : ""}${cells.map((c, i) => cell(c, i, opts)).join("")}</w:tr>`;
  const margin = compact ? 15 : 80;
  return (
    `<w:tbl><w:tblPr><w:tblW w:w="14570" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblBorders><w:top w:val="single" w:sz="4" w:color="BBBBBB"/><w:bottom w:val="single" w:sz="4" w:color="BBBBBB"/><w:insideH w:val="single" w:sz="2" w:color="DDDDDD"/>${compact ? '<w:insideV w:val="single" w:sz="2" w:color="EEEEEE"/>' : ""}</w:tblBorders><w:tblCellMar><w:left w:w="${margin}" w:type="dxa"/><w:right w:w="${margin}" w:type="dxa"/></w:tblCellMar></w:tblPr>` +
    `<w:tblGrid>${widths.map((w) => `<w:gridCol w:w="${w}"/>`).join("")}</w:tblGrid>` +
    row(table.columns, { head: true }) +
    table.rows.map((r) => row(r, {})).join("") +
    (table.totals || []).map((r) => row(r, { bold: true })).join("") +
    "</w:tbl>"
  );
}

// A chart picture in Word (inline, so two half-width charts sit side by side).
function docPicture(rid: string, id: number, wPt: number, hPt: number) {
  const cx = Math.round(wPt * 12700);
  const cy = Math.round(hPt * 12700);
  return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="Chart ${id}"/><wp:cNvGraphicFramePr/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="chart${id}.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
}

export function reportDocx(report: Report): Uint8Array {
  const body: string[] = [];
  const pictures: { name: string; bytes: Uint8Array; rid: string }[] = [];
  const addCharts = (charts: Chart[]) => {
    const pageW = 728; // the text width in points (landscape A4 less margins)
    let row: string[] = [];
    const flush = () => {
      if (row.length) body.push(para(row.join(run(" ")), { after: 120 }));
      row = [];
    };
    for (const chart of charts) {
      const w = chart.wide ? pageW : pageW / 2 - 4;
      const h = chart.wide ? 220 : 200;
      const bytes = chartPng(chart, w, h);
      if (!bytes) continue;
      const n = pictures.length + 1;
      pictures.push({ name: "media/chart" + n + ".png", bytes, rid: "rIdC" + n });
      if (chart.wide) flush();
      row.push(docPicture("rIdC" + n, n, w, h));
      if (chart.wide || row.length === 2) flush();
    }
    flush();
  };
  body.push(para(run("THE CHEQUERED FLAG LTD", { bold: true, size: 20, color: "595959" }), { after: 40 }));
  body.push(para(run(report.title + ": " + report.subtitle, { bold: true, size: 36 }), { after: 60 }));
  body.push(para(run("Made " + report.generated + " · confidential", { size: 18, color: "595959" }), { after: 120 }));
  if (report.sample) body.push(para(run(SAMPLE, { bold: true, size: 22, color: "9B1C1C" }), { after: 160 }));
  report.blocks.forEach((block, index) => {
    body.push(para(run(block.heading, { bold: true, size: 30 }), { before: 120, after: 40, pageBreak: index > 0 }));
    body.push(para(run(block.subtitle, { size: 18, color: "595959" }), { after: 160 }));
    for (const section of block.sections) {
      body.push(para(run(section.heading, { bold: true, size: 24 }), { before: 200, after: 60 }));
      if (section.note) body.push(para(run(section.note, { italic: true, size: 17, color: "595959" }), { after: 80 }));
      body.push(docTable(section.table));
    }
    if (block.charts?.length) {
      body.push(para(run("Charts", { bold: true, size: 24 }), { before: 240, after: 80 }));
      addCharts(block.charts);
    }
  });
  body.push(para(run(NOTE, { italic: true, size: 16, color: "595959" }), { before: 240 }));
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${body.join("")}<w:sectPr><w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  return zip([
    {
      name: "[Content_Types].xml",
      text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
    },
    {
      name: "_rels/.rels",
      text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
    },
    { name: "word/document.xml", text: document },
    {
      name: "word/_rels/document.xml.rels",
      text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${pictures
        .map((p) => `<Relationship Id="${p.rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${p.name}"/>`)
        .join("")}</Relationships>`,
    },
    ...pictures.map((p) => ({ name: "word/" + p.name, bytes: p.bytes })),
  ]);
}

// ---------- PDF ----------

export function reportPdf(report: Report, logo?: BookingPdfData["logo"]): Uint8Array {
  // Landscape, so a whole month of days fits across the page.
  const PAGE_W = 841.89;
  const PAGE_H = 595.28;
  const M = 36;
  const W = PAGE_W - M * 2;
  const pages: string[] = [];
  const images: NonNullable<BookingPdfData["logo"]>[] = [];
  let ops = "";
  let y = PAGE_H - M;
  const text = (s: string, x: number, size: number, bold = false, grey = false) => {
    ops += (grey ? "0.35 g " : "0 g ") + "BT /" + (bold ? "F2" : "F1") + " " + size + " Tf " + x.toFixed(2) + " " + y.toFixed(2) + " Td (" + escape(s) + ") Tj ET\n";
  };
  const right = (s: string, xRight: number, size: number, bold = false) => {
    ops += "0 g BT /" + (bold ? "F2" : "F1") + " " + size + " Tf " + (xRight - widthOf(s, size, bold)).toFixed(2) + " " + y.toFixed(2) + " Td (" + escape(s) + ") Tj ET\n";
  };
  const centre = (s: string, x: number, size: number, bold = false, grey = false) => {
    ops += (grey ? "0.55 g " : "0 g ") + "BT /" + (bold ? "F2" : "F1") + " " + size + " Tf " + (x - widthOf(s, size, bold) / 2).toFixed(2) + " " + y.toFixed(2) + " Td (" + escape(s) + ") Tj ET\n";
  };
  const line = (yy: number, grey: number, w: number) => {
    ops += grey + " G " + w + " w " + M + " " + yy.toFixed(2) + " m " + (PAGE_W - M) + " " + yy.toFixed(2) + " l S\n";
  };
  const newPage = () => {
    if (ops) pages.push(ops);
    ops = "";
    y = PAGE_H - M;
  };
  const para = (s: string, size: number, bold = false, grey = false) => {
    for (const part of wrap(s, size, W, bold)) {
      if (y - size * 1.4 < M + 30) newPage();
      y -= size * 1.4;
      text(part, M, size, bold, grey);
    }
  };

  // Cover header
  if (logo) {
    images.push(logo);
    const lw = 150;
    const lh = (logo.h / logo.w) * lw;
    ops += "q " + lw + " 0 0 " + lh.toFixed(2) + " " + (M - 4) + " " + (PAGE_H - M - lh).toFixed(2) + " cm /Im1 Do Q\n";
    y = PAGE_H - M - lh - 6;
  } else {
    para("THE CHEQUERED FLAG LTD", 12, true);
  }
  para(report.title + ": " + report.subtitle, 17, true);
  para("Made " + report.generated + " · confidential", 9, false, true);
  if (report.sample) {
    y -= 4;
    para(SAMPLE, 10, true);
  }

  const table = (t: Table) => {
    const n = t.columns.length;
    const compact = Boolean(t.compact);
    const first = compact ? 84 : n > 6 ? 150 : 190;
    // Column right edges. In a day-by-day grid the day columns are narrow and the totals at the end wider.
    const isDay = t.columns.map((c, i) => compact && i > 0 && /^\d+$/.test(c));
    const units = t.columns.reduce((sum, _, i) => sum + (i === 0 ? 0 : compact && !isDay[i] ? 2.4 : 1), 0);
    const unit = (W - first) / units;
    const edges: number[] = [M + first];
    for (let i = 1; i < n; i += 1) edges.push(edges[i - 1] + (compact && !isDay[i] ? unit * 2.4 : unit));
    const xRight = (i: number) => edges[i];
    // A grid's print shrinks (down to 4.2 pt) until its widest figure fits in a day column.
    let size = compact ? 5.6 : n > 6 ? 7.5 : 8.5;
    if (compact) {
      const all = [...t.rows, ...(t.totals || [])];
      const fits = (sz: number) =>
        all.every((row) => row.every((c, i) => !isDay[i] || widthOf(cellText(c), sz, true) <= edges[i] - edges[i - 1] - 2));
      while (size > 4.2 && !fits(size)) size = Math.round((size - 0.2) * 10) / 10;
    }
    const rowH = Math.max(size, 5.6) * (compact ? 1.75 : 1.9);
    const fitted = (s: string, width: number, bold: boolean, sz: number) => {
      let label = s;
      while (label.length > 3 && widthOf(label, sz, bold) > width) label = label.slice(0, -2);
      return label === s ? s : label + "…";
    };
    const colWidth = (i: number) => edges[i] - edges[i - 1] - 3;
    const twoLines = (c: string) => {
      const words = c.split(" ");
      const half = Math.ceil(words.length / 2);
      return [words.slice(0, half).join(" "), words.slice(half).join(" ")];
    };
    const wraps = (c: string, i: number) => i > 0 && !isDay[i] && widthOf(c, size, true) > colWidth(i) && c.includes(" ");
    const headLines = t.columns.some((c, i) => wraps(c, i)) ? 2 : 1;
    const header = () => {
      const lines = headLines;
      if (y - rowH * (lines + 1) < M + 30) newPage();
      y -= rowH * lines;
      ops += "0.95 g " + M + " " + (y - size * 0.6).toFixed(2) + " " + W + " " + (rowH * lines).toFixed(2) + " re f\n";
      t.columns.forEach((c, i) => {
        if (i === 0) return text(c, M + 3, size, true);
        const width = colWidth(i);
        if (wraps(c, i)) {
          // Long labels go over two lines.
          const [top, bottom] = twoLines(c);
          const keep = y;
          y += size * 1.15;
          right(fitted(top, width, true, size), xRight(i) - 2, size, true);
          y = keep;
          right(fitted(bottom, width, true, size), xRight(i) - 2, size, true);
          return;
        }
        if (compact && isDay[i]) centre(c, (edges[i - 1] + edges[i]) / 2, size, true);
        else right(fitted(c, width, true, size), xRight(i) - (compact ? 2 : 3), size, true);
      });
      line(y - size * 0.6, 0.6, 0.6);
    };
    header();
    const draw = (row: Cell[], bold: boolean) => {
      if (y - rowH < M + 30) {
        newPage();
        header();
      }
      y -= rowH;
      row.forEach((c, i) => {
        const s = cellText(c);
        if (i === 0) {
          text(fitted(s, first - 6, bold, size), M + 3, size, bold);
          return;
        }
        const plain = typeof c === "string" ? c.replace(/\*$/, "") : c;
        if (compact && (plain === "out" || plain === "ws")) {
          ops += (plain === "out" ? "0.85 0.92 0.83 rg " : "0.99 0.87 0.75 rg ") + (edges[i - 1] + 0.4).toFixed(2) + " " + (y - size * 0.55).toFixed(2) + " " + (edges[i] - edges[i - 1] - 0.8).toFixed(2) + " " + (rowH - 0.6).toFixed(2) + " re f\n";
        }
        if (compact && isDay[i] && typeof c === "string") centre(s, (edges[i - 1] + edges[i]) / 2, size, bold || c === "ws", c === "in");
        else right(s, xRight(i) - (compact ? 2 : 3), size, bold);
      });
      line(y - size * 0.6, bold ? 0.6 : 0.88, bold ? 0.6 : 0.4);
    };
    t.rows.forEach((row) => draw(row, false));
    (t.totals || []).forEach((row) => draw(row, true));
  };

  const rgb = (hex: string) =>
    [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(3)).join(" ");
  const painter: Painter = {
    rect(x, yy, w, h, color) {
      ops += rgb(color) + " rg " + x.toFixed(2) + " " + (PAGE_H - yy - h).toFixed(2) + " " + w.toFixed(2) + " " + h.toFixed(2) + " re f\n";
    },
    line(points, color, width, dash) {
      ops += rgb(color) + " RG " + width + " w " + (dash ? "[3 2] 0 d " : "") +
        points.map(([px, py], i) => px.toFixed(2) + " " + (PAGE_H - py).toFixed(2) + (i ? " l" : " m")).join(" ") + " S [] 0 d\n";
    },
    text(s, x, yy, size, o = {}) {
      const font = "/" + (o.bold ? "F2" : "F1") + " " + size + " Tf ";
      const col = rgb(o.color || CHART_COLORS.ink) + " rg ";
      if (o.vertical) {
        ops += col + "BT " + font + "0 -1 1 0 " + x.toFixed(2) + " " + (PAGE_H - yy).toFixed(2) + " Tm (" + escape(s) + ") Tj ET\n";
        return;
      }
      const w = widthOf(s, size, Boolean(o.bold));
      const left = o.align === "right" ? x - w : o.align === "center" ? x - w / 2 : x;
      ops += col + "BT " + font + left.toFixed(2) + " " + (PAGE_H - yy).toFixed(2) + " Td (" + escape(s) + ") Tj ET\n";
    },
    measure: (s, size, bold) => widthOf(s, size, Boolean(bold)),
  };
  const charts = (list: Chart[]) => {
    y -= 12;
    if (y < M + 230) newPage();
    para("Charts", 11, true);
    y -= 6;
    let side = 0;
    for (const chart of list) {
      const h = chart.wide ? 210 : 190;
      if (chart.wide && side) {
        y -= 190 + 14;
        side = 0;
      }
      if (side === 0 && y - h < M + 30) newPage();
      const w = chart.wide ? W : (W - 20) / 2;
      const x = chart.wide || side === 0 ? M : M + w + 20;
      drawChart(chart, painter, x, PAGE_H - y, w, h);
      if (chart.wide) y -= h + 14;
      else if (side) {
        y -= h + 14;
        side = 0;
      } else side = 1;
    }
    if (side) y -= 190 + 14;
  };

  report.blocks.forEach((block, index) => {
    if (index > 0) newPage();
    else y -= 8;
    para(block.heading, 14, true);
    para(block.subtitle, 9, false, true);
    for (const section of block.sections) {
      y -= 10;
      if (y < M + 120) newPage();
      para(section.heading, 11, true);
      if (section.note) para(section.note, 8, false, true);
      y -= 2;
      table(section.table);
    }
    if (block.charts?.length) charts(block.charts);
  });
  y -= 14;
  para(NOTE, 7.5, false, true);
  newPage();

  const total = pages.length;
  const footer = COMPANY.name + " Ltd · " + CONTACT.phoneDisplay + " · Performance report · confidential";
  const withFooter = pages.map(
    (content, index) =>
      content +
      "0.8 G 0.5 w " + M + " 34 m " + (PAGE_W - M) + " 34 l S\n" +
      "0.45 g BT /F1 7.5 Tf " + M + " 22 Td (" + escape(footer) + ") Tj ET\n" +
      "0.45 g BT /F1 7.5 Tf " + (PAGE_W - M - 50) + " 22 Td (" + escape("Page " + (index + 1) + " of " + total) + ") Tj ET\n",
  );
  return assemblePdf(withFooter, images, PAGE_W, PAGE_H);
}

export function downloadBytes(bytes: Uint8Array, fileName: string, type: string) {
  const blob = new Blob([bytes as BlobPart], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10000);
}
