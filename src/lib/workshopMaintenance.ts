// Server-only. The hire desk reads workshop history; it does not store a second copy.
// HIRE_FLEET_API_KEY is read here and sent only to the workshop. Never log it or the Authorization header.

import { FLEET } from "./fleet";

import { workshopApiBase } from "./workshopStatus";

const WORKSHOP_MAINTENANCE_URL = workshopApiBase() + "/api/fleet/maintenance";
const CACHE_MS = 5 * 60 * 1000;
const TIMEOUT_MS = 8000;

export type WorkshopJob = {
  jobNumber: string | null;
  status: string | null;
  description: string | null;
  dateIn: string | null;
  dateOut: string | null;
  odometerIn: number | null;
  odometerOut: number | null;
  work: string[];
  invoiceNumber: string | null;
  invoiceTotal: number | null;
};

export type WorkshopHistory =
  | {
      state: "record";
      nextService: { km: number | null; date: string | null };
      jobs: WorkshopJob[];
    }
  | { state: "none" }
  | { state: "unavailable" };

type CacheEntry = { expires: number; value: WorkshopHistory };

const globalStore = globalThis as unknown as {
  workshopMaintenanceCache?: Map<string, CacheEntry>;
  workshopMaintenanceInflight?: Map<string, Promise<WorkshopHistory>>;
  workshopMaintenanceWarned?: boolean;
};

function cache() {
  if (!globalStore.workshopMaintenanceCache) globalStore.workshopMaintenanceCache = new Map();
  return globalStore.workshopMaintenanceCache;
}

function inflight() {
  if (!globalStore.workshopMaintenanceInflight) globalStore.workshopMaintenanceInflight = new Map();
  return globalStore.workshopMaintenanceInflight;
}

function text(value: unknown, max: number) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, max);
}

function reading(value: unknown) {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return value;
}

function money(value: unknown) {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.round(value * 100) / 100;
}

function stamp(value: string | null) {
  if (!value) return 0;
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(value);
  if (!match) return 0;
  const time = Date.UTC(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4] || 0),
    Number(match[5] || 0),
    Number(match[6] || 0),
  );
  return Number.isNaN(time) ? 0 : time;
}

function jobFrom(value: unknown): WorkshopJob | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const work = Array.isArray(row.work)
    ? row.work.map((item) => text(item, 500)).filter((item): item is string => Boolean(item)).slice(0, 100)
    : [];
  const job: WorkshopJob = {
    jobNumber: text(row.job_number, 40),
    status: text(row.status, 40),
    description: text(row.description, 2000),
    dateIn: text(row.date_in, 32),
    dateOut: text(row.date_out, 32),
    odometerIn: reading(row.odometer_in),
    odometerOut: reading(row.odometer_out),
    work,
    invoiceNumber: text(row.invoice_number, 40),
    invoiceTotal: money(row.invoice_total),
  };
  const visible =
    job.jobNumber ||
    job.status ||
    job.description ||
    job.dateIn ||
    job.dateOut ||
    job.odometerIn != null ||
    job.odometerOut != null ||
    job.work.length > 0 ||
    job.invoiceNumber ||
    job.invoiceTotal != null;
  return visible ? job : null;
}

export function interpretWorkshopResponse(body: unknown): WorkshopHistory {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { state: "unavailable" };
  const record = body as Record<string, unknown>;
  if (record.found === false) return { state: "none" };
  if (record.found !== true || !Array.isArray(record.jobs)) return { state: "unavailable" };

  const next = record.next_service;
  let km: number | null = null;
  let date: string | null = null;
  if (next && typeof next === "object" && !Array.isArray(next)) {
    const service = next as Record<string, unknown>;
    km = reading(service.km);
    date = text(service.date, 32);
  }

  const jobs = record.jobs.map(jobFrom).filter((job): job is WorkshopJob => Boolean(job)).slice(0, 200);
  jobs.sort((a, b) => stamp(b.dateIn) - stamp(a.dateIn));
  return { state: "record", nextService: { km, date }, jobs };
}

