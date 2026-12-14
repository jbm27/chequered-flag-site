"use client";

import { useEffect, useState } from "react";
import type { DirectoryEntry } from "./DeskInsurerFields";

// Customer log → Companies (Homer, 10 Dec 2026): the regular companies and customers, and the insurance companies.
// Homer, James and Joyce upload the company list spreadsheet (.xlsx) here; it is saved in the bookings database,
// not in the website's code. Desk bookings add their customer or insurance company to the list too, so their
// details fill in next time. A company can be moved into or out of the insurance company list.

const btn = "inline-flex min-h-[36px] cursor-pointer items-center rounded-lg border border-[#dadce0] bg-white px-3 text-[13px] font-bold disabled:opacity-50";

const blankForm = { name: "", insurer: false, kraPin: "", contactName: "", phone: "", email: "", address: "", paymentDays: "" };
const input = "h-10 w-full rounded-lg border border-[#c8c8c8] bg-white px-3 text-sm";

export default function DeskCompanies({ canManage }: { canManage: boolean }) {
  const [list, setList] = useState<DirectoryEntry[] | null>(null);
  const [q, setQ] = useState("");
  const [show, setShow] = useState<"all" | "insurer" | "other">("all");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState(blankForm);

  async function load() {
    try {
      const response = await fetch("/api/hire/staff/companies?kind=all", { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "The list could not be loaded.");
      setList(body.companies);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The list could not be loaded.");
      setList([]);
    }
  }
  useEffect(() => {
    load();
  }, []);

  async function post(payload: Record<string, unknown>) {
    const response = await fetch("/api/hire/staff/companies", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || "That could not be saved.");
    return body;
  }

  async function upload(file: File) {
    setError("");
    setNotice("");
    setBusy(true);
    try {
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("The file could not be read."));
        reader.readAsDataURL(file);
      });
      const result = await post({ action: "import", file: data });
      setNotice(
        "Uploaded: " + result.added + " added, " + result.updated + " already on the list (updated). " + result.total + " on the list, " + result.insurers + " of them insurance companies.",
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The file could not be uploaded.");
    } finally {
      setBusy(false);
    }
  }

  async function addCompany() {
    setError("");
    setNotice("");
    setBusy(true);
    try {
      const { company } = await post({ action: "add", ...form });
      setList((current) => [company, ...(current || [])]);
      setNotice(company.name + " added" + (company.insurer ? " to the insurance company list." : " to the list."));
      setForm(blankForm);
      setAdding(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "That could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  const text = (key: Exclude<keyof typeof blankForm, "insurer">, label: string, extra: { placeholder?: string; type?: string; inputMode?: "numeric" | "tel" | "email" } = {}) => (
    <label className="grid gap-1 text-[13px] font-bold">
      {label}
      <input
        id={"co-" + key}
        type={extra.type || "text"}
        inputMode={extra.inputMode}
        placeholder={extra.placeholder}
        value={form[key]}
        onChange={(e) => setForm({ ...form, [key]: key === "kraPin" ? e.target.value.toUpperCase() : e.target.value })}
        className={input + " font-normal"}
      />
    </label>
  );

  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = (list || []).filter(
    (c) =>
      (show === "all" || (show === "insurer") === c.insurer) &&
      words.every((w) => [c.name, c.kraPin, c.contactName, c.phone, c.email].join(" ").toLowerCase().includes(w)),
  );

  return (
    <div data-companies>
      {canManage && (
        <div className="mb-3.5 rounded-lg border border-[#e5e5e5] bg-[#fafaf8] p-3.5 text-sm">
          <label htmlFor="companyFile" className="font-bold">
            Upload the company list (.xlsx)
          </label>
          <p className="mt-0.5 text-[13px] text-[#595959]">
            Each company with a KRA PIN next to its name is added, or updated if it&apos;s already here. Names with
            &quot;insurance&quot; or &quot;assurance&quot; go into the insurance company list. Uploading again is safe.
          </p>
          <input
            id="companyFile"
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            disabled={busy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) upload(file);
              e.target.value = "";
            }}
            className="mt-2 block max-w-full text-sm"
          />
          {busy && <p className="mt-1 text-[13px]">Uploading…</p>}
        </div>
      )}
      {canManage && (
        <div className="mb-3.5">
          {!adding ? (
            <button type="button" data-add-company className={btn} onClick={() => { setAdding(true); setError(""); }}>
              + Add a company by hand
            </button>
          ) : (
            <form
              data-add-company-form
              className="rounded-lg border border-[#e5e5e5] bg-[#fafaf8] p-3.5"
              onSubmit={(e) => {
                e.preventDefault();
                addCompany();
              }}
            >
              <strong className="text-sm">Add a company</strong>
              <div className="mt-2 grid gap-2.5 sm:grid-cols-2">
                {text("name", "Company name *", { placeholder: "e.g. Britam General Insurance" })}
                {text("kraPin", "KRA PIN (optional)", { placeholder: "e.g. P051234567C" })}
                {text("contactName", "Contact person (optional)")}
                {text("phone", "Phone (optional)", { inputMode: "tel" })}
                {text("email", "Email (optional)", { type: "email", inputMode: "email" })}
                {text("address", "Address (optional)", { placeholder: "e.g. P.O Box 123, Nairobi" })}
                {form.insurer && text("paymentDays", "Days to pay the invoice (optional)", { inputMode: "numeric" })}
              </div>
              <label className="mt-2.5 flex items-center gap-2 text-sm font-bold">
                <input id="co-insurer" type="checkbox" checked={form.insurer} onChange={(e) => setForm({ ...form, insurer: e.target.checked })} className="h-4 w-4" />
                This is an insurance company
              </label>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="submit"
                  data-save-company
                  disabled={busy}
                  className="inline-flex min-h-[36px] cursor-pointer items-center rounded-lg border border-[#202124] bg-[#202124] px-4 text-[13px] font-bold text-white disabled:opacity-60"
                >
                  {busy ? "Saving…" : "Add company"}
                </button>
                <button type="button" className={btn} onClick={() => { setAdding(false); setForm(blankForm); setError(""); }}>
                  Cancel
                </button>
              </div>
            </form>
          )}
        </div>
      )}
      {notice && (
        <p role="status" data-companies-notice className="mb-3 rounded-lg border border-[#81c995] bg-[#ceead6] px-3 py-2 text-sm font-bold text-[#0d5a2a]">
          {notice}
        </p>
      )}
      {error && <p className="mb-3 text-sm font-bold text-[#a50e0e]">{error}</p>}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input
          id="companySearch"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search name, KRA PIN, contact or phone"
          aria-label="Search the company list"
          className="h-10 w-full max-w-[320px] rounded-lg border border-[#c8c8c8] bg-white px-3 text-sm"
        />
        <select aria-label="Show" value={show} onChange={(e) => setShow(e.target.value as typeof show)} className="h-10 rounded-lg border border-[#c8c8c8] bg-white px-2 text-sm">
          <option value="all">Everyone</option>
          <option value="insurer">Insurance companies</option>
          <option value="other">Regular customers and companies</option>
        </select>
        <span data-companies-count className="text-[13px] text-[#595959]">
          {list ? shown.length + " of " + list.length : "Loading…"}
        </span>
      </div>
      {list && !list.length && <p className="text-sm text-[#595959]">The list is empty. {canManage ? "Upload the company list or add a company above." : "Homer, James or Joyce can upload it."}</p>}
      <ul className="grid gap-2">
        {shown.slice(0, 300).map((c) => (
          <li key={c.id} data-company-row className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#e5e5e5] bg-white px-3 py-2 text-sm">
            <div className="min-w-0">
              <strong>{c.name}</strong>
              {c.insurer && <span className="ml-2 rounded-[10px] border border-[#aecbfa] bg-[#e8f0fe] px-2 py-0.5 text-xs font-bold text-[#174ea6]">Insurance company</span>}
              <div className="text-xs text-[#595959]">
                {[c.kraPin ? "PIN " + c.kraPin : "", c.contactName ? "Contact " + c.contactName : "", c.phone || c.contactPhone, c.email || c.contactEmail].filter(Boolean).join(" · ") || "No details yet"}
              </div>
            </div>
            {canManage && (
              <button
                type="button"
                className={btn}
                onClick={async () => {
                  setError("");
                  try {
                    const { company } = await post({ action: "insurer", id: c.id, insurer: !c.insurer });
                    setList((current) => (current || []).map((x) => (x.id === company.id ? company : x)));
                  } catch (err) {
                    setError(err instanceof Error ? err.message : "That could not be saved.");
                  }
                }}
              >
                {c.insurer ? "Not an insurer" : "Mark as insurer"}
              </button>
            )}
          </li>
        ))}
      </ul>
      {shown.length > 300 && <p className="mt-2 text-[13px] text-[#595959]">Showing the first 300. Search to find others.</p>}
    </div>
  );
}
