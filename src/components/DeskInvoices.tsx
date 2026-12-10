"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import { downloadPdf, loadPdfLogo } from "../lib/bookingPdf";
import { buildInvoicePdf, invoiceFileName, invoiceFromBooking } from "../lib/invoicePdf";
import { insurerAuthorised, invoiceDueDate, ksh, type StaffBooking } from "../lib/hire";

// Invoices on the desk (Customer log, Homer 8 Dec 2026): the Invoice button on each hire, the invoice numbers, and
// the Insurance bookings list. A booking gets its invoice number the first time its invoice is downloaded.

const btn = "inline-flex min-h-[34px] cursor-pointer items-center whitespace-nowrap rounded-lg border border-[#dadce0] bg-white px-3 text-[13px] font-bold disabled:opacity-60";

async function downloadIssued(body: { booking: StaffBooking; vehicleMake: string }, kind: "final" | "proforma" = "final") {
  const issued = body.booking;
  const logo = await loadPdfLogo();
  const number = (kind === "proforma" ? issued.proformaNumber : issued.invoiceNumber) || 0;
  downloadPdf(buildInvoicePdf(invoiceFromBooking(issued, body.vehicleMake, logo, kind)), invoiceFileName(number, issued.reference, kind === "proforma"));
  return issued;
}

const link = "text-xs font-bold text-[#174ea6] underline disabled:opacity-50";

// Who may change invoice numbers (Homer, James and Joyce). Set once by the desk, so every invoice button offers
// "Change invoice number" and "Change pro-forma number" (Homer, 10 Dec 2026: in case the system gets one wrong).
export const InvoiceNumberEditing = createContext(false);

// canEditNumber: change the number before downloading (also turned on for everyone in InvoiceNumberEditing).
export function InvoiceButton({
  booking,
  onIssued,
  canEditNumber = false,
}: {
  booking: StaffBooking;
  onIssued: (message: string) => void | Promise<void>;
  canEditNumber?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<"" | "final" | "proforma">("");
  const [value, setValue] = useState("");
  const canEdit = useContext(InvoiceNumberEditing) || canEditNumber;

  async function post(payload: Record<string, unknown>) {
    const response = await fetch("/api/hire/staff/invoices", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, bookingId: booking.id }),
    });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || "The invoice could not be made.");
    return body;
  }

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The invoice could not be made.");
    } finally {
      setBusy(false);
    }
  }

  // Any hire can be downloaded: with its number, or as a DRAFT until it has one.
  return (
    <span className="inline-grid justify-items-end gap-1">
      {editing ? (
        <span className="flex flex-wrap items-center justify-end gap-1.5">
          <label className="text-xs font-bold text-[#595959]" htmlFor={"invNo-" + booking.id}>
            {editing === "proforma" ? "Pro-forma #" : "Invoice #"}
          </label>
          <input
            id={"invNo-" + booking.id}
            data-invoice-number-input
            inputMode="numeric"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className="h-[34px] w-[100px] rounded-lg border border-[#dadce0] px-2 text-[13px]"
          />
          <button
            type="button"
            disabled={busy}
            className="inline-flex min-h-[34px] cursor-pointer items-center whitespace-nowrap rounded-lg border border-[#202124] bg-[#202124] px-3 text-[13px] font-bold text-white disabled:opacity-60"
            onClick={() =>
              run(async () => {
                if (editing === "proforma") {
                  const issued = await downloadIssued(await post({ action: "setProforma", value }), "proforma");
                  setEditing("");
                  await onIssued("Pro-forma number for " + issued.reference + " is now #" + issued.proformaNumber + ".");
                  return;
                }
                const issued = await downloadIssued(await post({ action: "setNumber", value }));
                setEditing("");
                await onIssued("Invoice number for " + issued.reference + " is now #" + issued.invoiceNumber + ".");
              })
            }
          >
            {busy ? "Saving…" : "Save & download"}
          </button>
          <button type="button" className="text-xs font-bold underline" onClick={() => { setEditing(""); setError(""); }}>
            Cancel
          </button>
        </span>
      ) : (
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            run(async () => {
              // Before the car is collected: the pro-forma. Once the final invoice has its number: the final invoice.
              if (booking.invoiceNumber) {
                await downloadIssued(await post({ action: "issue", kind: "final" }));
              } else {
                const issued = await downloadIssued(await post({ action: "issue", kind: "proforma" }), "proforma");
                if (!booking.proformaNumber && issued.proformaNumber) await onIssued("Pro-forma #" + issued.proformaNumber + " made for " + issued.reference + ".");
              }
            })
          }
          className={btn}
        >
          {busy
            ? "Making…"
            : booking.invoiceNumber
              ? "Invoice #" + booking.invoiceNumber + ((booking.invoiceVersion || 1) > 1 ? " v" + booking.invoiceVersion : "") + " ↓"
              : booking.proformaNumber
                ? "Pro-forma #" + booking.proformaNumber + " ↓"
                : "Pro-forma ↓"}
        </button>
      )}
      {!editing && booking.invoiceNumber && booking.proformaNumber ? (
        <button
          type="button"
          disabled={busy}
          data-proforma-link
          className={link}
          onClick={() => run(async () => void (await downloadIssued(await post({ action: "issue", kind: "proforma" }), "proforma")))}
        >
          Pro-forma #{booking.proformaNumber}
        </button>
      ) : null}
      {!editing && !booking.invoiceNumber && (booking.status === "pending" || booking.status === "confirmed") ? (
        <button
          type="button"
          disabled={busy}
          data-issue-final
          className={link}
          onClick={() => {
            if (
              !window.confirm(
                booking.insurer
                  ? "Issue the final invoice to the insurance company? Do this once the car is back. (Logging it back in at the gate does this too.)"
                  : "Issue the final invoice? Do this once the car has been collected. (Logging it going out at the gate does this too.)",
              )
            )
              return;
            run(async () => {
              const issued = await downloadIssued(await post({ action: "issue", kind: "final" }));
              await onIssued(
                issued.invoiceNumber
                  ? "Final invoice #" + issued.invoiceNumber + " made for " + issued.reference + "."
                  : "The final invoice is a draft until the starting invoice number is set.",
              );
            })
          }}
        >
          Issue final invoice
        </button>
      ) : null}
      {canEdit && !editing && (
        <button
          type="button"
          data-change-invoice-number
          className="text-xs font-bold text-[#174ea6] underline"
          onClick={() => {
            setValue(booking.invoiceNumber ? String(booking.invoiceNumber) : "");
            setError("");
            setEditing("final");
          }}
        >
          {booking.invoiceNumber ? "Change invoice number" : "Give it a final number"}
        </button>
      )}
      {canEdit && !editing && booking.proformaNumber ? (
        <button
          type="button"
          data-change-proforma-number
          className="text-xs font-bold text-[#174ea6] underline"
          onClick={() => {
            setValue(String(booking.proformaNumber));
            setError("");
            setEditing("proforma");
          }}
        >
          Change pro-forma number
        </button>
      ) : null}
      <InvoiceVersions booking={booking} />
      {error && <span className="max-w-[260px] text-right text-xs font-bold text-[#a50e0e]">{error}</span>}
    </span>
  );
}

