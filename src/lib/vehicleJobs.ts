// Past jobs on a vehicle (Vehicle records → Past jobs on the desk, Homer 30 Nov 2026): every hire the vehicle has
// been out on, with the fuel and odometer readings when it went out and came back, and notes. Shared by the desk
// (browser) and the database code (server).

export const MILEAGE_PER_DAY_KM = 100; // included each hire day (agreement Booking Schedule)
export const EXTRA_KM_RATE = 15; // KSh per km over the allowance

// Fuel gauge readings, in eighths of a tank.
export const FUEL_LEVELS = ["Empty", "1/8", "1/4", "3/8", "1/2", "5/8", "3/4", "7/8", "Full"] as const;
export type FuelLevel = (typeof FUEL_LEVELS)[number];

export type VehicleJob = {
  bookingId: string;
  reference: string;
  status: string; // pending | confirmed (held or paid)
  customerName: string;
  pickup: string; // YYYY-MM-DD
  pickTime: string;
  returnOn: string;
  retTime: string;
  days: number;
  onHireNow: boolean;
  movedAway: boolean; // logged on this vehicle, but the booking has since been moved to another plate
  fuelOut: string;
  fuelIn: string;
  kmOut: number | null;
  kmIn: number | null;
  notes: string;
  updatedAt: string; // "" until something is entered
  updatedBy: string;
  charge: number; // hire and waiver charged for this car (after any change to the days charged)
  fullCharge: number; // what every day would cost
  daysCharged: { days: number; note: string; by: string; at: string } | null; // null: every day charged
  isExtra: boolean; // a replacement or extra car on another booking (its charge is part of that booking's total)
  insuranceJob: boolean;
};

export function fuelEighths(level: string) {
  const index = FUEL_LEVELS.indexOf(level as FuelLevel);
  return index < 0 ? null : index;
}

// "1/4 less than at collection", or "" when it came back with at least as much.
export function fuelShortfall(out: string, back: string) {
  const a = fuelEighths(out);
  const b = fuelEighths(back);
  if (a === null || b === null || b >= a) return "";
  const diff = a - b;
  const names: Record<number, string> = { 1: "1/8", 2: "1/4", 3: "3/8", 4: "1/2", 5: "5/8", 6: "3/4", 7: "7/8", 8: "a full tank" };
  return names[diff] + " less than at collection";
}

// Distance driven, the allowance for the hire, and any extra km and their charge.
export function mileageSummary(job: Pick<VehicleJob, "kmOut" | "kmIn" | "days">) {
  if (job.kmOut === null || job.kmIn === null || job.kmIn < job.kmOut) return null;
  const driven = job.kmIn - job.kmOut;
  const allowance = Math.max(1, job.days) * MILEAGE_PER_DAY_KM;
  const extra = Math.max(0, driven - allowance);
  return { driven, allowance, extra, charge: extra * EXTRA_KM_RATE };
}

// The Askari's gate log (Homer, 2 Dec 2026): hire cars going out and coming back, with what has been logged.
// Customer names are shortened (first name and initial); no prices, phone numbers or payments.
export type GateItem = {
  bookingId: string;
  reference: string;
  vehicleId: string;
  plate: string;
  vehicle: string;
  customer: string; // first name and initial
  pickup: string;
  pickTime: string;
  returnOn: string;
  retTime: string;
  branch: string;
  delivered: boolean; // our driver takes it to the customer
  collected: boolean; // our driver brings it back
  fuelOut: string;
  kmOut: number | null;
  fuelIn: string;
  kmIn: number | null;
  notes: string;
  updatedBy: string;
  odometer: number | null; // the vehicle's latest odometer reading, as a guide
};
