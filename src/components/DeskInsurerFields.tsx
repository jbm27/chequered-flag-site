"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { AUTHORISED_HOW, emptyInsurer, type InsurerDetails } from "../lib/hire";

// Insurance company bookings on desk Add booking and Edit (Homer, 8 Dec 2026; reshaped 10 Dec 2026). Choosing
// "Insurance company booking" at the top turns the whole form into the insurance booking: the company (picked from
// the company list, with a search box), the insured's own vehicle, our vehicle, the driver taking the car and who
// authorised it. The invoice (Customer log) is addressed to the company.

const label = "mb-1 block text-[13px] text-[#595959]";
const input = "h-10 w-full rounded-lg border border-[#c8c8c8] bg-white px-3 text-sm text-[#171717]";
const grid = "grid gap-2.5 [grid-template-columns:repeat(auto-fit,minmax(min(190px,100%),1fr))]";

export type DirectoryEntry = {
  id: number;
  name: string;
  insurer: boolean;
  kraPin: string;
  address: string;
  contactName: string;
  contactPhone: string;
  contactEmail: string;
  phone: string;
  email: string;
  paymentDays: number | null;
};

// "Regular booking" / "Insurance company booking", at the top of the form.
export function BookingKind({
  idPrefix,
  value,
  onChange,
}: {
  idPrefix: string;
  value: InsurerDetails | null;
  onChange: (value: InsurerDetails | null) => void;
}) {
  const choice = (on: boolean, text: string, id: string) => (
    <label
      className={
        "flex min-h-[44px] flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg border-2 px-3 text-sm font-bold " +
        (Boolean(value) === on
          ? on
            ? "border-[#1a56c4] bg-[#1a56c4] text-white"
            : "border-[#171717] bg-[#171717] text-white"
          : "border-[#dadce0] bg-white text-[#171717]")
      }
    >
      <input
        id={id}
        type="radio"
        name={idPrefix + "-kind"}
        checked={Boolean(value) === on}
        onChange={() => onChange(on ? value || emptyInsurer() : null)}
        className="sr-only"
      />
      {text}
    </label>
  );
  return (
    <div role="radiogroup" aria-label="Type of booking" className="flex flex-wrap gap-2">
      {choice(false, "Regular booking", idPrefix + "-off")}
      {choice(true, "Insurance company booking", idPrefix + "-on")}
    </div>
  );
}

// A numbered part of the insurance booking page.
export function InsuranceSection({ n, title, children, note }: { n: number; title: string; children: ReactNode; note?: string }) {
  return (
    <section className="rounded-xl border border-[#c6d8f7] bg-white p-3.5">
      <h4 className="flex items-center gap-2 text-[15px] font-bold text-[#0b3a8a]">
        <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#1a56c4] text-xs text-white">{n}</span>
        {title}
      </h4>
      {note && <p className="mt-1 text-[13px] text-[#595959]">{note}</p>}
      <div className="mt-2.5">{children}</div>
    </section>
  );
}

function useInsurerField(idPrefix: string, v: InsurerDetails, onChange: (value: InsurerDetails) => void) {
  const set = (key: keyof InsurerDetails, text: string) => onChange({ ...v, [key]: key === "paymentDays" ? Number(text) || 0 : text });
  return (key: keyof InsurerDetails, title: string, extra?: { placeholder?: string; type?: string; inputMode?: "numeric"; upper?: boolean }) => (
    <div>
      <label htmlFor={idPrefix + "-" + key} className={label}>
        {title}
      </label>
      <input
        id={idPrefix + "-" + key}
        type={extra?.type || "text"}
        inputMode={extra?.inputMode}
        value={String(v[key] ?? "")}
        onChange={(e) => set(key, extra?.upper ? e.target.value.toUpperCase() : e.target.value)}
        placeholder={extra?.placeholder}
        className={input}
      />
    </div>
  );
}

