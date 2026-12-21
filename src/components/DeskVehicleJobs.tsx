"use client";

import { useEffect, useState } from "react";
import { daysChargedLabel } from "../lib/hire";
import { EXTRA_KM_RATE, FUEL_LEVELS, fuelShortfall, mileageSummary, type VehicleJob } from "../lib/vehicleJobs";

// "Past jobs" on a vehicle record (desk → Vehicle records, Homer 30 Nov 2026). Every hire the vehicle has been out
// on, newest first, as tidy rows that open to show fuel and mileage out and in, the distance driven, and notes.
// Each job's details can be entered and corrected with Edit. A mileage-in higher than the vehicle's odometer
// updates the odometer. Loaded only when opened, so the desk stays quick.

const SHOW_FIRST = 10;
const input = "h-10 w-full min-w-0 rounded-lg border border-[#c8c8c8] bg-white px-3 text-sm text-[#171717]";
const label = "mb-1 block text-[13px] text-[#595959]";
const btnLight =
  "inline-flex min-h-[34px] items-center rounded-lg border border-[#dadce0] bg-white px-3 text-[13px] font-bold hover:bg-[#f5f5f3]";
const btnDark = "inline-flex min-h-[34px] items-center rounded-lg bg-[#171717] px-3 text-[13px] font-bold text-white disabled:opacity-50";

// "24 Nov", or "24 Nov 2025" for an earlier year.
function day(iso: string) {
  const thisYear = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi" }).format(new Date()).slice(0, 4);
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: iso.slice(0, 4) === thisYear ? undefined : "numeric",
    timeZone: "UTC",
  }).format(new Date(iso + "T00:00:00Z"));
}
function km(value: number | null) {
  return value === null ? "—" : value.toLocaleString("en-US") + " km";
}
function chip(text: string, tone: "blue" | "amber" | "green" | "grey") {
  const tones = {
    blue: "border-[#aecbfa] bg-[#e8f0fe] text-[#174ea6]",
    amber: "border-[#f9d46b] bg-[#feefc3] text-[#5f4400]",
    green: "border-[#81c995] bg-[#ceead6] text-[#0d5a2a]",
    grey: "border-[#dadce0] bg-[#f1f3f4] text-[#3c4043]",
  };
  return <span className={"whitespace-nowrap rounded-[10px] border px-2 py-0.5 text-xs font-bold " + tones[tone]}>{text}</span>;
}

const ksh = (n: number) => "KSh " + Math.round(n).toLocaleString("en-US");
const daysText = (n: number) => (n === 1 ? "1 day" : n + " days");

// Days charged (Homer, 21 Dec 2026): when the client, often an insurance company, pays for fewer days than the car
// was out. Changes the charge, the booking's total and its invoice (a new version if it has a number).
type MoveCheck = {
  days: number;
  was: number;
  charge: number;
  chargeWas: number;
  clearsDaysCharged: boolean;
  carsMoved: number;
  clashes: { reference: string; customerName: string; plate: string; pickup: string; returnOn: string; pickTime: string; retTime: string }[];
  total: number | null;
};
const dayShort = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }).format(new Date(iso + "T00:00:00Z"));

