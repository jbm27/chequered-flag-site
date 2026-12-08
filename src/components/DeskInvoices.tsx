"use client";

import { useEffect, useRef, useState } from "react";
import { downloadPdf, loadPdfLogo } from "../lib/bookingPdf";
import { buildInvoicePdf, invoiceFileName, invoiceFromBooking } from "../lib/invoicePdf";
import { insurerAuthorised, invoiceDueDate, ksh, type StaffBooking } from "../lib/hire";

// Invoices on the desk (Customer log, Homer 8 Dec 2026): the Invoice button on each hire, the invoice numbers, and
// the Insurance bookings list. A booking gets its invoice number the first time its invoice is downloaded.

const btn = "inline-flex min-h-[34px] cursor-pointer items-center whitespace-nowrap rounded-lg border border-[#dadce0] bg-white px-3 text-[13px] font-bold disabled:opacity-60";

export function InvoiceButton({ booking, onIssued }: { booking: StaffBooking; onIssued: (message: string) => void | Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (booking.status !== "pending" && booking.status !== "confirmed") return null;
  return (
    <span className="inline-grid justify-items-end gap-1">
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError("");
          try {
            const response = await fetch("/api/hire/staff/invoices", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ action: "issue", bookingId: booking.id }),
            });
            const body = await response.json();
            if (!response.ok) throw new Error(body.error || "The invoice could not be made.");
            const issued = body.booking as StaffBooking;
            const logo = await loadPdfLogo();
            downloadPdf(buildInvoicePdf(invoiceFromBooking(issued, body.vehicleMake, logo)), invoiceFileName(issued.invoiceNumber || 0));
            if (!booking.invoiceNumber) await onIssued("Invoice #" + issued.invoiceNumber + " made for " + issued.reference + ".");
          } catch (err) {
            setError(err instanceof Error ? err.message : "The invoice could not be made.");
          } finally {
            setBusy(false);
          }
        }}
        className={btn}
      >
        {busy ? "Making…" : booking.invoiceNumber ? "Invoice #" + booking.invoiceNumber + " ↓" : "Download invoice"}
      </button>
      {error && <span className="max-w-[260px] text-right text-xs font-bold text-[#a50e0e]">{error}</span>}
    </span>
  );
}

type Settings = { next: number | null; setBy: string; setAt: string; lastIssued: number | null };

export function InvoiceNumbers({ canSet, refresh }: { canSet: boolean; refresh: string }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [error, setError] = useState("");

  async function load() {
    try {
      const response = await fetch("/api/hire/staff/invoices", { cache: "no-store" });
      const body = await response.json();
      if (response.ok) setSettings(body);
    } catch {
      /* shown as not loaded */
    }
  }
  // Loaded again whenever a booking gets an invoice number.
  useEffect(() => {
    load();
  }, [refresh]);

  async function save() {
    setError("");
    const response = await fetch("/api/hire/staff/invoices", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "setNext", value }),
    });
    const body = await response.json();
    if (!response.ok) return setError(body.error || "That could not be saved.");
    setSettings(body);
    setEditing(false);
  }

  return (
    <div className="mb-3.5 rounded-lg border border-[#e5e5e5] bg-white px-3.5 py-2.5 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>
          <strong>Invoice numbers:</strong>{" "}
          {!settings
            ? "…"
            : settings.next
              ? "the next invoice will be #" + settings.next + (settings.lastIssued ? " (last given #" + settings.lastIssued + ")" : "")
              : "not set yet. Invoices can be downloaded once the starting number is set."}
        </span>
        {canSet && !editing && (
          <button type="button" onClick={() => { setEditing(true); setValue(settings?.next ? String(settings.next) : ""); }} className={btn}>
            {settings?.next ? "Change next number" : "Set starting number"}
          </button>
        )}
      </div>
      {editing && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <label htmlFor="invNext" className="text-[13px] text-[#595959]">
            Next invoice number
          </label>
          <input
            id="invNext"
            inputMode="numeric"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="e.g. 23151"
            className="h-9 w-[140px] rounded-lg border border-[#c8c8c8] px-2.5 text-sm"
          />
          <button type="button" onClick={save} className={btn + " bg-[#171717] text-white"}>
            Save
          </button>
          <button type="button" onClick={() => setEditing(false)} className={btn}>
            Cancel
          </button>
          <span className="w-full text-xs text-[#595959]">Each new invoice takes this number, then counts up by one.</span>
        </div>
      )}
      {error && <p className="mt-1 text-xs font-bold text-[#a50e0e]">{error}</p>}
    </div>
  );
}

function dmy(iso: string) {
  if (!iso) return "";
  return new Date(iso + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

function AuthorisationFile({ booking, onSaved }: { booking: StaffBooking; onSaved: (message: string) => void | Promise<void> }) {
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      {booking.hasAuthorisation && (
        <a href={"/api/hire/staff/bookings/authorisation?id=" + booking.id} target="_blank" rel="noopener noreferrer" className={btn}>
          View authorisation
        </a>
      )}
      <input
        ref={ref}
        type="file"
        accept="application/pdf,image/jpeg,image/png,image/webp,image/heic,image/heif,.pdf,.heic"
        aria-label={"Attach the authorisation for " + booking.reference}
        className="hidden"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          setBusy(true);
          setError("");
          try {
            const form = new FormData();
            form.append("id", booking.id);
            form.append("file", file);
            const response = await fetch("/api/hire/staff/bookings/authorisation", { method: "POST", body: form });
            const body = await response.json();
            if (!response.ok) throw new Error(body.error || "The file could not be attached.");
            await onSaved("Authorisation attached to " + booking.reference + ".");
          } catch (err) {
            setError(err instanceof Error ? err.message : "The file could not be attached.");
          } finally {
            setBusy(false);
          }
        }}
      />
      <button type="button" disabled={busy} onClick={() => ref.current?.click()} className={btn}>
        {busy ? "Attaching…" : booking.hasAuthorisation ? "Replace file" : "Attach letter / email / LPO"}
      </button>
      {error && <span className="w-full text-xs font-bold text-[#a50e0e]">{error}</span>}
    </span>
  );
}

