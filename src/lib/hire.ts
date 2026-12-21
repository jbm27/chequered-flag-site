// Shared hire rules from Homer's booking page.
// Payment is the full hire amount. Nothing is charged on the website.

export const YARD = { lat: -1.3185853, lng: 36.7161047, name: "Chequered Flag, Karen" };

export const PRICING = { base: 1000, perKm: 50, freeKm: 5, maxKm: 150, roadFactor: 1.3 };

// Delivery pricing set by Homer (Nov 2026): measured in a straight line from the workshop in Karen
// to the customer's pin. The first 15 km are free (changed from 50 km, Homer, Nov 2026); each km beyond that is
// charged per vehicle type.
// "Deliver and collect" is charged for both trips. If the customer is collected from somewhere else (a second
// pin, for example delivered in Watamu and collected in Nanyuki), each trip is priced from its own pin.
export const DELIVERY = {
  freeKm: 15,
  perKm: { saloon: 45, suv: 55, "4x4": 70 } as Record<"saloon" | "suv" | "4x4", number>,
};

export type VehicleCategory = "saloon" | "suv" | "4x4";

export const PICKUP_LOCATIONS = ["Nairobi – Karen", "JKIA Airport", "Wilson Airport"] as const;

export const HOURS = [
  "07:00",
  "08:00",
  "09:00",
  "10:00",
  "11:00",
  "12:00",
  "13:00",
  "14:00",
  "15:00",
  "16:00",
  "17:00",
  "18:00",
] as const;

export const DELIVERY_LABELS = {
  none: "No delivery",
  deliver: "Deliver to me",
  both: "Deliver and collect from me",
} as const;

export type DeliveryMode = keyof typeof DELIVERY_LABELS;

export type Place = {
  id: string;
  name: string;
  area: string;
  lat: number;
  lng: number;
  outside?: boolean;
};

export const PLACES: Place[] = [
  { id: "village-market", name: "Village Market", area: "Gigiri", lat: -1.2297, lng: 36.8045 },
  { id: "tribe-hotel", name: "Tribe Hotel", area: "Gigiri", lat: -1.2305, lng: 36.804 },
  { id: "sarit-centre", name: "Sarit Centre", area: "Westlands", lat: -1.2611, lng: 36.8027 },
  { id: "westgate-mall", name: "Westgate Mall", area: "Westlands", lat: -1.257, lng: 36.803 },
  { id: "kenyatta-avenue", name: "Kenyatta Avenue", area: "Nairobi CBD", lat: -1.2864, lng: 36.8172 },
  { id: "yaya-centre", name: "Yaya Centre", area: "Kilimani", lat: -1.2923, lng: 36.788 },
  { id: "junction-mall", name: "The Junction Mall", area: "Ngong Road", lat: -1.2985, lng: 36.762 },
  { id: "two-rivers", name: "Two Rivers Mall", area: "Limuru Road", lat: -1.212, lng: 36.795 },
  { id: "syokimau", name: "Syokimau", area: "Machakos County", lat: -1.37, lng: 36.933, outside: true },
  { id: "thika", name: "Thika town", area: "Kiambu County", lat: -1.0333, lng: 37.0693 },
  { id: "machakos", name: "Machakos town", area: "Machakos County", lat: -1.5177, lng: 37.2634 },
  { id: "naivasha", name: "Lake Naivasha Country Club", area: "Naivasha", lat: -0.766, lng: 36.431 },
  { id: "nakuru", name: "Nakuru town", area: "Nakuru County", lat: -0.3031, lng: 36.08 },
  { id: "nanyuki", name: "Nanyuki town", area: "Laikipia County", lat: 0.0167, lng: 37.0728 },
  { id: "mombasa", name: "Mombasa", area: "Mombasa County", lat: -4.0435, lng: 39.6682 },
];

export type QuoteModel = {
  id: string;
  name: string;
  rate: number;
  addon: number;
  category?: VehicleCategory;
};

