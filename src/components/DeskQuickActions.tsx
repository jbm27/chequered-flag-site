"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { balanceOf, ksh, type StaffBooking } from "../lib/hire";
import DeskContract from "./DeskContract";
import { DaysCharged, MoveDates, type DaysChargedJob } from "./DeskVehicleJobs";

// Quick buttons on the booking calendar (Homer, 21 Dec 2026). Clicking a booking's bar opens this small box under
// it: who, which car, what is owed and whether the contract is signed, with one-click buttons to record a payment,
// send the contract link, move the dates, change the days charged or call the customer. "Open full details" opens
// the booking as before. Each button opens its tool inside the box, so the desk doesn't have to scroll.

const input = "h-10 w-full min-w-0 rounded-lg border border-[#c8c8c8] bg-white px-3 text-sm text-[#171717]";
const big =
  "flex min-h-[40px] w-full items-center gap-2 rounded-lg border px-3 text-left text-[13px] font-bold disabled:opacity-50";
const light = big + " border-[#c8c8c8] bg-white text-[#171717] hover:bg-[#f5f5f3]";
const dark = big + " border-[#171717] bg-[#171717] text-white";

type View = "menu" | "pay" | "contract" | "move" | "days";

const dayShort = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short" }).format(new Date(iso + "T00:00:00Z"));

