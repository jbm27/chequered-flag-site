"use client";

import { useEffect, useState } from "react";
import { ksh, type StaffBooking } from "../lib/hire";
import { InvoiceButton } from "./DeskInvoices";

// Customer log → All bookings (Homer, 9 Dec 2026): every booking, however old, in order of the day the vehicle
// went out (newest first), grouped by month. Each shows the day it was booked. Search by name, phone, email,
// booking reference, number plate, invoice number or insurance company.

const day = (iso: string) =>
  iso ? new Date(iso + "T00:00:00Z").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "";
const booked = (stamp: string) =>
  stamp ? new Date(stamp).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Nairobi" }) : "";
const monthOf = (iso: string) => new Date(iso + "T00:00:00Z").toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

const STATUS: Record<string, { label: string; cls: string }> = {
  confirmed: { label: "Paid", cls: "border-[#b7dfc4] bg-[#e6f4ea] text-[#137333]" },
  pending: { label: "Awaiting payment", cls: "border-[#f1a9a3] bg-[#fce8e6] text-[#a50e0e]" },
  quote: { label: "Quote", cls: "border-[#f3d38a] bg-[#fef7e0] text-[#7a3e00]" },
  cancelled: { label: "Closed", cls: "border-[#dadce0] bg-[#f1f3f4] text-[#3c4043]" },
};

export default function DeskBookingHistory({
  onChanged,
  canEditNumber = false,
}: {
  onChanged?: (message: string) => void | Promise<void>;
  canEditNumber?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [list, setList] = useState<StaffBooking[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function load(q: string, offset: number) {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/hire/staff/bookings/history?q=" + encodeURIComponent(q) + "&offset=" + offset, { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "The bookings could not be loaded.");
      setTotal(body.total);
      setList((current) => (offset ? [...current, ...body.bookings] : body.bookings));
    } catch (err) {
      setError(err instanceof Error ? err.message : "The bookings could not be loaded.");
    } finally {
      setLoading(false);
    }
  }

  // Search as you type (after a short pause).
  useEffect(() => {
    const timer = window.setTimeout(() => load(query.trim(), 0), 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  let lastMonth = "";
  return (
    <div data-booking-history>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <input
          id="historySearch"
          type="search"
          aria-label="Search all bookings"
          placeholder="Search name, phone, plate, booking ref or invoice #"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="h-10 w-full max-w-[420px] rounded-lg border border-[#c8c8c8] bg-white px-3 text-sm text-[#171717]"
        />
        <span className="text-[13px] text-[#595959]" data-history-count>
          {loading && !list.length ? "Loading…" : total + (total === 1 ? " booking" : " bookings") + (query.trim() ? " found" : "")}
        </span>
      </div>
      {error && <p className="mb-2 text-sm font-bold text-[#a50e0e]">{error}</p>}
      {!loading && !list.length && !error && (
        <p className="rounded-lg bg-[#f5f5f3] px-4 py-3 text-sm text-[#595959]">{query.trim() ? "No bookings match." : "No bookings yet."}</p>
      )}
      <ul className="grid gap-2">
        {list.map((b) => {
          const month = monthOf(b.pickup);
          const heading = month !== lastMonth;
          lastMonth = month;
          // Insurance company bookings are blue until paid in full and confirmed (Homer, 10 Dec 2026).
          const status =
            b.insurer && (b.status === "pending" || (b.status === "confirmed" && b.amountPaid < b.total))
              ? { label: "Insurance, awaiting payment", cls: "border-[#1a56c4] bg-[#1a56c4] text-white" }
              : STATUS[b.status] || STATUS.cancelled;
          return (
            <li key={b.id} className="grid gap-2">
              {heading && <h3 className="mt-2 text-[13px] font-bold uppercase tracking-[1.5px] text-[#595959]">{month}</h3>}
              <div className="flex flex-wrap items-start justify-between gap-3 rounded-[10px] border border-[#e5e5e5] bg-[#fafaf8] px-4 py-3" data-history-row>
                <div className="min-w-0 text-sm">
                  <div>
                    <strong>Out {day(b.pickup)}</strong>
                    <span className="text-[#595959]"> · back {day(b.returnOn)}</span>
                  </div>
                  <div className="mt-0.5">
                    <strong>{b.customerName}</strong>
                    {b.phone ? " · " + b.phone : ""}
                    {b.insurer?.company ? <span className="font-bold text-[#174ea6]"> · {b.insurer.company}</span> : null}
                  </div>
                  <div className="mt-0.5 text-[13px] text-[#3c3c3c]">
                    <strong>{b.plate || "No plate"}</strong> {b.model} · {ksh(b.total)} · {b.reference}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#595959]">
                    <span>Booked {booked(b.createdAt)} on the {b.source === "desk" ? "back end" : "website"}</span>
                    <span className={"inline-block whitespace-nowrap rounded-[10px] border px-2 py-0.5 font-bold " + status.cls}>{status.label}</span>
                  </div>
                </div>
                <InvoiceButton booking={b} canEditNumber={canEditNumber} onIssued={async (message) => { await onChanged?.(message); await load(query.trim(), 0); }} />
              </div>
            </li>
          );
        })}
      </ul>
      {list.length < total && (
        <button
          type="button"
          disabled={loading}
          onClick={() => load(query.trim(), list.length)}
          className="mt-3 inline-flex min-h-[40px] items-center rounded-lg border border-[#dadce0] bg-white px-4 text-[13px] font-bold disabled:opacity-50"
        >
          {loading ? "Loading…" : "Show more (" + (total - list.length) + " more)"}
        </button>
      )}
    </div>
  );
}
