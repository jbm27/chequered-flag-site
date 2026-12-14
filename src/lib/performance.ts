// Performance analysis figures (owners only), shared by the desk section and its PDF / Word / Excel downloads.
// Modelled on the "Car Hire Analysis" spreadsheet.

import { addDays } from "./hire";

export const UTILISATION_TARGET = 0.7;
export const DAILY_REVENUE_TARGET = { saloon: 2500, suv: 8500 }; // per vehicle per hire day, net of VAT (as in the spreadsheet)

export type PerfVehicle = { id: string; plate: string; model: string; category: string; km: number | null };
// bookedAhead (Homer, 7 Dec 2026): every hire day after today that is held or paid, net of VAT. Not earned yet, so it
// is never in the income or utilisation. The same whichever year is loaded.
export type BookedAhead = { income: number; days: number; last: string | null };
export type YearData = {
  year: number;
  today: string;
  vehicles: PerfVehicle[];
  days: Record<string, (number | null)[]>;
  bookedAhead?: BookedAhead;
  corrections?: ReportCorrection[];
  // Day indexes (as in days) each vehicle was out on an insurance company booking (Homer, 10 Dec 2026).
  insurance?: Record<string, number[]>;
  ledger?: LedgerRow[];
  invoicingStart?: string | null;
};

// One held or paid hire, for Invoiced / Earned, not invoiced yet. to is the day after the last hire day.
export type LedgerRow = { id: string; from: string; to: string; perDay: number; amount: number; invoiceDate: string | null; insurance: boolean };

// Invoiced in a period, and earned but not invoiced yet at its end (Homer, 10 Dec 2026). Performance counts income
// on each day a car is out; the accounts count it when the invoice is raised, and insurance companies are invoiced
// when the car comes back, so a hire over a month end is in different months. These two figures explain the gap.
// Both use the hire and waiver charges after any discount, net of VAT, like the income (delivery is left out).
export type InvoiceStats = {
  invoiced: number;
  invoicedCount: number;
  unbilled: number;
  unbilledDays: number;
  unbilledCount: number;
  unbilledInsurance: number;
  asOf: string; // the period's end, or today if sooner
  invoicingStart: string | null;
};

export function invoiceStats(byYear: Record<number, YearData>, from: string, to: string): InvoiceStats | null {
  const years = Array.from(new Set(datesInPeriod(from, to).map((iso) => Number(iso.slice(0, 4)))));
  if (!years.length || years.some((year) => !byYear[year])) return null;
  const today = years.map((year) => byYear[year].today).sort().at(-1) || to;
  const asOf = to < today ? to : today;
  const rows = new Map<string, LedgerRow>();
  let invoicingStart: string | null = null;
  for (const year of years) {
    for (const row of byYear[year].ledger || []) rows.set(row.id, row);
    invoicingStart = invoicingStart || byYear[year].invoicingStart || null;
  }
  const result: InvoiceStats = { invoiced: 0, invoicedCount: 0, unbilled: 0, unbilledDays: 0, unbilledCount: 0, unbilledInsurance: 0, asOf, invoicingStart };
  const counted = new Set<string>();
  rows.forEach((row) => {
    if (row.invoiceDate && row.invoiceDate >= from && row.invoiceDate <= to) {
      result.invoiced += row.amount;
      result.invoicedCount += 1;
    }
    if (row.invoiceDate && row.invoiceDate <= asOf) return;
    let days = 0;
    for (let d = row.from; d < row.to && d <= asOf; d = addDays(d, 1)) days += 1;
    if (!days) return;
    result.unbilled += row.perDay * days;
    result.unbilledDays += days;
    if (row.insurance) result.unbilledInsurance += row.perDay * days;
    counted.add(row.id);
  });
  result.unbilledCount = counted.size;
  return result;
}

// The accountant's corrections (Performance → Accountant's sheet). Already applied to days on the server, except ws.
export type ReportCorrection = {
  vehicleId: string;
  day: string;
  status: "in" | "out" | "ws" | null;
  income: number | null;
  comment: string;
  by: string;
  at: string;
  booked: { out: boolean; income: number | null };
};

// Workshop days per number plate (ISO dates), from the workshop system. "unavailable" when some cars could not be read.
export type WorkshopDays = { state: "ok" | "unavailable"; byPlate: Record<string, string[] | null> };

