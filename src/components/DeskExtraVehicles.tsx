"use client";

import { useState } from "react";
import { HOURS, hireDays, ksh, todayNairobi, type StaffBooking } from "../lib/hire";
import { clashesFor } from "./DeskPlateChoice";
import type { DeskVehicle } from "./HireDesk";

// Cars on this booking (Homer, 10 Dec 2026): a booking can be changed while the car is out on hire, and a
// replacement or extra car added for some of its days, e.g. a saloon for three days while the hired Prado is
// repaired. Each car holds its own days on the calendar, and the booking's one invoice lists every car used.
// Replacement cars (free unless charged) and extra cars (charged) are kept apart (Homer, 14 Dec 2026) so the desk
// can see clearly what each one adds to the bill.

const KIND = {
  replacement: { label: "Replacement car", tag: "border-[#f6c26b] bg-[#fef7e0] text-[#7a4b00]", hint: "Free unless you enter a charge" },
  extra: { label: "Extra car", tag: "border-[#aecbfa] bg-[#e8f0fe] text-[#174ea6]", hint: "Charged at the car's daily rate" },
} as const;

const label = "mb-1 block text-[13px] text-[#595959]";
const input = "h-10 w-full min-w-0 rounded-lg border border-[#c8c8c8] bg-white px-3 text-sm text-[#171717]";
const dateIn = "h-10 min-w-0 flex-[1_1_130px] rounded-lg border border-[#c8c8c8] bg-white px-2 text-sm text-[#171717]";
const timeSel = "h-10 w-[88px] flex-none rounded-lg border border-[#c8c8c8] bg-white px-1 text-sm text-[#171717]";
const btn = "inline-flex min-h-[38px] cursor-pointer items-center justify-center rounded-lg border px-3 text-[13px] font-bold disabled:opacity-50";

const day = (iso: string) => new Date(iso + "T00:00:00Z").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

