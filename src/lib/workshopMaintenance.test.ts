import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { WorkshopHistoryBody } from "../components/WorkshopHistory";
import {
  interpretWorkshopResponse,
  invoiceTotalInPeriod,
  maintenanceForPlate,
  summarisePlateCosts,
  type WorkshopHistory,
  type WorkshopJob,
} from "./workshopMaintenance";

const SECRET = "fleet-test-secret-not-for-logs";

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("a workshop record keeps the fields staff should see, newest job first", () => {
  const history = interpretWorkshopResponse({
    found: true,
    registration: "KCF 426V",
    make: "Toyota",
    model: "Hilux",
    year: 2018,
    next_service: { km: 150000, date: "2026-06-01" },
    jobs: [
      {
        job_number: "J100",
        status: "completed",
        description: "Full service",
        date_in: "2024-01-01 09:00:00",
        date_out: "2024-01-02 16:00:00",
        odometer_in: 140000,
        odometer_out: 140020,
        work: ["Replace engine oil", " ", "Oil filter"],
        invoice_number: "INV-100",
        invoice_total: 18500.456,
      },
      {
        job_number: "J200",
        status: "in_progress",
        description: "",
        date_in: "2025-03-01 10:00:00",
        date_out: null,
        odometer_in: null,
        odometer_out: null,
        work: [],
        invoice_number: null,
        invoice_total: null,
      },
    ],
  });

  assert.equal(history.state, "record");
  if (history.state !== "record") return;
  assert.deepEqual(history.nextService, { km: 150000, date: "2026-06-01" });
  assert.deepEqual(
    history.jobs.map((job) => job.jobNumber),
    ["J200", "J100"],
  );
  assert.equal(history.jobs[1].description, "Full service");
  assert.deepEqual(history.jobs[1].work, ["Replace engine oil", "Oil filter"]);
  assert.equal(history.jobs[1].invoiceTotal, 18500.46);
  assert.equal(history.jobs[0].description, null);
  assert.equal(history.jobs[0].dateOut, null);
  assert.equal(history.jobs[0].invoiceTotal, null);
  assert.equal("make" in history, false);
});

function view(history: WorkshopHistory) {
  return renderToStaticMarkup(React.createElement(WorkshopHistoryBody, { history }));
}

test("staff see the workshop history and not empty fields or edit controls", () => {
  const history = interpretWorkshopResponse({
    found: true,
    next_service: { km: 150000, date: "2026-06-01" },
    jobs: [
      {
        job_number: "J100",
        status: "completed",
        description: "Full service",
        date_in: "2024-01-01 09:00:00",
        date_out: "2024-01-02 16:00:00",
        odometer_in: 140000,
        odometer_out: 140020,
        work: ["Replace engine oil", "Oil filter"],
        invoice_number: "INV-100",
        invoice_total: 18500.46,
      },
      {
        job_number: "J200",
        status: "in_progress",
        description: "",
        date_in: "2025-03-01 10:00:00",
        date_out: null,
        odometer_in: null,
        work: [],
        invoice_number: null,
        invoice_total: null,
      },
    ],
  });
  const html = view(history);
  assert.ok(html.indexOf("J200") < html.indexOf("J100"));
  assert.match(html, /Next service 2026-06-01 · 150,000 km/);
  assert.match(html, /Date in 2024-01-01 09:00:00/);
  assert.match(html, /Date out 2024-01-02 16:00:00/);
  assert.match(html, /Odometer in 140,000 km/);
  assert.match(html, /Odometer out 140,020 km/);
  assert.match(html, /Full service/);
  assert.match(html, /Replace engine oil/);
  assert.match(html, /Oil filter/);
  assert.match(html, /KSh 18,500\.46 · INV-100/);
  assert.match(html, /In progress/);
  assert.equal(html.includes("Date out"), true);
  assert.equal(html.split("Date out").length, 2);
  assert.equal(html.includes("<button"), false);
  assert.equal(html.includes("Hilux"), false);
  assert.equal(view({ state: "none" }).includes("No workshop record"), true);
  assert.equal(view({ state: "unavailable" }).includes("Workshop unavailable"), true);
  const kilometresOnly = view({
    state: "record",
    nextService: { km: 90000, date: null },
    jobs: [],
  });
  assert.match(kilometresOnly, /Next service 90,000 km/);
  assert.equal(kilometresOnly.includes("Next service null"), false);
});

test("a missing workshop car is not an error", () => {
  assert.deepEqual(interpretWorkshopResponse({ found: false, jobs: [] }), { state: "none" });
});

test("a broken workshop payload is unavailable", () => {
  assert.equal(interpretWorkshopResponse({ found: true }).state, "unavailable");
  assert.equal(interpretWorkshopResponse(null).state, "unavailable");
});