export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export const group = (category: string) => (category === "saloon" ? "saloon" : "suv");

export type MonthStats = {
  month: number; // 0-11
  dim: number;
  reportDays: number; // days counted so far (all days for a past month, up to today for this month)
  perDay: { day: number; cars: number; income: number; insCars: number; insIncome: number }[];
  perVehicle: { v: PerfVehicle; days: number; income: number; insuranceDays: number; insuranceIncome: number }[];
  income: number;
  hireDays: number;
  insuranceDays: number; // hire days on insurance company bookings
  insuranceIncome: number;
  util: { saloon: number; suv: number; all: number };
  counts: { saloon: number; suv: number };
  targetIncome: number;
};

export function monthStats(data: YearData, month: number): MonthStats {
  const startIdx = (Date.UTC(data.year, month, 1) - Date.UTC(data.year, 0, 1)) / 864e5;
  const dim = new Date(Date.UTC(data.year, month + 1, 0)).getUTCDate();
  const [ty, tm, td] = data.today.split("-").map(Number);
  const reportDays = data.year < ty || (data.year === ty && month < tm - 1) ? dim : data.year === ty && month === tm - 1 ? td : 0;
  const perDay = Array.from({ length: dim }, (_, i) => ({ day: i + 1, cars: 0, income: 0, insCars: 0, insIncome: 0 }));
  const perVehicle = data.vehicles.map((v) => ({ v, days: 0, income: 0, insuranceDays: 0, insuranceIncome: 0 }));
  perVehicle.forEach((row) => {
    const list = data.days[row.v.id] || [];
    const insured = new Set(data.insurance?.[row.v.id] || []);
    for (let i = 0; i < reportDays; i += 1) {
      const value = list[startIdx + i];
      if (value === null || value === undefined) continue;
      row.days += 1;
      row.income += value;
      if (insured.has(startIdx + i)) {
        row.insuranceDays += 1;
        row.insuranceIncome += value;
        perDay[i].insCars += 1;
        perDay[i].insIncome += value;
      }
      perDay[i].cars += 1;
      perDay[i].income += value;
    }
  });
  const counts = { saloon: 0, suv: 0 };
  const days = { saloon: 0, suv: 0 };
  perVehicle.forEach((row) => {
    counts[group(row.v.category)] += 1;
    days[group(row.v.category)] += row.days;
  });
  const hireDays = days.saloon + days.suv;
  const income = perVehicle.reduce((sum, row) => sum + row.income, 0);
  const cap = (n: number) => n * reportDays;
  return {
    month,
    dim,
    reportDays,
    perDay,
    perVehicle,
    income,
    hireDays,
    insuranceDays: perVehicle.reduce((sum, row) => sum + row.insuranceDays, 0),
    insuranceIncome: perVehicle.reduce((sum, row) => sum + row.insuranceIncome, 0),
    counts,
    util: {
      saloon: cap(counts.saloon) ? days.saloon / cap(counts.saloon) : NaN,
      suv: cap(counts.suv) ? days.suv / cap(counts.suv) : NaN,
      all: cap(counts.saloon + counts.suv) ? hireDays / cap(counts.saloon + counts.suv) : NaN,
    },
    targetIncome:
      (DAILY_REVENUE_TARGET.saloon * counts.saloon + DAILY_REVENUE_TARGET.suv * counts.suv) * UTILISATION_TARGET * reportDays,
  };
}

export type PeriodStats = MonthStats & { from: string; to: string; dates: string[] };

export function datesInPeriod(from: string, to: string) {
  const dates: string[] = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) return dates;
  let day = from;
  while (day <= to) {
    dates.push(day);
    if (dates.length > 366) return [];
    const next = addDays(day, 1);
    if (next <= day) break;
    day = next;
  }
  return dates;
}

function yearIndex(iso: string) {
  const year = Number(iso.slice(0, 4));
  const start = Date.UTC(year, 0, 1);
  return { year, index: Math.round((Date.parse(iso + "T00:00:00Z") - start) / 864e5) };
}

