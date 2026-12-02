import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import DeskPerformance from "../components/DeskPerformance";
import { datesInPeriod, periodStats, type YearData } from "./performance";

function yearWith(year: number, id: string, hits: Record<string, number>): YearData {
  const length = Math.round((Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / 864e5);
  const days: (number | null)[] = Array.from({ length }, () => null);
  for (const [iso, income] of Object.entries(hits)) {
    const index = Math.round((Date.parse(iso + "T00:00:00Z") - Date.UTC(year, 0, 1)) / 864e5);
    days[index] = income;
  }
  return {
    year,
    today: "2026-12-01",
    vehicles: [{ id, plate: "KCF 426V", model: "Toyota Axio", category: "saloon", km: null }],
    days: { [id]: days },
  };
}

test("a period adds hire days and income across the selected dates, including a year boundary", () => {
  const stats = periodStats(
    {
      2025: yearWith(2025, "v1", { "2025-12-31": 1000 }),
      2026: yearWith(2026, "v1", { "2026-01-01": 2500.5, "2026-01-02": 2500 }),
    },
    "2025-12-31",
    "2026-01-02",
  );
  assert.ok(stats);
  assert.equal(stats.dim, 3);
  assert.equal(stats.reportDays, 3);
  assert.equal(stats.hireDays, 3);
  assert.equal(stats.income, 6000.5);
  assert.deepEqual(
    stats.perDay.map((day) => day.income),
    [1000, 2500.5, 2500],
  );
});

test("days after today are left out of the period", () => {
  const stats = periodStats(
    { 2026: yearWith(2026, "v1", { "2026-12-01": 100, "2026-12-02": 999 }) },
    "2026-12-01",
    "2026-12-03",
  );
  assert.ok(stats);
  assert.equal(stats.dim, 3);
  assert.equal(stats.reportDays, 1);
  assert.equal(stats.hireDays, 1);
  assert.equal(stats.income, 100);
});

test("a period longer than a year is rejected", () => {
  assert.equal(datesInPeriod("2025-01-01", "2026-01-02").length, 0);
  assert.equal(periodStats({ 2025: yearWith(2025, "v1", {}), 2026: yearWith(2026, "v1", {}) }, "2025-01-01", "2026-01-02"), null);
});

test("period figures wait until every year in the range is loaded", () => {
  assert.equal(periodStats({ 2026: yearWith(2026, "v1", { "2026-01-01": 10 }) }, "2025-12-31", "2026-01-01"), null);
});

test("the performance section opens on the current month and shows a date range", () => {
  const html = renderToStaticMarkup(React.createElement(DeskPerformance, { today: "2026-12-15" }));
  assert.match(html, />From</);
  assert.match(html, />To</);
  assert.match(html, /value="2026-12-01"/);
  assert.match(html, /value="2026-12-15"/);
  assert.match(html, /Loading performance/);
  assert.match(html, /workshop invoice total/);
});
