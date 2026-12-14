// Server-only. Which hire cars are in the workshop, and the workshop's latest odometer reading for each.
// The workshop is the source: a car with an open job card (not released yet) must not be hired.
// HIRE_FLEET_API_KEY is sent only to the workshop. Never log it or the Authorization header.

const PRODUCTION_WORKSHOP = "https://workshopmanagementproductiona8e5.up.railway.app";
const TIMEOUT_MS = 5000;

/** The workshop server: WORKSHOP_API_URL (e.g. the development server on preview builds), else production. */
export function workshopApiBase() {
  const raw = (process.env.WORKSHOP_API_URL || "").trim().replace(/\/+$/, "");
  if (/^https:\/\/[a-z0-9.-]+$/i.test(raw) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(raw)) return raw;
  return PRODUCTION_WORKSHOP;
}

/** "KCF 426V", "kcf-426v" → "KCF426V" (the same rule the workshop uses). */
export function plateKey(plate: string) {
  return String(plate || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export type WorkshopJobCard = { jobNumber: string | null; status: string | null; since: string | null; dueDate: string | null };
export type WorkshopCar = {
  plate: string;
  inWorkshop: boolean;
  jobs: WorkshopJobCard[];
  odometer: { km: number; at: string | null; source: string; jobNumber: string | null } | null;
};

function text(value: unknown, max: number) {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;
}

export function interpretWorkshopStatus(body: unknown): Map<string, WorkshopCar> | null {
  if (!body || typeof body !== "object" || !Array.isArray((body as { vehicles?: unknown }).vehicles)) return null;
  const out = new Map<string, WorkshopCar>();
  for (const raw of (body as { vehicles: unknown[] }).vehicles) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;
    const plate = plateKey(String(row.registration ?? row.plate ?? ""));
    if (!plate) continue;
    const jobs = Array.isArray(row.jobs)
      ? row.jobs.slice(0, 20).map((j) => {
          const job = (j && typeof j === "object" ? j : {}) as Record<string, unknown>;
          return { jobNumber: text(job.job_number, 40), status: text(job.status, 40), since: text(job.since, 32), dueDate: text(job.due_date, 32) };
        })
      : [];
    const odo = row.odometer && typeof row.odometer === "object" ? (row.odometer as Record<string, unknown>) : null;
    const km = odo && typeof odo.km === "number" && Number.isFinite(odo.km) && odo.km > 0 && odo.km < 3_000_000 ? Math.round(odo.km) : null;
    out.set(plate, {
      plate,
      inWorkshop: row.in_workshop === true,
      jobs,
      odometer: km ? { km, at: text(odo?.at, 32), source: text(odo?.source, 40) || "workshop", jobNumber: text(odo?.job_number, 40) } : null,
    });
  }
  return out;
}

/** Fetch every hire car's status from the workshop. null when it cannot be reached (keep what we had). */
export async function fetchWorkshopStatus(plates: string[]): Promise<Map<string, WorkshopCar> | null> {
  const key = process.env.HIRE_FLEET_API_KEY?.trim() || "";
  if (!key) return null;
  const wanted = Array.from(new Set(plates.map(plateKey).filter(Boolean))).slice(0, 200);
  if (!wanted.length) return new Map();
  try {
    const url = new URL(workshopApiBase() + "/api/fleet/status");
    url.searchParams.set("plates", wanted.join(","));
    const response = await fetch(url, {
      method: "GET",
      headers: { Accept: "application/json", Authorization: `Bearer ${key}` },
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.status !== 200) {
      console.error("workshop status lookup failed", response.status);
      await response.body?.cancel().catch(() => undefined);
      return null;
    }
    return interpretWorkshopStatus(await response.json());
  } catch {
    console.error("workshop status lookup failed");
    return null;
  }
}
