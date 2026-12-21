import assert from "node:assert/strict";
import test from "node:test";
import { workshopDaysInPeriod, type WorkshopHistory, type WorkshopJob } from "./workshopMaintenance";

function job(over: Partial<WorkshopJob>): WorkshopJob {
  return { jobNumber: "J1", status: "completed", description: null, dateIn: null, dateOut: null, odometerIn: null, odometerOut: null, work: [], invoiceNumber: null, invoiceTotal: null, ...over };
}
const record = (jobs: WorkshopJob[]): WorkshopHistory => ({ state: "record", nextService: { km: null, date: null }, jobs });

test("workshop days run from the day in to the day the car was released", () => {
  const days = workshopDaysInPeriod(record([job({ dateIn: "2026-03-02 08:00:00", dateOut: "2026-03-04 15:00:00" })]), "2026-01-01", "2026-12-31", "2026-12-16");
  assert.deepEqual(days, ["2026-03-02", "2026-03-03", "2026-03-04"]);
});

test("a cancelled job card does not count, even with no date out", () => {
  const days = workshopDaysInPeriod(record([job({ status: "cancelled", dateIn: "2026-11-01 08:00:00" })]), "2026-01-01", "2026-12-31", "2026-12-16");
  assert.deepEqual(days, []);
});

test("a job still open counts up to today", () => {
  const days = workshopDaysInPeriod(record([job({ status: "in_progress", dateIn: "2026-12-14 08:00:00" })]), "2026-01-01", "2026-12-31", "2026-12-16");
  assert.deepEqual(days, ["2026-12-14", "2026-12-15", "2026-12-16"]);
});