export type BookingInput = {
  modelId: string;
  pickup: string;
  returnOn: string;
  pickTime: string;
  retTime: string;
  location: string;
  delivery: string;
  placeId: string;
  pinLat?: number | string;
  pinLng?: number | string;
  // Optional second pin: where the vehicle is collected from, when it is not the delivery pin.
  collectLat?: number | string;
  collectLng?: number | string;
  collectAddress?: string;
  address: string;
  directions: string;
  note: string;
  insure: boolean;
  name: string;
  email: string;
  phone: string;
  oohNote: string;
  mpesaCode: string;
  terms: boolean;
  discountCode?: string; // a code issued by staff, typed in at checkout (website bookings only)
};

export type DeliveryAssessment = {
  mode: DeliveryMode;
  label: string;
  summary: string;
  fee: number | null;
  manual: boolean;
  tooFar: boolean;
  km: number | null;
  kmText: string;
  breakdown: string;
  message: string;
  placeLabel: string;
  lat?: number;
  lng?: number;
  collectLabel?: string;
  collectKm?: number;
  collectLat?: number;
  collectLng?: number;
};

export type OutOfHours = {
  any: boolean;
  pick: boolean;
  ret: boolean;
  title: string;
};

export type PricedBooking = {
  model: QuoteModel;
  pickup: string;
  returnOn: string;
  pickTime: string;
  retTime: string;
  location: string;
  days: number;
  ooh: OutOfHours;
  delivery: DeliveryAssessment;
  hireTotal: number;
  insuranceTotal: number;
  total: number;
  manual: boolean;
  mpesaCode: string;
  customer: { name: string; email: string; phone: string };
  oohNote: string;
  directions: string;
  note: string;
};

const HOUR_SET = new Set<string>(HOURS);
const LOCATION_SET = new Set<string>(PICKUP_LOCATIONS);

export function ksh(n: number) {
  return "KSh " + Math.round(n).toLocaleString("en-US");
}

export function todayNairobi() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi" }).format(new Date());
}

export function dayNumber(iso: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return null;
  }
  return Math.floor(date.getTime() / 86400000);
}

export function addDays(iso: string, days: number) {
  const n = dayNumber(iso);
  if (n === null) return iso;
  return new Date((n + days) * 86400000).toISOString().slice(0, 10);
}