export default function DeskQuickActions({
  booking,
  carId,
  anchor,
  canEditDays,
  onClose,
  onOpenDetails,
  onChanged,
}: {
  booking: StaffBooking; // the main booking
  carId: string; // the bar that was clicked: the main booking or one of its replacement / extra cars
  anchor: HTMLElement;
  canEditDays: boolean; // Homer, James and Joyce: days charged and moving dates change the invoice
  onClose: () => void;
  onOpenDetails: () => void;
  onChanged: (message: string) => void | Promise<void>;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>("menu");
  const [flash, setFlash] = useState("");
  const [place, setPlace] = useState<{ left: number; top: number; maxHeight: number; sheet: boolean }>({ left: 0, top: 0, maxHeight: 400, sheet: false });
  const extra = booking.extraVehicles?.find((x) => x.id === carId);
  const active = booking.status === "pending" || booking.status === "confirmed";
  const owed = balanceOf(booking);
  const unsigned = active && booking.contract && !booking.contract.signed;
  const phone = booking.phone.replace(/[^\d+]/g, "");

  // The car the date and days tools work on: the bar that was clicked.
  const job: DaysChargedJob = extra
    ? {
        bookingId: extra.id,
        reference: booking.reference,
        days: extra.days,
        pickup: extra.pickup,
        pickTime: extra.pickTime,
        returnOn: extra.returnOn,
        retTime: extra.retTime,
        status: booking.status,
        charge: extra.charge,
        fullCharge: extra.daysCharged?.full || extra.charge,
        daysCharged: extra.daysCharged || null,
        isExtra: false,
        insuranceJob: Boolean(booking.insurer),
      }
    : {
        bookingId: booking.id,
        reference: booking.reference,
        days: booking.days,
        pickup: booking.pickup,
        pickTime: booking.pickTime,
        returnOn: booking.returnOn,
        retTime: booking.retTime,
        status: booking.status,
        charge: booking.hireTotal + booking.insuranceTotal,
        fullCharge: booking.daysCharged?.full || booking.hireTotal + booking.insuranceTotal,
        daysCharged: booking.daysCharged || null,
        isExtra: false,
        insuranceJob: Boolean(booking.insurer),
      };

  // Sits under the bar (or above it when there's no room), inside the window; a sheet at the bottom on a phone.
  // Checked every frame while open, so it follows the bar when the page scrolls or shifts (e.g. a notice appears).
  useLayoutEffect(() => {
    let frame = 0;
    let last = "";
    function measure() {
      const width = window.innerWidth;
      const height = window.innerHeight;
      let next: { left: number; top: number; maxHeight: number; sheet: boolean } | null = null;
      if (width < 640) next = { left: 0, top: 0, maxHeight: Math.round(height * 0.8), sheet: true };
      else if (anchor.isConnected) {
        const r = anchor.getBoundingClientRect();
        const w = box.current?.offsetWidth || 340;
        const h = box.current?.scrollHeight || 380;
        const left = Math.round(Math.max(12, Math.min(r.left, width - w - 12)));
        const below = height - r.bottom - 20;
        const above = r.top - 20;
        if (h <= below || below >= above) next = { left, top: Math.round(r.bottom + 8), maxHeight: Math.round(Math.max(160, below)), sheet: false };
        else {
          const shown = Math.min(h, above);
          next = { left, top: Math.round(Math.max(12, r.top - 8 - shown)), maxHeight: Math.round(above), sheet: false };
        }
      }
      if (next) {
        const key = JSON.stringify(next);
        if (key !== last) {
          last = key;
          setPlace(next);
        }
      }
      frame = window.requestAnimationFrame(measure);
    }
    measure();
    return () => window.cancelAnimationFrame(frame);
  }, [anchor]);

  // Escape or a click outside closes it.
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    const down = (event: MouseEvent) => {
      const target = event.target as Node;
      if (box.current && !box.current.contains(target) && !anchor.contains(target)) onClose();
    };
    window.addEventListener("keydown", key);
    document.addEventListener("mousedown", down);
    return () => {
      window.removeEventListener("keydown", key);
      document.removeEventListener("mousedown", down);
    };
  }, [anchor, onClose]);

  useEffect(() => {
    box.current?.focus({ preventScroll: true });
  }, [view]);

  const done = async (message: string) => {
    setView("menu");
    setFlash(message);
    await onChanged(message);
  };

  const car = extra ? (extra.kind === "extra" ? "Extra car " : "Replacement car ") + extra.make + (extra.plate ? " " + extra.plate : "") : booking.model + (booking.plate ? " " + booking.plate : "");
  const dates = extra
    ? dayShort(extra.pickup) + " " + extra.pickTime + " → " + dayShort(extra.returnOn) + " " + extra.retTime
    : dayShort(booking.pickup) + " " + booking.pickTime + " → " + dayShort(booking.returnOn) + " " + booking.retTime;

  return (
    <div
      ref={box}
      role="dialog"
      aria-label={"Quick actions for " + booking.reference}
      tabIndex={-1}
      data-quick-actions
      className={
        "fixed z-[60] overflow-y-auto border border-[#d4d4d4] bg-white p-3 text-[#171717] shadow-[0_10px_30px_rgba(0,0,0,0.18)] outline-none " +
        (place.sheet ? "inset-x-0 bottom-0 rounded-t-2xl" : "rounded-xl " + (view === "menu" ? "w-[320px]" : "w-[400px]"))
      }
      style={place.sheet ? { maxHeight: place.maxHeight } : { left: place.left, top: place.top, maxHeight: place.maxHeight }}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-sm font-extrabold">
            {booking.reference} · {booking.customerName}
          </div>
          <div className="text-xs text-[#595959]">
            {car} · {dates}
          </div>
          <div className="mt-0.5 text-xs" data-quick-status>
            {booking.status === "cancelled" ? (
              <span className="text-[#595959]">Closed</span>
            ) : owed > 0 ? (
              <span className="font-bold text-[#a50e0e]">Owes {ksh(owed)}</span>
            ) : (
              <span className="font-bold text-[#0d5a2a]">Paid in full</span>
            )}
            {booking.insurer && <span className="text-[#1a56c4]"> · {booking.insurer.company}</span>}
            {unsigned && <span className="text-[#5f4400]"> · Contract not signed</span>}
            {active && booking.contract?.signed && <span className="text-[#0d5a2a]"> · Contract signed</span>}
          </div>
        </div>
        <button type="button" aria-label="Close" onClick={onClose} className="-mr-1 -mt-1 rounded px-1.5 text-lg leading-none text-[#595959] hover:bg-[#f0f0f0]">
          ×
        </button>
      </div>

      {view !== "menu" && (
        <button type="button" data-quick-back onClick={() => setView("menu")} className="mt-2 text-[13px] font-bold text-[#1a56c4] underline">
          ← Back
        </button>
      )}

      {view === "menu" && flash && (
        <p role="status" data-quick-flash className="mt-2 rounded-md bg-[#e6f4ea] px-2.5 py-1.5 text-[13px] font-bold text-[#0d5a2a]">
          ✓ {flash}
        </p>
      )}
      {view === "menu" && (
        <div className="mt-2 grid gap-1.5">
          {active && owed > 0 && (
            <button type="button" data-quick="pay" onClick={() => { setFlash(""); setView("pay"); }} className={dark}>
              <span aria-hidden>💳</span> Record payment
            </button>
          )}
          {active && (
            <button type="button" data-quick="contract" onClick={() => { setFlash(""); setView("contract"); }} className={light}>
              <span aria-hidden>✍️</span> {unsigned ? "Send contract link" : "Contract"}
            </button>
          )}
          {active && canEditDays && (
            <>
              <button type="button" data-quick="move" onClick={() => { setFlash(""); setView("move"); }} className={light}>
                <span aria-hidden>📅</span> Move dates
              </button>
              <button type="button" data-quick="days" onClick={() => { setFlash(""); setView("days"); }} className={light}>
                <span aria-hidden>➗</span> Change days charged
              </button>
            </>
          )}
          {phone.length >= 9 && (
            <a href={"tel:" + phone} data-quick="call" className={light}>
              <span aria-hidden>📞</span> Call {booking.phone}
            </a>
          )}
          <button type="button" data-quick="details" onClick={onOpenDetails} className="mt-1 text-center text-[13px] text-[#595959] underline">
            Open full details →
          </button>
        </div>
      )}

      {view === "pay" && <QuickPayment booking={booking} onDone={done} />}
      {view === "contract" && (
        <div className="-mt-1">
          <DeskContract booking={booking} onChanged={onChanged} />
        </div>
      )}
      {view === "move" && <MoveDates job={job} onCancel={() => setView("menu")} onDone={done} />}
      {view === "days" && <DaysCharged job={job} canEdit={canEditDays} startEditing onDone={done} />}
    </div>
  );
}

