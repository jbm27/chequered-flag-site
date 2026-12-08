"use client";

import { useState } from "react";
import PinPicker from "./PinPicker";
import { deskDeliveryQuote, ksh, type Pin, type StaffBooking, type VehicleCategory } from "../lib/hire";

// "Delivery charge for this quote" on the desk (Homer, 3 Dec 2026). A delivery quote from the website or desk has no
// charge yet (the customer typed an address without a map pin). Find the address on the map to work out the charge
// exactly as the website does, or type it, then press Hold the vehicle or Confirm payment received below.

export default function DeskQuoteDelivery({
  booking,
  category,
  value,
  onChange,
}: {
  booking: StaffBooking;
  category: VehicleCategory;
  value: string;
  onChange: (value: string) => void;
}) {
  const [pin, setPin] = useState<Pin | null>(null);
  const [place, setPlace] = useState("");
  // Delivered and collected: both trips from the same place unless the quote says otherwise.
  const both = booking.deliveryMode === "both" || /collect/i.test(booking.deliverySummary);
  const quote = pin ? deskDeliveryQuote(category, pin, both ? pin : false) : null;
  const address = booking.deliverySummary.replace(/^Delivery address:\s*/i, "");

  return (
    <div id={"quote-delivery-" + booking.id} className="scroll-mt-32 rounded-xl border-2 border-[#e6c97a] bg-[#fff8e1] p-3.5">
      <strong className="block text-[15px] text-[#5f4b00]">Delivery charge for this quote</strong>
      <p className="mt-0.5 text-[13px] text-[#5f4b00]">
        The customer asked for {both ? "delivery and collection" : "delivery"} to <strong>{address}</strong>. Find it on the
        map to work out the charge as on the website, or type the charge. Then press <strong>Hold the vehicle</strong>.
      </p>
      <div className="mt-2.5 rounded-lg border border-[#e5e5e5] bg-white p-2.5">
        <PinPicker
          idPrefix={"q" + booking.id.slice(0, 6)}
          searchLabel="Find the delivery address on the map"
          placeholder={address || "Address, area or landmark"}
          pin={pin}
          onChange={(point, name) => {
            setPin(point);
            setPlace(name);
            const q = deskDeliveryQuote(category, point, both ? point : false);
            onChange(String(q.fee));
          }}
        />
      </div>
      {quote && (
        <p className="mt-2 text-[13px] text-[#3f3f3f]">
          {place ? place + ": " : ""}
          {quote.breakdown}. Total {ksh(quote.fee)}.
        </p>
      )}
      <label htmlFor={"quote-fee-" + booking.id} className="mt-2.5 block text-[13px] font-bold text-[#5f4b00]">
        Delivery charge (KSh). Use 0 if there is none.
      </label>
      <input
        id={"quote-fee-" + booking.id}
        inputMode="numeric"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="e.g. 1500"
        className="mt-1 h-11 w-full max-w-[260px] rounded-lg border border-[#c8c8c8] bg-white px-3 text-[15px] font-bold text-[#171717]"
      />
    </div>
  );
}