// Every insurance company booking, newest hire first, with its authorisation, invoice and payment.
export function InsuranceBookings({
  bookings,
  today,
  onOpenBooking,
  onChanged,
}: {
  bookings: StaffBooking[];
  today: string;
  onOpenBooking: (id: string) => void;
  onChanged: (message: string) => void | Promise<void>;
}) {
  const list = bookings
    .filter((b) => b.insurer && (b.status === "pending" || b.status === "confirmed"))
    .sort((a, b) => b.pickup.localeCompare(a.pickup));
  if (!list.length) {
    return (
      <p className="rounded-lg bg-[#f5f5f3] px-4 py-3 text-sm text-[#595959]">
        No insurance company bookings yet. Tick “Booked by an insurance company” in + Add booking or Edit.
      </p>
    );
  }
  return (
    <ul className="grid list-none gap-2.5 p-0">
      {list.map((b) => {
        const ins = b.insurer!;
        const authorised = insurerAuthorised(ins);
        const balance = Math.max(0, b.total - b.amountPaid);
        const due = invoiceDueDate(b);
        const overdue = Boolean(due && balance > 0 && due < today);
        const state = balance === 0
          ? { text: "Paid", cls: "border-[#81c995] bg-[#ceead6] text-[#0d5a2a]" }
          : !authorised
            ? { text: "Waiting for the company's authorisation", cls: "border-[#f1a9a3] bg-[#fce8e6] text-[#a50e0e]" }
            : overdue
              ? { text: "Payment overdue", cls: "border-[#f1a9a3] bg-[#fce8e6] text-[#a50e0e]" }
              : { text: "Authorised by " + ins.company + ", awaiting payment", cls: "border-[#f9d46b] bg-[#feefc3] text-[#5f4400]" };
        return (
          <li key={b.id} className="rounded-[10px] border border-[#e5e5e5] bg-[#fafaf8] px-4 py-3 text-sm">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <strong className="text-[16px]">{ins.company}</strong>
                {ins.kraPin && <span className="text-[13px] text-[#595959]"> · KRA PIN {ins.kraPin}</span>}
                <div className="text-[13px] text-[#595959]">
                  Driver: <strong className="text-[#171717]">{b.customerName}</strong>
                  {b.phone ? " · " + b.phone : ""} · {b.model}
                  {b.plate ? " " + b.plate : ""} · {dmy(b.pickup)} to {dmy(b.returnOn)} · {b.reference}
                </div>
                <div className="text-[13px] text-[#595959]">
                  {ins.claimRef ? "Claim / ref. " + ins.claimRef + " · " : ""}
                  {ins.contactName ? "Contact " + ins.contactName + (ins.contactPhone ? ", " + ins.contactPhone : "") : "No contact person entered"}
                </div>
              </div>
              <span className={"inline-block rounded-[10px] border px-2 py-0.5 text-xs font-bold " + state.cls}>{state.text}</span>
            </div>
            <div className="mt-2 grid gap-1 text-[13px]">
              <div>
                <span className="text-[#595959]">Authorisation: </span>
                {authorised
                  ? ins.authorisedBy + " on " + dmy(ins.authorisedOn) +
                    (ins.authorisationRef ? " · " + ins.authorisationRef : "") +
                    (ins.authorisedHow && !ins.authorisationRef.toLowerCase().startsWith(ins.authorisedHow.toLowerCase()) ? " (" + ins.authorisedHow + ")" : "")
                  : "not recorded yet (add it in Edit)"}
                {!b.hasAuthorisation && <span className="text-[#7a3e00]"> · no file attached</span>}
              </div>
              <div>
                <span className="text-[#595959]">Invoice: </span>
                {b.invoiceNumber ? "#" + b.invoiceNumber + " of " + dmy(b.invoiceDate || "") + (balance > 0 && due ? ", due " + dmy(due) : "") : "not made yet"}
                <span className="text-[#595959]"> · Total </span>
                {ksh(b.total)}
                <span className="text-[#595959]"> · Paid </span>
                {ksh(Math.min(b.amountPaid, b.total))}
                {balance > 0 && (
                  <>
                    <span className="text-[#595959]"> · Balance </span>
                    <strong className={overdue ? "text-[#a50e0e]" : ""}>{ksh(balance)}</strong>
                  </>
                )}
              </div>
            </div>
            <div className="mt-2.5 flex flex-wrap items-start gap-2">
              <InvoiceButton booking={b} onIssued={onChanged} />
              <AuthorisationFile booking={b} onSaved={onChanged} />
              <button type="button" onClick={() => onOpenBooking(b.id)} className={btn}>
                Open booking
              </button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