// Hire days and income between two dates, inclusive. Days after `today` are not counted.
// Returns null until every year in the period has been loaded.
export function periodStats(byYear: Record<number, YearData>, from: string, to: string): PeriodStats | null {
  const dates = datesInPeriod(from, to);
  if (!dates.length) return null;
  const years = Array.from(new Set(dates.map((iso) => Number(iso.slice(0, 4)))));
  if (years.some((year) => !byYear[year])) return null;
  const base = byYear[years[years.length - 1]];
  const today = years.map((year) => byYear[year].today).sort().at(-1) || base.today;
  const reportDays = dates.filter((iso) => iso <= today).length;
  const perDay = dates.map((iso) => ({ day: Number(iso.slice(8, 10)), cars: 0, income: 0, insCars: 0, insIncome: 0 }));
  const perVehicle = base.vehicles.map((v) => ({ v, days: 0, income: 0, insuranceDays: 0, insuranceIncome: 0 }));
  perVehicle.forEach((row) => {
    const insured = Object.fromEntries(years.map((year) => [year, new Set(byYear[year].insurance?.[row.v.id] || [])]));
    dates.forEach((iso, i) => {
      if (iso > today) return;
      const { year, index } = yearIndex(iso);
      const value = byYear[year].days[row.v.id]?.[index];
      if (value === null || value === undefined) return;
      row.days += 1;
      row.income += value;
      if (insured[year].has(index)) {
        row.insuranceDays += 1;
        row.insuranceIncome += value;
        perDay[i].insCars += 1;
        perDay[i].insIncome += value;
      }
      perDay[i].cars += 1;
      perDay[i].income += value;
    });
  });
  const counts = { saloon: 0, suv: 0 };
  const days = { saloon: 0, suv: 0 };
  perVehicle.forEach((row) => {
    counts[group(row.v.category)] += 1;
    days[group(row.v.category)] += row.days;
  });
  const hireDays = days.saloon + days.suv;
  const income = perVehicle.reduce((sum, row) => sum + row.income, 0);
  const cap = (n: number) => n * reportDays;
  return {
    month: Number(from.slice(5, 7)) - 1,
    dim: dates.length,
    reportDays,
    perDay,
    perVehicle,
    income,
    hireDays,
    insuranceDays: perVehicle.reduce((sum, row) => sum + row.insuranceDays, 0),
    insuranceIncome: perVehicle.reduce((sum, row) => sum + row.insuranceIncome, 0),
    counts,
    util: {
      saloon: cap(counts.saloon) ? days.saloon / cap(counts.saloon) : NaN,
      suv: cap(counts.suv) ? days.suv / cap(counts.suv) : NaN,
      all: cap(counts.saloon + counts.suv) ? hireDays / cap(counts.saloon + counts.suv) : NaN,
    },
    targetIncome:
      (DAILY_REVENUE_TARGET.saloon * counts.saloon + DAILY_REVENUE_TARGET.suv * counts.suv) * UTILISATION_TARGET * reportDays,
    from,
    to,
    dates,
  };
}

// Made-up figures so the section can be looked at before there are real bookings ("Show sample figures").
// Generated in the browser from a fixed seed: nothing is saved, and the same sample shows each time.
export function sampleYear(real: YearData): YearData {
  let seed = 20261116;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  const rateFor = (v: PerfVehicle) =>
    /land cruiser/i.test(v.model) ? 18000 : /3-door/i.test(v.model) ? 10000 : /prado/i.test(v.model) ? 13000 : /x-?trail/i.test(v.model) ? 7500 : 3500;
  const length = real.days[real.vehicles[0]?.id]?.length || 365;
  const [ty, tm, td] = real.today.split("-").map(Number);
  const lastIndex =
    real.year < ty ? length : real.year > ty ? 0 : (Date.UTC(ty, tm - 1, td) - Date.UTC(ty, 0, 1)) / 864e5 + 1;
  const days: YearData["days"] = {};
  for (const v of real.vehicles) {
    const busy = group(v.category) === "saloon" ? 0.72 : 0.3; // roughly like the spreadsheet: saloons busy, SUVs less so
    const list: (number | null)[] = Array.from({ length }, () => null);
    let i = Math.floor(rand() * 4);
    while (i < lastIndex) {
      const hire = 2 + Math.floor(rand() * 8);
      const gap = Math.max(0, Math.round(((1 - busy) / busy) * hire * (0.4 + rand() * 1.2)));
      const perDay = (rateFor(v) * (0.85 + rand() * 0.15)) / 1.16;
      for (let d = i; d < Math.min(i + hire, lastIndex); d += 1) list[d] = Math.round(perDay);
      i += hire + gap;
    }
    days[v.id] = list;
  }
  return { ...real, days };
}

