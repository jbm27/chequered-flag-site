"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { CONTACT } from "../lib/contact";
import { ContractSignForm, ContractText, type SignatureInput } from "./ContractSign";

// The customer signs their hire contract (or an amendment to it) on their own phone, from a link the desk sent.
// The signature is saved with the booking on the back end.

type Contract = {
  reference: string;
  customerName: string;
  version: number;
  reason: string;
  schedule: [string, string][];
  agreementVersion: string;
  signed: boolean;
  signedAt: string | null;
  replaced: boolean;
  active: boolean;
};

const stamp = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Nairobi" });

export default function ContractLinkPage() {
  const token = useSearchParams().get("t") || "";
  const [contract, setContract] = useState<Contract | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    fetch("/api/hire/contract?t=" + encodeURIComponent(token), { cache: "no-store" })
      .then(async (r) => {
        const body = await r.json();
        if (!r.ok) throw new Error(body.error || "This link is not valid.");
        setContract(body);
      })
      .catch((err) => setError(err instanceof Error ? err.message : "This link is not valid."));
  }, [token]);

  async function sign(signature: SignatureInput) {
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/hire/contract", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ t: token, signature }) });
      const body = await r.json();
      if (!r.ok) throw new Error(body.error || "The signature could not be saved.");
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The signature could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  if (!contract) {
    return error ? (
      <div>
        <h1 className="text-2xl font-bold">Hire contract</h1>
        <p role="alert" className="mt-3 text-sm font-bold text-[#a50e0e]">
          {error}
        </p>
        <p className="mt-2 text-sm text-[#595959]">Please contact us on {CONTACT.phoneDisplay} for a new link.</p>
      </div>
    ) : (
      <p className="text-sm text-[#595959]">Loading…</p>
    );
  }

  const amended = contract.version > 1;
  return (
    <div data-contract-page>
      <h1 className="text-[26px] font-bold tracking-[-0.02em]">{amended ? "Amended hire contract" : "Your hire contract"}</h1>
      <p className="mt-1 text-sm text-[#595959]">
        Booking {contract.reference} · {contract.customerName}
        {amended ? " · amendment " + (contract.version - 1) : ""}
      </p>
      {done || contract.signed ? (
        <p role="status" data-contract-signed className="mt-5 rounded-lg border border-[#81c995] bg-[#ceead6] px-4 py-3 text-sm font-bold text-[#0d5a2a]">
          {done ? "Thank you, the contract is signed. We have it with your booking." : "This contract was signed " + stamp(contract.signedAt!) + "."}
        </p>
      ) : contract.replaced ? (
        <p className="mt-5 rounded-lg border border-[#f6c26b] bg-[#fef7e0] px-4 py-3 text-sm text-[#5f3b00]">
          This version has been replaced by a newer one. Please ask us for the latest link.
        </p>
      ) : !contract.active ? (
        <p className="mt-5 text-sm text-[#595959]">This booking is no longer active, so there is nothing to sign.</p>
      ) : (
        <>
          <p className="mt-4 text-sm">
            {amended
              ? "Your booking's cars have changed. Please read the amendment and sign below."
              : "Please read the hire agreement and Booking Schedule, then sign below."}{" "}
            Scroll inside the box to read it all.
          </p>
          <div className="mt-3">
            <ContractText schedule={contract.schedule} agreementVersion={contract.agreementVersion} reason={amended ? contract.reason : ""} />
          </div>
          <ContractSignForm customerName={contract.customerName} busy={busy} onSign={sign} submitLabel={amended ? "Sign the amendment" : "Sign the contract"} />
          {error && (
            <p role="alert" className="mt-2 text-sm font-bold text-[#a50e0e]">
              {error}
            </p>
          )}
        </>
      )}
    </div>
  );
}