async function requestWorkshop(plate: string): Promise<WorkshopHistory> {
  const key = process.env.HIRE_FLEET_API_KEY?.trim() || "";
  if (!key) {
    if (!globalStore.workshopMaintenanceWarned) {
      globalStore.workshopMaintenanceWarned = true;
      console.error("workshop maintenance lookup is not configured");
    }
    return { state: "unavailable" };
  }

  const url = new URL(WORKSHOP_MAINTENANCE_URL);
  url.searchParams.set("registration", plate);

  let response: Response;
  try {
    response = await fetch(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${key}`,
      },
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    console.error("workshop maintenance lookup failed");
    return { state: "unavailable" };
  }

  if (response.status !== 200) {
    console.error("workshop maintenance lookup failed", response.status);
    await response.body?.cancel().catch(() => undefined);
    return { state: "unavailable" };
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    console.error("workshop maintenance lookup failed");
    return { state: "unavailable" };
  }

  const history = interpretWorkshopResponse(payload);
  if (history.state === "unavailable") console.error("workshop maintenance lookup failed");
  return history;
}

export async function maintenanceForPlate(plate: string): Promise<WorkshopHistory> {
  const stored = String(plate ?? "");
  const hit = cache().get(stored);
  if (hit && hit.expires > Date.now()) return hit.value;

  const pending = inflight().get(stored);
  if (pending) return pending;

  const request = requestWorkshop(stored)
    .then((value) => {
      if (value.state !== "unavailable") {
        const store = cache();
        if (store.size > 100) {
          const oldest = store.keys().next().value;
          if (oldest !== undefined) store.delete(oldest);
        }
        store.set(stored, { expires: Date.now() + CACHE_MS, value });
      }
      return value;
    })
    .finally(() => {
      inflight().delete(stored);
    });

  inflight().set(stored, request);
  return request;
}

// A job is counted on the day it left the workshop, or the day it came in if it has not left.
export function jobCostDate(job: WorkshopJob) {
  const raw = job.dateOut || job.dateIn || "";
  const day = raw.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null;
}

export function invoiceTotalInPeriod(
  history: WorkshopHistory,
  from: string,
  to: string,
): { total: number; invoices: number } | null {
  if (history.state === "unavailable") return null;
  const jobs = history.state === "record" ? history.jobs : [];
  let total = 0;
  let invoices = 0;
  for (const job of jobs) {
    const day = jobCostDate(job);
    if (!day || day < from || day > to || job.invoiceTotal == null) continue;
    total += job.invoiceTotal;
    invoices += 1;
  }
  return { total: Math.round(total * 100) / 100, invoices };
}

async function eachPlate<T>(fn: (plate: string) => Promise<T>) {
  const plates = FLEET.map((vehicle) => vehicle.plate);
  const out: T[] = new Array(plates.length);
  let next = 0;
  async function worker() {
    while (next < plates.length) {
      const index = next;
      next += 1;
      out[index] = await fn(plates[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, plates.length) }, () => worker()));
  return out;
}

export type PlateMaintenance = { total: number; invoices: number };

export type FleetMaintenanceCost = {
  state: "ok" | "unavailable";
  total: number | null;
  invoices: number | null;
  byPlate: Record<string, PlateMaintenance | null>;
};

// Per car, plus a fleet total. A failed lookup keeps the other cars and leaves the fleet total incomplete.
export function summarisePlateCosts(plates: string[], parts: (PlateMaintenance | null)[]): FleetMaintenanceCost {
  const byPlate: Record<string, PlateMaintenance | null> = {};
  plates.forEach((plate, index) => {
    byPlate[plate] = parts[index] ?? null;
  });
  if (plates.length !== parts.length || parts.some((part) => part === null)) {
    return { state: "unavailable", total: null, invoices: null, byPlate };
  }
  const known = parts.filter((part): part is PlateMaintenance => part !== null);
  const total = Math.round(known.reduce((sum, part) => sum + part.total, 0) * 100) / 100;
  const invoices = known.reduce((sum, part) => sum + part.invoices, 0);
  return { state: "ok", total, invoices, byPlate };
}

// Invoice totals for the hire fleet between two dates.
export async function fleetMaintenanceCost(from: string, to: string): Promise<FleetMaintenanceCost> {
  const plates = FLEET.map((vehicle) => vehicle.plate);
  const parts = await eachPlate(async (plate) => invoiceTotalInPeriod(await maintenanceForPlate(plate), from, to));
  return summarisePlateCosts(plates, parts);
}

// Workshop ("ws") days for the performance report (Homer, 8 Dec 2026): each day from the job's date in to its
// date out (the day the workshop released the car). A job still open counts up to today; a job with no date out that
// looks finished counts its first day only; a cancelled job does not count.
const FINISHED = /complete|closed|invoic|collect|done|paid|released/i;

function isoDay(value: string | null) {
  const day = (value || "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null;
}

function nextDay(iso: string) {
  return new Date(Date.parse(iso + "T00:00:00Z") + 864e5).toISOString().slice(0, 10);
}

export function workshopDaysInPeriod(history: WorkshopHistory, from: string, to: string, today: string): string[] | null {
  if (history.state === "unavailable") return null;
  const jobs = history.state === "record" ? history.jobs : [];
  const days = new Set<string>();
  for (const job of jobs) {
    // A cancelled job card was never work on the car (Homer, 16 Dec 2026: it used to count up to today).
    if (job.status && /cancel/i.test(job.status)) continue;
    const start = isoDay(job.dateIn);
    if (!start) continue;
    let end = isoDay(job.dateOut);
    if (!end) end = job.status && FINISHED.test(job.status) ? start : today;
    if (end < start) end = start;
    let guard = 0;
    for (let d = start; d <= end && guard < 400; d = nextDay(d), guard += 1) {
      if (d >= from && d <= to && d <= today) days.add(d);
    }
  }
  return Array.from(days).sort();
}

export type FleetWorkshopDays = { state: "ok" | "unavailable"; byPlate: Record<string, string[] | null> };

export async function fleetWorkshopDays(from: string, to: string, today: string): Promise<FleetWorkshopDays> {
  const plates = FLEET.map((vehicle) => vehicle.plate);
  const parts = await eachPlate(async (plate) => workshopDaysInPeriod(await maintenanceForPlate(plate), from, to, today));
  const byPlate: Record<string, string[] | null> = {};
  plates.forEach((plate, index) => {
    byPlate[plate] = parts[index] ?? null;
  });
  return { state: parts.some((part) => part === null) ? "unavailable" : "ok", byPlate };
}
