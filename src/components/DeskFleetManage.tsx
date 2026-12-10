"use client";

import { useEffect, useState } from "react";
import { ksh } from "../lib/hire";

// Adding and removing vehicles (desk → Vehicle records, Homer 8 Dec 2026). Only Homer and James see this; the
// server checks too. A new vehicle joins one of the fleet's models and takes its price, cover rate, seats and photo.
// Removing keeps its past bookings, records and jobs, and it can be put back. A vehicle that is out or booked from
// today onwards can't be removed until those bookings are moved or cancelled.

const label = "mb-1 block text-[13px] text-[#595959]";
const input = "h-10 w-full rounded-lg border border-[#c8c8c8] bg-white px-3 text-sm text-[#171717]";
const btn = "inline-flex min-h-[38px] items-center rounded-lg border border-[#c8c8c8] bg-white px-3.5 text-sm font-bold hover:bg-[#f5f5f3]";
const btnDark = "inline-flex min-h-[38px] items-center rounded-lg bg-[#171717] px-3.5 text-sm font-bold text-white hover:bg-black disabled:opacity-60";

type JoinModel = { model: string; category: "saloon" | "suv" | "4x4"; seats: number; rate: number; addon: number };
type Removed = { id: string; make: string; plate: string; category: string; removedBy: string; removedAt: string };

async function post(data: Record<string, unknown>) {
  const response = await fetch("/api/hire/staff/vehicles/fleet", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || "That could not be saved.");
  return body;
}