// The list of insurance companies, opened from "Choose from the list", with a search box at the top.
function InsurerPicker({ idPrefix, onPick }: { idPrefix: string; onPick: (company: DirectoryEntry) => void }) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<DirectoryEntry[] | null>(null);
  const [q, setQ] = useState("");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open || list) return;
    fetch("/api/hire/staff/companies?kind=insurer", { cache: "no-store" })
      .then((r) => r.json())
      .then((body) => setList(Array.isArray(body.companies) ? body.companies : []))
      .catch(() => setList([]));
  }, [open, list]);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = (list || []).filter((c) => words.every((w) => (c.name + " " + c.kraPin).toLowerCase().includes(w)));
  return (
    <div ref={box} className="relative">
      <button
        type="button"
        data-insurer-picker
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="inline-flex h-10 w-full items-center justify-between gap-2 rounded-lg border border-[#1a56c4] bg-[#eef3fd] px-3 text-sm font-bold text-[#0b3a8a]"
      >
        Choose from the list <span aria-hidden>▾</span>
      </button>
      {open && (
        <div className="absolute right-0 z-30 mt-1 w-full min-w-[min(340px,calc(100vw-64px))] rounded-lg border border-[#c8c8c8] bg-white p-2 shadow-lg">
          <input
            id={idPrefix + "-insurerSearch"}
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search, e.g. Britam"
            aria-label="Search the insurance companies"
            className={input}
          />
          <ul className="mt-1.5 max-h-[260px] overflow-y-auto" role="listbox" aria-label="Insurance companies">
            {!list && <li className="p-2 text-sm text-[#595959]">Loading…</li>}
            {list && !shown.length && (
              <li className="p-2 text-sm text-[#595959]">
                {list.length ? "No company matches. Type the name in the Company name box instead. It is added to the list when the booking is saved." : "The company list is empty. Upload it in Customer log → Companies."}
              </li>
            )}
            {shown.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={false}
                  data-insurer-option
                  onClick={() => {
                    onPick(c);
                    setOpen(false);
                    setQ("");
                  }}
                  className="block w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-[#eef3fd]"
                >
                  <strong>{c.name}</strong>
                  <span className="block text-xs text-[#595959]">{[c.kraPin, c.contactName].filter(Boolean).join(" · ")}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

// 1. The insurance company.
export function InsurerCompany({ idPrefix, value, onChange }: { idPrefix: string; value: InsurerDetails; onChange: (value: InsurerDetails) => void }) {
  const field = useInsurerField(idPrefix, value, onChange);
  return (
    <div className="grid gap-2.5">
      <div className="grid gap-2.5 sm:grid-cols-[minmax(0,1fr)_220px] sm:items-end">
        {field("company", "Company name *", { placeholder: "Choose from the list, or type it" })}
        <InsurerPicker
          idPrefix={idPrefix}
          onPick={(c) =>
            onChange({
              ...value,
              company: c.name,
              kraPin: c.kraPin || value.kraPin,
              address: c.address || value.address,
              contactName: c.contactName || value.contactName,
              contactPhone: c.contactPhone || value.contactPhone,
              contactEmail: c.contactEmail || value.contactEmail,
              paymentDays: c.paymentDays || value.paymentDays,
            })
          }
        />
      </div>
      <div className={grid}>
        {field("kraPin", "Company KRA PIN *", { placeholder: "e.g. P051234567C", upper: true })}
        {field("claimRef", "Claim or reference number *", { placeholder: "Printed on the invoice" })}
        {field("address", "Address (optional)", { placeholder: "e.g. P.O Box 123, Nairobi" })}
        {field("contactName", "Contact person (optional)")}
        {field("contactPhone", "Contact phone (optional)")}
        {field("contactEmail", "Contact email (optional)", { type: "email" })}
        {field("paymentDays", "Days to pay the invoice (optional)", { inputMode: "numeric" })}
      </div>
    </div>
  );
}

// 2. The insured's own vehicle (the one the claim is about).
export function ClaimVehicle({ idPrefix, value, onChange }: { idPrefix: string; value: InsurerDetails; onChange: (value: InsurerDetails) => void }) {
  const field = useInsurerField(idPrefix, value, onChange);
  return (
    <div className={grid}>
      {field("claimVehicleReg", "Their number plate (optional)", { placeholder: "e.g. KDA 123B", upper: true })}
      {field("claimVehicleMake", "Make, model and colour (optional)", { placeholder: "e.g. Toyota Fielder, white" })}
    </div>
  );
}

// 5. Who at the company authorised the hire.
export function InsurerAuthorisation({ idPrefix, value, onChange }: { idPrefix: string; value: InsurerDetails; onChange: (value: InsurerDetails) => void }) {
  const field = useInsurerField(idPrefix, value, onChange);
  return (
    <>
      <div className={grid}>
        {field("authorisedBy", "Authorised by (optional)")}
        {field("authorisedOn", "Date authorised (optional)", { type: "date" })}
        <div>
          <label htmlFor={idPrefix + "-authorisedHow"} className={label}>
            How (optional)
          </label>
          <select id={idPrefix + "-authorisedHow"} value={value.authorisedHow} onChange={(e) => onChange({ ...value, authorisedHow: e.target.value })} className={input}>
            <option value="">Choose…</option>
            {AUTHORISED_HOW.map((how) => (
              <option key={how}>{how}</option>
            ))}
          </select>
        </div>
        {field("authorisationRef", "LPO or reference (optional)")}
      </div>
      <p className="mt-1.5 text-xs text-[#595959]">
        {value.authorisedBy && value.authorisedOn
          ? "Shown as authorised by " + value.authorisedBy + ", awaiting payment."
          : "Until this is filled in, the booking shows “Waiting for the company's authorisation”."}{" "}
        Attach the letter, email or LPO in Customer log → Insurance bookings.
      </p>
    </>
  );
}

// Regular bookings: the customer's name, with saved customers offered once 2 letters are typed.
export function CustomerNameInput({
  id,
  value,
  onChange,
  onPick,
  className,
}: {
  id: string;
  value: string;
  onChange: (text: string) => void;
  onPick: (entry: DirectoryEntry) => void;
  className: string;
}) {
  const [list, setList] = useState<DirectoryEntry[]>([]);
  const [open, setOpen] = useState(false);
  const typed = useRef(false);
  useEffect(() => {
    const q = value.trim();
    if (!typed.current || q.length < 2) {
      setList([]);
      return;
    }
    const timer = setTimeout(() => {
      fetch("/api/hire/staff/companies?kind=customer&q=" + encodeURIComponent(q), { cache: "no-store" })
        .then((r) => r.json())
        .then((body) => {
          setList(Array.isArray(body.companies) ? body.companies : []);
          setOpen(true);
        })
        .catch(() => setList([]));
    }, 200);
    return () => clearTimeout(timer);
  }, [value]);
  return (
    <div className="relative">
      <input
        id={id}
        value={value}
        onChange={(e) => {
          typed.current = true;
          onChange(e.target.value);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        autoComplete="off"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open && list.length > 0}
        aria-controls={id + "-list"}
        className={className}
      />
      {open && list.length > 0 && (
        <ul id={id + "-list"} role="listbox" className="absolute left-0 right-0 z-30 mt-1 max-h-[260px] overflow-y-auto rounded-lg border border-[#c8c8c8] bg-white p-1 shadow-lg">
          {list.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                role="option"
                aria-selected={false}
                data-customer-option
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  typed.current = false;
                  onPick(c);
                  setOpen(false);
                  setList([]);
                }}
                className="block w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-[#f5f5f3]"
              >
                <strong>{c.name}</strong>
                <span className="block text-xs text-[#595959]">
                  {[c.phone, c.email, c.kraPin ? "PIN " + c.kraPin : "", c.contactName ? "Contact " + c.contactName : ""].filter(Boolean).join(" · ") || "Saved customer"}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
