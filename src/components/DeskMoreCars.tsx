"use client";

import { hireDays, ksh, type StaffBooking } from "../lib/hire";
import { clashesFor } from "./DeskPlateChoice";

// Several cars on one booking, made in Add booking (Homer, 14 Dec 2026): e.g. a family or a company taking two
// cars at once. Ticked, the desk adds more cars, each charged at its daily rate (or a typed charge) for its days,
// on the booking's one invoice. Unticked, the booking is as usual (one car).

export type MoreCar = { key: number; vehicleId: string; pickup: string; returnOn: string; charge: string | null };
type Car = { id: string; plate: string; make?: string; model: string; rate?: number };

const label = "mb-1 block text-[12px] text-[#595959]";
const input = "h-10 w-full min-w-0 rounded-lg border border-[#c8c8c8] bg-white px-2 text-sm text-[#171717]";
const btn = "inline-flex min-h-[38px] cursor-pointer items-center justify-center rounded-lg border px-3 text-[13px] font-bold";

// The charge for one more car: typed, or days × the car's daily rate.
export function moreCarCharge(car: MoreCar, fleet: Car[], pickTime: string, retTime: string) {
  const v = fleet.find((x) => x.id === car.vehicleId);
  const days = car.pickup && car.returnOn && car.returnOn >= car.pickup ? hireDays(car.pickup, car.returnOn, pickTime, retTime) : 0;
  const usual = v?.rate ? days * v.rate : 0;
  const text = (car.charge ?? String(usual)).replace(/[,\s]/g, "");
  return { days, usual, text, amount: /^\d+$/.test(text) ? Number(text) : 0, valid: /^\d+$/.test(text) };
}

export default function DeskMoreCars({
  on,
  onToggle,
  cars,
  onChange,
  fleet,
  holds,
  pickup,
  returnOn,
  pickTime,
  retTime,
  mainPlate,
}: {
  on: boolean;
  onToggle: (on: boolean) => void;
  cars: MoreCar[];
  onChange: (cars: MoreCar[]) => void;
  fleet: Car[];
  holds: StaffBooking[];
  pickup: string;
  returnOn: string;
  pickTime: string;
  retTime: string;
  mainPlate: string;
}) {
  const blank = (): MoreCar => ({ key: Date.now() + Math.random(), vehicleId: "", pickup, returnOn, charge: null });
  const set = (key: number, change: Partial<MoreCar>) => onChange(cars.map((c) => (c.key === key ? { ...c, ...change } : c)));
  const total = cars.reduce((sum, c) => sum + moreCarCharge(c, fleet, pickTime, retTime).amount, 0);

  return (
    <div data-more-cars className="mt-3.5 rounded-lg border border-[#e5e5e5] bg-[#fafaf8] p-3.5">
      <label className="flex items-center gap-2 text-sm font-bold">
        <input
          id="nbMulti"
          type="checkbox"
          checked={on}
          onChange={(e) => {
            onToggle(e.target.checked);
            if (e.target.checked && !cars.length) onChange([blank()]);
          }}
          className="h-5 w-5"
        />
        Several cars on this booking
      </label>
      {on && (
        <>
          <p className="mt-1 text-[13px] text-[#595959]">
            The car above is car 1. Add the others here; each is charged at its daily rate unless you type a charge, and
            they all go on one invoice.
          </p>
          <ol className="mt-2.5 grid gap-2.5">
            {cars.map((car, index) => {
              const { days, usual, text } = moreCarCharge(car, fleet, pickTime, retTime);
              const taken = new Set(cars.filter((c) => c.key !== car.key).map((c) => c.vehicleId));
              const options = fleet
                .filter((v) => v.id !== mainPlate && !taken.has(v.id))
                .map((v) => ({ v, busy: car.pickup && car.returnOn ? clashesFor(v.id, car.pickup, car.returnOn, holds).length > 0 : false }))
                .sort((a, b) => Number(a.busy) - Number(b.busy) || a.v.model.localeCompare(b.v.model) || a.v.plate.localeCompare(b.v.plate));
              const id = "nbCar" + (index + 2);
              return (
                <li key={car.key} data-more-car className="grid gap-2.5 rounded-lg border border-[#dadce0] bg-white p-3 [grid-template-columns:repeat(auto-fit,minmax(min(170px,100%),1fr))]">
                  <div>
                    <label htmlFor={id} className={label}>
                      Car {index + 2}
                    </label>
                    <select id={id} value={car.vehicleId} onChange={(e) => set(car.key, { vehicleId: e.target.value, charge: null })} className={input}>
                      <option value="">Choose a car…</option>
                      {options.map(({ v, busy }) => (
                        <option key={v.id} value={v.id} disabled={busy}>
                          {v.plate} {v.make || v.model} ({v.model}){busy ? " · booked" : ""}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor={id + "From"} className={label}>
                      From
                    </label>
                    <input id={id + "From"} type="date" min={pickup} max={returnOn} value={car.pickup} onChange={(e) => set(car.key, { pickup: e.target.value, charge: null })} className={input} />
                  </div>
                  <div>
                    <label htmlFor={id + "To"} className={label}>
                      To
                    </label>
                    <input id={id + "To"} type="date" min={car.pickup || pickup} max={returnOn} value={car.returnOn} onChange={(e) => set(car.key, { returnOn: e.target.value, charge: null })} className={input} />
                  </div>
                  <div>
                    <label htmlFor={id + "Charge"} className={label}>
                      Charge (KSh)
                    </label>
                    <input id={id + "Charge"} inputMode="numeric" value={text} onChange={(e) => set(car.key, { charge: e.target.value })} className={input} />
                    <span className="mt-0.5 block text-[11px] text-[#595959]">
                      {usual ? days + " day" + (days === 1 ? "" : "s") + " × " + ksh(usual / Math.max(1, days)) : days + " day" + (days === 1 ? "" : "s")}
                    </span>
                  </div>
                  <div className="flex items-end">
                    <button type="button" className={btn + " border-[#dadce0] bg-white"} onClick={() => onChange(cars.filter((c) => c.key !== car.key))}>
                      Remove
                    </button>
                  </div>
                </li>
              );
            })}
          </ol>
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
            <button type="button" data-add-more-car className={btn + " border-[#171717] bg-white"} onClick={() => onChange([...cars, blank()])}>
              + Add another car
            </button>
            <span className="text-sm">
              {cars.length} more car{cars.length === 1 ? "" : "s"}: <strong>{ksh(total)}</strong>
            </span>
          </div>
        </>
      )}
    </div>
  );
}