const shortDate = (iso: string) =>
  iso ? new Date(iso.length === 10 ? iso + "T00:00:00Z" : iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: iso.length === 10 ? "UTC" : "Africa/Nairobi" }) : "";

// "Version 2 · revised 8 Dec 2026" under the invoice button, with what changed in each version.
export function InvoiceVersions({ booking }: { booking: StaffBooking }) {
  const revisions = booking.invoiceRevisions || [];
  if (!booking.invoiceNumber || (booking.invoiceVersion || 1) < 2) return null;
  return (
    <details className="max-w-[320px] text-right text-xs text-[#595959]">
      <summary className="cursor-pointer font-bold text-[#7a3e00]">
        Version {booking.invoiceVersion} · revised {shortDate(booking.invoiceRevisedOn || "")}
      </summary>
      <ol className="mt-1 grid gap-1 text-left">
        <li>Version 1: first made {shortDate(booking.invoiceDate || "")}</li>
        {revisions.map((r) => (
          <li key={r.version}>
            <strong>Version {r.version}</strong> ({shortDate(r.at)}{r.by ? ", " + r.by : ""}): {r.changes}
          </li>
        ))}
      </ol>
    </details>
  );
}

// Vehicle records → Invoices: every invoice made for this car, newest first, to download again.
export function VehicleInvoices({ vehicleId, refresh }: { vehicleId: string; refresh?: string }) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<StaffBooking[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!open) return;
    let live = true;
    setError("");
    fetch("/api/hire/staff/invoices?vehicle=" + encodeURIComponent(vehicleId), { cache: "no-store" })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "The invoices could not be loaded.");
        if (live) setList(body.invoices as StaffBooking[]);
      })
      .catch((err) => live && setError(err instanceof Error ? err.message : "The invoices could not be loaded."));
    return () => {
      live = false;
    };
  }, [open, vehicleId, refresh]);
  return (
    <div className="mt-3 rounded-xl border border-[#e3e3df] bg-white" data-vehicle-invoices={vehicleId}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full min-h-[40px] items-center justify-between gap-2 px-3 text-left text-sm font-bold"
      >
        <span>📁 Invoices{list ? " (" + list.length + ")" : ""}</span>
        <span className="text-[13px] text-[#595959]">{open ? "Hide ▲" : "Show ▼"}</span>
      </button>
      {open && (
        <div className="border-t border-[#ecece8] px-3 py-2">
          {error && <p className="text-xs font-bold text-[#a50e0e]">{error}</p>}
          {!list && !error && <p className="text-sm text-[#595959]">Loading…</p>}
          {list && !list.length && (
            <p className="text-sm text-[#595959]">No invoices yet. An invoice is made from the hire in the Customer log (Download invoice).</p>
          )}
          {list && list.length > 0 && (
            <ul className="divide-y divide-[#ecece8]">
              {list.map((b) => (
                <li key={b.id} className="flex flex-wrap items-start justify-between gap-2 py-2 text-sm">
                  <span>
                    <strong>#{b.invoiceNumber}</strong> · {shortDate(b.invoiceDate || "")} · {b.insurer?.company ? b.insurer.company + " (driver " + b.customerName + ")" : b.customerName}
                    <br />
                    <span className="text-xs text-[#595959]">
                      {b.reference} · {shortDate(b.pickup)} to {shortDate(b.returnOn)} · {ksh(b.total)}
                      {b.status !== "pending" && b.status !== "confirmed" ? " · booking " + b.status : ""}
                    </span>
                  </span>
                  <InvoiceButton booking={b} onIssued={() => undefined} />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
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
              ? "the next invoice will be #" + settings.next + (settings.lastIssued ? " (last given #" + settings.lastIssued + ")" : "") +
                ". A booking gets the next final invoice number when the car is collected (logged going out at the gate, or Issue final invoice). An insurance company booking gets it when its cars are back (logged in at the gate). Pro-forma invoices have their own numbers from 1000, given when the vehicle is held."
              : "not set yet. Final invoices download as a DRAFT (no number) until the starting number is set. Pro-forma invoices have their own numbers from 1000."}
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

// Customer log → Find an invoice by its number, however long ago it was made (Homer, 8 Dec 2026).
export function InvoiceSearch() {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ asked: string; list: StaffBooking[] } | null>(null);
  const [error, setError] = useState("");
  async function find(e: React.FormEvent) {
    e.preventDefault();
    const asked = value.trim();
    if (!asked) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/hire/staff/invoices?number=" + encodeURIComponent(asked), { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "The search did not work.");
      setResult({ asked, list: body.invoices as StaffBooking[] });
    } catch (err) {
      setError(err instanceof Error ? err.message : "The search did not work.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mb-3.5 rounded-lg border border-[#e5e5e5] bg-white px-3.5 py-2.5 text-sm">
      <form onSubmit={find} className="flex flex-wrap items-center gap-2">
        <label htmlFor="invFind" className="font-bold">
          Find an invoice
        </label>
        <input
          id="invFind"
          inputMode="numeric"
          placeholder="Invoice number, e.g. 23151"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setResult(null);
          }}
          className="h-10 w-full max-w-[230px] rounded-lg border border-[#c8c8c8] bg-white px-3 text-sm"
        />
        <button type="submit" disabled={busy || !value.trim()} className={btn}>
          {busy ? "Searching…" : "Search"}
        </button>
        {result && (
          <button type="button" onClick={() => { setResult(null); setValue(""); }} className="text-[13px] underline">
            Clear
          </button>
        )}
      </form>
      {error && <p className="mt-2 text-xs font-bold text-[#a50e0e]">{error}</p>}
      {result && !result.list.length && <p className="mt-2 text-[#595959]">No invoice with the number {result.asked}.</p>}
      {result?.list.map((b) => (
        <div key={b.id} data-invoice-result className="mt-2 flex flex-wrap items-start justify-between gap-3 rounded-lg bg-[#f5f5f3] px-3 py-2.5">
          <span>
            <strong>Invoice #{b.invoiceNumber}</strong> · {shortDate(b.invoiceDate || "")}
            <br />
            <strong>{b.insurer?.company ? b.insurer.company + " (driver " + b.customerName + ")" : b.customerName}</strong>
            {b.phone ? " · " + b.phone : ""}
            {b.email ? " · " + b.email : ""}
            <br />
            <span className="text-xs text-[#595959]">
              {b.plate ? b.plate + " · " : ""}
              {b.reference} · {shortDate(b.pickup)} to {shortDate(b.returnOn)} · {ksh(b.total)} ·{" "}
              {b.status === "confirmed" ? "paid" : b.status === "pending" ? "awaiting payment" : b.status === "cancelled" ? "closed" : b.status}
            </span>
          </span>
          <InvoiceButton booking={b} onIssued={() => undefined} />
        </div>
      ))}
    </div>
  );
}