// Record a payment on the booking: the amount (the balance to start with) and the M-Pesa code or bank reference.
function QuickPayment({ booking, onDone }: { booking: StaffBooking; onDone: (message: string) => void | Promise<void> }) {
  const [amount, setAmount] = useState(String(balanceOf(booking)));
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    setError("");
    const value = Number(amount.replace(/[,\s]/g, ""));
    if (!(value > 0)) return setError("Enter the amount received.");
    setBusy(true);
    try {
      const response = await fetch("/api/hire/staff/bookings/payment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: booking.id, amount: value, code }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "The payment could not be recorded.");
      await onDone(
        "Recorded " + ksh(value) + " on " + booking.reference + ". " +
          (body.status === "confirmed" && body.balance <= 0 ? "Paid in full: the booking is confirmed." : "Still to pay: " + ksh(body.balance) + "."),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "The payment could not be recorded.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div data-quick-pay className="mt-2 grid gap-2">
      <label className="text-[13px] text-[#595959]">
        Amount received (KSh)
        <input data-quick-amount inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} className={input + " mt-1"} />
      </label>
      <label className="text-[13px] text-[#595959]">
        M-Pesa code or bank reference (optional)
        <input data-quick-code value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="e.g. SLK4H7XQ2P" className={input + " mt-1"} />
      </label>
      <p className="text-xs text-[#595959]">
        Total {ksh(booking.total)} · paid so far {ksh(booking.amountPaid)}. Paying the full balance confirms the booking.
      </p>
      {error && (
        <p role="alert" className="text-[13px] font-bold text-[#a50e0e]">
          {error}
        </p>
      )}
      <button type="button" data-quick-pay-save onClick={save} disabled={busy} className={dark + " justify-center"}>
        {busy ? "Saving…" : "Record payment"}
      </button>
    </div>
  );
}
