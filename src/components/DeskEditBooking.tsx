"use client";

import { useMemo, useState } from "react";
import { mpesaCodeHint } from "../lib/payments";
import DeskDrivers, { driversPayload, driversProblem, type DriverRow } from "./DeskDrivers";
import PinPicker from "./PinPicker";
import { BookingKind, ClaimVehicle, CustomerNameInput, InsuranceSection, InsurerAuthorisation, InsurerCompany } from "./DeskInsurerFields";
import {
  dayNumber,
  exclusiveEnd,
  formatDay,
  HOURS,
  hireDays,
  hoursReason,
  deskDeliveryQuote,
  ksh,
  outOfHours,
  PICKUP_LOCATIONS,
  pinsFromDetail,
  type Pin,
  type InsurerDetails,
  type StaffBooking,
  type VehicleCategory,
} from "../lib/hire";

// Staff form for correcting a booking that is already on the desk (Edit button in the booking panel).
// It posts to /api/hire/staff/bookings/edit, which re-checks the dates, finds a free vehicle again if the
// model or dates change (keeping the current one when it is still free), and recalculates the totals.

type FleetRow = {
  id: string;
  model: string;
  modelId?: string;
  rate?: number;
  addon?: number;
  category?: string;
};

const input = "h-10 w-full min-w-0 rounded-lg border border-[#c8c8c8] bg-white px-3 text-sm text-[#171717]";
const dateIn = "h-10 min-w-0 flex-[1_1_130px] rounded-lg border border-[#c8c8c8] bg-white px-2 text-sm text-[#171717]";
const timeSel = "h-10 w-[88px] flex-none rounded-lg border border-[#c8c8c8] bg-white px-1 text-sm text-[#171717]";
const label = "mb-1.5 block text-[13px] text-[#595959]";
const btnDark =
  "inline-flex min-h-[40px] cursor-pointer items-center justify-center rounded-lg bg-[#171717] px-4 text-[13px] font-bold text-white hover:bg-[#2b2b2b] disabled:opacity-50";
const btnLight =
  "inline-flex min-h-[40px] cursor-pointer items-center justify-center rounded-lg border border-[#dadce0] bg-white px-4 text-[13px] font-bold text-[#171717] hover:bg-[#f5f5f3]";

function plural(n: number, word: string) {
  return n + " " + word + (n === 1 ? "" : "s");
}

// The addresses in a booking's pick-up/drop-off wording, to start the "Change pick-up or drop-off" form from.
function addressesFrom(mode: string, summary: string) {
  const delivered = /^Delivered to (.+?)(?:\. You return it to .*|, and collected from there.*|, and collected from (.+?))(?:\. Directions:.*)?$/.exec(summary);
  const collected = /^Collect at .+?\. Collected from (.+?) at the end of the hire$/.exec(summary);
  const pickup = mode === "deliver" || mode === "both" ? delivered?.[1] || "" : "";
  const back = mode === "both" ? delivered?.[2] || delivered?.[1] || "" : mode === "collect" ? collected?.[1] || "" : "";
  return { pickup, back };
}

const whole = (value: string) => {
  const text = value.replace(/[,\s]/g, "");
  return /^\d+$/.test(text) ? Number(text) : null;
};

// Notes added by the desk end with "Edited by … on …." or start with "Added on the desk by …";
// those stamps are added again by the server, so they are not shown in the box.
// The note staff can edit: without the "Added on the desk by …" line (kept by the server) and the
// "Edited by … on …" stamps. Usernames can contain dots (homer.johnstone), so they're matched in full.
function editableNote(note: string) {
  return note
    .replace(/(\s*·?\s*Edited by [a-z0-9._-]+ on \d{4}-\d{2}-\d{2}\.)+\s*$/gi, "")
    .replace(/^Added on the desk by [a-z0-9._-]+?\.(\s|$)\s*/i, "")
    .trim();
}