export function formatDay(iso: string) {
  const n = dayNumber(iso);
  if (n === null) return iso;
  return new Date(n * 86400000).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function formatDayShort(iso: string) {
  const n = dayNumber(iso);
  if (n === null) return iso;
  return new Date(n * 86400000).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

// Hire days are 24-hour periods from the collection time (Homer, 7 Dec 2026; clause 3.2 of the hire agreement).
// Each 24 hours, or part of 24 hours, is one hire day, with at least 1 day. For example:
//   15th 09:00 → 15th 17:00 = 8 hours = 1 day       15th 09:00 → 16th 09:00 = 24 hours = 1 day
//   15th 09:00 → 16th 11:00 = 26 hours = 2 days     15th 16:00 → 17th 09:00 = 41 hours = 2 days
// Without times (e.g. a date-only check), the whole days between the dates are counted (15th → 17th = 2 days).
// Bookings made before keep their stored days and price unless their dates, times or model change.
function minutesOf(time?: string) {
  const match = /^(\d{1,2}):(\d{2})/.exec(time || "");
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

export function hireDays(pickup: string, returnOn: string, pickTime?: string, retTime?: string) {
  const start = dayNumber(pickup);
  const end = dayNumber(returnOn);
  if (start === null || end === null || end < start) return 0;
  const from = minutesOf(pickTime);
  const to = minutesOf(retTime);
  if (from === null || to === null) return Math.max(1, end - start);
  const minutes = (end - start) * 1440 + (to - from);
  return Math.max(1, Math.ceil(minutes / 1440));
}

export function exclusiveEnd(pickup: string, returnOn: string) {
  if (returnOn > pickup) return returnOn;
  return addDays(pickup, 1);
}

export function rangesOverlap(pickup: string, returnOn: string, otherPickup: string, otherReturn: string) {
  return pickup < exclusiveEnd(otherPickup, otherReturn) && otherPickup < exclusiveEnd(pickup, returnOn);
}

export function dateProblem(pickup: string, returnOn: string) {
  const today = todayNairobi();
  if (!pickup || !returnOn) return "Choose a pick-up date and a return date.";
  if (dayNumber(pickup) === null || dayNumber(returnOn) === null) return "Choose a valid pick-up and return date.";
  if (pickup < today) return "The pick-up date cannot be in the past.";
  if (returnOn < pickup) return "The return date must be on or after the pick-up date.";
  const span = dayNumber(returnOn)! - dayNumber(pickup)!;
  if (span > 90) return "Please call us for hires longer than 90 days.";
  if (pickup > addDays(today, 365)) return "Please choose a pick-up date within the next year.";
  return "";
}

export function hoursReason(date: string, time: string) {
  const n = dayNumber(date);
  const hm = time.slice(0, 5);
  if (n === null || !/^\d{2}:\d{2}$/.test(hm)) return "";
  const dow = new Date(n * 86400000).getUTCDay();
  if (dow === 0) return "we are closed on Sunday";
  if (dow === 6) {
    if (hm < "08:00") return "we open at 08:00 on Saturday";
    if (hm > "13:00") return "we close at 13:00 on Saturday";
    return "";
  }
  if (hm < "08:00") return "we open at 08:00";
  if (hm > "17:00") return "we close at 17:00";
  return "";
}

export function outOfHours(pickup: string, returnOn: string, pickTime: string, retTime: string): OutOfHours {
  const pickReason = hoursReason(pickup, pickTime);
  const retReason = hoursReason(returnOn, retTime);
  const pick = Boolean(pickReason);
  const ret = Boolean(retReason);
  const pickText = "Your pick-up at " + pickTime.slice(0, 5) + " is outside our opening hours: " + pickReason + ".";
  const retText = "Your return at " + retTime.slice(0, 5) + " is outside our opening hours: " + retReason + ".";
  const title = pick && ret ? pickText + " " + retText : pick ? pickText : ret ? retText : "";
  return { any: pick || ret, pick, ret, title };
}

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number) {
  const radius = 6371;
  const rad = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * radius * Math.asin(Math.sqrt(a));
}

export function inNairobi(lat: number, lng: number) {
  return haversineKm(-1.2864, 36.8172, lat, lng) <= 16;
}

export function roadKm(lat: number, lng: number) {
  return Math.max(1, Math.round(haversineKm(YARD.lat, YARD.lng, lat, lng) * PRICING.roadFactor));
}

// Straight-line ("line of sight") distance in km from the workshop, to one decimal place.
export function straightKm(lat: number, lng: number) {
  return Math.round(haversineKm(YARD.lat, YARD.lng, lat, lng) * 10) / 10;
}

// The delivery charge for one trip and for the booking.
export function deliveryCharge(km: number, category: VehicleCategory, trips: number) {
  const chargedKm = Math.max(0, Math.ceil(km - DELIVERY.freeKm));
  const rate = DELIVERY.perKm[category] ?? DELIVERY.perKm.saloon;
  const perTrip = chargedKm * rate;
  return { chargedKm, rate, perTrip, fee: perTrip * trips };
}

// Delivery and collection priced on the desk exactly as on the website (Homer, 2 Dec 2026): each trip from its own
// map pin, straight-line km from the workshop, the first DELIVERY.freeKm free, then the rate for the vehicle class.
// A trip whose address has no pin can't be measured: complete is false and the charge has to be typed.
export type Pin = { lat: number; lng: number };
export function deskDeliveryQuote(category: VehicleCategory, delivery: Pin | null | false, collection: Pin | null | false) {
  // false: that trip isn't needed (picked up or returned at the branch).
  const parts: string[] = [];
  let fee = 0;
  let complete = true;
  const leg = (label: string, pin: Pin | null | false) => {
    if (pin === false) return;
    if (!pin) {
      complete = false;
      parts.push(label + ": no map pin");
      return;
    }
    const km = straightKm(pin.lat, pin.lng);
    const c = deliveryCharge(km, category, 1);
    fee += c.fee;
    parts.push(label + " about " + km + " km: " + (c.fee ? c.chargedKm + " km over " + DELIVERY.freeKm + " km × " + ksh(c.rate) + " = " + ksh(c.fee) : "free"));
  };
  leg("Delivery", delivery);
  leg("Collection", collection);
  return { fee, complete, breakdown: parts.join(". ") };
}

// The map pins in a booking's delivery details ("Pin: -1.2, 36.7" and "Collection pin: …", as saved by the website).
export function pinsFromDetail(detail: string) {
  const read = (label: string) => {
    const m = new RegExp("(?:^|\\n)" + label + ": (-?\\d+\\.\\d+), (-?\\d+\\.\\d+)").exec(detail || "");
    return m ? { lat: Number(m[1]), lng: Number(m[2]) } : null;
  };
  return { delivery: read("Pin"), collection: read("Collection pin") };
}

export function placeById(id: string) {
  return PLACES.find((place) => place.id === id) || null;
}

export function quoteDelivery(input: {
  delivery: DeliveryMode;
  place: Place | null;
  address: string;
  location: string;
  ooh: OutOfHours;
  directions: string;
  note: string;
  category?: VehicleCategory;
  collectPlace?: Place | null; // only for "both", when collected from a different place
}): DeliveryAssessment {
  const label = DELIVERY_LABELS[input.delivery];
  if (input.delivery === "none") {
    return {
      mode: "none",
      label,
      summary: "Collect at " + input.location,
      fee: 0,
      manual: false,
      tooFar: false,
      km: null,
      kmText: "",
      breakdown: "",
      message: "Collection from Karen, JKIA, or Wilson Airport is included.",
      placeLabel: "",
    };
  }

  const address = input.address.trim();
  if (!input.place) {
    return {
      mode: input.delivery,
      label,
      summary: address ? "Delivery address: " + address : label,
      fee: null,
      manual: true,
      tooFar: false,
      km: null,
      kmText: "",
      breakdown: "",
      message: "We will price this delivery and tell you the full amount before you pay. The vehicle is not held yet.",
      placeLabel: address,
    };
  }

  const place = input.place;
  const km = straightKm(place.lat, place.lng);
  const category = input.category || "saloon";

  // Delivered to one place, collected from another: each trip priced from its own pin.
  const other = input.delivery === "both" && input.collectPlace ? input.collectPlace : null;
  if (other) {
    const collectKm = straightKm(other.lat, other.lng);
    const out = deliveryCharge(km, category, 1);
    const back = deliveryCharge(collectKm, category, 1);
    const fee = out.fee + back.fee;
    const placeLabel = place.area ? place.name + ", " + place.area : place.name;
    const collectLabel = other.area ? other.name + ", " + other.area : other.name;
    const part = (label: string, c: ReturnType<typeof deliveryCharge>) =>
      label + ": " + (c.fee ? c.chargedKm + " km over " + DELIVERY.freeKm + " km × " + ksh(c.rate) + " = " + ksh(c.fee) : "free");
    return {
      mode: input.delivery,
      label,
      summary:
        "Delivered to " +
        placeLabel +
        ", and collected from " +
        collectLabel +
        (input.directions.trim() ? ". Directions: " + input.directions.trim() : ""),
      fee,
      manual: false,
      tooFar: false,
      km,
      kmText: "Delivery about " + km + " km and collection about " + collectKm + " km in a straight line from our workshop in Karen",
      breakdown: part("Delivery", out) + ". " + part("Collection", back),
      message: fee
        ? "The delivery and collection charges are included in the full amount due now."
        : "Free: both places are within " + DELIVERY.freeKm + " km of our workshop.",
      placeLabel,
      lat: place.lat,
      lng: place.lng,
      collectLabel,
      collectKm,
      collectLat: other.lat,
      collectLng: other.lng,
    };
  }

  const kmText = "About " + km + " km in a straight line from our workshop in Karen";
  const trips = input.delivery === "both" ? 2 : 1;
  const charge = deliveryCharge(km, category, trips);
  const placeLabel = place.area ? place.name + ", " + place.area : place.name;
  const returned = input.delivery === "both" ? ", and collected from there" : ". You return it to " + input.location;
  const summary =
    "Delivered to " +
    placeLabel +
    returned +
    (input.directions.trim() ? ". Directions: " + input.directions.trim() : "");
  const breakdown = charge.fee
    ? charge.chargedKm + " km over " + DELIVERY.freeKm + " km × " + ksh(charge.rate) + (trips === 2 ? " × 2 trips" : "")
    : "Free: within " + DELIVERY.freeKm + " km";

  return {
    mode: input.delivery,
    label,
    summary,
    fee: charge.fee,
    manual: false,
    tooFar: false,
    km,
    kmText,
    breakdown,
    message: charge.fee
      ? "The delivery charge is included in the full amount due now."
      : "Free delivery: within " + DELIVERY.freeKm + " km of our workshop.",
    placeLabel,
    lat: place.lat,
    lng: place.lng,
  };
}

function cleanText(value: unknown, max: number) {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

export function normaliseMpesa(value: string) {
  return value.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
}

export type BookingAssessment = { ok: true; booking: PricedBooking } | { ok: false; error: string };

export function assessmentError(result: BookingAssessment) {
  return "error" in result ? result.error : "";
}

// opts.emailOptional is used only for bookings staff add on the desk (for example by phone),
// where the customer may not have given an email address or a mobile number (both optional there, Homer,
// Nov 2026). Website bookings always need both.
export function assessBooking(
  model: QuoteModel | null,
  raw: Partial<BookingInput>,
  opts?: { emailOptional?: boolean },
): BookingAssessment {
  if (!model) return { ok: false, error: "Choose a vehicle." };
  const pickup = cleanText(raw.pickup, 10);
  const returnOn = cleanText(raw.returnOn, 10);
  const dates = dateProblem(pickup, returnOn);
  if (dates) return { ok: false, error: dates };

  const pickTime = cleanText(raw.pickTime, 5);
  const retTime = cleanText(raw.retTime, 5);
  if (!HOUR_SET.has(pickTime) || !HOUR_SET.has(retTime)) return { ok: false, error: "Choose a pick-up time and a return time." };

  const location = cleanText(raw.location, 40);
  if (!LOCATION_SET.has(location)) return { ok: false, error: "Choose a pick-up location." };

  const delivery = cleanText(raw.delivery, 16);
  if (delivery !== "none" && delivery !== "deliver" && delivery !== "both") {
    return { ok: false, error: "Choose how you would like to collect the vehicle." };
  }

  const address = cleanText(raw.address, 180);
  // A pin dropped on the map (website) prices the delivery. Without a pin, the delivery is a quote for staff.
  const pinLat = Number(raw.pinLat);
  const pinLng = Number(raw.pinLng);
  const hasPin =
    raw.pinLat !== undefined && raw.pinLat !== "" && raw.pinLng !== undefined && raw.pinLng !== "" &&
    Number.isFinite(pinLat) && Number.isFinite(pinLng) && Math.abs(pinLat) <= 90 && Math.abs(pinLng) <= 180;
  const collectLat = Number(raw.collectLat);
  const collectLng = Number(raw.collectLng);
  const hasCollectPin =
    delivery === "both" &&
    raw.collectLat !== undefined && raw.collectLat !== "" && raw.collectLng !== undefined && raw.collectLng !== "" &&
    Number.isFinite(collectLat) && Number.isFinite(collectLng) && Math.abs(collectLat) <= 90 && Math.abs(collectLng) <= 180;
  if (hasCollectPin && !hasPin) return { ok: false, error: "Drop a pin for the delivery address as well as the collection." };
  const collectAddress = cleanText(raw.collectAddress, 180);
  const collectPlace: Place | null = hasCollectPin
    ? { id: "collect-pin", name: collectAddress || "Collection pin", area: "", lat: collectLat, lng: collectLng }
    : null;
  let place: Place | null = hasPin
    ? { id: "pin", name: address || "Pinned location", area: "", lat: pinLat, lng: pinLng }
    : null;
  if (!place && raw.placeId) {
    place = placeById(cleanText(raw.placeId, 40));
    if (!place && delivery !== "none") {
      return { ok: false, error: "Choose a delivery place from the list, or type the address for a quote." };
    }
  }

  const directions = cleanText(raw.directions, 400);
  const note = cleanText(raw.note, 500);
  const ooh = outOfHours(pickup, returnOn, pickTime, retTime);
  const oohNote = cleanText(raw.oohNote, 500);
  if (ooh.any && oohNote.length < 3) {
    return { ok: false, error: "Please add a short note about the out-of-hours pick-up or return." };
  }

  const quoted = quoteDelivery({
    delivery,
    place: delivery === "none" ? null : place,
    address,
    location,
    ooh,
    directions,
    note,
    category: model.category,
    collectPlace,
  });
  if (delivery !== "none" && address.length < 3 && !hasPin) {
    return { ok: false, error: "Enter the delivery address or drop a pin on the map." };
  }

  const name = cleanText(raw.name, 120);
  const email = cleanText(raw.email, 160);
  const phone = cleanText(raw.phone, 40);
  if (name.length < 2) return { ok: false, error: "Please enter your full name." };
  const emailSkipped = Boolean(opts?.emailOptional) && email === "";
  if (!emailSkipped && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, error: "Please enter a valid email address." };
  const digits = phone.replace(/\D/g, "");
  const phoneSkipped = Boolean(opts?.emailOptional) && phone === "";
  if (!phoneSkipped && (digits.length < 9 || digits.length > 15)) {
    return { ok: false, error: opts?.emailOptional ? "Enter a mobile number with at least 9 digits, or leave it blank." : "Please enter a mobile number with at least 9 digits." };
  }
  if (!raw.terms) return { ok: false, error: "Please confirm that you meet the driver requirements." };

  const mpesaCode = normaliseMpesa(cleanText(raw.mpesaCode, 40));
  if (mpesaCode && (mpesaCode.length < 5 || mpesaCode.length > 12)) {
    return { ok: false, error: "Enter the M-Pesa transaction code, or leave it blank until you have paid." };
  }

  const days = hireDays(pickup, returnOn, pickTime, retTime);
  const insure = Boolean(raw.insure) && model.addon > 0;
  const hireTotal = days * model.rate;
  const insuranceTotal = insure ? days * model.addon : 0;
  const deliveryFee = quoted.manual ? 0 : quoted.fee || 0;
  const total = hireTotal + insuranceTotal + deliveryFee;

  return {
    ok: true,
    booking: {
      model,
      pickup,
      returnOn,
      pickTime,
      retTime,
      location,
      days,
      ooh,
      delivery: quoted,
      hireTotal,
      insuranceTotal,
      total,
      manual: quoted.manual,
      mpesaCode,
      customer: { name, email, phone },
      oohNote,
      directions,
      note,
    },
  };
}

export function bookingMessage(input: { manual: boolean; reference: string; total: number; model: string }) {
  if (input.manual) {
    return (
      "Request " +
      input.reference +
      ". We will contact you with the full amount, including delivery, before you pay. The vehicle is not held yet."
    );
  }
  return (
    "Reference " +
    input.reference +
    ". " +
    input.model +
    " is held for you. Pay " +
    ksh(input.total) +
    " in full by M-Pesa or bank transfer and quote this reference. We confirm the booking once we have checked the payment. Nothing is taken on this page."
  );
}

export type PublicModelCard = {
  id: string;
  name: string;
  group: "saloon" | "4x4";
  category?: VehicleCategory;
  tag: string;
  seatsText: string;
  gear: string;
  fuel: string;
  mileage: string;
  similar?: string; // e.g. "Toyota Axio or similar" for the shared saloon card
  count: number;
  rate: number;
  addon: number;
  free: number;
  available: boolean;
  hireTotal: number;
  dayFree: number[];
  nextFree: string | null;
};

export type AvailabilityResponse = {
  pickup: string;
  returnOn: string;
  days: number;
  today: string;
  rangeLabel: string;
  calendar: string[];
  models: PublicModelCard[];
};

export type PublicBookingResult = {
  reference: string;
  customerName?: string;
  proformaNumber?: number | null; // the pro-forma invoice the customer can download (from 1000)
  proformaDate?: string;
  status: "pending" | "quote" | "confirmed";
  manual: boolean;
  model: string;
  pickup: string;
  returnOn: string;
  pickTime: string;
  retTime: string;
  days: number;
  location: string;
  summary: string;
  hireTotal: number;
  insuranceTotal: number;
  deliveryFee: number | null;
  total: number;
  discount?: number; // KSh taken off by a discount code
  email: string;
  phone: string;
  message: string;
  reviewToken?: string; // private link key for the customer's review page (/review?ref=…&t=…)
};

export type StaffBooking = {
  id: string;
  reference: string;
  status: "pending" | "confirmed" | "quote" | "cancelled";
  createdAt: string;
  model: string;
  vehicleId: string | null;
  plate: string | null;
  customerName: string;
  email: string;
  phone: string;
  pickup: string;
  returnOn: string;
  pickTime: string;
  retTime: string;
  days: number;
  location: string;
  deliverySummary: string;
  deliveryDetail: string;
  deliveryManual: boolean;
  hireTotal: number;
  insuranceTotal: number;
  deliveryFee: number | null;
  total: number;
  ooh: boolean;
  oohNote: string;
  mpesaCode: string;
  staffNote: string;
  deliveryMode?: string; // none, deliver, both, or collect (set on the desk: picked up at a branch, collected from an address)
  priceSetBy?: string; // who set the price by hand on the desk; "" for the standard price
  hasDocuments?: boolean;
  licenceOnFile?: boolean; // the main driver's licence was reused from one on file: check it at handover
  paymentLog?: PaymentEntry[];
  source?: "website" | "desk"; // desk bookings aren't flagged as unpaid holds
  heldAt?: string; // when the vehicle was first held (ISO); unpaid website holds are flagged 24 hours after this // payments recorded on the desk with "Match a payment"
  amountPaid: number; // KSh received so far, entered by staff (part payments). Full when confirmed.
  discount?: number; // KSh taken off the normal price by staff on the desk; total is after it
  discountNote?: string;
  discountBy?: string;
  discountAt?: string;
  overlapApproved?: boolean; // staff approved this booking overlapping another on the same vehicle
  overlapNote?: string;
  overlapBy?: string;
  daysCharged?: DaysCharged | null; // fewer or more days charged than the car was out (null: every day)
  insurer?: InsurerDetails | null; // booked by an insurance company (e.g. a backup car); the customer is the driver
  hasAuthorisation?: boolean; // the company's authorisation (letter, email or LPO) is attached
  customerPin?: string; // an ordinary booking's company KRA PIN, printed on the invoice
  extraVehicles?: ExtraVehicle[]; // replacement or extra cars used during the hire (one invoice for all)
  contract?: { version: number; signed: boolean }; // the hire contract's latest version (version 2+ = amended)
  parentId?: string; // desk calendar only: a replacement or extra car's bar, standing for its main booking
  invoiceNumber?: number | null; // the final invoice number, given when the car is collected (Customer log)
  invoiceDate?: string; // YYYY-MM-DD
  proformaNumber?: number | null; // the pro-forma invoice, numbered from 1000 when the vehicle is held
  proformaDate?: string; // YYYY-MM-DD
  invoiceVersion?: number; // 1, then one more each time an edit changes what the invoice shows
  invoiceRevisedOn?: string; // YYYY-MM-DD of the latest version
  invoiceRevisions?: { version: number; at: string; by: string; changes: string }[];
};

// A replacement or extra car used during a hire (Homer, 10 Dec 2026), e.g. a saloon while the hired Prado is
// repaired. charge: KSh for this car, already in the booking's total.
export type ExtraVehicle = {
  id: string;
  vehicleId: string;
  plate: string;
  make: string;
  model: string;
  pickup: string;
  returnOn: string;
  pickTime: string;
  retTime: string;
  days: number;
  charge: number;
  note: string;
  kind: "replacement" | "extra"; // a replacement (usually free) or an extra car (charged)
  daysCharged?: DaysCharged | null;
};

// Fewer or more days charged than the car was out (Homer, 21 Dec 2026), for example when an insurance company pays for
// fewer days, or extra days are agreed. The hire and waiver charges are already adjusted pro rata.
export type DaysCharged = { days: number; note: string; by: string; at: string; full?: number }; // full: what every day costs
// Fewer days (e.g. the insurer pays 7 of 10) or more days (e.g. an agreed extension) than the car was out.
export function daysChargedLabel(charged: number, out: number) {
  return charged < out ? charged + " of " + out + " days charged" : charged + " days charged (car out " + (out === 1 ? "1 day" : out + " days") + ")";
}

// Insurance company bookings (Homer, 8 Dec 2026). The company pays after the car is taken, usually within a month,
// so the booking records who at the company authorised it, and the invoice is addressed to the company.
export type InsurerDetails = {
  company: string;
  kraPin: string;
  address: string;
  contactName: string;
  contactPhone: string;
  contactEmail: string;
  claimRef: string; // the company's claim or reference number, printed on the invoice
  authorisedBy: string; // who at the company authorised the hire
  authorisedOn: string; // YYYY-MM-DD
  authorisedHow: string; // Email, Letter, LPO, Phone call
  authorisationRef: string; // e.g. the LPO number
  paymentDays: number; // days to pay after the invoice date (usually 30)
  // The insured's own vehicle, the one the claim is about (Homer, 10 Dec 2026). Optional.
  claimVehicleReg: string; // e.g. KDA 123B
  claimVehicleMake: string; // e.g. Toyota Fielder, white
};

export const INSURER_PAYMENT_DAYS = 30;
// Pro-forma invoices count up from here (Homer, 10 Dec 2026), separately from the final invoice numbers.
export const PROFORMA_START = 1000;
export const AUTHORISED_HOW = ["Email", "Letter", "LPO", "Phone call", "Other"] as const;

export function emptyInsurer(): InsurerDetails {
  return {
    company: "",
    kraPin: "",
    address: "",
    contactName: "",
    contactPhone: "",
    contactEmail: "",
    claimRef: "",
    authorisedBy: "",
    authorisedOn: "",
    authorisedHow: "",
    authorisationRef: "",
    paymentDays: INSURER_PAYMENT_DAYS,
    claimVehicleReg: "",
    claimVehicleMake: "",
  };
}

// Checks and tidies the insurance details from the desk. Returns an error message, or the cleaned details.
export function cleanInsurer(raw: unknown): { insurer: InsurerDetails } | { error: string } {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const t = (key: string, max: number) => String(r[key] ?? "").replace(/\s+/g, " ").trim().slice(0, max);
  const insurer: InsurerDetails = {
    company: t("company", 120),
    kraPin: t("kraPin", 20).toUpperCase().replace(/\s/g, ""),
    address: t("address", 200),
    contactName: t("contactName", 120),
    contactPhone: t("contactPhone", 40),
    contactEmail: t("contactEmail", 160),
    claimRef: t("claimRef", 60),
    authorisedBy: t("authorisedBy", 120),
    authorisedOn: t("authorisedOn", 10),
    authorisedHow: t("authorisedHow", 20),
    authorisationRef: t("authorisationRef", 60),
    paymentDays: Number(r.paymentDays) > 0 && Number(r.paymentDays) <= 180 ? Math.round(Number(r.paymentDays)) : INSURER_PAYMENT_DAYS,
    claimVehicleReg: t("claimVehicleReg", 20).toUpperCase(),
    claimVehicleMake: t("claimVehicleMake", 80),
  };
  // Required (Homer, 9 Dec 2026): company name, KRA PIN and claim or reference number. Everything else is optional.
  if (insurer.company.length < 2) return { error: "Enter the insurance company's name." };
  if (!insurer.kraPin) return { error: "Enter the company's KRA PIN." };
  if (!/^[A-Z]\d{9}[A-Z]$/.test(insurer.kraPin)) {
    return { error: "Enter the company's KRA PIN as a letter, 9 digits and a letter (e.g. P051234567C)." };
  }
  if (!insurer.claimRef) return { error: "Enter the claim or reference number." };
  if (insurer.contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(insurer.contactEmail)) {
    return { error: "Enter a valid email for the company contact, or leave it blank." };
  }
  if (insurer.authorisedOn && !/^\d{4}-\d{2}-\d{2}$/.test(insurer.authorisedOn)) return { error: "Choose the date the company authorised the hire." };
  if (insurer.authorisedHow && !(AUTHORISED_HOW as readonly string[]).includes(insurer.authorisedHow)) insurer.authorisedHow = "Other";
  return { insurer };
}

export function insurerAuthorised(insurer: InsurerDetails | null | undefined) {
  return Boolean(insurer && insurer.authorisedBy && insurer.authorisedOn);
}

// The date payment is due on an invoice: the invoice date plus the company's payment days (or the invoice date).
export function invoiceDueDate(booking: Pick<StaffBooking, "insurer" | "invoiceDate">) {
  if (!booking.invoiceDate) return "";
  return booking.insurer ? addDays(booking.invoiceDate, booking.insurer.paymentDays || INSURER_PAYMENT_DAYS) : booking.invoiceDate;
}

export type PaymentEntry = { code: string; amount: number; by: string; at: string };

// What is still owed on a booking. A delivery that has not been priced yet only counts the hire so far.
export function balanceOf(booking: Pick<StaffBooking, "total" | "amountPaid">) {
  return Math.max(0, booking.total - booking.amountPaid);
}
