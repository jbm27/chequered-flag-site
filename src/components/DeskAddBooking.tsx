"use client";

import { useMemo, useState } from "react";
import { mpesaCodeHint } from "../lib/payments";
import Marked from "./Marked";
import DeskPlateChoice, { clashesFor } from "./DeskPlateChoice";
import DeskMoreCars, { moreCarCharge, type MoreCar } from "./DeskMoreCars";
import PinPicker from "./PinPicker";
import { BookingKind, ClaimVehicle, CustomerNameInput, InsuranceSection, InsurerAuthorisation, InsurerCompany } from "./DeskInsurerFields";
import {
  addDays,
  dateProblem,
  deskDeliveryQuote,
  exclusiveEnd,
  formatDay,
  HOURS,
  hireDays,
  hoursReason,
  ksh,
  outOfHours,
  PICKUP_LOCATIONS,
  todayNairobi,
  type Pin,
  type PublicBookingResult,
  type InsurerDetails,
  type StaffBooking,
} from "../lib/hire";

// Staff form for adding a booking by hand, for example one taken over the phone.
// It posts to /api/hire/staff/bookings/create, which runs the same checks, prices and vehicle
// assignment as a website booking. Email is optional, and staff can mark it as already paid.
// Pick-up and drop-off (Homer, 3 Dec 2026): the branch, or an address found on the map, as in Edit. Delivery and
// collection are priced as on the website from the map pins (or typed), and the booking holds a vehicle straight away.

type FleetRow = {
  id: string;
  model: string;
  plate?: string;
  make?: string;
  modelId?: string;
  category: "saloon" | "suv" | "4x4";
  rate?: number;
  addon?: number;
  workshop?: { inWorkshop: boolean } | null; // from the workshop app
};

const input = "h-10 w-full min-w-0 rounded-lg border border-[#c8c8c8] bg-white px-3 text-sm text-[#171717]";
const label = "mb-1.5 block text-[13px] text-[#595959]";
const dateIn = "h-10 min-w-0 flex-[1_1_130px] rounded-lg border border-[#c8c8c8] bg-white px-2 text-sm text-[#171717]";
const timeSel = "h-10 w-[88px] flex-none rounded-lg border border-[#c8c8c8] bg-white px-1 text-sm text-[#171717]";
const btnDark =
  "inline-flex min-h-[40px] cursor-pointer items-center justify-center rounded-lg bg-[#171717] px-4 text-[13px] font-bold text-white hover:bg-[#2b2b2b] disabled:opacity-50";
const btnLight =
  "inline-flex min-h-[40px] cursor-pointer items-center justify-center rounded-lg border border-[#dadce0] bg-white px-4 text-[13px] font-bold text-[#171717] hover:bg-[#f5f5f3]";

function plural(n: number, word: string) {
  return n + " " + word + (n === 1 ? "" : "s");
}