export default function DeskExtraVehicles({
  booking,
  fleet,
  holds,
  onChanged,
}: {
  booking: StaffBooking;
  fleet: DeskVehicle[];
  holds: StaffBooking[];
  onChanged: (message: string) => void | Promise<void>;
}) {
  const extras = booking.extraVehicles || [];
  const today = todayNairobi();
  const [adding, setAdding] = useState<"" | "replacement" | "extra">("");
  const [vehicleId, setVehicleId] = useState("");
  const [pickup, setPickup] = useState(today > booking.pickup && today <= booking.returnOn ? today : booking.pickup);
  const [returnOn, setReturnOn] = useState(booking.returnOn);
  const [pickTime, setPickTime] = useState("09:00");
  const [retTime, setRetTime] = useState(booking.retTime);
  const [charge, setCharge] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const chosen = fleet.find((v) => v.id === vehicleId);
  const days = pickup && returnOn && returnOn >= pickup ? hireDays(pickup, returnOn, pickTime, retTime) : 0;
  const usual = chosen?.rate ? days * chosen.rate : 0;
  const chargeText = charge ?? (adding === "replacement" ? "0" : String(usual));
  const totals = { replacement: 0, extra: 0 };
  for (const x of extras) totals[x.kind] += x.charge;
  // Cars free on those days (the calendar's holds include other replacement cars).
  const options = fleet
    .filter((v) => v.id !== booking.vehicleId)
    .map((v) => ({ v, busy: clashesFor(v.id, pickup, returnOn, holds).length > 0 }))
    .sort((a, b) => Number(a.busy) - Number(b.busy) || a.v.model.localeCompare(b.v.model) || a.v.plate.localeCompare(b.v.plate));

  async function post(payload: Record<string, unknown>) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/hire/staff/bookings/extra", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "That could not be saved.");
      return body;
    } finally {
      setBusy(false);
    }
  }

  if (booking.status !== "pending" && booking.status !== "confirmed") return null;

  return (
    <div data-extra-vehicles className="mt-3.5 rounded-lg border border-[#e5e5e5] bg-[#fafaf8] p-3.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <strong className="block text-sm">Cars on this booking</strong>
          <p className="mt-0.5 text-[13px] text-[#595959]">
            A <strong>replacement car</strong> stands in while the hired car is off the road (free unless you charge for it).
            An <strong>extra car</strong> is another car on the same hire (charged). Both go on the same invoice.
          </p>
        </div>
        {!adding && (
          <div className="flex flex-wrap gap-2">
            <button type="button" data-add-replacement onClick={() => { setAdding("replacement"); setCharge(null); }} className={btn + " border-[#171717] bg-white text-[#171717]"}>
              + Replacement car
            </button>
            <button type="button" data-add-extra onClick={() => { setAdding("extra"); setCharge(null); }} className={btn + " border-[#171717] bg-[#171717] text-white"}>
              + Extra car
            </button>
          </div>
        )}
      </div>
      <ul className="mt-2.5 grid gap-1.5 text-sm">
        <li className="rounded-md bg-white px-2.5 py-1.5">
          <strong>{booking.plate || "No plate yet"}</strong> {booking.model} · {day(booking.pickup)} {booking.pickTime} to {day(booking.returnOn)} {booking.retTime} · main car
        </li>
        {extras.map((x) => (
          <li key={x.id} data-extra-row={x.kind} className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-white px-2.5 py-1.5">
            <span className="min-w-0">
              <span className={"mr-1.5 inline-block rounded-[10px] border px-2 py-0.5 text-[11px] font-bold " + KIND[x.kind].tag}>{KIND[x.kind].label}</span>
              <strong>{x.plate}</strong> {x.make} · {day(x.pickup)} {x.pickTime} to {day(x.returnOn)} {x.retTime} · {x.days} day{x.days === 1 ? "" : "s"} ·{" "}
              {x.charge ? ksh(x.charge) : "no charge"}
              {x.note && !x.note.startsWith("Added by") ? <span className="text-[#595959]"> · {x.note.replace(/ · Added by .*$/, "")}</span> : null}
            </span>
            <button
              type="button"
              disabled={busy}
              className={btn + " border-[#dadce0] bg-white"}
              onClick={async () => {
                if (!window.confirm("Take " + x.plate + " off this booking? The car becomes free and its charge comes off the total.")) return;
                try {
                  await post({ action: "remove", extraId: x.id });
                  await onChanged(x.plate + " taken off " + booking.reference + ".");
                } catch (err) {
                  setError(err instanceof Error ? err.message : "That could not be saved.");
                }
              }}
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
      {extras.length > 0 && (
        <p data-extra-totals className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-[13px]">
          <span>
            Replacement cars: <strong>{totals.replacement ? ksh(totals.replacement) : "no charge"}</strong>
            <span className="text-[#595959]"> ({extras.filter((x) => x.kind === "replacement").length})</span>
          </span>
          <span>
            Extra cars: <strong>{ksh(totals.extra)}</strong>
            <span className="text-[#595959]"> ({extras.filter((x) => x.kind === "extra").length})</span>
          </span>
        </p>
      )}
      {adding && (
        <div className="mt-3 grid gap-3 rounded-lg border border-[#dadce0] bg-white p-3" data-extra-form={adding}>
          <strong className="text-sm">
            Add {adding === "replacement" ? "a replacement car" : "an extra car"}{" "}
            <span className="font-normal text-[#595959]">· {KIND[adding].hint}</span>
          </strong>
          <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr))]">
            <div>
              <label htmlFor={"xFrom" + booking.id.slice(0, 6)} className={label}>
                Goes out
              </label>
              <div className="flex gap-1.5">
                <input id={"xFrom" + booking.id.slice(0, 6)} type="date" min={booking.pickup} max={booking.returnOn} value={pickup} onChange={(e) => setPickup(e.target.value)} className={dateIn} />
                <select aria-label="Time it goes out" value={pickTime} onChange={(e) => setPickTime(e.target.value)} className={timeSel}>
                  {HOURS.map((h) => (
                    <option key={h}>{h}</option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label htmlFor={"xTo" + booking.id.slice(0, 6)} className={label}>
                Comes back
              </label>
              <div className="flex gap-1.5">
                <input id={"xTo" + booking.id.slice(0, 6)} type="date" min={pickup} max={booking.returnOn} value={returnOn} onChange={(e) => setReturnOn(e.target.value)} className={dateIn} />
                <select aria-label="Time it comes back" value={retTime} onChange={(e) => setRetTime(e.target.value)} className={timeSel}>
                  {HOURS.map((h) => (
                    <option key={h}>{h}</option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label htmlFor={"xCar" + booking.id.slice(0, 6)} className={label}>
                Car
              </label>
              <select
                id={"xCar" + booking.id.slice(0, 6)}
                value={vehicleId}
                onChange={(e) => {
                  setVehicleId(e.target.value);
                  setCharge(null);
                }}
                className={input}
              >
                <option value="">Choose a car…</option>
                {options.map(({ v, busy: taken }) => (
                  <option key={v.id} value={v.id} disabled={taken}>
                    {v.plate} {v.make || v.model} ({v.model}){taken ? " · booked" : ""}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor={"xCharge" + booking.id.slice(0, 6)} className={label}>
                Charge for this car (KSh)
              </label>
              <input id={"xCharge" + booking.id.slice(0, 6)} inputMode="numeric" value={chargeText} onChange={(e) => setCharge(e.target.value)} className={input} />
              <p className="mt-1 text-xs text-[#595959]">
                {adding === "replacement"
                  ? "Free by default." + (chosen?.rate ? " Usual price " + days + " day" + (days === 1 ? "" : "s") + " × " + ksh(chosen.rate) + " = " + ksh(usual) + "." : "")
                  : (chosen?.rate ? days + " day" + (days === 1 ? "" : "s") + " × " + ksh(chosen.rate) + " = " + ksh(usual) + ". " : "") + "0 if it's free."}
              </p>
            </div>
          </div>
          <div>
            <label htmlFor={"xNote" + booking.id.slice(0, 6)} className={label}>
              Why (optional, shown on the invoice)
            </label>
            <input id={"xNote" + booking.id.slice(0, 6)} value={note} onChange={(e) => setNote(e.target.value)} placeholder={adding === "replacement" ? "e.g. while the Prado is repaired" : "e.g. second car for the family"} className={input} />
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              data-save-extra
              className={btn + " border-[#171717] bg-[#171717] text-white"}
              onClick={async () => {
                if (!vehicleId) return setError("Choose the car.");
                try {
                  const result = await post({ action: "add", kind: adding, bookingId: booking.id, vehicleId, pickup, returnOn, pickTime, retTime, charge: chargeText, note });
                  setAdding("");
                  setVehicleId("");
                  setCharge(null);
                  setNote("");
                  await onChanged((chosen?.plate || "The car") + " added to " + booking.reference + " as " + (adding === "replacement" ? "a replacement car" : "an extra car") + " (" + result.reference + ").");
                } catch (err) {
                  setError(err instanceof Error ? err.message : "That could not be saved.");
                }
              }}
            >
              {busy ? "Saving…" : "Add to the booking"}
            </button>
            <button type="button" onClick={() => { setAdding(""); setError(""); }} className={btn + " border-[#dadce0] bg-white"}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm font-bold text-[#a50e0e]">
          {error}
        </p>
      )}
    </div>
  );
}
