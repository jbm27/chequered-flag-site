"use client";

import { useEffect, useState } from "react";
import { FUEL_LEVELS, type GateItem } from "../lib/vehicleJobs";

// The gate log (Homer, 2 Dec 2026): what the Askari login sees instead of the hire desk. Made for a phone at the
// gate: hire cars going out and coming back, each with a big "Log going out" / "Log coming back" button to write
// down the mileage and fuel (and an optional note). Saved into the car's Past jobs on the desk.
// No prices, phone numbers or payments, and nothing can be changed except these readings.

const big = "min-h-[48px] rounded-xl px-4 text-[15px] font-bold";
const dark = big + " bg-[#171717] text-white disabled:opacity-50";
const light = big + " border border-[#c8c8c8] bg-white text-[#171717]";

function when(day: string, time: string, today: string) {
  const d = new Date(day + "T00:00:00Z");
  const diff = Math.round((Date.parse(day) - Date.parse(today)) / 864e5);
  const name =
    diff === 0
      ? "Today"
      : diff === 1
        ? "Tomorrow"
        : diff === -1
          ? "Yesterday"
          : new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(d);
  return name + " " + time;
}

function km(n: number | null) {
  return n === null ? "" : n.toLocaleString("en-US") + " km";
}

function LogForm({ item, stage, onSaved, onCancel }: { item: GateItem; stage: "out" | "in"; onSaved: (text: string) => void; onCancel: () => void }) {
  const [reading, setReading] = useState(stage === "out" ? (item.kmOut === null ? "" : String(item.kmOut)) : item.kmIn === null ? "" : String(item.kmIn));
  const [fuel, setFuel] = useState(stage === "out" ? item.fuelOut : item.fuelIn);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const number = Number(reading.replace(/[,\s]/g, ""));
  const guide = stage === "in" && item.kmOut !== null ? item.kmOut : item.odometer;
  const looksLow = reading.trim() !== "" && Number.isFinite(number) && guide !== null && number < guide;

  async function save() {
    setError("");
    if (!/^\d+$/.test(reading.replace(/[,\s]/g, ""))) return setError("Enter the mileage on the dashboard, numbers only.");
    if (!fuel) return setError("Tap the fuel level.");
    setSaving(true);
    try {
      const response = await fetch("/api/hire/gate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bookingId: item.bookingId, stage, km: reading, fuel, note }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "It could not be saved. Try again.");
      onSaved(item.plate + (stage === "out" ? " logged going out." : " logged coming back."));
    } catch (err) {
      setError(err instanceof Error ? err.message : "It could not be saved. Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mt-3 grid gap-3 rounded-xl bg-[#f5f5f3] p-3">
      <div>
        <label htmlFor={"km-" + item.bookingId} className="mb-1 block text-sm font-bold">
          Mileage {stage === "out" ? "going out" : "coming back"} (km on the dashboard)
        </label>
        <input
          id={"km-" + item.bookingId}
          inputMode="numeric"
          autoComplete="off"
          value={reading}
          onChange={(e) => setReading(e.target.value)}
          placeholder={guide !== null ? "Last: " + guide.toLocaleString("en-US") : "e.g. 152400"}
          className="h-14 w-full rounded-xl border border-[#c8c8c8] bg-white px-4 text-2xl font-bold tracking-wide"
        />
        {looksLow && (
          <p className="mt-1 text-sm font-bold text-[#a50e0e]">
            That is lower than {stage === "in" && item.kmOut !== null ? "when it went out" : "the last reading"} ({guide!.toLocaleString("en-US")} km).
            Please check.
          </p>
        )}
      </div>
      <div>
        <span className="mb-1 block text-sm font-bold">Fuel {stage === "out" ? "going out" : "coming back"}</span>
        <div role="group" aria-label="Fuel level" className="grid grid-cols-5 gap-1.5 sm:grid-cols-9">
          {FUEL_LEVELS.map((level) => (
            <button
              key={level}
              type="button"
              aria-pressed={fuel === level}
              onClick={() => setFuel(level)}
              className={
                "min-h-[48px] rounded-lg border text-[15px] font-bold " +
                (fuel === level ? "border-[#171717] bg-[#171717] text-white" : "border-[#c8c8c8] bg-white text-[#171717]")
              }
            >
              {level}
            </button>
          ))}
        </div>
      </div>
      <div>
        <label htmlFor={"note-" + item.bookingId} className="mb-1 block text-sm font-bold">
          Note (optional)
        </label>
        <input
          id={"note-" + item.bookingId}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Damage, dirty, warning light…"
          className="h-12 w-full rounded-xl border border-[#c8c8c8] bg-white px-4 text-base"
        />
      </div>
      {error && (
        <p role="alert" className="text-sm font-bold text-[#a50e0e]">
          {error}
        </p>
      )}
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={onCancel} className={light}>
          Cancel
        </button>
        <button type="button" onClick={save} disabled={saving} className={dark}>
          {saving ? "Saving…" : "Save"}
        </button>
      </div>
    </div>
  );
}

function Card({ item, today, onSaved }: { item: GateItem; today: string; onSaved: (text: string) => void }) {
  const [stage, setStage] = useState<"" | "out" | "in">("");
  const wentOut = item.kmOut !== null;
  const cameBack = item.kmIn !== null;
  return (
    <li className="rounded-2xl border border-[#e5e5e5] bg-white p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <strong className="block text-2xl tracking-[0.04em]">{item.plate}</strong>
          <span className="text-sm text-[#595959]">
            {item.vehicle} · {item.customer} · {item.reference}
          </span>
        </div>
        <span
          className={
            "whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-bold " +
            (cameBack ? "bg-[#ceead6] text-[#0d5a2a]" : wentOut ? "bg-[#e8f0fe] text-[#174ea6]" : "bg-[#feefc3] text-[#5f4400]")
          }
        >
          {cameBack ? "Back ✓" : wentOut ? "Out" : "Not out yet"}
        </span>
      </div>
      <dl className="mt-2.5 grid grid-cols-2 gap-2 text-sm">
        <div className="rounded-lg bg-[#fafaf8] px-2.5 py-2">
          <dt className="text-xs text-[#595959]">Going out{item.delivered ? " (our driver delivers)" : ""}</dt>
          <dd className="font-bold">{when(item.pickup, item.pickTime, today)}</dd>
          {wentOut && (
            <dd className="text-[13px] text-[#0d5a2a]">
              ✓ {km(item.kmOut)} · {item.fuelOut}
            </dd>
          )}
        </div>
        <div className="rounded-lg bg-[#fafaf8] px-2.5 py-2">
          <dt className="text-xs text-[#595959]">Coming back{item.collected ? " (our driver collects)" : ""}</dt>
          <dd className="font-bold">{when(item.returnOn, item.retTime, today)}</dd>
          {cameBack && (
            <dd className="text-[13px] text-[#0d5a2a]">
              ✓ {km(item.kmIn)} · {item.fuelIn}
            </dd>
          )}
        </div>
      </dl>
      {stage ? (
        <LogForm
          item={item}
          stage={stage}
          onCancel={() => setStage("")}
          onSaved={(text) => {
            setStage("");
            onSaved(text);
          }}
        />
      ) : (
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button type="button" onClick={() => setStage("out")} className={wentOut ? light : dark}>
            {wentOut ? "Fix going out" : "Log going out"}
          </button>
          <button type="button" onClick={() => setStage("in")} className={cameBack ? light : wentOut ? dark : light}>
            {cameBack ? "Fix coming back" : "Log coming back"}
          </button>
        </div>
      )}
    </li>
  );
}

export default function GateLog({ username, onSignOut }: { username: string; onSignOut?: () => void }) {
  const [data, setData] = useState<{ today: string; items: GateItem[] } | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [tab, setTab] = useState<"out" | "in" | "away" | "done">("out");

  async function load() {
    try {
      const response = await fetch("/api/hire/gate", { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "The list could not be loaded.");
      setData(body);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "The list could not be loaded.");
    }
  }

  useEffect(() => {
    load();
    const timer = window.setInterval(load, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const today = data?.today || "";
  const items = data?.items || [];
  const groups = {
    // Going out: today's and tomorrow's departures not logged yet (a car that left earlier is listed as away).
    out: items.filter((i) => i.kmOut === null && i.pickup >= today && i.pickup <= addDay(today, 1)),
    in: items.filter((i) => i.kmIn === null && (i.kmOut !== null || i.pickup < today) && i.returnOn <= addDay(today, 1)),
    away: items.filter((i) => i.kmIn === null && (i.kmOut !== null || i.pickup < today) && i.returnOn > addDay(today, 1)),
    done: items.filter((i) => i.kmIn !== null),
  };
  const tabs = [
    { id: "out" as const, label: "Going out" },
    { id: "in" as const, label: "Coming back" },
    { id: "away" as const, label: "Out on hire" },
    { id: "done" as const, label: "Back" },
  ];
  const shown = groups[tab];

  return (
    <div className="mx-auto max-w-[760px] px-4 pb-16 pt-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[26px] font-bold tracking-[-0.02em]">Gate log</h1>
          <p className="text-sm text-[#595959]">
            {today
              ? new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(today + "T00:00:00Z"))
              : ""}{" "}
            · {username}
          </p>
        </div>
        {onSignOut && (
          <button type="button" onClick={onSignOut} className={light}>
            Sign out
          </button>
        )}
      </div>
      <p className="mt-3 rounded-xl bg-[#e8f0fe] px-4 py-3 text-[15px] text-[#174ea6]">
        When a hire car goes out or comes back, write down the <strong>mileage</strong> and <strong>fuel</strong> before it
        leaves or as soon as it is back.
      </p>
      <div role="tablist" className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={big + " border " + (tab === t.id ? "border-[#171717] bg-[#171717] text-white" : "border-[#c8c8c8] bg-white text-[#171717]")}
          >
            {t.label} ({groups[t.id].length})
          </button>
        ))}
      </div>
      {notice && (
        <p role="status" className="mt-3 rounded-xl bg-[#ceead6] px-4 py-3 text-[15px] font-bold text-[#0d5a2a]">
          ✓ {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-3 rounded-xl bg-[#fce8e6] px-4 py-3 text-[15px] font-bold text-[#a50e0e]">
          {error}
        </p>
      )}
      {!data && !error && <p className="mt-4 text-[15px] text-[#595959]">Loading…</p>}
      {data && shown.length === 0 && (
        <p className="mt-4 rounded-xl border border-dashed border-[#c8c8c8] px-4 py-6 text-center text-[15px] text-[#595959]">
          {tab === "out" ? "No cars to log going out." : tab === "in" ? "No cars due back." : tab === "away" ? "No cars out on longer hires." : "No cars back yet."}
        </p>
      )}
      <ul className="mt-4 grid list-none gap-3 p-0">
        {shown.map((item) => (
          <Card
            key={item.bookingId}
            item={item}
            today={today}
            onSaved={async (text) => {
              setNotice(text);
              await load();
            }}
          />
        ))}
      </ul>
    </div>
  );
}

function addDay(day: string, n: number) {
  if (!day) return day;
  return new Date(Date.parse(day + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
}