// Move a job's dates from the job card (Homer, 21 Dec 2026). The car stays the same; a clash with another booking on
// it is flagged as soon as the dates are entered, and moving onto it anyway needs a reason (an approved overlap).
export function MoveDates({ job, onCancel, onDone }: { job: DaysChargedJob; onCancel: () => void; onDone: (message: string) => void }) {
  const [when, setWhen] = useState({ pickup: job.pickup, pickTime: job.pickTime, returnOn: job.returnOn, retTime: job.retTime });
  const [checked, setChecked] = useState<MoveCheck | null>(null);
  const [problem, setProblem] = useState("");
  const [approve, setApprove] = useState(false);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const id = (name: string) => "mv-" + job.bookingId.slice(0, 8) + "-" + name;
  const same = when.pickup === job.pickup && when.pickTime === job.pickTime && when.returnOn === job.returnOn && when.retTime === job.retTime;
  const send = (extra: Record<string, unknown>) =>
    fetch("/api/hire/staff/vehicles/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "moveDates", bookingId: job.bookingId, ...when, ...extra }),
    });

  useEffect(() => {
    setChecked(null);
    setProblem("");
    if (same || !when.pickup || !when.returnOn || !when.pickTime || !when.retTime) return;
    let live = true;
    const timer = setTimeout(async () => {
      try {
        const response = await send({ check: true });
        const body = await response.json();
        if (!live) return;
        if (!response.ok) setProblem(body.error || "Those dates could not be checked.");
        else setChecked(body);
      } catch {
        if (live) setProblem("Those dates could not be checked.");
      }
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [when.pickup, when.pickTime, when.returnOn, when.retTime]);

  const clash = Boolean(checked?.clashes.length);
  const ready = checked && !problem && (!clash || (approve && note.trim().length >= 3));

  async function save() {
    setProblem("");
    setSaving(true);
    try {
      const response = await send({ approve: clash && approve, note });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "The dates could not be moved.");
      onDone(
        job.reference + ": moved to " + dayShort(when.pickup) + " " + when.pickTime + " → " + dayShort(when.returnOn) + " " + when.retTime +
          (body.carsMoved ? " (with " + (body.carsMoved === 1 ? "its other car" : "its " + body.carsMoved + " other cars") + ")" : "") +
          (body.clashes.length ? ", overlap approved" : "") + ". " +
          (body.total !== null ? "Booking total now " + ksh(body.total) + "; the invoice is updated." : ""),
      );
    } catch (err) {
      setProblem(err instanceof Error ? err.message : "The dates could not be moved.");
    } finally {
      setSaving(false);
    }
  }

  const field = (key: keyof typeof when, text: string, type: "date" | "time") => (
    <div>
      <label htmlFor={id(key)} className={label}>
        {text}
      </label>
      <input
        id={id(key)}
        data-move={key}
        type={type}
        value={when[key]}
        onChange={(e) => setWhen((w) => ({ ...w, [key]: e.target.value }))}
        className={input}
      />
    </div>
  );

  return (
    <div data-move-dates className="mt-2 grid gap-2 border-t border-[#e5e5e5] pt-2">
      <p className="text-[13px] font-bold">Move dates</p>
      <div className="grid gap-2 [grid-template-columns:repeat(auto-fit,minmax(130px,1fr))]">
        {field("pickup", "Pick-up date", "date")}
        {field("pickTime", "Pick-up time", "time")}
        {field("returnOn", "Return date", "date")}
        {field("retTime", "Return time", "time")}
      </div>
      {checked && (
        <p data-move-summary className="text-[13px] text-[#595959]">
          {daysText(checked.days)}
          {checked.days !== checked.was ? " (was " + daysText(checked.was) + ")" : ", the same length"} · charge for this car{" "}
          <strong className="text-[#171717]">{ksh(checked.charge)}</strong>
          {checked.charge !== checked.chargeWas ? " (was " + ksh(checked.chargeWas) + ")" : " (no change)"}
          {checked.carsMoved > 0 && " · " + (checked.carsMoved === 1 ? "its other car moves" : "its " + checked.carsMoved + " other cars move") + " with it"}
          {checked.clearsDaysCharged && " · the change to the days charged is cleared (every day charged)"}
        </p>
      )}
      {checked && !clash && (
        <p data-move-free className="text-[13px] font-bold text-[#0d5a2a]">
          ✓ No clash: the car is free on those dates.
        </p>
      )}
      {clash && checked && (
        <div data-move-clash role="alert" className="rounded-md border border-[#f3b4ae] bg-[#fdecea] px-2.5 py-2 text-[13px] text-[#a50e0e]">
          <p className="font-bold">⚠ Overlaps {checked.clashes.length === 1 ? "another booking" : checked.clashes.length + " bookings"} on this car:</p>
          <ul className="mt-1 list-disc pl-5">
            {checked.clashes.map((c) => (
              <li key={c.reference + c.pickup}>
                {c.reference} · {c.customerName} · {c.plate} · {dayShort(c.pickup)} {c.pickTime} → {dayShort(c.returnOn)} {c.retTime}
              </li>
            ))}
          </ul>
          <label className="mt-2 flex items-center gap-2 font-bold text-[#171717]">
            <input type="checkbox" data-move-approve checked={approve} onChange={(e) => setApprove(e.target.checked)} />
            Move it anyway (approve the overlap)
          </label>
          {approve && (
            <input
              data-move-note
              value={note}
              maxLength={200}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Reason, e.g. the other hire returns that morning"
              className={input + " mt-2"}
            />
          )}
        </div>
      )}
      {problem && (
        <p role="alert" data-move-problem className="text-[13px] font-bold text-[#a50e0e]">
          {problem}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" data-move-save onClick={save} disabled={saving || !ready} className={btnDark}>
          {saving ? "Moving…" : "Move dates"}
        </button>
        <button type="button" onClick={onCancel} className={btnLight}>
          Cancel
        </button>
      </div>
    </div>
  );
}

// Also shown on a booking selected on the booking calendar (Homer, 21 Dec 2026).
export type DaysChargedJob = Pick<VehicleJob, "bookingId" | "reference" | "days" | "status" | "pickup" | "pickTime" | "returnOn" | "retTime" | "charge" | "fullCharge" | "daysCharged" | "isExtra" | "insuranceJob">;
export function DaysCharged({ job, canEdit, onDone, startEditing = false }: { job: DaysChargedJob; canEdit: boolean; onDone: (message: string) => void; startEditing?: boolean }) {
  const out = Math.max(1, job.days);
  const now = job.daysCharged?.days || out;
  const [editing, setEditing] = useState(startEditing);
  const [days, setDays] = useState(String(now));
  const [note, setNote] = useState(job.daysCharged?.note || "");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [moving, setMoving] = useState(false);
  const id = (name: string) => "dc-" + job.bookingId.slice(0, 8) + "-" + name;
  const n = /^\d+$/.test(days.trim()) ? Number(days.trim()) : NaN;
  const preview = Number.isFinite(n) && n >= 1 && n <= 366 ? (n === out ? job.fullCharge : Math.round((job.fullCharge * n) / out)) : null;
  const active = job.status === "pending" || job.status === "confirmed";

  async function save(value: string) {
    setError("");
    setSaving(true);
    try {
      const response = await fetch("/api/hire/staff/vehicles/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "daysCharged", bookingId: job.bookingId, days: value, note }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "The days charged could not be saved.");
      setEditing(false);
      onDone(
        job.reference + ": " + (body.days === body.of ? "every day charged again" : daysChargedLabel(body.days, body.of)) + ", " + ksh(body.charge) +
          (body.total !== null ? ". Booking total now " + ksh(body.total) + "; the invoice is updated." : "."),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "The days charged could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div data-days-charged className={"mt-2 rounded-md border px-2.5 py-2 text-[13px] " + (job.daysCharged ? "border-[#f9d46b] bg-[#fef7e0]" : "border-[#e5e5e5] bg-[#fafafa]")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>
          <span className="text-[#595959]">Days charged </span>
          <strong data-days-charged-text>
            {now > out ? daysText(now) + " (car out " + daysText(out) + ")" : now + " of " + daysText(out)} · {ksh(job.charge)}
          </strong>
          {job.charge === 0 && !job.daysCharged && <span className="text-[#595959]"> (no charge)</span>}
          {job.daysCharged && (
            <span className="block text-xs text-[#595959]">
              {job.daysCharged.note ? job.daysCharged.note + " · " : ""}normal price {ksh(job.fullCharge)} · changed by {job.daysCharged.by}
              {job.daysCharged.at
                ? ", " + new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Nairobi", day: "numeric", month: "short" }).format(new Date(job.daysCharged.at))
                : ""}
            </span>
          )}
          {job.isExtra && <span className="block text-xs text-[#595959]">This car is on another booking: the change goes on that booking&apos;s invoice.</span>}
        </span>
        {canEdit && active && !editing && !moving && (
          <span className="flex flex-wrap gap-2">
          <button type="button" data-days-charged-edit onClick={() => {
              setDays(String(now));
              setNote(job.daysCharged?.note || "");
              setError("");
              setEditing(true);
            }} className={btnLight}>
            Change days charged
          </button>
          <button type="button" data-move-dates-edit onClick={() => setMoving(true)} className={btnLight}>
            Move dates
          </button>
          </span>
        )}
      </div>
      {moving && <MoveDates job={job} onCancel={() => setMoving(false)} onDone={(message) => { setMoving(false); onDone(message); }} />}
      {editing && (
        <div className="mt-2 grid gap-2">
          <div className="grid gap-2 [grid-template-columns:repeat(auto-fit,minmax(150px,1fr))]">
            <div>
              <label htmlFor={id("days")} className={label}>
                Days to charge (out {daysText(out)})
              </label>
              <input id={id("days")} data-days-charged-input inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} className={input} />
            </div>
            <div>
              <label htmlFor={id("note")} className={label}>
                Reason (shown on the invoice)
              </label>
              <input
                id={id("note")}
                data-days-charged-note
                value={note}
                maxLength={200}
                onChange={(e) => setNote(e.target.value)}
                placeholder={job.insuranceJob ? "e.g. Insurer approved 7 days" : "e.g. Returned early / extra days agreed with client"}
                className={input}
              />
            </div>
          </div>
          <p className="text-[13px] text-[#595959]">
            {preview !== null ? (
              <>
                New charge for this car: <strong className="text-[#171717]">{ksh(preview)}</strong> (was {ksh(job.charge)}). The hire dates stay the same.
              </>
            ) : (
              "Enter a whole number of days, fewer or more than " + daysText(out) + "."
            )}
          </p>
          {error && (
            <p role="alert" className="text-[13px] font-bold text-[#a50e0e]">
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" data-days-charged-save onClick={() => save(days)} disabled={saving || preview === null} className={btnDark}>
              {saving ? "Saving…" : "Save days charged"}
            </button>
            {job.daysCharged && (
              <button type="button" onClick={() => save(String(out))} disabled={saving} className={btnLight}>
                Charge every day again
              </button>
            )}
            <button type="button" onClick={() => setEditing(false)} className={btnLight}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function JobEdit({ job, vehicleId, onDone, onCancel }: { job: VehicleJob; vehicleId: string; onDone: (odometer: number | null) => void; onCancel: () => void }) {
  const [fuelOut, setFuelOut] = useState(job.fuelOut);
  const [fuelIn, setFuelIn] = useState(job.fuelIn);
  const [kmOut, setKmOut] = useState(job.kmOut === null ? "" : String(job.kmOut));
  const [kmIn, setKmIn] = useState(job.kmIn === null ? "" : String(job.kmIn));
  const [notes, setNotes] = useState(job.notes);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const id = (name: string) => "vj-" + job.bookingId.slice(0, 8) + "-" + name;

  async function save() {
    setError("");
    setSaving(true);
    try {
      const response = await fetch("/api/hire/staff/vehicles/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bookingId: job.bookingId, vehicleId, fuelOut, fuelIn, kmOut, kmIn, notes }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "The job could not be saved.");
      onDone(body.odometer ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The job could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  const fuelSelect = (value: string, set: (v: string) => void, name: string, text: string) => (
    <div>
      <label htmlFor={id(name)} className={label}>
        {text}
      </label>
      <select id={id(name)} value={value} onChange={(e) => set(e.target.value)} className={input}>
        <option value="">Not recorded</option>
        {FUEL_LEVELS.map((level) => (
          <option key={level} value={level}>
            {level}
          </option>
        ))}
      </select>
    </div>
  );
  const kmInput = (value: string, set: (v: string) => void, name: string, text: string) => (
    <div>
      <label htmlFor={id(name)} className={label}>
        {text}
      </label>
      <input id={id(name)} inputMode="numeric" value={value} onChange={(e) => set(e.target.value)} placeholder="e.g. 152400" className={input} />
    </div>
  );

  return (
    <div className="grid gap-3">
      <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(130px,1fr))]">
        {fuelSelect(fuelOut, setFuelOut, "fuelOut", "Fuel out")}
        {fuelSelect(fuelIn, setFuelIn, "fuelIn", "Fuel in")}
        {kmInput(kmOut, setKmOut, "kmOut", "Mileage out (km)")}
        {kmInput(kmIn, setKmIn, "kmIn", "Mileage in (km)")}
      </div>
      <div>
        <label htmlFor={id("notes")} className={label}>
          Notes
        </label>
        <textarea
          id={id("notes")}
          rows={3}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Condition on return, damage, cleaning, anything else"
          className="w-full rounded-lg border border-[#c8c8c8] bg-white px-3 py-2 text-sm text-[#171717]"
        />
      </div>
      {error && (
        <p role="alert" className="text-[13px] font-bold text-[#a50e0e]">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={save} disabled={saving} className={btnDark}>
          {saving ? "Saving…" : "Save job"}
        </button>
        <button type="button" onClick={onCancel} className={btnLight}>
          Cancel
        </button>
      </div>
    </div>
  );
}

export default function DeskVehicleJobs({
  vehicleId,
  plate,
  onSaved,
  onOpenBooking,
  canEditDays = false,
}: {
  vehicleId: string;
  plate: string;
  canEditDays?: boolean; // Homer, James and Joyce: change the days charged (it changes the invoice)
  onSaved: (message: string, odometerChanged: boolean) => void;
  onOpenBooking?: (bookingId: string) => boolean; // false when the booking isn't on the desk's list
}) {
  const [open, setOpen] = useState(false);
  const [jobs, setJobs] = useState<VehicleJob[] | null>(null);
  const [error, setError] = useState("");
  const [openJob, setOpenJob] = useState<Record<string, boolean>>({});
  const [editing, setEditing] = useState("");
  const [showAll, setShowAll] = useState(false);

  async function load() {
    setError("");
    try {
      const response = await fetch("/api/hire/staff/vehicles/jobs?id=" + encodeURIComponent(vehicleId), { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "The past jobs could not be loaded.");
      setJobs(body.jobs || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The past jobs could not be loaded.");
    }
  }

  const shown = jobs ? (showAll ? jobs : jobs.slice(0, SHOW_FIRST)) : [];
  const toFill = jobs ? jobs.filter((job) => !job.updatedAt && !job.onHireNow).length : 0;

  return (
    <div className="mt-2 rounded-lg border border-[#e5e5e5] bg-white">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          if (!open && !jobs) load();
          setOpen(!open);
        }}
        className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left"
      >
        <span>
          <strong className="text-sm">Past jobs</strong>
          <span className="ml-1.5 text-[13px] text-[#595959]">
            {jobs ? (jobs.length === 1 ? "1 hire" : jobs.length + " hires") + (toFill ? " · " + toFill + " to fill in" : "") : "Fuel, mileage and notes for each hire"}
          </span>
        </span>
        <span aria-hidden="true" className="text-[#595959]">
          {open ? "▲" : "▼"}
        </span>
      </button>

      {open && (
        <div className="border-t border-[#e5e5e5] px-2.5 pb-2.5 pt-2">
          {!jobs && !error && <p className="px-1 py-2 text-[13px] text-[#595959]">Loading past jobs…</p>}
          {error && (
            <p role="alert" className="px-1 py-2 text-[13px] font-bold text-[#a50e0e]">
              {error}
            </p>
          )}
          {jobs && jobs.length === 0 && <p className="px-1 py-2 text-[13px] text-[#595959]">{plate} hasn&apos;t been out on a hire yet.</p>}
          <ul className="grid list-none gap-1.5 p-0">
            {shown.map((job) => {
              const isOpen = Boolean(openJob[job.bookingId]);
              const miles = mileageSummary(job);
              const short = fuelShortfall(job.fuelOut, job.fuelIn);
              return (
                <li key={job.bookingId} className="overflow-hidden rounded-lg border border-[#e5e5e5]">
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setOpenJob((cur) => ({ ...cur, [job.bookingId]: !cur[job.bookingId] }))}
                    className="flex w-full items-center justify-between gap-2 bg-[#fafafa] px-3 py-2 text-left hover:bg-[#f3f3f1]"
                  >
                    <span className="min-w-0">
                      <strong className="text-[13px]">{job.reference}</strong>
                      <span className="text-[13px]"> · {job.customerName}</span>
                      <span className="block text-xs text-[#595959]">
                        {day(job.pickup)} {job.pickTime} → {day(job.returnOn)} {job.retTime}
                        {miles ? " · " + miles.driven.toLocaleString("en-US") + " km" : ""}
                      </span>
                    </span>
                    <span className="flex flex-none items-center gap-1.5">
                      {job.onHireNow ? chip("On hire now", "blue") : job.updatedAt ? chip("Logged", "green") : chip("To fill in", "amber")}
                      {job.movedAway && chip("Moved to another plate", "grey")}
                      {job.daysCharged && job.daysCharged.days !== job.days && chip(daysChargedLabel(job.daysCharged.days, job.days), "amber")}
                      <span aria-hidden="true" className="text-xs text-[#595959]">
                        {isOpen ? "▲" : "▼"}
                      </span>
                    </span>
                  </button>
                  {isOpen && (
                    <div className="border-t border-[#e5e5e5] px-3 py-2.5">
                      {editing === job.bookingId ? (
                        <JobEdit
                          job={job}
                          vehicleId={vehicleId}
                          onCancel={() => setEditing("")}
                          onDone={async (odometer) => {
                            setEditing("");
                            await load();
                            onSaved(
                              job.reference + " saved on " + plate + "." + (odometer !== null ? " Odometer updated to " + odometer.toLocaleString("en-US") + " km." : ""),
                              odometer !== null,
                            );
                          }}
                        />
                      ) : (
                        <>
                          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[13px]">
                            <div>
                              <dt className="text-[#595959]">Fuel out</dt>
                              <dd className="font-bold">{job.fuelOut || "—"}</dd>
                            </div>
                            <div>
                              <dt className="text-[#595959]">Fuel in</dt>
                              <dd className="font-bold">{job.fuelIn || "—"}</dd>
                            </div>
                            <div>
                              <dt className="text-[#595959]">Mileage out</dt>
                              <dd className="font-bold">{km(job.kmOut)}</dd>
                            </div>
                            <div>
                              <dt className="text-[#595959]">Mileage in</dt>
                              <dd className="font-bold">{km(job.kmIn)}</dd>
                            </div>
                          </dl>
                          {(miles || short) && (
                            <div className="mt-2 grid gap-0.5 rounded-md bg-[#f5f5f3] px-2.5 py-1.5 text-[13px]">
                              {miles && (
                                <span>
                                  Driven <strong>{miles.driven.toLocaleString("en-US")} km</strong> (allowance{" "}
                                  {miles.allowance.toLocaleString("en-US")} km for {job.days === 1 ? "1 day" : job.days + " days"})
                                  {miles.extra > 0 && (
                                    <strong className="text-[#a50e0e]">
                                      {" "}
                                      · {miles.extra.toLocaleString("en-US")} km over, KSh {miles.charge.toLocaleString("en-US")} at KSh {EXTRA_KM_RATE}/km
                                    </strong>
                                  )}
                                </span>
                              )}
                              {short && <strong className="text-[#a50e0e]">Fuel: came back with {short}</strong>}
                            </div>
                          )}
                          <DaysCharged
                            job={job}
                            canEdit={canEditDays}
                            onDone={async (message) => {
                              await load();
                              onSaved(message, true); // the booking total changed: reload the desk
                            }}
                          />
                          <div className="mt-2 text-[13px]">
                            <span className="text-[#595959]">Notes</span>
                            <p className="mt-0.5 whitespace-pre-line">{job.notes || <span className="text-[#595959]">None</span>}</p>
                          </div>
                          {job.updatedAt && (
                            <p className="mt-1.5 text-xs text-[#595959]">
                              Last edited{" "}
                              {new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Nairobi", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(
                                new Date(job.updatedAt),
                              )}{" "}
                              by {job.updatedBy}
                            </p>
                          )}
                          <div className="mt-2.5 flex flex-wrap gap-2">
                            <button type="button" onClick={() => setEditing(job.bookingId)} className={job.updatedAt ? btnLight : btnDark}>
                              {job.updatedAt ? "Edit" : "Fill in"}
                            </button>
                            {onOpenBooking && (
                              <button
                                type="button"
                                onClick={() => {
                                  if (!onOpenBooking(job.bookingId)) setError(job.reference + " is older than the bookings loaded on the desk.");
                                }}
                                className={btnLight}
                              >
                                Open booking
                              </button>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {jobs && jobs.length > SHOW_FIRST && (
            <button type="button" onClick={() => setShowAll(!showAll)} className={btnLight + " mt-2"}>
              {showAll ? "Show the latest " + SHOW_FIRST : "Show all " + jobs.length + " jobs"}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
