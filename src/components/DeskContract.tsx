"use client";

import { useEffect, useState } from "react";
import { buildBookingPdf, downloadPdf, loadPdfLogo, type BookingPdfData } from "../lib/bookingPdf";
import { COMPANY, CONTACT } from "../lib/contact";
import { AGREEMENT_TEXT, AGREEMENT_TITLE, AGREEMENT_VERSION, type SignatureDoc } from "../lib/documents";
import { balanceOf, formatDay, ksh, type StaffBooking } from "../lib/hire";
import { ContractSignForm, ContractText, type SignatureInput } from "./ContractSign";

// The booking's hire contract on the desk (Homer, 14 Dec 2026). It is issued when the booking is made. When the
// cars change, the contract is amended (a new version of the same contract), and the amendment is signed too:
// on this screen with the customer there, or by a link sent by WhatsApp or email. Every version is kept.

type Version = {
  version: number;
  reason: string;
  schedule: [string, string][];
  agreementVersion: string;
  createdAt: string;
  createdBy: string;
  signed: boolean;
  signedAt: string | null;
  signedVia: "desk" | "link" | "website" | null;
  signature: SignatureDoc | null;
  token: string | null;
};
type Message = { version: number; channel: string; recipient: string; status: "sent" | "failed"; detail: string; sentAt: string; sentBy: string };

const btn = "inline-flex min-h-[38px] cursor-pointer items-center justify-center rounded-lg border px-3 text-[13px] font-bold disabled:opacity-50";
const stamp = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Nairobi" });
const VIA = { desk: "on the desk screen", link: "by link", website: "online when booking" };

function contractPdf(booking: StaffBooking, v: Version): BookingPdfData {
  const days = booking.days === 1 ? "1 day" : booking.days + " days";
  const costs: BookingPdfData["costs"] = [{ label: "Vehicle hire: " + booking.model, qty: days, amount: ksh(booking.hireTotal) }];
  for (const x of booking.extraVehicles || []) {
    costs.push({ label: (x.kind === "replacement" ? "Replacement car: " : "Extra car: ") + x.make, qty: x.days + (x.days === 1 ? " day" : " days"), amount: x.charge ? ksh(x.charge) : "No charge" });
  }
  if (booking.insuranceTotal) costs.push({ label: "Collision damage waiver", qty: days, amount: ksh(booking.insuranceTotal) });
  if (booking.deliveryFee) costs.push({ label: "Delivery and collection", qty: "1", amount: ksh(booking.deliveryFee) });
  if (booking.discount) costs.push({ label: "Discount", qty: "1", amount: "- " + ksh(booking.discount) });
  return {
    reference: booking.reference + (v.version > 1 ? " · contract version " + v.version + " (amendment " + (v.version - 1) + ")" : ""),
    status: v.signed ? "Signed " + stamp(v.signedAt!) : "Not signed yet",
    created: stamp(v.createdAt),
    vehicle: booking.model,
    pickupText: formatDay(booking.pickup) + ", " + booking.pickTime,
    returnText: formatDay(booking.returnOn) + ", " + booking.retTime,
    daysText: days,
    location: [booking.deliverySummary || booking.location].filter(Boolean),
    costs,
    totalLabel: "Total",
    total: ksh(booking.total),
    paid: ksh(booking.amountPaid),
    balance: ksh(balanceOf(booking)),
    customer: { name: booking.customerName, phone: booking.phone, email: booking.email },
    drivers: [],
    signature: v.signature || { kind: "none", name: "" },
    signedAt: v.signedAt ? stamp(v.signedAt) : "",
    agreementTitle: AGREEMENT_TITLE + (v.version > 1 ? " – amendment " + (v.version - 1) : ""),
    agreementVersion: v.agreementVersion,
    schedule: v.schedule,
    agreementText:
      v.agreementVersion === AGREEMENT_VERSION
        ? AGREEMENT_TEXT
        : ["Signed under version " + v.agreementVersion + " of the hire agreement. That wording has since been replaced."],
    footer: COMPANY.name + " Ltd · " + COMPANY.postal + " · Tel " + CONTACT.phoneDisplay + " · " + CONTACT.email,
  };
}