export default function DeskAddBooking({
  fleet,
  holds,
  onDone,
  onClose,
}: {
  fleet: FleetRow[];
  holds: StaffBooking[];
  onDone: (result: PublicBookingResult) => void;
  onClose: () => void;
}) {
  const today = todayNairobi();
  const models = useMemo(() => {
    const seen = new Map<string, { id: string; name: string; rate: number; addon: number; category: FleetRow["category"]; ids: string[] }>();
    for (const vehicle of fleet) {
      const id = vehicle.modelId || vehicle.model;
      const entry = seen.get(id) || { id, name: vehicle.model, rate: vehicle.rate || 0, addon: vehicle.addon || 0, category: vehicle.category || "saloon", ids: [] };
      entry.ids.push(vehicle.id);
      seen.set(id, entry);
    }
    return Array.from(seen.values());
  }, [fleet]);

  const [modelId, setModelId] = useState(models[0]?.id || "");
  const [pickup, setPickup] = useState(addDays(today, 1));
  const [returnOn, setReturnOn] = useState(addDays(today, 3));
  const [pickTime, setPickTime] = useState("09:00");
  const [retTime, setRetTime] = useState("09:00");
  const [location, setLocation] = useState<string>(PICKUP_LOCATIONS[0]);
  const [pickupMode, setPickupMode] = useState<"branch" | "address">("branch");
  const [pickupAddress, setPickupAddress] = useState("");
  const [pickupPin, setPickupPin] = useState<Pin | null>(null);
  const [returnMode, setReturnMode] = useState<"branch" | "address">("branch");
  const [returnAddress, setReturnAddress] = useState("");
  const [returnPin, setReturnPin] = useState<Pin | null>(null);
  const [deliveryFee, setDeliveryFee] = useState("");
  const [feeTouched, setFeeTouched] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [customerPin, setCustomerPin] = useState("");
  const [insure, setInsure] = useState(false);
  const [oohNote, setOohNote] = useState("");
  const [paid, setPaid] = useState(false);
  const [paidSoFar, setPaidSoFar] = useState("");
  const [mpesaCode, setMpesaCode] = useState("");
  const [staffNote, setStaffNote] = useState("");
  // Booked by an insurance company (Homer, 8 Dec 2026): null for an ordinary customer.
  const [insurer, setInsurer] = useState<InsurerDetails | null>(null);
  // Custom daily rate (Homer, 7 Dec 2026): e.g. insurance companies' backup cars at their agreed lower rate.
  const [customRate, setCustomRate] = useState("");
  const [terms, setTerms] = useState(false);
  // Optional number plate; a booked plate needs the overlap approved with a reason.
  const [plate, setPlate] = useState("");
  const [approveOverlap, setApproveOverlap] = useState(false);
  const [overlapNote, setOverlapNote] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  // Several cars on one booking (Homer, 14 Dec 2026): off = one car, as usual.
  const [multi, setMulti] = useState(false);
  const [moreCars, setMoreCars] = useState<MoreCar[]>([]);

  const model = models.find((item) => item.id === modelId) || models[0];
  const dateError = dateProblem(pickup, returnOn);
  const days = dateError ? 0 : hireDays(pickup, returnOn, pickTime, retTime);
  const hours = outOfHours(pickup, returnOn, pickTime, retTime);
  // Delivery and collection, priced as on the website from the map pins and the vehicle class (or typed).
  const usesAddress = pickupMode === "address" || returnMode === "address";
  const deliveryQuote =
    model && usesAddress
      ? deskDeliveryQuote(model.category, pickupMode === "address" ? pickupPin : false, returnMode === "address" ? returnPin : false)
      : null;
  const standardFee = !usesAddress ? 0 : deliveryQuote && deliveryQuote.complete ? deliveryQuote.fee : null;
  const feeShown = feeTouched || standardFee === null ? deliveryFee : String(standardFee);
  const feeText = feeShown.replace(/[,\s]/g, "");
  const fee = usesAddress && /^\d+$/.test(feeText) ? Number(feeText) : 0;

  const freeCount = useMemo(() => {
    if (!model || dateError) return null;
    const end = exclusiveEnd(pickup, returnOn);
    return model.ids.filter(
      (id) => !holds.some((b) => b.vehicleId === id && b.pickup < end && pickup < exclusiveEnd(b.pickup, b.returnOn)),
    ).length;
  }, [model, holds, pickup, returnOn, dateError]);

  const rateText = customRate.replace(/[,\s]/g, "");
  const rateTyped = rateText !== "";
  const rateValid = /^\d+$/.test(rateText) && Number(rateText) > 0;
  const dayRate = model ? (rateTyped && rateValid ? Number(rateText) : model.rate) : 0;
  const hireTotal = days * dayRate;
  const coverTotal = model && insure ? days * model.addon : 0;
  const carFleet = fleet.map((v) => ({ id: v.id, plate: v.plate || v.id, make: v.make, model: v.model, rate: v.rate }));
  const extraCars = multi ? moreCars : [];
  const moreTotal = extraCars.reduce((sum, c) => sum + moreCarCharge(c, carFleet, pickTime, retTime).amount, 0);
  const total = hireTotal + coverTotal + fee + moreTotal;
  const paidText = paidSoFar.replace(/,/g, "").trim();
  const paidAmount = paid ? total : /^\d+$/.test(paidText) ? Number(paidText) : 0;
  const balance = Math.max(0, total - paidAmount);

  async function save() {
    setError("");
    if (!model) return setError("Choose a vehicle model.");
    if (dateError) return setError(dateError);
    if (rateTyped && !rateValid) return setError("Enter the custom daily rate as a whole number of shillings, or leave it blank.");
    const plateClashes = plate ? clashesFor(plate, pickup, returnOn, holds) : [];
    if (freeCount === 0 && !plate) {
      return setError("No " + model.name + " is free for those dates. Choose other dates or another model, or choose a number plate and approve the overlap.");
    }
    if (plateClashes.length && !approveOverlap) return setError("Tick 'Approve this overlap' to use a plate that is already booked.");
    if (plateClashes.length && overlapNote.trim().length < 3) return setError("Add a short reason for the overlap.");
    if (pickupMode === "address" && pickupAddress.trim().length < 3) return setError("Enter the delivery address.");
    if (returnMode === "address" && returnAddress.trim().length < 3) return setError("Enter the collection address.");
    if (usesAddress && !/^\d+$/.test(feeText)) {
      return setError("Find the address on the map to work out the delivery charge, or type the charge (0 if it's free).");
    }
    if (!paid && paidText && !/^\d+$/.test(paidText)) {
      return setError("Enter the amount paid so far as a whole number of shillings, or leave it blank.");
    }
    if (!paid && paidAmount > total) {
      return setError("The amount paid so far cannot be more than the total of " + ksh(total) + ".");
    }
    for (const [i, car] of extraCars.map((c, n) => [n, c] as const)) {
      const label = "car " + (i + 2);
      if (!car.vehicleId) return setError("Choose " + label + ", or remove it.");
      if (!car.pickup || !car.returnOn || car.returnOn < car.pickup || car.pickup < pickup || car.returnOn > returnOn) {
        return setError("Choose days for " + label + " within the booking's dates.");
      }
      if (!moreCarCharge(car, carFleet, pickTime, retTime).valid) return setError("Enter the charge for " + label + " in whole shillings (0 if it's free).");
    }
    if (insurer && insurer.company.trim().length < 2) return setError("Enter the insurance company's name, or untick Booked by an insurance company.");
    if (!terms) return setError("Tick the box to confirm the driver requirements were explained.");
    setSaving(true);
    try {
      const response = await fetch("/api/hire/staff/bookings/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          modelId: model.id,
          pickup,
          returnOn,
          pickTime,
          retTime,
          location,
          place: {
            pickupMode,
            pickupAddress: pickupMode === "address" ? pickupAddress : "",
            pickupPin: pickupMode === "address" ? pickupPin : null,
            returnMode,
            returnAddress: returnMode === "address" ? returnAddress : "",
            returnPin: returnMode === "address" ? returnPin : null,
          },
          deliveryFee: usesAddress ? feeText : "",
          customRate: rateText,
          insurer: insurer || undefined,
          customerPin: insurer ? "" : customerPin,
          insure,
          name,
          email,
          phone,
          oohNote,
          mpesaCode,
          paid,
          amountPaid: paid ? "" : paidText,
          staffNote,
          terms,
          vehicleId: plate,
          moreCars: extraCars.map((c) => ({
            vehicleId: c.vehicleId,
            pickup: c.pickup,
            returnOn: c.returnOn,
            pickTime,
            retTime,
            charge: moreCarCharge(c, carFleet, pickTime, retTime).text,
          })),
          approveOverlap: plate !== "" && clashesFor(plate, pickup, returnOn, holds).length > 0 && approveOverlap,
          overlapNote,
        }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "The booking could not be saved.");
      onDone(body as PublicBookingResult);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The booking could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  const vehicleBlock = (
    <>
      <div className="mt-4 grid gap-3.5 [grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr))]">
        <div>
          <label htmlFor="nbModel" className={label}>
            Vehicle model
          </label>
          <select id="nbModel" value={modelId} onChange={(e) => { setModelId(e.target.value); setPlate(""); setApproveOverlap(false); }} className={input}>
            {models.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name} ({ksh(item.rate)}/day)
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="nbLoc" className={label}>
            Branch (pick-up and return)
          </label>
          <select id="nbLoc" value={location} onChange={(e) => setLocation(e.target.value)} className={input}>
            {PICKUP_LOCATIONS.map((item) => (
              <option key={item}>{item}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="nbPick" className={label}>
            Pick-up date and time
          </label>
          <div className="flex gap-1.5">
            <input
              id="nbPick"
              type="date"
              min={today}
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
          <label htmlFor="nbRet" className={label}>
            Return date and time
          </label>
          <div className="flex gap-1.5">
            <input id="nbRet" type="date" min={pickup || today} value={returnOn} onChange={(e) => setReturnOn(e.target.value)} className={dateIn} />
            <select aria-label="Return time" value={retTime} onChange={(e) => setRetTime(e.target.value)} className={timeSel}>
              {HOURS.map((hour) => (
                <option key={hour}>{hour}</option>
              ))}
            </select>
          </div>
        </div>
        {model && !dateError && (
          <DeskPlateChoice
            idPrefix="nb"
            label="Number plate (optional)"
            vehicles={fleet
              .filter((v) => model.ids.includes(v.id))
              .map((v) => ({ id: v.id, plate: v.plate || v.id, model: v.make, inWorkshop: Boolean(v.workshop?.inWorkshop) }))}
            pickup={pickup}
            returnOn={returnOn}
            holds={holds}
            anyLabel={freeCount ? "Any free " + model.name : "Choose a plate (none free)"}
            value={plate}
            onChange={setPlate}
            approve={approveOverlap}
            onApprove={setApproveOverlap}
            note={overlapNote}
            onNote={setOverlapNote}
          />
        )}
        <div>
          <label htmlFor="nbRate" className={label}>
            Custom price per day (optional)
          </label>
          <input
            id="nbRate"
            inputMode="numeric"
            value={customRate}
            onChange={(e) => setCustomRate(e.target.value)}
            placeholder={model ? "Usual " + ksh(model.rate) : ""}
            className={input}
          />
          <p className="mt-1 text-xs text-[#595959]">
            {rateTyped && rateValid && model
              ? plural(days, "day") + " × " + ksh(dayRate) + " = " + ksh(hireTotal) + " (usual " + ksh(model.rate) + "/day)"
              : "E.g. an insurance company's backup car. Leave blank for the usual rate."}
          </p>
        </div>
      </div>
      <DeskMoreCars
        on={multi}
        onToggle={setMulti}
        cars={moreCars}
        onChange={setMoreCars}
        fleet={carFleet}
        holds={holds}
        pickup={pickup}
        returnOn={returnOn}
        pickTime={pickTime}
        retTime={retTime}
        mainPlate={plate}
      />
    </>
  );
  const placesBlock = (
    <>
      {/* Pick-up and drop-off: the branch, or an address found on the map (priced as on the website) */}
      <div className="mt-3.5 rounded-lg border border-[#e5e5e5] bg-[#fafaf8] p-3.5">
        <strong className="block text-sm">Pick-up and drop-off</strong>
        <div className="mt-2.5 grid gap-3.5 [grid-template-columns:repeat(auto-fit,minmax(min(260px,100%),1fr))]">
          {(
            [
              ["Pick-up", pickupMode, setPickupMode, pickupAddress, setPickupAddress, "Collect from the " + location + " branch", "Deliver to an address", "nbPickAddr", "Delivery address", pickupPin, setPickupPin, "nbd"],
              ["Drop-off", returnMode, setReturnMode, returnAddress, setReturnAddress, "Return to the " + location + " branch", "Collect from an address", "nbRetAddr", "Collection address", returnPin, setReturnPin, "nbc"],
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
        </div>
        {usesAddress && (
          <div className="mt-3 grid gap-2 sm:grid-cols-[220px_minmax(0,1fr)] sm:items-end">
            <div>
              <label htmlFor="nbFee" className={label}>
                Delivery and collection (KSh)
              </label>
              <input
                id="nbFee"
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
            <p className={"text-xs " + (deliveryQuote && deliveryQuote.complete ? "text-[#3f3f3f]" : "font-bold text-[#7a3e00]")}>
              {deliveryQuote && deliveryQuote.complete
                ? "Worked out as on the website: " + deliveryQuote.breakdown + ". Total " + ksh(deliveryQuote.fee) + "." +
                  (feeTouched && standardFee !== null && fee !== standardFee ? " You've typed a different charge." : "")
                : "Find each address on the map to work out the charge as on the website, or type the charge."}
            </p>
          </div>
        )}
      </div>

    </>
  );
  const oohBlock = (
    <>
      {hours.any && (
        <div className="mt-3.5 rounded-lg border border-[#f3d57a] bg-[#fef7e0] p-3.5 text-sm text-[#5f4b00]">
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
          <label htmlFor="nbOoh" className={label + " mt-2 text-[#5f4b00]"}>
            Out-of-hours arrangement (needed)
          </label>
          <input id="nbOoh" value={oohNote} onChange={(e) => setOohNote(e.target.value)} className={input} />
        </div>
      )}

    </>
  );
  const customerBlock = (
    <>
      <div className="mt-3.5 grid gap-3.5 [grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr))]">
        <div>
          <label htmlFor="nbName" className={label}>
            {insurer ? "Driver taking the car" : "Customer name"}
          </label>
          {insurer ? (
            <input id="nbName" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" className={input} />
          ) : (
            <CustomerNameInput
              id="nbName"
              value={name}
              onChange={setName}
              onPick={(c) => {
                setName(c.name);
                setPhone(c.phone || phone);
                setEmail(c.email || email);
                setCustomerPin(c.kraPin || "");
              }}
              className={input}
            />
          )}
        </div>
        <div>
          <label htmlFor="nbPhone" className={label}>
            Mobile number (optional)
          </label>
          <input id="nbPhone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="off" placeholder="+254" className={input} />
        </div>
        <div>
          <label htmlFor="nbEmail" className={label}>
            Email (optional)
          </label>
          <input id="nbEmail" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" className={input} />
        </div>
        {!insurer && (
          <div>
            <label htmlFor="nbPin" className={label}>
              Company KRA PIN (optional, for the invoice)
            </label>
            <input id="nbPin" value={customerPin} onChange={(e) => setCustomerPin(e.target.value.toUpperCase())} placeholder="e.g. P051234567C" className={input} />
          </div>
        )}
        <div>
          <label htmlFor="nbNote" className={label}>
            Note for the file (optional)
          </label>
          <input id="nbNote" value={staffNote} onChange={(e) => setStaffNote(e.target.value)} placeholder="e.g. Booked by phone" className={input} />
        </div>
      </div>

    </>
  );

  return (
    <section className="mb-[22px] rounded-xl border-2 border-[#171717] bg-white p-[22px]">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-[22px] font-bold tracking-[-0.02em]">Add a booking</h2>
          <p className="mt-1 max-w-[720px] text-sm text-[#595959]">
            For bookings taken by phone or in person. It uses the same checks and prices as the website and holds a free
            vehicle of the chosen model. Email and mobile number are optional here.
          </p>
        </div>
        <button type="button" onClick={onClose} className={btnLight}>
          Close
        </button>
      </div>

      <div className="mt-4">
        <BookingKind idPrefix="nbIns" value={insurer} onChange={setInsurer} />
      </div>
      {insurer ? (
        <div data-insurance-page className="mt-3.5 grid gap-3 rounded-xl border-2 border-[#1a56c4] bg-[#f4f8fe] p-3 sm:p-3.5">
          <p className="text-[13px] text-[#0b3a8a]">
            An insurance company&apos;s booking. The company pays after the car is taken, and the invoice is addressed to the
            company. Fields marked * are needed; the rest can be left blank.
          </p>
          <InsuranceSection n={1} title="Insurance company">
            <InsurerCompany idPrefix="nbIns" value={insurer} onChange={setInsurer} />
          </InsuranceSection>
          <InsuranceSection n={2} title="Their customer's vehicle (the claim)" note="The insured's own car, the one being repaired.">
            <ClaimVehicle idPrefix="nbIns" value={insurer} onChange={setInsurer} />
          </InsuranceSection>
          <InsuranceSection n={3} title="Our vehicle">
            {vehicleBlock}
            {placesBlock}
            {oohBlock}
          </InsuranceSection>
          <InsuranceSection n={4} title="Driver taking the car">
            {customerBlock}
          </InsuranceSection>
          <InsuranceSection n={5} title="Authorised by the company">
            <InsurerAuthorisation idPrefix="nbIns" value={insurer} onChange={setInsurer} />
          </InsuranceSection>
        </div>
      ) : (
        <>
          {vehicleBlock}
          {placesBlock}
          {oohBlock}
          {customerBlock}
        </>
      )}

      <div className="mt-3.5 flex flex-wrap gap-x-6 gap-y-2.5 text-sm">
        {model && model.addon > 0 && (
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={insure} onChange={(e) => setInsure(e.target.checked)} className="h-5 w-5" />
            Collision damage waiver ({ksh(model.addon)}/day)
          </label>
        )}
        {(
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={paid} onChange={(e) => setPaid(e.target.checked)} className="h-5 w-5" />
            Full payment already received and checked
          </label>
        )}
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={terms} onChange={(e) => setTerms(e.target.checked)} className="h-5 w-5" />
          <Marked text="Driver has a valid licence and will bring licence and ID" />
        </label>
      </div>
      <div className="mt-3 grid max-w-[660px] gap-3 [grid-template-columns:repeat(auto-fit,minmax(200px,1fr))]">
        {!paid && (
          <div>
            <label htmlFor="nbPaid" className={label}>
              Paid so far, KSh (optional)
            </label>
            <input
              id="nbPaid"
              inputMode="numeric"
              value={paidSoFar}
              onChange={(e) => setPaidSoFar(e.target.value)}
              placeholder="0"
              className={input}
            />
          </div>
        )}
        {(
          <div>
            <label htmlFor="nbMpesa" className={label}>
              M-Pesa code (optional)
            </label>
            <input id="nbMpesa" value={mpesaCode} onChange={(e) => setMpesaCode(e.target.value)} className={input} />
            {mpesaCodeHint(mpesaCode) && <p className="mt-1 text-xs font-bold text-[#7a3e00]">{mpesaCodeHint(mpesaCode)}</p>}
          </div>
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[#f5f5f3] px-4 py-3 text-sm">
        <div>
          {dateError ? (
            <span className="font-bold text-[#9b1c1c]">{dateError}</span>
          ) : (
            <>
              <strong>{model?.name}</strong> · {plural(days, "day")} · hire {ksh(hireTotal)}
              {rateTyped && rateValid ? " (custom " + ksh(dayRate) + "/day)" : ""}
              {coverTotal ? " + cover " + ksh(coverTotal) : ""}
              {usesAddress ? " + delivery " + ksh(fee) : ""}
              {extraCars.length ? " + " + extraCars.length + " more car" + (extraCars.length === 1 ? "" : "s") + " " + ksh(moreTotal) : ""} = <strong>{ksh(total)}</strong>
              {paidAmount > 0 && (
                <span className="block">
                  Paid so far {ksh(paidAmount)} · <strong>Balance {ksh(balance)}</strong>
                </span>
              )}
              {freeCount !== null && (
                <span className={"font-bold " + (freeCount > 0 ? "text-[#0d5a2a]" : "text-[#a50e0e]")}>
                  {" · "}
                  {freeCount > 0 ? freeCount + " of " + (model?.ids.length || 0) + " free" : "None free on these dates"}
                </span>
              )}
            </>
          )}
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={onClose} className={btnLight}>
            Cancel
          </button>
          <button type="button" onClick={save} disabled={saving} className={btnDark}>
            {saving ? "Saving…" : paid ? "Save as paid" : "Save and hold vehicle"}
          </button>
        </div>
      </div>
      {error && (
        <p role="alert" className="mt-3 text-sm font-bold text-[#a50e0e]">
          {error}
        </p>
      )}
    </section>
  );
}