export default function DeskFleetManage({ onChanged, version }: { onChanged: (message: string) => void | Promise<void>; version: number }) {
  const [models, setModels] = useState<JoinModel[]>([]);
  const [removed, setRemoved] = useState<Removed[]>([]);
  const [adding, setAdding] = useState(false);
  const [model, setModel] = useState("");
  const [make, setMake] = useState("");
  const [plate, setPlate] = useState("");
  const [year, setYear] = useState("");
  const [km, setKm] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function load() {
    try {
      const response = await fetch("/api/hire/staff/vehicles/fleet", { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "");
      setModels(body.models || []);
      setRemoved(body.removed || []);
    } catch {
      /* the add form says it can't load */
    }
  }
  useEffect(() => {
    load();
  }, [version]);

  const chosen = models.find((m) => m.model === model) || null;

  async function add() {
    setError("");
    if (!chosen) return setError("Choose which model the vehicle is booked as.");
    setSaving(true);
    try {
      const result = await post({ action: "add", model, make, plate, year, km });
      setAdding(false);
      setModel("");
      setMake("");
      setPlate("");
      setYear("");
      setKm("");
      await onChanged(result.plate + " (" + result.make + ") added to the fleet. It can be booked straight away.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "That could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  async function putBack(item: Removed) {
    setError("");
    try {
      await post({ action: "restore", id: item.id });
      await onChanged(item.plate + " is back in the fleet.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "That could not be saved.");
    }
  }

  return (
    <div className="mb-3.5 grid gap-2.5">
      {!adding ? (
        <div>
          <button type="button" onClick={() => setAdding(true)} className={btnDark}>
            + Add a vehicle
          </button>
        </div>
      ) : (
        <div className="rounded-xl border border-[#c8c8c8] bg-[#fafaf8] p-3.5">
          <strong className="block text-[15px]">Add a vehicle to the fleet</strong>
          <p className="mt-0.5 text-[13px] text-[#595959]">
            It joins one of the models on the website and takes its price and damage waiver rate. A new kind of vehicle
            with its own price needs a website change: ask James.
          </p>
          <div className="mt-2.5 grid gap-2.5 [grid-template-columns:repeat(auto-fit,minmax(170px,1fr))]">
            <div>
              <label htmlFor="fleetModel" className={label}>
                Booked as
              </label>
              <select id="fleetModel" value={model} onChange={(e) => setModel(e.target.value)} className={input}>
                <option value="">Choose…</option>
                {models.map((m) => (
                  <option key={m.model} value={m.model}>
                    {m.model} ({ksh(m.rate)}/day)
                  </option>
                ))}
              </select>
            </div>
            {chosen?.category === "saloon" && (
              <div>
                <label htmlFor="fleetMake" className={label}>
                  Make and model
                </label>
                <input id="fleetMake" value={make} onChange={(e) => setMake(e.target.value)} placeholder="e.g. Toyota Axio" className={input} />
              </div>
            )}
            <div>
              <label htmlFor="fleetPlate" className={label}>
                Number plate
              </label>
              <input id="fleetPlate" value={plate} onChange={(e) => setPlate(e.target.value.toUpperCase())} placeholder="e.g. KDA 123B" className={input} />
            </div>
            <div>
              <label htmlFor="fleetYear" className={label}>
                Year (optional)
              </label>
              <input id="fleetYear" inputMode="numeric" value={year} onChange={(e) => setYear(e.target.value)} placeholder="e.g. 2016" className={input} />
            </div>
            <div>
              <label htmlFor="fleetKm" className={label}>
                Odometer, km (optional)
              </label>
              <input id="fleetKm" inputMode="numeric" value={km} onChange={(e) => setKm(e.target.value)} className={input} />
            </div>
          </div>
          {chosen && (
            <p className="mt-2 text-[13px] text-[#3f3f3f]">
              {chosen.category === "saloon" ? "Saloon" : chosen.category === "suv" ? "SUV" : "4x4"} · {chosen.seats} seats ·{" "}
              {ksh(chosen.rate)} a day · damage waiver {ksh(chosen.addon)} a day
              {chosen.category === "saloon" ? ". Customers book it as “Saloon car”." : "."}
            </p>
          )}
          {error && (
            <p role="alert" className="mt-2 text-[13px] font-bold text-[#a50e0e]">
              {error}
            </p>
          )}
          <div className="mt-2.5 flex flex-wrap gap-2">
            <button type="button" onClick={add} disabled={saving} className={btnDark}>
              {saving ? "Adding…" : "Add to the fleet"}
            </button>
            <button type="button" onClick={() => { setAdding(false); setError(""); }} className={btn}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {!adding && error && (
        <p role="alert" className="text-[13px] font-bold text-[#a50e0e]">
          {error}
        </p>
      )}
      {removed.length > 0 && (
        <details className="rounded-lg border border-[#e5e5e5] bg-white px-3 py-2">
          <summary className="cursor-pointer text-sm font-bold">Removed vehicles ({removed.length})</summary>
          <ul className="mt-2 grid list-none gap-1.5 p-0">
            {removed.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
                <span>
                  <strong>{item.plate}</strong> {item.make} · removed by {item.removedBy || "—"},{" "}
                  {new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Nairobi", day: "numeric", month: "short", year: "numeric" }).format(new Date(item.removedAt))}
                </span>
                <button type="button" onClick={() => putBack(item)} className={btn}>
                  Put back
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

// "Remove from fleet" on a vehicle card, with a confirm step.
export function RemoveVehicle({
  vehicle,
  booked,
  onRemoved,
}: {
  vehicle: { id: string; plate: string };
  booked: boolean;
  onRemoved: (message: string) => void | Promise<void>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  if (booked) {
    return <p className="text-xs text-[#595959]">To remove {vehicle.plate} from the fleet, first move or cancel its current and future bookings.</p>;
  }
  return (
    <div className="grid gap-1.5">
      {!confirming ? (
        <div>
          <button type="button" onClick={() => setConfirming(true)} className={btn + " text-[#a50e0e]"}>
            Remove from fleet
          </button>
        </div>
      ) : (
        <div className="rounded-lg border border-[#f1a9a3] bg-[#fce8e6] p-2.5 text-[13px] text-[#a50e0e]">
          Remove {vehicle.plate} from the fleet? It won&apos;t take new bookings. Its past bookings and records are kept, and it
          can be put back from Removed vehicles.
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={async () => {
                setError("");
                setSaving(true);
                try {
                  await post({ action: "remove", id: vehicle.id });
                  await onRemoved(vehicle.plate + " removed from the fleet.");
                } catch (err) {
                  setError(err instanceof Error ? err.message : "That could not be saved.");
                } finally {
                  setSaving(false);
                }
              }}
              className="inline-flex min-h-[38px] items-center rounded-lg bg-[#a50e0e] px-3.5 text-sm font-bold text-white disabled:opacity-60"
            >
              {saving ? "Removing…" : "Yes, remove " + vehicle.plate}
            </button>
            <button type="button" onClick={() => setConfirming(false)} className={btn}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="text-[13px] font-bold text-[#a50e0e]">
          {error}
        </p>
      )}
    </div>
  );
}