test("the server sends the stored plate and the fleet key, then reuses a successful answer", async () => {
  const previous = process.env.HIRE_FLEET_API_KEY;
  const logs: unknown[][] = [];
  const originalError = console.error;
  console.error = (...args: unknown[]) => {
    logs.push(args);
  };
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const originalFetch = global.fetch;
  process.env.HIRE_FLEET_API_KEY = SECRET;
  const realNow = Date.now;
  let now = realNow();
  Date.now = () => now;

  global.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    const plate = new URL(String(input)).searchParams.get("registration");
    if (plate === "KCF 426V") return jsonResponse(200, { found: false, jobs: [] });
    if (plate === "KCH 310S") return jsonResponse(401, { error: "Unauthorized" });
    if (plate === "KCJ 416Z") return jsonResponse(503, { error: "Fleet lookup is not configured" });
    if (plate === "KCJ 442Z") throw new Error("workshop down");
    return jsonResponse(500, { error: "nope" });
  }) as typeof fetch;

  try {
    const first = await maintenanceForPlate("KCF 426V");
    const second = await maintenanceForPlate("KCF 426V");
    assert.deepEqual(first, { state: "none" });
    assert.deepEqual(second, { state: "none" });
    assert.equal(calls.length, 1);
    assert.equal(new URL(calls[0].url).searchParams.get("registration"), "KCF 426V");
    assert.equal(calls[0].init?.redirect, "manual");
    const headers = new Headers(calls[0].init?.headers);
    assert.equal(headers.get("Authorization"), "Bearer " + SECRET);

    now += 5 * 60 * 1000 + 1;
    await maintenanceForPlate("KCF 426V");
    assert.equal(calls.length, 2);

    assert.equal((await maintenanceForPlate("KCH 310S")).state, "unavailable");
    assert.equal((await maintenanceForPlate("KCH 310S")).state, "unavailable");
    assert.equal((await maintenanceForPlate("KCJ 416Z")).state, "unavailable");
    assert.equal((await maintenanceForPlate("KCJ 442Z")).state, "unavailable");
    assert.equal(calls.length, 6);

    const logged = JSON.stringify(logs);
    assert.equal(logged.includes(SECRET), false);
    assert.equal(logged.toLowerCase().includes("authorization"), false);
    assert.equal(logged.includes("Bearer"), false);
  } finally {
    Date.now = realNow;
    process.env.HIRE_FLEET_API_KEY = previous;
    console.error = originalError;
    global.fetch = originalFetch;
  }
});

test("an empty fleet key never calls the workshop", async () => {
  const previous = process.env.HIRE_FLEET_API_KEY;
  delete process.env.HIRE_FLEET_API_KEY;
  let called = false;
  const originalFetch = global.fetch;
  global.fetch = (() => {
    called = true;
    return Promise.resolve(jsonResponse(200, { found: false, jobs: [] }));
  }) as typeof fetch;
  try {
    assert.equal((await maintenanceForPlate("KCP 806X")).state, "unavailable");
    assert.equal(called, false);
  } finally {
    if (previous === undefined) delete process.env.HIRE_FLEET_API_KEY;
    else process.env.HIRE_FLEET_API_KEY = previous;
    global.fetch = originalFetch;
  }
});

function job(partial: Partial<WorkshopJob>): WorkshopJob {
  return {
    jobNumber: "J1",
    status: "completed",
    description: null,
    dateIn: null,
    dateOut: null,
    odometerIn: null,
    odometerOut: null,
    work: [],
    invoiceNumber: "INV-1",
    invoiceTotal: null,
    ...partial,
  };
}

test("maintenance cost uses the workshop invoice on the day the job left", () => {
  const history: WorkshopHistory = {
    state: "record",
    nextService: { km: null, date: null },
    jobs: [
      job({ dateIn: "2026-11-01 09:00:00", dateOut: "2026-11-03 16:00:00", invoiceTotal: 18500.46 }),
      job({ jobNumber: "J2", dateIn: "2026-12-01 09:00:00", dateOut: null, invoiceTotal: 500 }),
      job({ jobNumber: "J3", dateIn: "2026-10-01 09:00:00", dateOut: "2026-10-02 16:00:00", invoiceTotal: 9000 }),
      job({ jobNumber: "J4", dateIn: "2026-11-20 09:00:00", dateOut: "2026-11-21 16:00:00", invoiceTotal: null }),
    ],
  };
  assert.deepEqual(invoiceTotalInPeriod(history, "2026-11-01", "2026-11-30"), { total: 18500.46, invoices: 1 });
  assert.deepEqual(invoiceTotalInPeriod(history, "2026-12-01", "2026-12-01"), { total: 500, invoices: 1 });
  assert.deepEqual(invoiceTotalInPeriod({ state: "none" }, "2026-11-01", "2026-11-30"), { total: 0, invoices: 0 });
  assert.equal(invoiceTotalInPeriod({ state: "unavailable" }, "2026-11-01", "2026-11-30"), null);
});

test("each car keeps its own maintenance cost when another lookup fails", () => {
  const cost = summarisePlateCosts(
    ["KCF 426V", "KAU 675F"],
    [
      { total: 18500.46, invoices: 1 },
      null,
    ],
  );
  assert.equal(cost.state, "unavailable");
  assert.equal(cost.total, null);
  assert.deepEqual(cost.byPlate["KCF 426V"], { total: 18500.46, invoices: 1 });
  assert.equal(cost.byPlate["KAU 675F"], null);

  const complete = summarisePlateCosts(
    ["KCF 426V", "KAU 675F"],
    [
      { total: 18500.46, invoices: 1 },
      { total: 500, invoices: 1 },
    ],
  );
  assert.equal(complete.state, "ok");
  assert.equal(complete.total, 19000.46);
  assert.equal(complete.invoices, 2);
});
