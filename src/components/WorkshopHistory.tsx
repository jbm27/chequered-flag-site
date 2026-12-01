"use client";

import React, { useEffect, useState } from "react";

type WorkshopJob = {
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

type WorkshopView =
  | {
      state: "record";
      nextService?: { km: number | null; date: string | null };
      jobs: WorkshopJob[];
    }
  | { state: "none" }
  | { state: "unavailable" };

function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : "";
}

function statusText(status: string) {
  const words = status.replace(/_/g, " ").trim().toLowerCase();
  if (!words) return "";
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function formatKm(km: number) {
  const digits = Number.isInteger(km) ? 0 : 2;
  return km.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits }) + " km";
}

function formatShillings(amount: number) {
  return (
    "KSh " +
    amount.toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
  );
}

function isJob(value: unknown): value is WorkshopJob {
  if (!value || typeof value !== "object") return false;
  const row = value as WorkshopJob;
  return Array.isArray(row.work);
}

function asHistory(value: unknown): WorkshopView | null {
  if (!value || typeof value !== "object") return null;
  const state = (value as { state?: unknown }).state;
  if (state === "none" || state === "unavailable") return { state };
  if (state !== "record") return null;
  const jobs = (value as { jobs?: unknown }).jobs;
  if (!Array.isArray(jobs) || !jobs.every(isJob)) return null;
  const next = (value as { nextService?: { km?: unknown; date?: unknown } }).nextService;
  return {
    state: "record",
    nextService: {
      km: next && typeof next.km === "number" && Number.isFinite(next.km) ? next.km : null,
      date: next ? text(next.date) || null : null,
    },
    jobs,
  };
}

export default function WorkshopHistory({ vehicleId, className = "mt-8" }: { vehicleId: string; className?: string }) {
  const [history, setHistory] = useState<WorkshopView | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setHistory(null);
    setFailed(false);
    fetch("/api/hire/staff/vehicles/" + encodeURIComponent(vehicleId) + "/maintenance", { cache: "no-store" })
      .then(async (response) => {
        const body = await response.json().catch(() => null);
        if (!active) return;
        const parsed = response.ok ? asHistory(body) : null;
        if (!parsed) {
          setFailed(true);
          return;
        }
        setHistory(parsed);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [vehicleId]);

  if (history === null && !failed) {
    return (
      <section className={className}>
        <h2 className="text-xl font-semibold tracking-tight">Workshop history</h2>
        <p className="mt-3 text-sm text-neutral-600" role="status">
          Checking the workshop…
        </p>
      </section>
    );
  }

  return <WorkshopHistoryBody history={failed || !history ? { state: "unavailable" } : history} className={className} />;
}

export function WorkshopHistoryBody({ history, className = "mt-8" }: { history: WorkshopView; className?: string }) {
  const next = history.state === "record" ? history.nextService : null;

  return (
    <section className={className}>
      <h2 className="text-xl font-semibold tracking-tight">Workshop history</h2>
      {history.state === "unavailable" && (
        <p className="mt-3 text-sm text-neutral-800" role="status">
          Workshop unavailable
        </p>
      )}
      {history.state === "none" && (
        <p className="mt-3 text-sm text-neutral-800" role="status">
          No workshop record
        </p>
      )}
      {history.state === "record" && (
        <div className="mt-4 space-y-4">
          {next && (next.date || next.km != null) && (
            <p className="text-sm text-neutral-800">
              Next service
              {next.date ? " " + next.date : ""}
              {next.km != null ? (next.date ? " · " : " ") + formatKm(next.km) : ""}
            </p>
          )}
          {history.jobs.map((job, index) => (
            <JobCard key={(job.jobNumber || "job") + "-" + index} job={job} />
          ))}
        </div>
      )}
    </section>
  );
}

function JobCard({ job }: { job: WorkshopJob }) {
  const status = statusText(text(job.status));
  const description = text(job.description);
  const dateIn = text(job.dateIn);
  const dateOut = text(job.dateOut);
  const invoiceNumber = text(job.invoiceNumber);
  const work = (job.work || []).map((item) => text(item)).filter(Boolean);
  const showInvoice = job.invoiceTotal != null || Boolean(invoiceNumber);
  const showReadings = Boolean(dateIn || dateOut || job.odometerIn != null || job.odometerOut != null);

  return (
    <article className="rounded-xl border border-neutral-200 p-5">
      {(job.jobNumber || status) && (
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          {job.jobNumber ? <h3 className="text-base font-semibold">{job.jobNumber}</h3> : null}
          {status ? <p className="text-sm text-neutral-600">{status}</p> : null}
        </div>
      )}
      {showReadings && (
        <div className={"space-y-1 text-sm text-neutral-800" + (job.jobNumber || status ? " mt-3" : "")}>
          {dateIn ? <p>Date in {dateIn}</p> : null}
          {dateOut ? <p>Date out {dateOut}</p> : null}
          {job.odometerIn != null ? <p>Odometer in {formatKm(job.odometerIn)}</p> : null}
          {job.odometerOut != null ? <p>Odometer out {formatKm(job.odometerOut)}</p> : null}
        </div>
      )}
      {description ? <p className="mt-3 text-sm text-neutral-800">{description}</p> : null}
      {work.length > 0 && (
        <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-neutral-800">
          {work.map((item, index) => (
            <li key={item + "-" + index}>{item}</li>
          ))}
        </ul>
      )}
      {showInvoice && (
        <p className="mt-3 text-sm font-medium text-neutral-900">
          {job.invoiceTotal != null ? formatShillings(job.invoiceTotal) : ""}
          {job.invoiceTotal != null && invoiceNumber ? " · " : ""}
          {invoiceNumber}
        </p>
      )}
    </article>
  );
}
