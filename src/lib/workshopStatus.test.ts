import assert from "node:assert/strict";
import test from "node:test";
import { interpretWorkshopStatus, plateKey, workshopApiBase } from "./workshopStatus";

test("plates match however they are typed", () => {
  assert.equal(plateKey("KCH 310S"), "KCH310S");
  assert.equal(plateKey("kch-310s"), "KCH310S");
});

test("reads the workshop's fleet status", () => {
  const cars = interpretWorkshopStatus({
    vehicles: [
      {
        registration: "KCH 310S",
        in_workshop: true,
        jobs: [{ job_number: "J47100", status: "vehicle_released", since: "2026-12-14 12:15:46", due_date: null }],
        odometer: { km: 235642, at: "2026-12-14 12:15:46", source: "test drive", job_number: "J47100" },
      },
      { registration: "KCE 254P", in_workshop: false, jobs: [], odometer: { km: 9_999_999, source: "test drive" } },
      { registration: "", in_workshop: true },
    ],
  });
  assert.ok(cars);
  assert.equal(cars.size, 2);
  const shop = cars.get("KCH310S")!;
  assert.equal(shop.inWorkshop, true);
  assert.equal(shop.jobs[0].jobNumber, "J47100");
  assert.deepEqual(shop.odometer, { km: 235642, at: "2026-12-14 12:15:46", source: "test drive", jobNumber: "J47100" });
  assert.equal(cars.get("KCE254P")!.odometer, null, "a typo reading is ignored");
});

test("anything unexpected means 'no answer' (keep the last status)", () => {
  assert.equal(interpretWorkshopStatus(null), null);
  assert.equal(interpretWorkshopStatus({ error: "Unauthorized" }), null);
});

test("workshop address: https, or localhost for testing; otherwise production", () => {
  const before = process.env.WORKSHOP_API_URL;
  process.env.WORKSHOP_API_URL = "https://workshop-management-development-d23a223a.up.railway.app/";
  assert.equal(workshopApiBase(), "https://workshop-management-development-d23a223a.up.railway.app");
  process.env.WORKSHOP_API_URL = "http://example.com";
  assert.match(workshopApiBase(), /^https:\/\/workshopmanagementproduction/);
  process.env.WORKSHOP_API_URL = before;
});
