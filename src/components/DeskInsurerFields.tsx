"use client";

import { AUTHORISED_HOW, emptyInsurer, type InsurerDetails } from "../lib/hire";

// "Booked by an insurance company" on desk Add booking and Edit (Homer, 8 Dec 2026). The customer on the booking is
// the driver taking the car; the company pays after the car is taken, so the booking records who at the company
// authorised it. The invoice (Customer log) is addressed to the company.

const label = "mb-1 block text-[13px] text-[#595959]";
const input = "h-10 w-full rounded-lg border border-[#c8c8c8] bg-white px-3 text-sm text-[#171717]";

export default function DeskInsurerFields({
  idPrefix,
  value,
  onChange,
}: {
  idPrefix: string;
  value: InsurerDetails | null;
  onChange: (value: InsurerDetails | null) => void;
}) {
  const v = value;
  const set = (key: keyof InsurerDetails, text: string) => v && onChange({ ...v, [key]: key === "paymentDays" ? Number(text) || 0 : text });
  const field = (key: keyof InsurerDetails, title: string, extra?: { placeholder?: string; type?: string; inputMode?: "numeric" }) => (
    <div>
      <label htmlFor={idPrefix + "-" + key} className={label}>
        {title}
      </label>
      <input
        id={idPrefix + "-" + key}
        type={extra?.type || "text"}
        inputMode={extra?.inputMode}
        value={v ? String(v[key] ?? "") : ""}
        onChange={(e) => set(key, key === "kraPin" ? e.target.value.toUpperCase() : e.target.value)}
        placeholder={extra?.placeholder}
        className={input}
      />
    </div>
  );

  return (
    <div className="rounded-xl border border-[#e5e5e5] bg-[#fafaf8] p-3.5">
      <label className="flex items-center gap-2 text-sm font-bold">
        <input
          id={idPrefix + "-on"}
          type="checkbox"
          checked={Boolean(v)}
          onChange={(e) => onChange(e.target.checked ? emptyInsurer() : null)}
          className="h-5 w-5"
        />
        Booked by an insurance company
      </label>
      {v && (
        <div className="mt-2.5 grid gap-3">
          <p className="text-[13px] text-[#595959]">
            The customer above is the driver taking the car. The company pays after the car is taken, and the invoice is
            addressed to the company. Fields marked * are needed; the rest can be left blank.
          </p>
          <div>
            <strong className="text-[13px] uppercase tracking-[1px] text-[#595959]">The company</strong>
            <div className="mt-1.5 grid gap-2.5 [grid-template-columns:repeat(auto-fit,minmax(190px,1fr))]">
              {field("company", "Company name *", { placeholder: "e.g. Jubilee Insurance" })}
              {field("kraPin", "Company KRA PIN *", { placeholder: "e.g. P051234567C" })}
              {field("address", "Address (optional)", { placeholder: "e.g. P.O Box 123, Nairobi" })}
              {field("contactName", "Contact person (optional)")}
              {field("contactPhone", "Contact phone (optional)")}
              {field("contactEmail", "Contact email (optional)", { type: "email" })}
              {field("claimRef", "Claim or reference number *", { placeholder: "Printed on the invoice" })}
              {field("paymentDays", "Days to pay the invoice (optional)", { inputMode: "numeric" })}
            </div>
          </div>
          <div>
            <strong className="text-[13px] uppercase tracking-[1px] text-[#595959]">Authorised by the company</strong>
            <div className="mt-1.5 grid gap-2.5 [grid-template-columns:repeat(auto-fit,minmax(190px,1fr))]">
              {field("authorisedBy", "Authorised by (optional)")}
              {field("authorisedOn", "Date authorised (optional)", { type: "date" })}
              <div>
                <label htmlFor={idPrefix + "-authorisedHow"} className={label}>
                  How (optional)
                </label>
                <select
                  id={idPrefix + "-authorisedHow"}
                  value={v.authorisedHow}
                  onChange={(e) => set("authorisedHow", e.target.value)}
                  className={input}
                >
                  <option value="">Choose…</option>
                  {AUTHORISED_HOW.map((how) => (
                    <option key={how}>{how}</option>
                  ))}
                </select>
              </div>
              {field("authorisationRef", "LPO or reference (optional)")}
            </div>
            <p className="mt-1.5 text-xs text-[#595959]">
              {v.authorisedBy && v.authorisedOn
                ? "Shown as authorised by " + v.authorisedBy + ", awaiting payment."
                : "Until this is filled in, the booking shows “Waiting for the company's authorisation”."}{" "}
              Attach the letter, email or LPO in Customer log → Insurance bookings.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
