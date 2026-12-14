"use client";

import { useState } from "react";
import { AGREEMENT_TEXT, AGREEMENT_TITLE, AGREEMENT_VERSION, agreementLine, type DocImage } from "../lib/documents";
import { SignatureBox } from "./CheckoutDocuments";

// The hire contract to read and sign (Homer, 14 Dec 2026): on the desk screen with the customer there, or on the
// customer's own phone from a link. An amended version shows what changed at the top. The schedule is the one
// saved for this version.

export type SignatureInput = { kind: "drawn"; name: string; image: DocImage } | { kind: "typed"; name: string };

export function ContractText({ schedule, agreementVersion, reason }: { schedule: [string, string][]; agreementVersion: string; reason?: string }) {
  const sameText = agreementVersion === AGREEMENT_VERSION;
  return (
    <div
      tabIndex={0}
      role="region"
      aria-label={AGREEMENT_TITLE}
      data-contract-text
      className="h-[340px] overflow-y-auto overscroll-contain rounded-lg border border-[#c8c8c8] bg-white px-4 py-3 text-sm leading-relaxed text-[#3f3f3f] focus:outline focus:outline-2 focus:outline-[#171717]"
    >
      <div className="mb-2 flex items-start justify-between gap-3">
        <p className="pt-1 text-base font-bold text-[#171717]">{AGREEMENT_TITLE}</p>
        <img src="/images/brand/chequered-flag-ltd.jpg" alt="The Chequered Flag Ltd" width={96} height={44} className="h-auto w-[96px] flex-none" />
      </div>
      {reason && (
        <p className="mb-3 rounded-md border border-[#f6c26b] bg-[#fef7e0] px-3 py-2 text-[13px] text-[#5f3b00]">
          <strong>Amended:</strong> {reason}. The Booking Schedule below replaces the earlier one; the rest of the agreement is
          unchanged.
        </p>
      )}
      {(sameText ? AGREEMENT_TEXT : ["# Booking Schedule", "{{SCHEDULE}}", "Signed under version " + agreementVersion + " of the hire agreement."]).map((paragraph, index) => {
        const line = agreementLine(paragraph);
        if (line.kind === "heading") {
          return (
            <p key={index} className="mb-1.5 mt-4 font-bold text-[#171717]">
              {line.text}
            </p>
          );
        }
        if (line.kind === "schedule") {
          return (
            <dl key={index} className="mb-3 grid gap-px overflow-hidden rounded-md border border-[#e5e5e5] bg-[#e5e5e5] text-[13px]">
              {schedule.map(([label, value]) => (
                <div key={label} className="grid gap-x-3 bg-white px-3 py-1.5 sm:grid-cols-[190px_minmax(0,1fr)]">
                  <dt className="text-[#595959]">{label}</dt>
                  <dd className={label === "Amendment" ? "font-bold text-[#5f3b00]" : "text-[#171717]"}>{value}</dd>
                </div>
              ))}
            </dl>
          );
        }
        return (
          <p key={index} className={line.level === 2 ? "mb-1 pl-8" : line.level === 1 ? "mb-2 pl-4" : "mb-2"}>
            {line.text}
          </p>
        );
      })}
      <p className="mt-3 text-xs text-[#595959]">Version {agreementVersion}</p>
    </div>
  );
}

export function ContractSignForm({
  customerName,
  busy,
  onSign,
  submitLabel = "Sign the contract",
}: {
  customerName: string;
  busy: boolean;
  onSign: (signature: SignatureInput) => void;
  submitLabel?: string;
}) {
  const [mode, setMode] = useState<"drawn" | "typed">("drawn");
  const [typed, setTyped] = useState("");
  const [image, setImage] = useState<DocImage | null>(null);
  const [agree, setAgree] = useState(false);
  const [error, setError] = useState("");
  return (
    <div className="mt-3 grid gap-3" data-contract-sign>
      <SignatureBox mode={mode} onMode={setMode} typedName={typed} onTypedName={setTyped} onDrawn={setImage} />
      <label className="flex items-start gap-2 text-sm">
        <input id="contractAgree" type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="mt-0.5 h-5 w-5 flex-none" />
        <span>I have read the hire agreement and Booking Schedule above and agree to them.</span>
      </label>
      <div>
        <button
          type="button"
          data-sign-contract
          disabled={busy}
          onClick={() => {
            setError("");
            if (mode === "drawn" && !image) return setError("Draw the signature in the box, or choose to type the name.");
            if (mode === "typed" && typed.trim().length < 2) return setError("Type the full name to sign.");
            if (!agree) return setError("Tick the box to agree to the hire agreement.");
            onSign(mode === "drawn" ? { kind: "drawn", name: customerName, image: image! } : { kind: "typed", name: typed.trim() });
          }}
          className="inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-lg bg-[#171717] px-5 text-sm font-bold text-white disabled:opacity-50"
        >
          {busy ? "Saving…" : submitLabel}
        </button>
        {error && (
          <p role="alert" className="mt-2 text-sm font-bold text-[#a50e0e]">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