export default function DeskEditBooking({
  booking,
  fleet,
  holds,
  onSaved,
  onClose,
}: {
  booking: StaffBooking;
  fleet: FleetRow[];
  holds: StaffBooking[];
  onSaved: () => void;
  onClose: () => void;
}) {
  const models = useMemo(() => {
    const seen = new Map<string, { id: string; name: string; rate: number; addon: number; category: VehicleCategory; ids: string[] }>();
    for (const vehicle of fleet) {
      const id = vehicle.modelId || vehicle.model;
      const category = (vehicle.category === "suv" || vehicle.category === "4x4" ? vehicle.category : "saloon") as VehicleCategory;
      const entry = seen.get(id) || { id, name: vehicle.model, rate: vehicle.rate || 0, addon: vehicle.addon || 0, category, ids: [] };
      entry.ids.push(vehicle.id);
      seen.set(id, entry);
    }
    return Array.from(seen.values());
  }, [fleet]);

  const startModel = models.find((item) => item.name === booking.model)?.id || models[0]?.id || "";
  const [modelId, setModelId] = useState(startModel);
  const [pickup, setPickup] = useState(booking.pickup);
  const [returnOn, setReturnOn] = useState(booking.returnOn);
  const [pickTime, setPickTime] = useState(booking.pickTime);
  const [retTime, setRetTime] = useState(booking.retTime);
  const [location, setLocation] = useState(booking.location);
  const [name, setName] = useState(booking.customerName);
  const [phone, setPhone] = useState(booking.phone);
  const [email, setEmail] = useState(booking.email);
  const [customerPin, setCustomerPin] = useState(booking.customerPin || "");
  const [insure, setInsure] = useState(booking.insuranceTotal > 0);
  const [oohNote, setOohNote] = useState(booking.oohNote);
  const [mpesaCode, setMpesaCode] = useState(booking.mpesaCode);
  const [paidSoFar, setPaidSoFar] = useState(String(booking.amountPaid || 0));
  const [insurer, setInsurer] = useState<InsurerDetails | null>(booking.insurer || null);
  const [staffNote, setStaffNote] = useState(editableNote(booking.staffNote));
  const isQuote = booking.status === "quote";
  const mode = booking.deliveryMode || (booking.deliverySummary.startsWith("Collect at") ? "none" : "deliver");
  // Pick-up and drop-off: kept as they are (with any map pins) unless staff press "Change pick-up or drop-off".
  const start = addressesFrom(mode, booking.deliverySummary);
  const [placeEditing, setPlaceEditing] = useState(false);
  const [pickupMode, setPickupMode] = useState<"branch" | "address">(start.pickup ? "address" : "branch");
  const [pickupAddress, setPickupAddress] = useState(start.pickup);
  const [returnMode, setReturnMode] = useState<"branch" | "address">(start.back ? "address" : "branch");
  const [returnAddress, setReturnAddress] = useState(start.back);
  // Map pins: the website booking's pins to start with; searched or dropped on the map when the places change.
  const savedPins = pinsFromDetail(booking.deliveryDetail);
  const [pickupPin, setPickupPin] = useState<Pin | null>(mode === "deliver" || mode === "both" ? savedPins.delivery : null);
  const [returnPin, setReturnPin] = useState<Pin | null>(
    mode === "both" ? savedPins.collection || savedPins.delivery : mode === "collect" ? savedPins.collection : null,
  );
  const [feeTouched, setFeeTouched] = useState(false);
  const usesAddress = placeEditing ? pickupMode === "address" || returnMode === "address" : mode !== "none";
  const delivered = mode !== "none";
  const feeEditable = !isQuote && (placeEditing ? usesAddress : delivered && booking.deliveryFee !== null);
  // Blank for a booking that had no delivery, so a new address always gets its charge typed in (0 if free).
  const [deliveryFee, setDeliveryFee] = useState(booking.deliveryFee === null || mode === "none" ? "" : String(booking.deliveryFee));
  // Price: the standard price follows the dates and model until staff type their own.
  const [hireTouched, setHireTouched] = useState(Boolean(booking.priceSetBy));
  const [hireText, setHireText] = useState(String(booking.hireTotal));
  const [coverTouched, setCoverTouched] = useState(Boolean(booking.priceSetBy) && booking.insuranceTotal > 0);
  const [coverText, setCoverText] = useState(String(booking.insuranceTotal));
  const [totalDraft, setTotalDraft] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const model = models.find((item) => item.id === modelId) || models[0];
  const validDates = dayNumber(pickup) !== null && dayNumber(returnOn) !== null && returnOn >= pickup;
  // Unchanged dates, times and model keep the booking's stored days and price (the server does the same).
  const unchanged =
    pickup === booking.pickup &&
    returnOn === booking.returnOn &&
    pickTime === booking.pickTime.slice(0, 5) &&
    retTime === booking.retTime.slice(0, 5) &&
    model?.name === booking.model;
  const days = !validDates ? 0 : unchanged ? booking.days : hireDays(pickup, returnOn, pickTime, retTime);
  const hours = outOfHours(pickup, returnOn, pickTime, retTime);
  const holdsVehicle = booking.status === "pending" || booking.status === "confirmed";

  const freeCount = useMemo(() => {
    if (!model || !validDates) return null;
    const end = exclusiveEnd(pickup, returnOn);
    return model.ids.filter((id) => {
      const clashes = holds.filter(
        (b) => b.id !== booking.id && b.vehicleId === id && b.pickup < end && pickup < exclusiveEnd(b.pickup, b.returnOn),
      );
      if (!clashes.length) return true;
      // Both bookings in an approved overlap keep their shared vehicle (the server checks the same).
      return id === booking.vehicleId && clashes.every((b) => b.overlapApproved || booking.overlapApproved);
    }).length;
  }, [model, holds, pickup, returnOn, validDates, booking.id, booking.vehicleId, booking.overlapApproved]);

  const keepStored = unchanged && !booking.priceSetBy;
  const standardHire = keepStored ? booking.hireTotal : model ? days * model.rate : 0;
  const standardCover = !model || !insure ? 0 : keepStored && booking.insuranceTotal > 0 ? booking.insuranceTotal : days * model.addon;
  const hireTotal = !isQuote && hireTouched ? whole(hireText) ?? 0 : standardHire;
  const coverTotal = !insure ? 0 : !isQuote && coverTouched ? whole(coverText) ?? 0 : standardCover;
  // Delivery and collection priced as the website does, from the map pins and the vehicle class. Kept as booked
  // when nothing that affects it changes (same places, same vehicle class).
  const needsDelivery = placeEditing ? pickupMode === "address" : mode === "deliver" || mode === "both";
  const needsCollection = placeEditing ? returnMode === "address" : mode === "both" || mode === "collect";
  const startCategory = models.find((item) => item.name === booking.model)?.category;
  const sameDeliveryPrice = !placeEditing && model?.category === startCategory;
  const quote =
    model && (needsDelivery || needsCollection)
      ? deskDeliveryQuote(model.category, needsDelivery ? pickupPin : false, needsCollection ? returnPin : false)
      : null;
  const standardFee: number | null = !(needsDelivery || needsCollection)
    ? 0
    : sameDeliveryPrice
      ? booking.deliveryFee
      : quote && quote.complete
        ? quote.fee
        : null;
  const feeShown = feeTouched || standardFee === null ? deliveryFee : String(standardFee);
  const fee = feeEditable ? whole(feeShown) ?? 0 : usesAddress ? booking.deliveryFee || 0 : 0;
  const discount = booking.discount || 0; // kept when the booking is edited; change it with Discount on the card
  const total = Math.max(0, hireTotal + coverTotal + fee - discount);
  const handPriced = hireTotal !== standardHire || coverTotal !== standardCover || (feeEditable && standardFee !== null && fee !== standardFee);
  const paidText = paidSoFar.replace(/,/g, "").trim();
  const paidAmount = /^\d+$/.test(paidText) ? Number(paidText) : 0;
  const unpricedDelivery = !placeEditing && (booking.deliveryManual || (delivered && booking.deliveryFee === null));
  const balance = Math.max(0, total - paidAmount);

  // Drivers and licences: only sent when changed here.
  const [drivers, setDrivers] = useState<DriverRow[] | null>(null);
  const [driversTouched, setDriversTouched] = useState(false);

  async function save() {
    setError("");
    if (driversTouched && drivers) {
      const problem = driversProblem(drivers);
      if (problem) return setError(problem);
    }
    if (paidText && !/^\d+$/.test(paidText)) return setError("Enter the amount paid so far as a whole number of shillings.");
    if (!unpricedDelivery && paidAmount > total) {
      return setError("The amount paid so far cannot be more than the total of " + ksh(total) + ".");
    }
    if (!model) return setError("Choose a vehicle model.");
    if (!validDates) return setError("Choose valid dates.");
    if (!isQuote && hireTouched && whole(hireText) === null) return setError("Enter the hire charge as a whole number of shillings.");
    if (!isQuote && insure && coverTouched && whole(coverText) === null) return setError("Enter the waiver charge as a whole number of shillings.");
    if (feeEditable && placeEditing && usesAddress && whole(feeShown) === null) {
      return setError("Find the address on the map to work out the delivery charge, or type the charge (0 if it's free).");
    }
    if (placeEditing && pickupMode === "address" && pickupAddress.trim().length < 3) return setError("Enter the delivery address.");
    if (placeEditing && returnMode === "address" && returnAddress.trim().length < 3) return setError("Enter the collection address.");
    if (holdsVehicle && freeCount === 0) return setError("No " + model.name + " is free for those dates.");
    setSaving(true);
    try {
      if (driversTouched && drivers) {
        const saved = await fetch("/api/hire/staff/bookings/drivers", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: booking.id, drivers: driversPayload(drivers) }),
        });
        const savedBody = await saved.json();
        if (!saved.ok) throw new Error(savedBody.error || "The drivers could not be saved.");
        setDriversTouched(false);
      }
      const response = await fetch("/api/hire/staff/bookings/edit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: booking.id,
          modelId: model.id,
          pickup,
          returnOn,
          pickTime,
          retTime,
          location,
          name,
          phone,
          email,
          insure,
          oohNote,
          mpesaCode,
          staffNote,
          insurer,
          customerPin: insurer ? "" : customerPin,
          deliveryFee: feeEditable ? feeShown : undefined,
          amountPaid: paidText || "0",
          hireTotal: !isQuote && hireTouched ? String(hireTotal) : "",
          insuranceTotal: !isQuote && insure && coverTouched ? String(coverTotal) : "",
          place: placeEditing
            ? {
                pickupMode,
                pickupAddress: pickupMode === "address" ? pickupAddress : "",
                pickupPin: pickupMode === "address" ? pickupPin : null,
                returnMode,
                returnAddress: returnMode === "address" ? returnAddress : "",
                returnPin: returnMode === "address" ? returnPin : null,
              }
            : undefined,
        }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "The changes could not be saved.");
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The changes could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  const vehicleBlock = (
      <div className="mt-3.5 grid gap-3.5 [grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr))]">
        <div>
          <label htmlFor="ebModel" className={label}>
            Vehicle model
          </label>
          <select id="ebModel" value={modelId} onChange={(e) => setModelId(e.target.value)} className={input}>
            {models.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name} ({ksh(item.rate)}/day)
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="ebLoc" className={label}>
            Branch (pick-up and return)
          </label>
          <select id="ebLoc" value={location} onChange={(e) => setLocation(e.target.value)} className={input}>
            {PICKUP_LOCATIONS.map((item) => (
              <option key={item}>{item}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="ebPick" className={label}>
            Pick-up date and time
          </label>
          <div className="flex gap-1.5">
            <input
              id="ebPick"
              type="date"
              value={pickup}
              onChange={(e) => {
                setPickup(e.target.value);
                if (returnOn < e.target.value) setReturnOn(e.target.value);
              }}
              className={dateIn}
            />
            <select aria-label="Pick-up time" value={pickTime} onChange={(e) => setPickTime(e.target.value)} className={timeSel}>
              {HOURS.map((hour) => (
                <option key={hour}>{hour}</option>
              ))}
            </select>
          </div>
        </div>
        <div>
          <label htmlFor="ebRet" className={label}>
            Return date and time
          </label>
          <div className="flex gap-1.5">
            <input id="ebRet" type="date" min={pickup} value={returnOn} onChange={(e) => setReturnOn(e.target.value)} className={dateIn} />
            <select aria-label="Return time" value={retTime} onChange={(e) => setRetTime(e.target.value)} className={timeSel}>
              {HOURS.map((hour) => (
                <option key={hour}>{hour}</option>
              ))}
            </select>
          </div>
        </div>
      </div>
  );
  const customerBlock = (
      <div className="mt-3.5 grid gap-3.5 [grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr))]">
        <div>
          <label htmlFor="ebName" className={label}>
            {insurer ? "Driver taking the car" : "Customer name"}
          </label>
          {insurer ? (
            <input id="ebName" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" className={input} />
          ) : (
            <CustomerNameInput
              id="ebName"
              value={name}
              onChange={setName}
              onPick={(c) => {
                setName(c.name);
                setPhone(c.phone || phone);
                setEmail(c.email || email);
                setCustomerPin(c.kraPin || customerPin);
              }}
              className={input}
            />
          )}
        </div>
        <div>
          <label htmlFor="ebPhone" className={label}>
            Mobile number (optional)
          </label>
          <input id="ebPhone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="off" className={input} />
        </div>
        <div>
          <label htmlFor="ebEmail" className={label}>
            Email (optional)
          </label>
          <input id="ebEmail" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" className={input} />
        </div>
        {!insurer && (
          <div>
            <label htmlFor="ebPin" className={label}>
              Company KRA PIN (optional, for the invoice)
            </label>
            <input id="ebPin" value={customerPin} onChange={(e) => setCustomerPin(e.target.value.toUpperCase())} placeholder="e.g. P051234567C" className={input} />
          </div>
        )}
      </div>
  );
  const oohBlock = (
    <>
      {hours.any && (
        <div className="mt-3.5 rounded-lg border border-[#f3d57a] bg-[#fef7e0] p-3 text-sm text-[#5f4b00]">
          {hours.pick && (
            <strong className="block">
              Pick-up on {formatDay(pickup)} at {pickTime} is outside opening hours: {hoursReason(pickup, pickTime)}.
            </strong>
          )}
          {hours.ret && (
            <strong className="block">
              Return on {formatDay(returnOn)} at {retTime} is outside opening hours: {hoursReason(returnOn, retTime)}.
            </strong>
          )}
          <label htmlFor="ebOoh" className={label + " mt-2 text-[#5f4b00]"}>
            Out-of-hours arrangement (needed)
          </label>
          <input id="ebOoh" value={oohNote} onChange={(e) => setOohNote(e.target.value)} className={input} />
        </div>
      )}

    </>
  );
  const placesBlock = (
    <>
      {/* Pick-up and drop-off */}
      <div className="mt-3.5 rounded-lg border border-[#e5e5e5] bg-[#fafaf8] p-3.5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <strong className="block text-sm">Pick-up and drop-off</strong>
            {!placeEditing && <p className="mt-0.5 text-[13px] text-[#3f3f3f]">{booking.deliverySummary}</p>}
          </div>
          {!isQuote && (
            <button type="button" onClick={() => setPlaceEditing(!placeEditing)} className={btnLight}>
              {placeEditing ? "Keep as it was" : "Change pick-up or drop-off"}
            </button>
          )}
        </div>
        {placeEditing && (
          <div className="mt-3 grid gap-3.5 [grid-template-columns:repeat(auto-fit,minmax(min(260px,100%),1fr))]">
            {(
              [
                ["Pick-up", pickupMode, setPickupMode, pickupAddress, setPickupAddress, "Collect from the " + location + " branch", "Deliver to an address", "ebPickAddr", "Delivery address", pickupPin, setPickupPin, "ebd"],
                ["Drop-off", returnMode, setReturnMode, returnAddress, setReturnAddress, "Return to the " + location + " branch", "Collect from an address", "ebRetAddr", "Collection address", returnPin, setReturnPin, "ebc"],
              ] as const
            ).map(([title, value, setValue, addr, setAddr, branchText, addressText, id, addrLabel, pin, setPin, pinId]) => (
              <fieldset key={title} className="min-w-0">
                <legend className={label}>{title}</legend>
                <label className="flex items-center gap-2 text-sm">
                  <input type="radio" name={id} checked={value === "branch"} onChange={() => setValue("branch")} className="h-4 w-4" />
                  {branchText}
                </label>
                <label className="mt-1 flex items-center gap-2 text-sm">
                  <input type="radio" name={id} checked={value === "address"} onChange={() => setValue("address")} className="h-4 w-4" />
                  {addressText}
                </label>
                {value === "address" && (
                  <div className="mt-2">
                    <label htmlFor={id} className={label}>
                      {addrLabel}
                    </label>
                    <input id={id} value={addr} onChange={(e) => setAddr(e.target.value)} placeholder="e.g. Westlands, Mpaka Road, Apartment 4B" className={input} />
                    <div className="mt-2 rounded-lg border border-[#e5e5e5] bg-white p-2.5">
                      <PinPicker
                        idPrefix={pinId}
                        searchLabel={"Find the " + addrLabel.toLowerCase() + " on the map (works out the charge)"}
                        placeholder="Address, area or landmark, e.g. Village Market, Gigiri"
                        pin={pin}
                        onChange={(point, name) => {
                          setPin(point);
                          setAddr(name);
                          setFeeTouched(false);
                        }}
                      />
                    </div>
                  </div>
                )}
              </fieldset>
            ))}
            {booking.deliveryDetail && (
              <p className="text-xs text-[#595959] sm:col-span-2">Saving a change here replaces the map pin and directions from the website booking.</p>
            )}
          </div>
        )}
      </div>

    </>
  );

  return (
    <div className="mt-4 rounded-xl border-2 border-[#171717] bg-white p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-lg font-bold">Edit {booking.reference}</h3>
          <p className="mt-0.5 max-w-[640px] text-[13px] text-[#595959]">
            Correct any details, including the price, the waiver and where the vehicle is picked up and dropped off.
            If you change the dates or model, the desk checks a vehicle is free and recalculates the standard price.
            The payment status stays the same. Update "Paid so far" when the customer pays part of the balance.
          </p>
        </div>
        <button type="button" onClick={onClose} className={btnLight}>
          Cancel
        </button>
      </div>

      <div className="mt-3.5">
        <BookingKind idPrefix={"ebIns" + booking.id.slice(0, 6)} value={insurer} onChange={setInsurer} />
      </div>
      {insurer ? (
        <div data-insurance-page className="mt-3.5 grid gap-3 rounded-xl border-2 border-[#1a56c4] bg-[#f4f8fe] p-3 sm:p-3.5">
          <InsuranceSection n={1} title="Insurance company">
            <InsurerCompany idPrefix={"ebIns" + booking.id.slice(0, 6)} value={insurer} onChange={setInsurer} />
          </InsuranceSection>
          <InsuranceSection n={2} title="Their customer's vehicle (the claim)" note="The insured's own car, the one being repaired.">
            <ClaimVehicle idPrefix={"ebIns" + booking.id.slice(0, 6)} value={insurer} onChange={setInsurer} />
          </InsuranceSection>
          <InsuranceSection n={3} title="Our vehicle">
            {vehicleBlock}
            {oohBlock}
            {placesBlock}
          </InsuranceSection>
          <InsuranceSection n={4} title="Driver taking the car">
            {customerBlock}
          </InsuranceSection>
          <InsuranceSection n={5} title="Authorised by the company">
            <InsurerAuthorisation idPrefix={"ebIns" + booking.id.slice(0, 6)} value={insurer} onChange={setInsurer} />
          </InsuranceSection>
        </div>
      ) : (
        <>
          {vehicleBlock}
          {customerBlock}
          {oohBlock}
          {placesBlock}
        </>
      )}

      <div className="mt-3.5 grid gap-3.5 [grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr))]">
        <div>
          <label htmlFor="ebMpesa" className={label}>
            M-Pesa code (optional)
          </label>
          <input id="ebMpesa" value={mpesaCode} onChange={(e) => setMpesaCode(e.target.value)} className={input} />
          {mpesaCodeHint(mpesaCode) && <p className="mt-1 text-xs font-bold text-[#7a3e00]">{mpesaCodeHint(mpesaCode)}</p>}
        </div>
        <div>
          <label htmlFor="ebPaid" className={label}>
            Paid so far, KSh
          </label>
          <input id="ebPaid" inputMode="numeric" value={paidSoFar} onChange={(e) => setPaidSoFar(e.target.value)} className={input} />
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="ebNote" className={label}>
            Note for the file
          </label>
          <input id="ebNote" value={staffNote} onChange={(e) => setStaffNote(e.target.value)} className={input} />
        </div>
      </div>

      {/* Price */}
      <div className="mt-3.5 rounded-lg border border-[#e5e5e5] bg-[#fafaf8] p-3.5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <strong className="block text-sm">Price</strong>
            <p className="mt-0.5 text-[13px] text-[#595959]">
              {isQuote
                ? "The price is set when you hold the quote."
                : "Change any amount, or type the total and the hire charge adjusts. Standard: " +
                  (model ? plural(days, "day") + " × " + ksh(model.rate) + " = " + ksh(standardHire) : "") +
                  (insure && model ? ", waiver " + ksh(standardCover) : "") +
                  "."}
            </p>
          </div>
          {!isQuote && handPriced && (
            <button
              type="button"
              onClick={() => {
                setHireTouched(false);
                setCoverTouched(false);
                setFeeTouched(false);
                setTotalDraft(null);
              }}
              className={btnLight}
            >
              Use standard price
            </button>
          )}
        </div>
        {model && model.addon > 0 && (
          <label className="mt-2.5 flex items-center gap-2 text-sm">
            <input type="checkbox" checked={insure} onChange={(e) => setInsure(e.target.checked)} className="h-5 w-5" />
            Collision damage waiver (standard {ksh(model.addon)}/day)
          </label>
        )}
        {!isQuote && (
          <div className="mt-3 grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(150px,1fr))]">
            <div>
              <label htmlFor="ebHire" className={label}>
                Hire charge (KSh)
              </label>
              <input
                id="ebHire"
                inputMode="numeric"
                value={hireTouched ? hireText : String(standardHire)}
                onChange={(e) => {
                  setHireTouched(true);
                  setHireText(e.target.value);
                }}
                className={input}
              />
            </div>
            {insure && (
              <div>
                <label htmlFor="ebCover" className={label}>
                  Waiver charge (KSh)
                </label>
                <input
                  id="ebCover"
                  inputMode="numeric"
                  value={coverTouched ? coverText : String(standardCover)}
                  onChange={(e) => {
                    setCoverTouched(true);
                    setCoverText(e.target.value);
                  }}
                  className={input}
                />
              </div>
            )}
            {feeEditable && (
              <div>
                <label htmlFor="ebFee" className={label}>
                  Delivery and collection (KSh)
                </label>
                <input
                  id="ebFee"
                  inputMode="numeric"
                  value={feeShown}
                  onChange={(e) => {
                    setFeeTouched(true);
                    setDeliveryFee(e.target.value);
                  }}
                  placeholder="0 if free"
                  className={input}
                />
              </div>
            )}
            {discount > 0 && (
              <div>
                <span className={label}>Discount (change it with Discount on the booking)</span>
                <span className="flex h-10 items-center text-sm font-bold">−{ksh(discount)}</span>
              </div>
            )}
            <div>
              <label htmlFor="ebTotal" className={label}>
                Total price (KSh)
              </label>
              <input
                id="ebTotal"
                inputMode="numeric"
                value={totalDraft ?? String(total)}
                onChange={(e) => {
                  setTotalDraft(e.target.value);
                  const typedTotal = whole(e.target.value);
                  if (typedTotal !== null) {
                    setHireTouched(true);
                    setHireText(String(Math.max(0, typedTotal - coverTotal - fee + discount)));
                  }
                }}
                onBlur={() => setTotalDraft(null)}
                className={input + " font-bold"}
              />
            </div>
          </div>
        )}
        {!isQuote && feeEditable && quote && !sameDeliveryPrice && (
          <p className={"mt-2 text-xs " + (quote.complete ? "text-[#3f3f3f]" : "font-bold text-[#7a3e00]")}>
            {quote.complete
              ? "Delivery charge worked out as on the website: " + quote.breakdown + ". Total " + ksh(quote.fee) + "."
              : "Find each address on the map to work out the delivery charge as on the website, or type the charge."}
          </p>
        )}
        {!isQuote && handPriced && (
          <p className="mt-2 text-xs font-bold text-[#7a3e00]">Price set by hand. It stays as typed if you change the dates or model.</p>
        )}
      </div>

      {booking.status !== "cancelled" && (
        <DeskDrivers
          booking={booking}
          rows={drivers}
          onChange={(rows, touched) => {
            setDrivers(rows);
            if (touched) setDriversTouched(true);
          }}
        />
      )}

      <div className="mt-3.5 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[#f5f5f3] px-4 py-3 text-sm">
        <div>
          {validDates ? (
            <>
              <strong>{model?.name}</strong> · {plural(days, "day")} · hire {ksh(hireTotal)}
              {coverTotal ? " + cover " + ksh(coverTotal) : ""}
              {fee ? " + delivery " + ksh(fee) : ""}
              {discount ? " − discount " + ksh(discount) : ""} = <strong>{ksh(total)}</strong>
              {booking.status === "quote" ? " plus delivery (set when you hold it)" : ""}
              <span className="block">
                Paid so far {ksh(paidAmount)} · <strong>Balance {ksh(balance)}</strong>
                {unpricedDelivery ? " plus delivery" : ""}
              </span>
              {holdsVehicle && freeCount !== null && (
                <span className={"font-bold " + (freeCount > 0 ? "text-[#0d5a2a]" : "text-[#a50e0e]")}>
                  {" · "}
                  {freeCount > 0 ? "a vehicle is free" : "none free on these dates"}
                </span>
              )}
            </>
          ) : (
            <span className="font-bold text-[#9b1c1c]">Choose valid dates.</span>
          )}
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={onClose} className={btnLight}>
            Cancel
          </button>
          <button type="button" onClick={save} disabled={saving} className={btnDark}>
            {saving ? "Saving…" : "Save changes"}
          </button>
        </div>
      </div>
      {error && (
        <p role="alert" className="mt-3 text-sm font-bold text-[#a50e0e]">
          {error}
        </p>
      )}
    </div>
  );
}