export default function DeskContract({ booking, onChanged }: { booking: StaffBooking; onChanged: (message: string) => void | Promise<void> }) {
  const [versions, setVersions] = useState<Version[] | null>(null);
  const [error, setError] = useState("");
  const [signing, setSigning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState("");
  const [copied, setCopied] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [emailReady, setEmailReady] = useState(false);
  const [emailed, setEmailed] = useState("");
  // Reloads when the booking's cars change (an amendment may have been made).
  const carsKey = [booking.vehicleId, ...(booking.extraVehicles || []).map((x) => x.id)].join();

  async function load() {
    try {
      const r = await fetch("/api/hire/staff/bookings/contract?id=" + encodeURIComponent(booking.id), { cache: "no-store" });
      const body = await r.json();
      if (!r.ok) throw new Error(body.error || "The contract could not be loaded.");
      setVersions(body.versions);
      setMessages(body.messages || []);
      setEmailReady(Boolean(body.emailReady));
    } catch (err) {
      setError(err instanceof Error ? err.message : "The contract could not be loaded.");
    }
  }
  useEffect(() => {
    setVersions(null);
    setLink("");
    setEmailed("");
    setSigning(false);
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [booking.id, carsKey]);

  async function post(payload: Record<string, unknown>) {
    const r = await fetch("/api/hire/staff/bookings/contract", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...payload, bookingId: booking.id }) });
    const body = await r.json();
    if (!r.ok) throw new Error(body.error || "That could not be saved.");
    return body;
  }

  if (booking.status !== "pending" && booking.status !== "confirmed" && !versions?.length) return null;
  const latest = versions?.[versions.length - 1];
  const amended = latest && latest.version > 1;
  const message = latest
    ? "Hello " + booking.customerName + ", please " + (amended ? "sign the amendment to" : "read and sign") + " your hire contract for booking " + booking.reference + ": " + link
    : "";
  const phone = booking.phone.replace(/[^\d+]/g, "").replace(/^0/, "254").replace(/^\+/, "");

  return (
    <div data-contract className="mt-3.5 rounded-lg border border-[#e5e5e5] bg-[#fafaf8] p-3.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <strong className="block text-sm">Hire contract</strong>
          {!versions ? (
            <p className="mt-0.5 text-[13px] text-[#595959]">{error || "Loading…"}</p>
          ) : latest ? (
            <p className="mt-0.5 text-[13px]">
              <span
                data-contract-status={latest.signed ? "signed" : "unsigned"}
                className={
                  "mr-1.5 inline-block rounded-[10px] border px-2 py-0.5 text-xs font-bold " +
                  (latest.signed ? "border-[#81c995] bg-[#ceead6] text-[#0d5a2a]" : "border-[#f1a9a3] bg-[#fce8e6] text-[#a50e0e]")
                }
              >
                {latest.signed ? (amended ? "Amendment signed" : "Signed") : amended ? "Amendment to sign" : "Not signed yet"}
              </span>
              {amended ? "Version " + latest.version + ": " + latest.reason + "." : "Issued " + stamp(latest.createdAt) + "."}
              {latest.signed && latest.signedVia ? " Signed " + VIA[latest.signedVia] + ", " + stamp(latest.signedAt!) + "." : ""}
            </p>
          ) : null}
        </div>
        {latest && !latest.signed && !signing && (
          <div className="flex flex-wrap gap-2">
            <button type="button" data-contract-sign-here className={btn + " border-[#171717] bg-[#171717] text-white"} onClick={() => setSigning(true)}>
              Sign on this screen
            </button>
            <button
              type="button"
              data-contract-link
              disabled={busy}
              className={btn + " border-[#171717] bg-white"}
              onClick={async () => {
                setBusy(true);
                setError("");
                try {
                  const { token } = await post({ action: "link" });
                  setLink(window.location.origin + "/contract?t=" + token);
                } catch (err) {
                  setError(err instanceof Error ? err.message : "The link could not be made.");
                } finally {
                  setBusy(false);
                }
              }}
            >
              Send a link to sign
            </button>
            {emailReady && booking.email && (
              <button
                type="button"
                data-contract-email
                disabled={busy}
                className={btn + " border-[#171717] bg-white"}
                onClick={async () => {
                  setBusy(true);
                  setError("");
                  setEmailed("");
                  try {
                    await post({ action: "email" });
                    setEmailed("Emailed the link to " + booking.email + ".");
                    await load();
                  } catch (err) {
                    setError(err instanceof Error ? err.message : "The email could not be sent.");
                    await load();
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Email the link
              </button>
            )}
          </div>
        )}
      </div>

      {link && latest && !latest.signed && (
        <div data-contract-link-box className="mt-2.5 grid gap-2 rounded-lg border border-[#dadce0] bg-white p-3 text-sm">
          <span className="text-[13px] text-[#595959]">Send this link to the customer. When they sign, it is saved here.</span>
          <input readOnly value={link} onFocus={(e) => e.target.select()} aria-label="Signing link" className="h-10 w-full min-w-0 rounded-lg border border-[#c8c8c8] bg-[#fafafa] px-3 text-sm" />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={btn + " border-[#dadce0] bg-white"}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(link);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                } catch {
                  setCopied(false);
                }
              }}
            >
              {copied ? "Copied" : "Copy link"}
            </button>
            {phone.length >= 9 && (
              <a className={btn + " border-[#1e8e3e] bg-[#1e8e3e] text-white"} href={"https://wa.me/" + phone + "?text=" + encodeURIComponent(message)} target="_blank" rel="noopener noreferrer">
                WhatsApp
              </a>
            )}
            {booking.email && (
              <a className={btn + " border-[#dadce0] bg-white"} href={"mailto:" + booking.email + "?subject=" + encodeURIComponent("Your hire contract, " + booking.reference) + "&body=" + encodeURIComponent(message)}>
                Email
              </a>
            )}
            <button type="button" className={btn + " border-[#dadce0] bg-white"} onClick={() => { load(); }}>
              Check if signed
            </button>
          </div>
        </div>
      )}

      {signing && latest && !latest.signed && (
        <div className="mt-3 rounded-lg border border-[#dadce0] bg-white p-3">
          <p className="mb-2 text-[13px] text-[#595959]">Hand the screen to the customer to read and sign.</p>
          <ContractText schedule={latest.schedule} agreementVersion={latest.agreementVersion} reason={amended ? latest.reason : ""} />
          <ContractSignForm
            customerName={booking.customerName}
            busy={busy}
            submitLabel={amended ? "Sign the amendment" : "Sign the contract"}
            onSign={async (signature: SignatureInput) => {
              setBusy(true);
              setError("");
              try {
                await post({ action: "sign", version: latest.version, signature });
                setSigning(false);
                await load();
                await onChanged("Contract " + (amended ? "amendment " : "") + "signed for " + booking.reference + ".");
              } catch (err) {
                setError(err instanceof Error ? err.message : "The signature could not be saved.");
              } finally {
                setBusy(false);
              }
            }}
          />
          <button type="button" className={btn + " mt-2 border-[#dadce0] bg-white"} onClick={() => setSigning(false)}>
            Cancel
          </button>
        </div>
      )}

      {emailed && (
        <p role="status" data-contract-emailed className="mt-2 text-[13px] font-bold text-[#0d5a2a]">
          {emailed}
        </p>
      )}

      {versions && versions.length > 0 && (
        <ol className="mt-2.5 grid gap-1.5 text-[13px]" data-contract-versions>
          {versions.map((v) => (
            <li key={v.version} className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-white px-2.5 py-1.5">
              <span className="min-w-0">
                <strong>{v.version === 1 ? "Contract" : "Amendment " + (v.version - 1)}</strong>
                <span className="text-[#595959]">
                  {" "}
                  · {v.version === 1 ? "issued " + stamp(v.createdAt) : v.reason} · {v.signed ? "signed " + stamp(v.signedAt!) : "not signed"}
                </span>
              </span>
              <button
                type="button"
                data-contract-pdf={v.version}
                className={btn + " border-[#dadce0] bg-white"}
                onClick={async () =>
                  downloadPdf(
                    buildBookingPdf({ ...contractPdf(booking, v), logo: await loadPdfLogo() }),
                    "Contract-" + booking.reference + (v.version > 1 ? "-amendment-" + (v.version - 1) : "") + ".pdf",
                  )
                }
              >
                PDF ↓
              </button>
            </li>
          ))}
        </ol>
      )}
      {messages.length > 0 && (
        <ul data-contract-messages className="mt-2 grid gap-1 text-[12px] text-[#595959]">
          {messages.map((m, i) => (
            <li key={i} data-contract-message={m.status}>
              <span className={m.status === "sent" ? "font-bold text-[#0d5a2a]" : "font-bold text-[#a50e0e]"}>
                {m.status === "sent" ? "Emailed" : "Email failed"}
              </span>{" "}
              {m.version === 1 ? "contract" : "amendment " + (m.version - 1)} to {m.recipient || "the customer"}, {stamp(m.sentAt)}
              {m.status === "sent" ? " (" + m.detail.toLowerCase() + (m.sentBy && m.detail === "Sent from the desk" ? " by " + m.sentBy : "") + ")" : ": " + m.detail}
            </li>
          ))}
        </ul>
      )}
      {error && versions && (
        <p role="alert" className="mt-2 text-sm font-bold text-[#a50e0e]">
          {error}
        </p>
      )}
    </div>
  );
}
