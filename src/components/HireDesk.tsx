"use client";

import { useEffect, useMemo, useState } from "react";
import { addDays, balanceOf, dayNumber, daysChargedLabel, exclusiveEnd, formatDay, insurerAuthorised, ksh, todayNairobi, type PublicBookingResult, type StaffBooking, type VehicleCategory } from "../lib/hire";
import DeskAddBooking from "./DeskAddBooking";
import DeskEditBooking from "./DeskEditBooking";
import DeskExtraVehicles from "./DeskExtraVehicles";
import DeskContract from "./DeskContract";
import DeskVehicleEdit from "./DeskVehicleEdit";
import DeskFleetManage, { RemoveVehicle } from "./DeskFleetManage";
import DeskVehicleJobs, { DaysCharged } from "./DeskVehicleJobs";
import DeskQuickActions from "./DeskQuickActions";
import DeskMatchPayment from "./DeskMatchPayment";
import DeskBell from "./DeskBell";
import DeskCalendarLink from "./DeskCalendarLink";
import DeskDiscount from "./DeskDiscount";
import DeskAllocate from "./DeskAllocate";
import { clashesFor } from "./DeskPlateChoice";
import DeskReviews, { AskForReview } from "./DeskReviews";
import DeskFeedback from "./DeskFeedback";
import DeskDiscountCodes from "./DeskDiscountCodes";
import { useCalendarScroll } from "./useCalendarScroll";
import { bookingCodes, duplicateCodes, looksLikeMpesaCode, normaliseCode } from "../lib/payments";
import DeskCustomers, { type LicenceOnFileRow } from "./DeskCustomers";
import DeskPerformance from "./DeskPerformance";
import { canCorrectReport, canManageCompanies, canManageDiscountCodes, canManageFleet, canSetInvoiceNumbers, canOverrideWorkshop, canSeePerformance, canUseCalendarLink } from "../lib/access";
import DeskDocuments from "./DeskDocuments";
import WorkshopHistory from "./WorkshopHistory";
import { InvoiceNumberEditing, VehicleInvoices } from "./DeskInvoices";
import DeskSourceStats from "./DeskSourceStats";
import GateLog from "./GateLog";
import DeskQuoteDelivery from "./DeskQuoteDelivery";

// Staff desk laid out like Homer's fleet dashboard design (V1.5).
// It only uses the data and actions the desk already had: bookings, the fleet list, staff logins,
// and the confirm / release / cancel / quote actions. Booking rules are unchanged: a booking is held
// until staff confirm the full payment; prep and cleaning days are a visual guide only.

export type DeskVehicle = {
  id: string;
  model: string; // the model customers book ("Saloon car" for every saloon)
  make?: string; // the actual car, for showing with the plate
  plate: string;
  category: "saloon" | "suv" | "4x4";
  modelId?: string;
  fuel?: string;
  seats?: number;
  rate?: number;
  addon?: number;
  year?: number | null;
  km?: number | null;
  notes?: string;
  updatedAt?: string; // when the record was last saved (ISO)
  updatedBy?: string;
  // From the workshop app: a job card that is not completed keeps the car off hire.
  workshop?: {
    inWorkshop: boolean;
    jobs: { jobNumber: string | null; status: string | null; since: string | null; dueDate: string | null }[];
    odometerKm: number | null;
    odometerAt: string | null;
    odometerSource: string;
  } | null;
};

type Chip = { label: string; bg: string; fg: string; bd: string };
type SectionKey = "overview" | "calendar" | "table" | "payments" | "customers" | "performance" | "vehicles" | "compare" | "schedule" | "reviews" | "codes";
const VIEW_KEYS = ["overview", "calendar", "table", "payments", "customers", "performance", "vehicles", "compare", "schedule", "reviews", "codes"] as const;

const WIN = 28;
// Payment colours (Homer, Nov 2026): dark green paid in full, yellow part paid, red nothing paid yet.
const PAID = { bg: "#137333", fg: "#ffffff" };
const PART = { bg: "#feefc3", fg: "#5f4400" };
const UNPAID = { bg: "#c5221f", fg: "#ffffff" };
// Insurance company bookings (Homer, 10 Dec 2026): blue until paid in full and confirmed, then green.
const INSURER = { bg: "#1a56c4", fg: "#ffffff" };
const BUFFER = "#c4c7c5";

const CHIP_PAID: Chip = { label: "Paid in full", bg: "#137333", fg: "#ffffff", bd: "#137333" };
const CHIP_AWAIT: Chip = { label: "Awaiting payment", bg: "#fce8e6", fg: "#a50e0e", bd: "#f1a9a3" };
const CHIP_CODE: Chip = { label: "Payment code to check", bg: "#e8f0fe", fg: "#174ea6", bd: "#aecbfa" };
const CHIP_LATE: Chip = { label: "Unpaid, pick-up reached", bg: "#c5221f", fg: "#ffffff", bd: "#c5221f" };
const CHIP_PART: Chip = { label: "Part paid", bg: "#feefc3", fg: "#5f4400", bd: "#f9d46b" };
const CHIP_QUOTE: Chip = { label: "Quote, not held", bg: "#e8def8", fg: "#3c1f7a", bd: "#cdb9f0" };
const CHIP_INSURER: Chip = { label: "Insurance, awaiting payment", bg: "#1a56c4", fg: "#ffffff", bd: "#1a56c4" };
const CHIP_CLOSED: Chip = { label: "Closed", bg: "#e8eaed", fg: "#3c4043", bd: "#dadce0" };

const TYPES = [
  { id: "all", label: "All vehicles" },
  { id: "saloon", label: "Saloon" },
  { id: "suv", label: "SUV" },
  { id: "4x4", label: "4x4" },
] as const;

const TABLE_FILTERS = [
  { id: "pending", label: "Awaiting payment" },
  { id: "quote", label: "Quotes" },
  { id: "confirmed", label: "Paid in full" },
  { id: "cancelled", label: "Closed" },
  { id: "all", label: "All" },
] as const;

const card = "rounded-xl border border-[#e5e5e5] bg-white";
const pill =
  "inline-flex min-h-[38px] cursor-pointer items-center rounded-full border border-[#dadce0] px-4 text-[13px] font-bold";
const btnDark =
  "inline-flex min-h-[40px] cursor-pointer items-center justify-center rounded-lg bg-[#171717] px-4 text-[13px] font-bold text-white hover:bg-[#2b2b2b] disabled:opacity-50";
const btnGreen =
  "inline-flex min-h-[40px] cursor-pointer items-center justify-center rounded-lg bg-[#188038] px-4 text-[13px] font-bold text-white hover:bg-[#137333]";
const btnLight =
  "inline-flex min-h-[40px] cursor-pointer items-center justify-center rounded-lg border border-[#dadce0] bg-white px-4 text-[13px] font-bold text-[#171717] hover:bg-[#f5f5f3] disabled:cursor-not-allowed disabled:opacity-40";
const input = "h-10 w-full rounded-lg border border-[#c8c8c8] bg-white px-3 text-sm text-[#171717]";
const search = "h-10 w-full max-w-[320px] rounded-lg border border-[#c8c8c8] bg-white px-3 text-sm text-[#171717]";

function lastHireDay(pickup: string, returnOn: string) {
  if (returnOn > pickup) {
    const end = addDays(returnOn, -1);
    return end < pickup ? pickup : end;
  }
  return pickup;
}

// Where a booking sits on the calendar, in day numbers.
// hireSpan: the days the vehicle is taken (the drop-off day is free for a new pick-up), used to decide
// which bookings overlap. barSpan: what is drawn, the whole pick-up day to the end of the drop-off day.
function hireSpan(booking: StaffBooking) {
  return { s: num(booking.pickup), e: num(lastHireDay(booking.pickup, booking.returnOn)) + 1 };
}
function barSpan(booking: StaffBooking) {
  return { s: num(booking.pickup), e: num(booking.returnOn) + 1 };
}

function num(iso: string) {
  return dayNumber(iso) ?? 0;
}

function isoOf(n: number) {
  return new Date(n * 86400000).toISOString().slice(0, 10);
}

function short(iso: string) {
  const n = dayNumber(iso);
  if (n === null) return iso;
  return new Date(n * 86400000).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

function range(a: number, b: number) {
  return a === b ? short(isoOf(a)) : short(isoOf(a)) + " to " + short(isoOf(b));
}

// Prep and cleaning time, in quarter days. A planning guide only: it never holds a vehicle.
const STEP = 0.25;
const MAX_BUFFER = 3;

function spanText(len: number) {
  if (len <= 0) return "None";
  const whole = Math.floor(len);
  const frac = Math.round((len - whole) * 4) / 4;
  const sym = frac === 0.25 ? "¼" : frac === 0.5 ? "½" : frac === 0.75 ? "¾" : "";
  if (whole === 0) return frac === 0.25 ? "Quarter day" : frac === 0.5 ? "Half day" : "Three-quarter day";
  return whole + sym + " day" + (whole === 1 && !sym ? "" : "s");
}

// A buffer runs from day s (may be fractional) for len days.
function bufferWhen(s: number, len: number) {
  return range(Math.floor(s), Math.ceil(s + len) - 1) + " (" + spanText(len).toLowerCase() + ")";
}

function plural(n: number, word: string) {
  return n + " " + word + (n === 1 ? "" : "s");
}

// The four-week strip of days used by both desk calendars.
function buildDays(first: number, todayNum: number) {
  return Array.from({ length: WIN }, (_, index) => {
    const n = first + index;
    const date = new Date(n * 86400000);
    return {
      n,
      dow: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][date.getUTCDay()],
      num: date.getUTCDate(),
      mon:
        index === 0 || date.getUTCDate() === 1
          ? ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][date.getUTCMonth()]
          : "",
      today: n === todayNum,
      weekend: date.getUTCDay() === 0,
    };
  });
}

// Unpaid website holds are flagged after 24 hours, so staff can chase the customer or release the hold by hand.
const HOLD_FLAG_HOURS = 24;

function holdInfo(booking: StaffBooking) {
  const watch = booking.status === "pending" && booking.source !== "desk" && booking.amountPaid === 0 && !booking.mpesaCode;
  const hours = (Date.now() - Date.parse(booking.heldAt || booking.createdAt)) / 3.6e6;
  return { flagged: watch && hours >= HOLD_FLAG_HOURS, hours: Math.floor(hours) };
}

function chipFor(booking: StaffBooking, today: string): Chip {
  const part = booking.amountPaid > 0 && balanceOf(booking) > 0;
  if (booking.status === "confirmed") return part ? { ...CHIP_PART, label: "Balance owed" } : CHIP_PAID;
  if (booking.status === "quote") return CHIP_QUOTE;
  if (booking.status === "cancelled") return CHIP_CLOSED;
  if (booking.insurer) return part ? { ...CHIP_INSURER, label: "Insurance, part paid" } : CHIP_INSURER;
  if (booking.pickup <= today) return part ? { ...CHIP_PART, label: "Balance owed, pick-up reached" } : CHIP_LATE;
  const hold = holdInfo(booking);
  if (hold.flagged) return { ...CHIP_LATE, label: "Unpaid for " + (hold.hours >= 48 ? Math.floor(hold.hours / 24) + " days" : "24h+") };
  if (part) return CHIP_PART;
  if (booking.mpesaCode) return CHIP_CODE;
  return CHIP_AWAIT;
}

function ChipView({ chip }: { chip: Chip }) {
  return (
    <span
      className="inline-block whitespace-nowrap rounded-[10px] border px-2 py-0.5 text-xs font-bold"
      style={{ background: chip.bg, color: chip.fg, borderColor: chip.bd }}
    >
      {chip.label}
    </span>
  );
}

function matches(query: string, parts: (string | null | undefined)[]) {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return parts.join(" ").toLowerCase().includes(needle);
}

function csvCell(value: string | number) {
  const text = String(value);
  return /[",\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}

export default function HireDesk() {
  const today = todayNairobi();
  const T = num(today);

  const [ready, setReady] = useState<boolean | null>(null);
  const [emailReset, setEmailReset] = useState(false);
  const [username, setUsername] = useState("");
  const [signedIn, setSignedIn] = useState("");
  const [password, setPassword] = useState("");
  const [authError, setAuthError] = useState("");
  const [authNotice, setAuthNotice] = useState("");
  const [forgotMode, setForgotMode] = useState(false);
  const [forgotEmail, setForgotEmail] = useState("");
  const [forgotBusy, setForgotBusy] = useState(false);
  const [bookings, setBookings] = useState<StaffBooking[]>([]);
  const [fleet, setFleet] = useState<DeskVehicle[]>([]);
  const [licences, setLicences] = useState<LicenceOnFileRow[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [fees, setFees] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);

  const [team, setTeam] = useState<{ username: string; role: string; email: string }[]>([]);
  const [memberRole, setMemberRole] = useState<"staff" | "askari">("staff");
  // "askari": the gate log only (GateLog). "staff": the whole desk.
  const [role, setRole] = useState("");
  const [showGate, setShowGate] = useState(false);
  const [activeSection, setActiveSection] = useState<SectionKey | "">("");
  // Which section is the main page (Homer, 2 Dec 2026): one at a time, chosen from the menu, or "all" for the long
  // page. Kept in the address (#vehicles), so refreshing keeps it and Back goes to the previous section.
  const [view, setView] = useState<SectionKey | "all">("calendar");
  const [menuOpen, setMenuOpen] = useState(false);
  const [memberName, setMemberName] = useState("");
  const [memberEmail, setMemberEmail] = useState("");
  const [memberPassword, setMemberPassword] = useState("");
  const [memberPasswordAgain, setMemberPasswordAgain] = useState("");
  const [resetName, setResetName] = useState("");
  const [resetPassword, setResetPassword] = useState("");
  const [resetPasswordAgain, setResetPasswordAgain] = useState("");
  const [emailName, setEmailName] = useState("");
  const [emailValue, setEmailValue] = useState("");
  const [teamError, setTeamError] = useState("");
  const [teamNotice, setTeamNotice] = useState("");
  const [addingMember, setAddingMember] = useState(false);
  const [resettingPassword, setResettingPassword] = useState(false);
  const [savingEmail, setSavingEmail] = useState(false);
  const [showTeam, setShowTeam] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [editingId, setEditingId] = useState("");

  const [open, setOpen] = useState<Record<SectionKey, boolean>>({
    overview: false,
    calendar: true,
    table: false,
    payments: false,
    customers: false,
    performance: false,
    vehicles: false,
    compare: false,
    schedule: false,
    reviews: false,
    codes: false,
  });
  const [selectedId, setSelectedId] = useState("");
  const [detailOpen, setDetailOpen] = useState(true);
  // Quick buttons: the calendar bar that was clicked (Homer, 21 Dec 2026).
  const [quick, setQuick] = useState<{ id: string; anchor: HTMLElement } | null>(null);
  const [offset, setOffset] = useState(0);
  const [availOffset, setAvailOffset] = useState(0);
  // Drag, or use the mouse wheel over the dates, to move through the calendars (useCalendarScroll).
  const calScroll = useCalendarScroll((days) => setOffset((v) => v + days), WIN);
  const availScroll = useCalendarScroll((days) => setAvailOffset((v) => v + days), WIN);
  const [before, setBefore] = useState(1);
  const [after, setAfter] = useState(1);
  const [type, setType] = useState<(typeof TYPES)[number]["id"]>("all");
  const [hideIdle, setHideIdle] = useState(true);
  // Zoomed out (Homer, 15 Dec 2026): smaller rows so more vehicles fit on the screen. Always opens at the standard size.
  const [zoomedOut, setZoomedOut] = useState(false);
  const Z = zoomedOut
    ? { bar: 15, gapMulti: 5, gapOne: 2, top: 2, buffer: 3, handover: 3, col: 180, font: 10 }
    : { bar: 30, gapMulti: 12, gapOne: 4, top: 6, buffer: 8, handover: 6, col: 200, font: 13 };
  const [calQuery, setCalQuery] = useState("");
  const [tableFilter, setTableFilter] = useState<(typeof TABLE_FILTERS)[number]["id"]>("pending");
  // Where the booking was made (Homer, 8 Dec 2026): on the website, or added on the back end (the desk).
  const [tableSource, setTableSource] = useState<"all" | "website" | "desk">("all");
  const [tableQuery, setTableQuery] = useState("");
  const [payQuery, setPayQuery] = useState("");
  const [scheduleQuery, setScheduleQuery] = useState("");
  const [hover, setHover] = useState<{ id: string; left: number; top: number; bottom: number } | null>(null);
  const [vehQuery, setVehQuery] = useState("");
  const [fleetVersion, setFleetVersion] = useState(0);
  const [vehType, setVehType] = useState<(typeof TYPES)[number]["id"]>("all");
  const [vehOpen, setVehOpen] = useState<Record<string, boolean>>({});
  const [vehEditing, setVehEditing] = useState("");
  const [reviewsWaiting, setReviewsWaiting] = useState(0);
  const [vehFlagOnly, setVehFlagOnly] = useState(false);

  async function loadSession() {
    const response = await fetch("/api/hire/session");
    const body = await response.json();
    if (!response.ok) {
      setAuthError(body.error || "The hire desk could not be reached.");
      setReady(false);
      setLoading(false);
      return;
    }
    setReady(Boolean(body.ready));
    setEmailReset(Boolean(body.emailReset));
    setRole(body.authenticated ? body.role || "staff" : "");
    setSignedIn(body.authenticated ? body.username : "");
    setLoading(false);
  }

  async function loadBookings(): Promise<StaffBooking[]> {
    const response = await fetch("/api/hire/staff/bookings");
    const body = await response.json();
    if (response.status === 401) {
      setSignedIn("");
      return [];
    }
    if (!response.ok) {
      setMessage(body.error || "Bookings could not be loaded.");
      return [];
    }
    setBookings(body.bookings || []);
    setFleet(body.fleet || []);
    setLicences(body.licences || []);
    return body.bookings || [];
  }

  async function bookingAdded(result: PublicBookingResult) {
    setShowAdd(false);
    setMessage("");
    setNotice(
      result.reference +
        " added: " +
        result.model +
        ", " +
        short(result.pickup) +
        " to " +
        short(result.returnOn) +
        (result.status === "confirmed"
          ? ". Saved as paid in full."
          : result.status === "quote"
            ? ". Saved as a quote: set the delivery charge and hold the vehicle."
            : ". The vehicle is held until you confirm the payment."),
    );
    const list = await loadBookings();
    const added = list.find((booking) => booking.reference === result.reference);
    if (added) pick(added.id);
  }

  async function loadTeam() {
    const response = await fetch("/api/hire/staff/team");
    const body = await response.json();
    if (response.status === 401) {
      setSignedIn("");
      return;
    }
    if (!response.ok) {
      setTeamError(body.error || "The team list could not be loaded.");
      return;
    }
    setTeam(body.team || []);
  }

  useEffect(() => {
    loadSession();
  }, []);

  useEffect(() => {
    if (signedIn && role !== "askari") {
      loadBookings();
      loadTeam();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn, role]);

  // Left-hand menu: highlight the section being looked at.
  useEffect(() => {
    if (!signedIn || role === "askari") return;
    let frame = 0;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        let current = "";
        document.querySelectorAll<HTMLElement>("[data-desk-section]").forEach((el) => {
          if (el.getBoundingClientRect().top < 160) current = el.dataset.deskSection || "";
        });
        setActiveSection(current as SectionKey | "");
      });
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
    };
  }, [signedIn, role]);

  useEffect(() => {
    const fromHash = () => {
      const key = window.location.hash.replace("#", "");
      if (key === "all" || (VIEW_KEYS as readonly string[]).includes(key)) {
        setView(key as SectionKey | "all");
        if (key !== "all") setOpen((value) => ({ ...value, [key]: true }));
      }
    };
    fromHash();
    window.addEventListener("hashchange", fromHash);
    return () => window.removeEventListener("hashchange", fromHash);
  }, []);

  async function signIn(event: React.FormEvent) {
    event.preventDefault();
    setAuthError("");
    setAuthNotice("");
    const response = await fetch("/api/hire/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    const body = await response.json();
    if (!response.ok) {
      setAuthError(body.error || "Sign-in failed.");
      return;
    }
    setPassword("");
    setRole(body.role || "staff");
    setSignedIn(body.username);
  }

  async function requestReset(event: React.FormEvent) {
    event.preventDefault();
    setAuthError("");
    setAuthNotice("");
    setForgotBusy(true);
    const response = await fetch("/api/hire/session/forgot", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: forgotEmail }),
    });
    const body = await response.json();
    setForgotBusy(false);
    if (!response.ok) {
      setAuthError(body.error || "The reset email could not be sent.");
      return;
    }
    setAuthNotice(body.message || "If that email belongs to a hire desk account, a reset link has been sent.");
    if (body.devLink) {
      setAuthNotice((body.message || "Reset link ready for local testing:") + " " + body.devLink);
    }
  }

  async function signOut() {
    await fetch("/api/hire/session", { method: "DELETE" });
    setSignedIn("");
    setRole("");
    setShowGate(false);
    setBookings([]);
    setFleet([]);
    setSelectedId("");
    setShowTeam(false);
    setTeam([]);
    setTeamNotice("");
    setTeamError("");
    setResetName("");
    setResetPassword("");
    setResetPasswordAgain("");
    setEmailName("");
    setEmailValue("");
    setMemberEmail("");
  }

  async function addMember(event: React.FormEvent) {
    event.preventDefault();
    setTeamError("");
    setTeamNotice("");
    if (memberPassword !== memberPasswordAgain) {
      setTeamError("Type the same password in both boxes.");
      return;
    }
    setAddingMember(true);
    const response = await fetch("/api/hire/staff/team", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: memberName, password: memberPassword, role: memberRole, email: memberEmail }),
    });
    const body = await response.json();
    setAddingMember(false);
    if (response.status === 401) {
      setSignedIn("");
      return;
    }
    if (!response.ok) {
      setTeamError(body.error || "That team member could not be added.");
      return;
    }
    setTeam(body.team || []);
    setMemberName("");
    setMemberEmail("");
    setMemberPassword("");
    setMemberPasswordAgain("");
    setTeamNotice(body.username + " can now sign in on this page.");
  }

  async function saveMemberEmail(event: React.FormEvent) {
    event.preventDefault();
    setTeamError("");
    setTeamNotice("");
    setSavingEmail(true);
    const response = await fetch("/api/hire/staff/team", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: emailName || signedIn, email: emailValue }),
    });
    const body = await response.json();
    setSavingEmail(false);
    if (response.status === 401) {
      setSignedIn("");
      return;
    }
    if (!response.ok) {
      setTeamError(body.error || "That email could not be saved.");
      return;
    }
    setTeam(body.team || []);
    setEmailValue("");
    setTeamNotice("Recovery email saved for " + body.username + ".");
  }

  async function setMemberPasswordForm(event: React.FormEvent) {
    event.preventDefault();
    setTeamError("");
    setTeamNotice("");
    if (resetPassword !== resetPasswordAgain) {
      setTeamError("Type the same new password in both boxes.");
      return;
    }
    setResettingPassword(true);
    const response = await fetch("/api/hire/staff/team", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: resetName || signedIn, password: resetPassword }),
    });
    const body = await response.json();
    setResettingPassword(false);
    if (response.status === 401) {
      setSignedIn("");
      return;
    }
    if (!response.ok) {
      setTeamError(body.error || "That password could not be updated.");
      return;
    }
    setTeam(body.team || []);
    setResetPassword("");
    setResetPasswordAgain("");
    setTeamNotice("Password updated for " + body.username + ". They can sign in with the new password.");
  }

  function needsDeliveryPrice(booking: StaffBooking) {
    return booking.deliveryManual || booking.deliveryFee === null;
  }

  // "Undo payment confirmed": for a booking confirmed by mistake. It goes back to held, keeping the vehicle.
  async function undoConfirm(booking: StaffBooking) {
    const logged = (booking.paymentLog || []).reduce((sum, entry) => sum + (Number(entry.amount) || 0), 0);
    const last = (booking.paymentLog || [])[(booking.paymentLog || []).length - 1];
    const takesOff = logged >= booking.total && last;
    if (
      !window.confirm(
        "Undo the payment confirmation on " + booking.reference + "? It goes back to held (awaiting payment) and keeps the vehicle." +
          (takesOff ? " The last recorded payment, " + ksh(Number(last.amount) || 0) + (last.code ? " " + last.code : "") + ", is taken off too." : ""),
      )
    )
      return;
    setMessage("");
    setNotice("");
    const response = await fetch("/api/hire/staff/bookings/unconfirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: booking.id }),
    });
    const body = await response.json();
    if (!response.ok) {
      setMessage(body.error || "The confirmation could not be undone.");
      return;
    }
    setNotice(booking.reference + " is back to held, awaiting payment. Paid so far: " + ksh(body.paid) + ".");
    await loadBookings();
  }

  async function act(booking: StaffBooking, action: string, prompt: string) {
    let deliveryFee = fees[booking.id] || "";
    if ((action === "hold" || action === "settle") && needsDeliveryPrice(booking)) {
      deliveryFee = deliveryFee.trim().replace(/,/g, "");
      if (!/^\d+$/.test(deliveryFee) || Number(deliveryFee) > 500000) {
        setNotice("");
        setMessage("Enter the delivery charge first (in the yellow box), as a whole number of shillings. Use 0 if there is no delivery charge.");
        setDetailOpen(true);
        window.setTimeout(() => {
          document.getElementById("quote-delivery-" + booking.id)?.scrollIntoView({ behavior: "smooth", block: "center" });
          document.getElementById("quote-fee-" + booking.id)?.focus({ preventScroll: true });
        }, 80);
        return;
      }
    }
    if (!window.confirm(prompt)) return;
    setMessage("");
    setNotice("");
    const response = await fetch("/api/hire/staff/bookings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: booking.id, action, note: notes[booking.id] || "", deliveryFee }),
    });
    const body = await response.json();
    if (!response.ok) {
      setMessage(body.error || "The booking could not be updated.");
      return;
    }
    if (action === "hold") setNotice(booking.reference + " is held. It is waiting for the full payment.");
    else if (action === "settle" || action === "confirm") setNotice(booking.reference + " is confirmed. The vehicle is held.");
    else if (action === "dismiss") setNotice(booking.reference + " was rejected.");
    else setNotice(booking.reference + " was closed and the vehicle is free.");
    await loadBookings();
  }

  function showHover(id: string, element: HTMLElement) {
    const rect = element.getBoundingClientRect();
    setHover({ id, left: rect.left, top: rect.top, bottom: rect.bottom });
  }

  useEffect(() => {
    if (!hover) return;
    const hide = () => setHover(null);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, [hover]);

  function pick(id: string) {
    // A replacement or extra car's bar opens its main booking.
    const main = bookings.find((b) => b.extraVehicles?.some((x) => x.id === id));
    setSelectedId(main ? main.id : id);
    setEditingId("");
    setDetailOpen(true);
    window.setTimeout(() => {
      document.getElementById("booking-detail")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 60);
  }

  // ---------- derived data ----------
  const fleetById = useMemo(() => {
    const map: Record<string, DeskVehicle> = {};
    for (const vehicle of fleet) map[vehicle.id] = vehicle;
    return map;
  }, [fleet]);

  const holds = useMemo(
    () => bookings.filter((booking) => (booking.status === "pending" || booking.status === "confirmed") && booking.vehicleId),
    [bookings],
  );
  // The calendar, vehicle cards and availability also show each booking's replacement and extra cars (Homer,
  // 10 Dec 2026), as bars of their own that open the main booking. Counts and lists use holds.
  const carHolds = useMemo(
    () => [
      ...holds,
      ...holds.flatMap((b) =>
        (b.extraVehicles || []).map(
          (x): StaffBooking => ({
            ...b,
            id: x.id,
            vehicleId: x.vehicleId,
            plate: x.plate,
            model: x.model,
            pickup: x.pickup,
            returnOn: x.returnOn,
            pickTime: x.pickTime,
            retTime: x.retTime,
            days: x.days,
            customerName: b.customerName + " (" + (x.kind === "replacement" ? "replacement" : "extra car") + ")",
            extraVehicles: [],
            parentId: b.id,
          }),
        ),
      ),
    ],
    [holds],
  );
  // A vehicle is flagged once a hire's return time has passed and its record has not been saved since.
  const nowMs = Date.now();
  const backFromHire = new Map<string, { booking: StaffBooking; at: number }>();
  for (const vehicle of fleet) {
    let last: { booking: StaffBooking; at: number } | null = null;
    for (const booking of carHolds) {
      if (booking.vehicleId !== vehicle.id) continue;
      const at = Date.parse(booking.returnOn + "T" + booking.retTime + ":00+03:00");
      if (Number.isFinite(at) && at <= nowMs && (!last || at > last.at)) last = { booking, at };
    }
    const saved = vehicle.updatedAt ? Date.parse(vehicle.updatedAt) : 0;
    if (last && saved < last.at) backFromHire.set(vehicle.id, last);
  }
  const current = holds.filter((booking) => lastHireDay(booking.pickup, booking.returnOn) >= today);
  const outToday = holds.filter((booking) => booking.pickup <= today && lastHireDay(booking.pickup, booking.returnOn) >= today);
  const coming = holds.filter((booking) => booking.pickup >= today && booking.pickup <= addDays(today, 6));
  const awaiting = current.filter((booking) => booking.status === "pending");
  const chase = awaiting.filter((booking) => booking.pickup <= today);
  // Money still to come in counts the balance, so part payments are taken off.
  const awaitingTotal = awaiting.reduce((sum, booking) => sum + balanceOf(booking), 0);
  const chaseTotal = chase.reduce((sum, booking) => sum + balanceOf(booking), 0);
  const paidCurrent = current.filter((booking) => booking.status === "confirmed");
  const fullPaidTotal = paidCurrent.reduce((sum, booking) => sum + booking.total, 0);
  const paidTotal = current.reduce((sum, booking) => sum + Math.min(booking.amountPaid, booking.total), 0);
  const dupCodes = duplicateCodes(bookings);
  const codesToCheck = bookings.filter((booking) => booking.status === "pending" && booking.mpesaCode);
  const quotes = bookings.filter((booking) => booking.status === "quote");
  const selected = bookings.find((booking) => booking.id === selectedId) || null;

  const pickups = holds.filter((b) => b.pickup === today).sort((a, b) => a.pickTime.localeCompare(b.pickTime));
  const returns = holds.filter((b) => b.returnOn === today).sort((a, b) => a.retTime.localeCompare(b.retTime));
  const onHire = holds
    .filter((b) => b.pickup < today && b.returnOn > today)
    .sort((a, b) => a.returnOn.localeCompare(b.returnOn));

  const staleHolds = bookings.filter((booking) => holdInfo(booking).flagged);
  const chaseText = chase.length
    ? plural(chase.length, "booking") + " reached pick-up still unpaid (" + ksh(chaseTotal) + ")"
    : "";
  const flags: Record<SectionKey, string> = {
    overview: chaseText,
    calendar: "",
    table: [chaseText, staleHolds.length ? plural(staleHolds.length, "unpaid hold") + " over 24 hours" : ""].filter(Boolean).join(" · "),
    payments: dupCodes.size
      ? plural(dupCodes.size, "M-Pesa code") + " used on more than one booking"
      : codesToCheck.length
        ? plural(codesToCheck.length, "payment code") + " to check"
        : "",
    customers: "",
    performance: "",
    vehicles: backFromHire.size ? plural(backFromHire.size, "vehicle") + " back from hire to check" : "",
    compare: chase.length ? plural(chase.length, "booking") + " unpaid at pick-up" : "",
    schedule: "",
    reviews: reviewsWaiting ? plural(reviewsWaiting, "review") + " waiting for approval" : "",
    codes: "",
  };

  // Calendar
  const first = T - 2 + offset;
  const lastCol = first + WIN - 1;
  const calDays = buildDays(first, T);
  function bufferBox(s: number, len: number) {
    const a = Math.max(s, first);
    const b = Math.min(s + len, first + WIN);
    if (b <= a) return null;
    return { left: ((a - first) / WIN) * 100 + "%", width: ((b - a) / WIN) * 100 + "%" };
  }
  const calRows = fleet
    .filter((vehicle) => type === "all" || vehicle.category === type)
    .map((vehicle) => {
      const mine = carHolds.filter((booking) => booking.vehicleId === vehicle.id);
      const busy = mine.some((booking) => {
        const start = num(booking.pickup);
        const end = num(lastHireDay(booking.pickup, booking.returnOn));
        return start - before <= lastCol && end + after >= first;
      });
      const hit = matches(calQuery, [vehicle.model, vehicle.make, vehicle.plate, ...mine.map((b) => b.customerName + " " + b.reference)]);
      // Approved overlaps go on a second line in the vehicle's row so both bookings stay visible.
      const lane: Record<string, number> = {};
      const laneEnds: number[] = [];
      const byStart = (a: StaffBooking, b: StaffBooking) => hireSpan(a).s - hireSpan(b).s;
      for (const booking of [...mine].sort(byStart)) {
        const { s: start, e: end } = hireSpan(booking);
        // A hire that starts when (or after) the previous one is dropped off shares its line.
        let i = laneEnds.findIndex((laneEnd) => laneEnd <= start);
        if (i === -1) {
          i = laneEnds.length;
          laneEnds.push(end);
        } else laneEnds[i] = end;
        lane[booking.id] = i;
      }
      // Bookings that overlap each other form a group. Inside a group the prep and cleaning bars that would fall
      // during the hires are hidden: only the prep before the group's first pick-up and the cleaning after its last
      // return are shown, plus a cleaning bar between the two hires across only the days they overlap.
      const sorted = [...mine].sort(byStart);
      const groupOf: Record<string, number> = {};
      const groups: { start: number; end: number; ids: string[] }[] = [];
      for (const booking of sorted) {
        const { s: start, e: end } = hireSpan(booking);
        const last = groups[groups.length - 1];
        if (last && start < last.end) {
          last.end = Math.max(last.end, end);
          last.ids.push(booking.id);
        } else groups.push({ start, end, ids: [booking.id] });
        groupOf[booking.id] = groups.length - 1;
      }
      const showPrep: Record<string, boolean> = {};
      const showClean: Record<string, boolean> = {};
      const handovers: { lane: number; at: number; end: number; title: string }[] = [];
      for (const group of groups) {
        const members = sorted.filter((b) => group.ids.includes(b.id));
        const firstIn = members.find((b) => hireSpan(b).s === group.start);
        const lastIn = [...members].reverse().find((b) => hireSpan(b).e === group.end);
        if (firstIn) showPrep[firstIn.id] = true;
        if (lastIn) showClean[lastIn.id] = true;
        if (members.length > 1) {
          for (const b of members) {
            if ((lane[b.id] || 0) > 0) {
              // Only where this hire and the one on the line above overlap.
              const { s: bStart, e: bEnd } = barSpan(b);
              for (const above of members) {
                if (lane[above.id] !== lane[b.id] - 1) continue;
                const at = Math.max(bStart, barSpan(above).s);
                const end = Math.min(bEnd, barSpan(above).e);
                if (end <= at) continue;
                handovers.push({
                  lane: lane[b.id],
                  at,
                  end,
                  title: "Cleaning where " + above.customerName + " and " + b.customerName + " overlap",
                });
              }
            }
          }
        }
      }
      // Bars fill whole days. When a hire on the same line is picked up on the day the previous one is dropped
      // off, the two bars share that day, half each, so neither hides the other.
      const bar: Record<string, { s: number; e: number }> = {};
      for (const booking of mine) bar[booking.id] = barSpan(booking);
      for (let l = 0; l < laneEnds.length; l += 1) {
        const onLine = sorted.filter((b) => (lane[b.id] || 0) === l);
        for (let k = 1; k < onLine.length; k += 1) {
          const prev = bar[onLine[k - 1].id];
          const next = bar[onLine[k].id];
          if (prev.e > next.s) {
            const mid = next.s + 0.5;
            prev.e = Math.min(prev.e, mid);
            next.s = Math.max(next.s, mid);
          }
        }
      }
      return { vehicle, mine, busy, hit, lane, lanes: Math.max(1, laneEnds.length), showPrep, showClean, handovers, groupOf, bar };
    })
    .filter((row) => row.hit && !(hideIdle && !row.busy && !calQuery.trim()));
  const idleCount = fleet.filter((vehicle) => type === "all" || vehicle.category === type).length - calRows.length;

  // Availability by model: how many of each model are free each day in the same window.
  // Held (pending) and paid hires count as booked; quotes and prep or cleaning days do not,
  // which matches what the public booking page checks.
  // It has its own Earlier / Later, independent of the job calendar above.
  const availFirst = T - 2 + availOffset;
  const availDays = buildDays(availFirst, T);
  const modelAvail = Array.from(
    new Set(fleet.filter((vehicle) => type === "all" || vehicle.category === type).map((vehicle) => vehicle.model)),
  ).map((model) => {
    const ids = fleet.filter((vehicle) => vehicle.model === model).map((vehicle) => vehicle.id);
    const counts = availDays.map((day) => {
      const iso = isoOf(day.n);
      const busy = ids.filter((id) =>
        carHolds.some((booking) => booking.vehicleId === id && booking.pickup <= iso && iso < exclusiveEnd(booking.pickup, booking.returnOn)),
      ).length;
      return ids.length - busy;
    });
    return { model, total: ids.length, counts };
  });

  // Table
  const tableCounts = {
    pending: bookings.filter((b) => b.status === "pending").length,
    quote: quotes.length,
    confirmed: bookings.filter((b) => b.status === "confirmed").length,
    cancelled: bookings.filter((b) => b.status === "cancelled").length,
    all: bookings.length,
  };
  const tableRows = bookings
    .filter((b) => tableFilter === "all" || b.status === tableFilter)
    .filter((b) => tableSource === "all" || (b.source === "desk" ? "desk" : "website") === tableSource)
    .filter((b) => matches(tableQuery, [b.customerName, b.reference, b.model, b.plate, b.phone, chipFor(b, today).label]))
    .sort((a, b) => a.pickup.localeCompare(b.pickup));

  // Payment codes
  const payRows = bookings
    .filter((b) => b.mpesaCode && (b.status === "pending" || b.status === "confirmed"))
    .filter((b) => matches(payQuery, [b.customerName, b.phone, b.mpesaCode, b.reference]))
    .sort((a, b) => (a.status === b.status ? b.createdAt.localeCompare(a.createdAt) : a.status === "pending" ? -1 : 1));

  // Schedule
  const schedule = carHolds
    .flatMap((booking) => {
      const vehicle = booking.vehicleId ? fleetById[booking.vehicleId] : null;
      const name = vehicle ? vehicle.plate + " " + (vehicle.make || vehicle.model) : booking.model;
      const start = num(booking.pickup);
      const end = num(lastHireDay(booking.pickup, booking.returnOn));
      const items: { name: string; kind: string; s: number; len: number; detail: string }[] = [];
      if (before > 0) items.push({ name, kind: "Prep before hire", s: start - before, len: before, detail: "for " + booking.customerName });
      if (after > 0) items.push({ name, kind: "Clean and service after hire", s: end + 1, len: after, detail: "after " + booking.customerName });
      return items;
    })
    .filter((item) => item.s + item.len > T && item.s < T + 14)
    .filter((item) => matches(scheduleQuery, [item.name, item.kind, item.detail]))
    .sort((a, b) => a.s - b.s);

  // Vehicle records (read-only)
  const thisYear = Number(today.slice(0, 4));
  const vehCards = fleet
    .filter((vehicle) => vehType === "all" || vehicle.category === vehType)
    .filter((vehicle) => !vehFlagOnly || backFromHire.has(vehicle.id))
    .filter((vehicle) => matches(vehQuery, [vehicle.model, vehicle.make, vehicle.plate, vehicle.year ? String(vehicle.year) : ""]))
    .map((vehicle) => {
      const mine = carHolds
        .filter((booking) => booking.vehicleId === vehicle.id)
        .sort((a, b) => a.pickup.localeCompare(b.pickup));
      const now = mine.find((booking) => booking.pickup <= today && lastHireDay(booking.pickup, booking.returnOn) >= today) || null;
      const next = mine.find((booking) => booking.pickup > today) || null;
      return { vehicle, now, next };
    });
  const allVehOpen = vehCards.length > 0 && vehCards.every((card) => vehOpen[card.vehicle.id]);

  function downloadCsv() {
    const header = ["Reference", "Status", "Customer", "Phone", "Email", "Vehicle", "Plate", "Pick-up", "Return", "Total (KSh)", "Paid so far (KSh)", "Balance (KSh)", "M-Pesa code", "Staff note"];
    const lines = [header.join(",")].concat(
      bookings.map((b) =>
        [b.reference, chipFor(b, today).label, b.customerName, b.phone, b.email, b.model, b.plate || "", b.pickup, b.returnOn, b.total, b.amountPaid, balanceOf(b), b.mpesaCode, b.staffNote]
          .map(csvCell)
          .join(","),
      ),
    );
    const blob = new Blob([lines.join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "hire-bookings-" + today + ".csv";
    link.click();
    URL.revokeObjectURL(url);
  }

  // Left-hand menu (Homer, 2 Dec 2026): jump to any section; it opens the section if it's closed.
  const menu: { key: SectionKey; label: string }[] = [
    { key: "overview", label: "Overview" },
    { key: "calendar", label: "Booking calendar" },
    { key: "table", label: "Bookings" },
    { key: "payments", label: "Payments" },
    { key: "customers", label: "Customer log" },
    ...(canSeePerformance(signedIn) ? [{ key: "performance" as SectionKey, label: "Performance" }] : []),
    { key: "vehicles", label: "Vehicle records" },
    { key: "compare", label: "Paid vs awaiting" },
    { key: "schedule", label: "Cleaning and workshop" },
    ...(canManageDiscountCodes(signedIn) ? [{ key: "codes" as SectionKey, label: "Discount codes" }] : []),
    { key: "reviews", label: "Customer reviews" },
  ];
  function goTo(key: SectionKey | "all") {
    if (key !== "all") setOpen((value) => ({ ...value, [key]: true }));
    setView(key);
    setMenuOpen(false);
    if (window.location.hash !== "#" + key) window.history.pushState(null, "", "#" + key);
    window.scrollTo({ top: 0 });
  }
  // Show a section only when it's the main page (or every section on the long page).
  const vis = (key: SectionKey) => (view === "all" || view === key ? "" : " hidden");
  const viewing = view === "all" ? activeSection : view;
  const menuButton = (item: { key: SectionKey; label: string }) => (
    <button
      key={item.key}
      type="button"
      onClick={() => goTo(item.key)}
      aria-current={viewing === item.key ? "page" : undefined}
      className={
        "flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm " +
        (viewing === item.key ? "bg-[#171717] font-bold text-white" : "text-[#171717] hover:bg-[#ebebe8]")
      }
    >
      <span>{item.label}</span>
      {flags[item.key] && <span aria-label="Needs attention" className="h-2 w-2 flex-none rounded-full bg-[#d93025]" />}
    </button>
  );
  const menuExtras = (
    <>
      <button
        type="button"
        onClick={() => goTo("all")}
        aria-current={view === "all" ? "page" : undefined}
        className={
          "w-full rounded-lg px-3 py-2 text-left text-sm " +
          (view === "all" ? "bg-[#ebebe8] font-bold text-[#171717]" : "text-[#595959] hover:bg-[#ebebe8]")
        }
      >
        Show all sections
      </button>
      <button
        type="button"
        onClick={() => {
          setShowAdd(true);
          setMenuOpen(false);
          window.scrollTo({ top: 0, behavior: "smooth" });
        }}
        className="mt-2 w-full rounded-lg bg-[#171717] px-3 py-2 text-left text-sm font-bold text-white"
      >
        + Add booking
      </button>
      <button
        type="button"
        onClick={() => {
          setShowGate((v) => !v);
          setMenuOpen(false);
          window.scrollTo({ top: 0, behavior: "smooth" });
        }}
        className="mt-1 w-full rounded-lg px-3 py-2 text-left text-sm text-[#171717] hover:bg-[#ebebe8]"
      >
        {showGate ? "Close gate log" : "Gate log (Askari view)"}
      </button>
      <button
        type="button"
        onClick={() => {
          setShowTeam(true);
          setMenuOpen(false);
          window.scrollTo({ top: 0, behavior: "smooth" });
        }}
        className="w-full rounded-lg px-3 py-2 text-left text-sm text-[#171717] hover:bg-[#ebebe8]"
      >
        Team
      </button>
    </>
  );

  // ---------- rendering ----------
  if (loading) {
    return <p className="mx-auto max-w-3xl px-5 py-16 text-sm text-[#595959]">Checking sign-in…</p>;
  }

  if (signedIn && role === "askari") {
    return (
      <div className="min-h-[70vh] bg-[#f7f7f5] text-[15px] text-[#171717]">
        <GateLog username={signedIn} onSignOut={signOut} />
      </div>
    );
  }

  if (!signedIn) {
    return (
      <div className="min-h-[70vh] bg-[#f7f7f5] text-[15px] text-[#171717]">
        <DeskHeader today={today} />
        <main className="mx-auto max-w-md px-5 py-14">
          <div className={card + " p-6"}>
            <h1 className="text-[26px] font-bold tracking-[-0.02em]">Hire desk</h1>
            <p className="mt-2 text-sm leading-relaxed text-[#3f3f3f]">
              Staff sign-in for vehicle bookings. A request holds the vehicle until you confirm that the full payment has
              arrived, or you release it.
            </p>
            {ready === false && (
              <p className="mt-4 text-sm font-bold text-[#a50e0e]" role="alert">
                {authError || "Add HIRE_STAFF_USERNAME and HIRE_STAFF_PASSWORD in Vercel, then redeploy, before signing in."}
              </p>
            )}
            {!forgotMode ? (
              <form onSubmit={signIn} className="mt-5 space-y-4">
                <label className="block text-sm">
                  <span className="mb-1.5 block text-[13px] text-[#595959]">Username</span>
                  <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" className={input + " h-11"} />
                </label>
                <label className="block text-sm">
                  <span className="mb-1.5 block text-[13px] text-[#595959]">Password</span>
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="current-password"
                    className={input + " h-11"}
                  />
                </label>
                {authError && ready !== false && (
                  <p className="text-sm font-bold text-[#a50e0e]" role="alert">
                    {authError}
                  </p>
                )}
                {authNotice && (
                  <p className="text-sm font-bold text-[#0d5a2a]" role="status">
                    {authNotice}
                  </p>
                )}
                <button type="submit" className={btnDark + " min-h-[44px] w-full uppercase tracking-[1px]"}>
                  Sign in
                </button>
              </form>
            ) : (
              <form onSubmit={requestReset} className="mt-5 space-y-4">
                <p className="text-sm leading-relaxed text-[#3f3f3f]">
                  Enter the email address on your hire desk account. We&apos;ll send a link to choose a new password.
                </p>
                <label className="block text-sm">
                  <span className="mb-1.5 block text-[13px] text-[#595959]">Email</span>
                  <input
                    type="email"
                    value={forgotEmail}
                    onChange={(e) => setForgotEmail(e.target.value)}
                    autoComplete="email"
                    className={input + " h-11"}
                  />
                </label>
                {authError && (
                  <p className="text-sm font-bold text-[#a50e0e]" role="alert">
                    {authError}
                  </p>
                )}
                {authNotice && (
                  <p className="break-all text-sm font-bold text-[#0d5a2a]" role="status">
                    {authNotice}
                  </p>
                )}
                <button type="submit" disabled={forgotBusy} className={btnDark + " min-h-[44px] w-full uppercase tracking-[1px]"}>
                  {forgotBusy ? "Sending…" : "Send reset link"}
                </button>
              </form>
            )}
            {ready !== false && (
              <div className="mt-4 space-y-2 text-[13px] leading-relaxed text-[#595959]">
                {emailReset && (
                  <p>
                    {forgotMode ? (
                      <button
                        type="button"
                        className="font-bold underline"
                        onClick={() => {
                          setForgotMode(false);
                          setAuthError("");
                          setAuthNotice("");
                        }}
                      >
                        Back to sign in
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="font-bold underline"
                        onClick={() => {
                          setForgotMode(true);
                          setAuthError("");
                          setAuthNotice("");
                        }}
                      >
                        Forgotten password?
                      </button>
                    )}{" "}
                    We email a one-hour link to the address saved on your account.
                  </p>
                )}
                <p>
                  Admin lockout: set a new password in Vercel with HIRE_STAFF_FORCE_PASSWORD (see .env.example), redeploy
                  once, sign in, then remove that setting and redeploy again.
                </p>
              </div>
            )}
          </div>
        </main>
      </div>
    );
  }

  const sectionHead = (key: SectionKey, title: string, size: "lg" | "md" = "lg") => (
    <div id={"sec-" + key} data-desk-section={key} className="flex scroll-mt-[110px] flex-wrap items-center gap-x-4 gap-y-1.5">
      {size === "lg" ? (
        <h2 className="text-[26px] font-bold tracking-[-0.02em]">{title}</h2>
      ) : (
        <strong className="text-lg">{title}</strong>
      )}
      <button
        type="button"
        aria-expanded={open[key]}
        onClick={() => setOpen((value) => ({ ...value, [key]: !value[key] }))}
        className="inline-flex min-h-[40px] flex-none cursor-pointer items-center rounded-full border border-[#dadce0] bg-white px-4 text-[13px] font-bold text-[#171717]"
      >
        {open[key] ? "Hide details ▲" : "Show details ▼"}
      </button>
      {flags[key] && (
        <span
          role="status"
          className="inline-flex items-center gap-1.5 rounded-2xl border border-[#f1a9a3] bg-[#fce8e6] px-3 py-1.5 text-[13px] font-bold text-[#a50e0e]"
        >
          ⚠ {flags[key]}
        </span>
      )}
    </div>
  );

  const tiles = [
    { label: "Vehicles out today", value: outToday.length + " of " + fleet.length, note: "On hire right now", accent: "#1a73e8" },
    { label: "Collections in the next 7 days", value: String(coming.length), note: "Including today", accent: "#171717" },
    {
      label: "Awaiting payment",
      value: ksh(awaitingTotal),
      note: plural(awaiting.length, "booking") + " held until you confirm the full amount",
      accent: "#171717",
    },
    {
      label: "Pick-up reached, still unpaid",
      value: String(chase.length),
      note: chase.length ? ksh(chaseTotal) + " to check before handover" : "Nothing to chase",
      accent: "#d93025",
    },
  ];

  const todayGroups = [
    { title: "Pick-ups today", items: pickups, empty: "No pick-ups today.", time: (b: StaffBooking) => b.pickTime, accent: "#1a73e8" },
    { title: "Returns today", items: returns, empty: "No returns today.", time: (b: StaffBooking) => b.retTime, accent: "#188038" },
    {
      title: "On hire now",
      items: onHire,
      empty: "No vehicles out on a longer hire.",
      time: (b: StaffBooking) => "back " + short(b.returnOn),
      accent: "#e37400",
    },
  ];

  const collectedPct = paidTotal + awaitingTotal ? Math.round((paidTotal / (paidTotal + awaitingTotal)) * 100) : 0;

  return (
    <InvoiceNumberEditing.Provider value={canSetInvoiceNumbers(signedIn)}>
    <div className="bg-[#f7f7f5] text-[15px] leading-normal text-[#171717]">
      <DeskHeader today={today}>
        <span className="text-sm text-[#595959]">Signed in as {signedIn}</span>
        <button
          type="button"
          onClick={() => {
            setShowAdd((value) => !value);
            setNotice("");
          }}
          className={btnDark}
        >
          + Add booking
        </button>
        <button type="button" onClick={() => setShowTeam((value) => !value)} className={btnLight}>
          Team
        </button>
        <a href="/vehicle-hire" className="font-medium text-[#171717]">
          Customer website
        </a>
        <button type="button" onClick={signOut} className={btnLight}>
          Sign out
        </button>
      </DeskHeader>

      <div className="mx-auto box-border flex max-w-[1520px] items-start gap-6 px-[3%]">
      {/* Left-hand menu (wide screens) */}
      <nav aria-label="Hire desk sections" className="sticky top-[92px] hidden w-[210px] flex-none pt-7 lg:block">
        <div className="max-h-[calc(100vh-110px)] overflow-y-auto rounded-xl border border-[#e5e5e5] bg-white p-2">
          <strong className="block px-3 pb-1.5 pt-1 text-xs uppercase tracking-[2px] text-[#595959]">Menu</strong>
          {menu.map(menuButton)}
          <div className="my-2 border-t border-[#e5e5e5]" />
          {menuExtras}
        </div>
      </nav>
      <main className="box-border min-w-0 flex-1 pb-14 pt-7 lg:pr-[2%]">
        {/* Menu button (phones and small screens) */}
        <div className="sticky top-[77px] z-30 -mx-1 mb-3 lg:hidden">
          <button
            type="button"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((v) => !v)}
            className="flex min-h-[44px] w-full items-center justify-between rounded-xl border border-[#dadce0] bg-white px-4 text-sm font-bold shadow-sm"
          >
            <span>Menu{viewing ? ": " + (menu.find((m) => m.key === viewing)?.label || "") : view === "all" ? ": all sections" : ""}</span>
            <span aria-hidden="true">{menuOpen ? "▲" : "▼"}</span>
          </button>
          {menuOpen && (
            <div className="mt-1 max-h-[60vh] overflow-y-auto rounded-xl border border-[#dadce0] bg-white p-2 shadow-lg">
              {menu.map(menuButton)}
              <div className="my-2 border-t border-[#e5e5e5]" />
              {menuExtras}
            </div>
          )}
        </div>
        {showGate && (
          <section className={card + " mb-[22px] overflow-hidden"}>
            <div className="flex justify-end px-4 pt-3">
              <button type="button" onClick={() => setShowGate(false)} className={btnLight}>
                Close gate log
              </button>
            </div>
            <GateLog username={signedIn} />
          </section>
        )}
        <p className="mb-[18px] rounded-lg bg-[#e8f0fe] px-3.5 py-2.5 text-sm text-[#174ea6]">
          Confirm a booking only after the full amount is on the M-Pesa or bank statement. Prep and cleaning days are a
          planning guide; only the hire dates hold a vehicle.
        </p>

        {message && (
          <p role="alert" className="mb-4 rounded-lg border border-[#f1a9a3] bg-[#fce8e6] px-3.5 py-2.5 text-sm font-bold text-[#a50e0e]">
            {message}
          </p>
        )}
        {notice && (
          <p role="status" className="mb-4 rounded-lg border border-[#81c995] bg-[#ceead6] px-3.5 py-2.5 text-sm font-bold text-[#0d5a2a]">
            {notice}
          </p>
        )}

        {showAdd && fleet.length > 0 && (
          <DeskAddBooking fleet={fleet} holds={carHolds} onDone={bookingAdded} onClose={() => setShowAdd(false)} />
        )}

        {showTeam && (
          <section className={card + " mb-[22px] p-[22px]"}>
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-[22px] font-bold tracking-[-0.02em]">Team</h2>
                <p className="mt-1 text-sm text-[#595959]">
                  Add a username and recovery email for someone else. They sign in on this same page. Desk staff see the
                  whole desk and can confirm payments. An Askari login only sees the gate log: the hire cars going out
                  and coming back, to write down their mileage and fuel. It can&apos;t see prices, customers&apos; contact
                  details or payments. Staff with an email on file can reset a forgotten password from the sign-in page.
                </p>
              </div>
              <button type="button" onClick={() => setShowTeam(false)} className={btnLight}>
                Close
              </button>
            </div>
            {team.length > 0 && (
              <ul className="mt-3 space-y-2">
                {team.map((member) => (
                  <li key={member.username} className="rounded-lg border border-[#dadce0] px-3 py-2 text-sm">
                    <span className="font-bold">
                      {member.username}
                      {member.username === signedIn ? " (you)" : ""}
                    </span>
                    {member.role === "askari" && <span className="ml-1 font-bold text-[#174ea6]">· Askari, gate log only</span>}
                    <span className="mt-0.5 block text-[13px] text-[#595959]">
                      {member.email || "No recovery email yet — they can’t use Forgot password until one is saved."}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <form onSubmit={addMember} className="mt-4 grid gap-3 sm:grid-cols-2">
              <label className="block text-sm">
                <span className="mb-1.5 block text-[13px] text-[#595959]">Username</span>
                <input value={memberName} onChange={(e) => setMemberName(e.target.value)} autoComplete="off" className={input} />
              </label>
              <label className="block text-sm">
                <span className="mb-1.5 block text-[13px] text-[#595959]">Recovery email</span>
                <input
                  type="email"
                  value={memberEmail}
                  onChange={(e) => setMemberEmail(e.target.value)}
                  autoComplete="off"
                  className={input}
                />
              </label>
              <label className="block text-sm">
                <span className="mb-1.5 block text-[13px] text-[#595959]">Password</span>
                <input
                  type="password"
                  value={memberPassword}
                  onChange={(e) => setMemberPassword(e.target.value)}
                  autoComplete="new-password"
                  className={input}
                />
              </label>
              <label className="block text-sm">
                <span className="mb-1.5 block text-[13px] text-[#595959]">Password again</span>
                <input
                  type="password"
                  value={memberPasswordAgain}
                  onChange={(e) => setMemberPasswordAgain(e.target.value)}
                  autoComplete="new-password"
                  className={input}
                />
              </label>
              <fieldset className="sm:col-span-2">
                <legend className="mb-1.5 text-[13px] text-[#595959]">What they can see</legend>
                <div className="flex flex-wrap gap-x-5 gap-y-1.5 text-sm">
                  <label className="flex items-center gap-2">
                    <input type="radio" name="memberRole" checked={memberRole === "staff"} onChange={() => setMemberRole("staff")} className="h-4 w-4" />
                    Desk staff (the whole hire desk)
                  </label>
                  <label className="flex items-center gap-2">
                    <input type="radio" name="memberRole" checked={memberRole === "askari"} onChange={() => setMemberRole("askari")} className="h-4 w-4" />
                    Askari (gate log only: mileage and fuel)
                  </label>
                </div>
              </fieldset>
              <div className="sm:col-span-2">
                <p className="text-[13px] text-[#595959]">
                  Username: 3 to 40 characters (letters, numbers, dots, underscores, or hyphens). Password at least 8
                  characters. The email is used only for password recovery.
                </p>
                <button type="submit" disabled={addingMember} className={btnDark + " mt-3"}>
                  {addingMember ? "Adding…" : "Add team member"}
                </button>
              </div>
            </form>
            <form onSubmit={saveMemberEmail} className="mt-8 grid gap-3 border-t border-[#dadce0] pt-6 sm:grid-cols-3">
              <div className="sm:col-span-3">
                <h3 className="text-base font-bold">Save recovery email</h3>
                <p className="mt-1 text-sm text-[#595959]">
                  Needed before someone can use Forgotten password on the sign-in page.
                </p>
              </div>
              <label className="block text-sm">
                <span className="mb-1.5 block text-[13px] text-[#595959]">Username</span>
                <select value={emailName || signedIn} onChange={(e) => setEmailName(e.target.value)} className={input}>
                  {(team.length ? team : [{ username: signedIn, role: "staff", email: "" }]).map((member) => (
                    <option key={member.username} value={member.username}>
                      {member.username}
                      {member.username === signedIn ? " (you)" : ""}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-sm sm:col-span-2">
                <span className="mb-1.5 block text-[13px] text-[#595959]">Email</span>
                <input
                  type="email"
                  value={emailValue}
                  onChange={(e) => setEmailValue(e.target.value)}
                  autoComplete="off"
                  className={input}
                />
              </label>
              <div className="sm:col-span-3">
                <button type="submit" disabled={savingEmail} className={btnDark}>
                  {savingEmail ? "Saving…" : "Save email"}
                </button>
              </div>
            </form>
            <form onSubmit={setMemberPasswordForm} className="mt-8 grid gap-3 border-t border-[#dadce0] pt-6 sm:grid-cols-3">
              <div className="sm:col-span-3">
                <h3 className="text-base font-bold">Set a new password</h3>
                <p className="mt-1 text-sm text-[#595959]">
                  For yourself or another username on the list. Their other signed-in devices will need to sign in again.
                </p>
              </div>
              <label className="block text-sm">
                <span className="mb-1.5 block text-[13px] text-[#595959]">Username</span>
                <select
                  value={resetName || signedIn}
                  onChange={(e) => setResetName(e.target.value)}
                  className={input}
                >
                  {(team.length ? team : [{ username: signedIn, role: "staff", email: "" }]).map((member) => (
                    <option key={member.username} value={member.username}>
                      {member.username}
                      {member.username === signedIn ? " (you)" : ""}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-sm">
                <span className="mb-1.5 block text-[13px] text-[#595959]">New password</span>
                <input
                  type="password"
                  value={resetPassword}
                  onChange={(e) => setResetPassword(e.target.value)}
                  autoComplete="new-password"
                  className={input}
                />
              </label>
              <label className="block text-sm">
                <span className="mb-1.5 block text-[13px] text-[#595959]">New password again</span>
                <input
                  type="password"
                  value={resetPasswordAgain}
                  onChange={(e) => setResetPasswordAgain(e.target.value)}
                  autoComplete="new-password"
                  className={input}
                />
              </label>
              <div className="sm:col-span-3">
                <button type="submit" disabled={resettingPassword} className={btnDark}>
                  {resettingPassword ? "Saving…" : "Save new password"}
                </button>
              </div>
            </form>
            {(teamError || teamNotice) && (
              <div className="mt-4">
                {teamError && (
                  <p className="text-sm font-bold text-[#a50e0e]" role="alert">
                    {teamError}
                  </p>
                )}
                {teamNotice && <p className="text-sm font-bold text-[#0d5a2a]">{teamNotice}</p>}
              </div>
            )}
          </section>
        )}

        {/* Overview */}
        <div className={vis("overview").trim()}>
        <div className="mb-3">{sectionHead("overview", "Overview", "md")}</div>
        {open.overview && (
          <>
            <section className="grid gap-3.5 [grid-template-columns:repeat(auto-fit,minmax(230px,1fr))]">
              {tiles.map((tile) => (
                <div key={tile.label} className={card + " border-t-4 px-[18px] py-4"} style={{ borderTopColor: tile.accent }}>
                  <div className="text-[13px] text-[#595959]">{tile.label}</div>
                  <div className="mb-0.5 mt-1 text-[32px] font-bold tracking-[-0.02em]">{tile.value}</div>
                  <div className="text-[13px] text-[#3f3f3f]">{tile.note}</div>
                </div>
              ))}
            </section>
            <div className={card + " mt-3.5 px-5 py-[18px]"}>
              <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <strong className="text-lg">Today</strong>
                <span className="text-[13px] text-[#595959]">Today, {short(today)} · select a booking to open its details</span>
              </div>
              <div className="grid gap-3.5 [grid-template-columns:repeat(auto-fit,minmax(280px,1fr))]">
                {todayGroups.map((group) => (
                  <div key={group.title} className="min-w-0 rounded-[10px] bg-[#f5f5f3] px-3.5 py-3">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <strong className="text-sm">{group.title}</strong>
                      <span className="inline-grid h-6 min-w-[24px] place-items-center rounded-xl bg-[#171717] px-2 text-xs font-bold text-white">
                        {group.items.length}
                      </span>
                    </div>
                    {group.items.length === 0 && <div className="py-1.5 text-[13px] text-[#595959]">{group.empty}</div>}
                    <div className="grid gap-2">
                      {group.items.map((booking) => {
                        const vehicle = booking.vehicleId ? fleetById[booking.vehicleId] : null;
                        return (
                          <button
                            key={booking.id}
                            type="button"
                            onClick={() => pick(booking.id)}
                            className="block w-full cursor-pointer rounded-lg border border-l-4 border-[#e5e5e5] bg-white px-3 py-2.5 text-left text-[13px] leading-[1.45] text-[#171717] hover:bg-[#fafafa]"
                            style={{ borderLeftColor: group.accent }}
                          >
                            <span className="flex justify-between gap-2">
                              <strong className="text-sm">{booking.customerName}</strong>
                              <strong>{group.time(booking)}</strong>
                            </span>
                            <span className="block">{vehicle ? vehicle.plate + " " + (vehicle.make || vehicle.model) : booking.model}</span>
                            <span className="block text-[#595959]">
                              {booking.phone || "No phone"} · {booking.location} · {ksh(booking.total)}
                            </span>
                            <span className="mt-1 inline-block">
                              <ChipView chip={chipFor(booking, today)} />
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}
        </div>

        {/* Booking calendar */}
        <section className={card + " mt-[22px] p-[22px]" + vis("calendar")}>
          <div className="mb-4 flex flex-wrap items-end justify-between gap-x-7 gap-y-3.5">
            <div>
              <div className="flex flex-wrap items-center gap-3">
                {sectionHead("calendar", "Booking calendar")}
                <DeskBell
                  onNewBookings={() => {
                    loadBookings();
                  }}
                  onOpenBooking={async (id) => {
                    if (!bookings.some((booking) => booking.id === id)) await loadBookings();
                    pick(id);
                  }}
                />
                {canUseCalendarLink(signedIn) && <DeskCalendarLink />}
              </div>
              <p className="mt-1 max-w-[760px] text-sm text-[#595959]">
                Four weeks at a time. Use Earlier and Later, drag the calendar sideways, or scroll the mouse wheel over the
                dates, to see past and future bookings. Vehicles with nothing booked in
                the period shown are hidden until you choose to show them. Select a booking to see its details.
              </p>
            </div>
            <div className="flex flex-wrap gap-x-5 gap-y-2.5">
              <Stepper
                label="Prep before hire"
                value={before}
                onLess={() => setBefore((v) => Math.max(0, v - STEP))}
                onMore={() => setBefore((v) => Math.min(MAX_BUFFER, v + STEP))}
              />
              <Stepper
                label="Clean and service after hire"
                value={after}
                onLess={() => setAfter((v) => Math.max(0, v - STEP))}
                onMore={() => setAfter((v) => Math.min(MAX_BUFFER, v + STEP))}
              />
            </div>
          </div>

          {open.calendar && (
            <>
              <div className="mb-3.5 flex flex-wrap items-center gap-2">
                <button type="button" className={btnLight + " rounded-full"} onClick={() => setOffset((v) => v - 7)}>
                  ‹ Earlier
                </button>
                <button type="button" className={btnLight + " rounded-full"} disabled={offset === 0} onClick={() => setOffset(0)}>
                  Today
                </button>
                <button type="button" className={btnLight + " rounded-full"} onClick={() => setOffset((v) => v + 7)}>
                  Later ›
                </button>
                <strong className="ml-1.5 text-sm">{range(first, lastCol)}</strong>
                <label className="ml-auto flex items-center gap-2 text-sm text-[#595959]">
                  Go to date
                  <input
                    type="date"
                    aria-label="Go to date in the booking calendar"
                    value={isoOf(first + 2)}
                    onChange={(e) => {
                      const n = dayNumber(e.target.value);
                      if (n !== null) setOffset(n - T);
                    }}
                    className="h-10 rounded-lg border border-[#c8c8c8] bg-white px-2 text-sm text-[#171717]"
                  />
                </label>
              </div>
              <div className="mb-3.5">
                <input
                  type="text"
                  aria-label="Search vehicles, plates or customers"
                  value={calQuery}
                  onChange={(e) => setCalQuery(e.target.value)}
                  placeholder="Search vehicles, plates or customers"
                  className={search}
                />
              </div>
              <div className="mb-3 flex flex-wrap gap-2">
                {TYPES.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={type === item.id}
                    onClick={() => setType(item.id)}
                    className={pill + (type === item.id ? " bg-[#171717] text-white" : " bg-white text-[#171717]")}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              <div className="mb-3 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  aria-pressed={!hideIdle}
                  onClick={() => setHideIdle((v) => !v)}
                  className={pill + " bg-white text-[#171717]"}
                >
                  {hideIdle ? "Show idle vehicles" : "Hide idle vehicles"}
                </button>
                <button
                  type="button"
                  data-calendar-zoom={zoomedOut ? "out" : "standard"}
                  aria-pressed={zoomedOut}
                  title={zoomedOut ? "Back to the standard size" : "Make the rows smaller to see more vehicles at once"}
                  onClick={() => setZoomedOut((v) => !v)}
                  className={pill + (zoomedOut ? " bg-[#171717] text-white" : " bg-white text-[#171717]")}
                >
                  {zoomedOut ? "+ Standard size" : "− Zoom out"}
                </button>
                <span className="text-[13px] text-[#595959]">
                  {hideIdle && idleCount > 0
                    ? plural(idleCount, "vehicle") + " with nothing booked in this period " + (idleCount === 1 ? "is" : "are") + " hidden."
                    : "Showing every vehicle in this group."}
                </span>
              </div>
              <div className="mb-3 flex flex-wrap gap-x-[18px] gap-y-2 text-[13px]">
                <Legend bg={PAID.bg} h={16} label="Paid in full" />
                <Legend bg={PART.bg} h={16} label="Part paid" />
                <Legend bg={UNPAID.bg} h={16} label="Not paid yet" />
                <Legend bg={INSURER.bg} h={16} label="Insurance company, not paid yet" />
                <span className="inline-flex items-center gap-1.5">
                  <span aria-hidden="true" className="inline-block h-4 w-6 rounded border-2 border-dashed border-[#171717]" />
                  ⇄ Approved overlap on the same vehicle
                </span>
                <Legend bg={BUFFER} h={8} label="Prep before / clean and service after" />
              </div>
              {calRows.length === 0 && (
                <p className="mb-3 text-sm text-[#595959]">
                  {calQuery.trim()
                    ? "Nothing matches your search."
                    : "No vehicles in this group have a hire in the period shown."}
                </p>
              )}
              <div className="overflow-x-auto">
                <div ref={calScroll.gridRef} className="min-w-[980px] cursor-grab overflow-hidden rounded-lg border border-[#dadce0]">
                  <div
                    ref={calScroll.headerRef}
                    title="Scroll the mouse wheel here, or drag the calendar, to move through the days"
                    className="grid border-b border-[#dadce0] bg-white"
                    style={{ gridTemplateColumns: Z.col + "px minmax(0, 1fr)" }}
                  >
                    <div className="self-end px-2.5 pb-2 text-[13px] font-bold">Vehicle</div>
                    <div className="grid" style={{ gridTemplateColumns: "repeat(" + WIN + ", minmax(0, 1fr))" }}>
                      {calDays.map((day) => (
                        <div key={day.n} className={(zoomedOut ? "pb-1 pt-1.5" : "pb-2 pt-1.5") + " text-center leading-tight"}>
                          <span className="block min-h-[15px] text-xs text-[#70757a]">{day.mon}</span>
                          <span className="block text-xs text-[#70757a]">{day.dow}</span>
                          <strong
                            className={
                              "mt-0.5 inline-grid place-items-center rounded-full " +
                              (zoomedOut ? "h-5 w-5 text-[11px] " : "h-7 w-7 text-[13px] ") +
                              (day.today ? "bg-[#1a73e8] text-white" : "")
                            }
                          >
                            {day.num}
                          </strong>
                        </div>
                      ))}
                    </div>
                  </div>
                  {calRows.map(({ vehicle, mine, lane, lanes, showPrep, showClean, handovers, bar }) => (
                    <div
                      key={vehicle.id}
                      className="grid border-b border-[#dadce0] bg-white last:border-b-0"
                      style={{ gridTemplateColumns: Z.col + "px minmax(0, 1fr)" }}
                    >
                      <div
                        className={
                          "flex border-r border-[#dadce0] px-2.5 leading-tight " +
                          (zoomedOut
                            ? "min-w-0 flex-row items-center gap-x-1.5 overflow-hidden whitespace-nowrap py-0 text-[10px]"
                            : "flex-col justify-center py-1.5 text-sm")
                        }
                      >
                        <strong className={zoomedOut ? "truncate" : ""}>{vehicle.make || vehicle.model}</strong>
                        <span className={(zoomedOut ? "flex-none text-[10px]" : "text-xs") + " text-[#595959]"}>{vehicle.plate}</span>
                      </div>
                      <div
                        className="relative grid"
                        style={{
                          gridTemplateColumns: "repeat(" + WIN + ", minmax(0, 1fr))",
                          paddingTop: Z.top,
                          paddingBottom: Z.top,
                          gridTemplateRows: (Z.bar + "px ").repeat(lanes) + Z.buffer + "px",
                          rowGap: (lanes > 1 ? Z.gapMulti : Z.gapOne) + "px",
                          backgroundImage:
                            "linear-gradient(to right, #eef0f2 1px, transparent 1px)" +
                            (T >= first && T <= lastCol ? ", linear-gradient(rgba(26,115,232,0.08), rgba(26,115,232,0.08))" : ""),
                          backgroundSize:
                            "calc(100% / " + WIN + ") 100%" + (T >= first && T <= lastCol ? ", calc(100% / " + WIN + ") 100%" : ""),
                          backgroundPosition: "0 0" + (T >= first && T <= lastCol ? ", " + ((T - first) / (WIN - 1)) * 100 + "% 0" : ""),
                          backgroundRepeat: "repeat-x" + (T >= first && T <= lastCol ? ", no-repeat" : ""),
                        }}
                      >
                        {mine.flatMap((booking) => {
                          const { s: start, e: end } = bar[booking.id] || barSpan(booking);
                          const gap = lanes > 1 ? Z.gapMulti : Z.gapOne;
                          const fullyPaid = balanceOf(booking) === 0 && (booking.status === "confirmed" || booking.amountPaid > 0);
                          const partPaid = !fullyPaid && booking.amountPaid > 0;
                          const insurerOwes = Boolean(booking.insurer) && !(fullyPaid && booking.status === "confirmed");
                          const pal = insurerOwes ? INSURER : fullyPaid ? PAID : partPaid ? PART : UNPAID;
                          const parts: React.ReactNode[] = [];
                          // The bar fills the pick-up day through the drop-off day.
                          const hire = bufferBox(start, end - start);
                          if (hire) {
                            parts.push(
                              <div
                                key={booking.id + "h"}
                                className="absolute min-w-0 px-px"
                                style={{ top: Z.top + (lane[booking.id] || 0) * (Z.bar + gap), left: hire.left, width: hire.width }}
                              >
                                <button
                                  type="button"
                                  data-cal-bar={booking.id}
                                  aria-haspopup="dialog"
                                  onClick={(event) => {
                                    setHover(null);
                                    const anchor = event.currentTarget;
                                    setQuick((cur) => (cur && cur.id === booking.id ? null : { id: booking.id, anchor }));
                                  }}
                                  aria-describedby={hover?.id === booking.id ? "cal-hover" : undefined}
                                  onMouseEnter={(event) => showHover(booking.id, event.currentTarget)}
                                  onMouseLeave={() => setHover(null)}
                                  onFocus={(event) => showHover(booking.id, event.currentTarget)}
                                  onBlur={() => setHover(null)}
                                  className={"block w-full cursor-pointer overflow-hidden text-ellipsis whitespace-nowrap border-0 text-left font-bold " + (zoomedOut ? "rounded px-1.5" : "rounded-md px-2")}
                                  style={{
                                    height: Z.bar,
                                    lineHeight: Z.bar + "px",
                                    fontSize: Z.font,
                                    background: pal.bg,
                                    color: pal.fg,
                                    boxShadow: selectedId === booking.id ? "0 0 0 2px #1a73e8" : "none",
                                    outline: booking.overlapApproved ? "2px dashed #171717" : "none",
                                    outlineOffset: "-2px",
                                  }}
                                >
                                  {booking.overlapApproved ? "⇄ " : ""}
                                  {booking.insurer ? booking.insurer.company + " · " : ""}
                                  {booking.customerName}
                                  {fullyPaid ? "" : partPaid ? " · part paid" : " · unpaid"}
                                </button>
                              </div>,
                            );
                          }
                          const prep = before > 0 && showPrep[booking.id] ? bufferBox(num(booking.pickup) - before, before) : null;
                          if (prep) {
                            parts.push(
                              <div
                                key={booking.id + "p"}
                                title={"Prep before hire for " + booking.customerName + ", " + bufferWhen(num(booking.pickup) - before, before)}
                                className="absolute rounded border-x-2 border-white"
                                style={{ top: Z.top + lanes * (Z.bar + gap), height: Z.buffer, left: prep.left, width: prep.width, background: BUFFER }}
                              />,
                            );
                          }
                          const cleanFrom = num(booking.returnOn) + 1;
                          const clean = after > 0 && showClean[booking.id] ? bufferBox(cleanFrom, after) : null;
                          if (clean) {
                            parts.push(
                              <div
                                key={booking.id + "c"}
                                title={"Clean and service after " + booking.customerName + ", " + bufferWhen(cleanFrom, after)}
                                className="absolute rounded border-x-2 border-white"
                                style={{ top: Z.top + lanes * (Z.bar + gap), height: Z.buffer, left: clean.left, width: clean.width, background: BUFFER }}
                              />,
                            );
                          }
                          return parts;
                        })}
                        {handovers.map((h) => {
                          // The cleaning bar sits between the two hires, only across the time they overlap
                          // (top hire, cleaning, overlapping hire: a "cleaning sandwich").
                          const len = h.end - h.at;
                          const box = bufferBox(h.at, len);
                          if (!box) return null;
                          return (
                            <div
                              key={"handover" + h.lane + "-" + h.at + "-" + h.end}
                              title={h.title + ", " + bufferWhen(h.at, len)}
                              className="absolute rounded border-x-2 border-white"
                              // Midway in the gap above its lane (standard size: 6 + lane × 42 − 9, as before).
                              style={{ top: Z.top + h.lane * (Z.bar + Z.gapMulti) - Z.gapMulti / 2 - Z.handover / 2, height: Z.handover, left: box.left, width: box.width, background: BUFFER }}
                            />
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
              {/* Availability by model */}
              <div className="mt-6">
                <h3 className="text-lg font-bold">Availability by model</h3>
                <p className="mb-3 mt-1 max-w-[760px] text-sm text-[#595959]">
                  How many of each model are free on each day. Use Earlier, Later, Go to date, drag sideways or scroll the
                  mouse wheel over the dates to check any dates, for
                  example while a customer is on the phone. Held and paid hires count as booked; quotes and prep or
                  cleaning days do not. Customers do not see this on the website.
                </p>
                <div className="mb-3.5 flex flex-wrap items-center gap-2">
                  <button type="button" className={btnLight + " rounded-full"} onClick={() => setAvailOffset((v) => v - 7)}>
                    ‹ Earlier
                  </button>
                  <button
                    type="button"
                    className={btnLight + " rounded-full"}
                    disabled={availOffset === 0}
                    onClick={() => setAvailOffset(0)}
                  >
                    Today
                  </button>
                  <button type="button" className={btnLight + " rounded-full"} onClick={() => setAvailOffset((v) => v + 7)}>
                    Later ›
                  </button>
                  <strong className="ml-1.5 text-sm">{range(availFirst, availFirst + WIN - 1)}</strong>
                  <label className="ml-auto flex items-center gap-2 text-sm text-[#595959]">
                    Go to date
                    <input
                      type="date"
                      aria-label="Go to date in availability by model"
                      value={isoOf(availFirst + 2)}
                      onChange={(e) => {
                        const n = dayNumber(e.target.value);
                        if (n !== null) setAvailOffset(n - T);
                      }}
                      className="h-10 rounded-lg border border-[#c8c8c8] bg-white px-2 text-sm text-[#171717]"
                    />
                  </label>
                </div>
                <div className="mb-3 flex flex-wrap gap-x-[18px] gap-y-2 text-[13px]">
                  <Legend bg="#e6f4ea" h={16} label="All free" />
                  <Legend bg="#feefc3" h={16} label="Some free" />
                  <Legend bg="#dadce0" h={16} label="None free" />
                </div>
                <div className="overflow-x-auto">
                  <div ref={availScroll.gridRef} className="min-w-[980px] cursor-grab overflow-hidden rounded-lg border border-[#dadce0]">
                    <div
                      ref={availScroll.headerRef}
                      title="Scroll the mouse wheel here, or drag, to move through the days"
                      className="grid border-b border-[#dadce0] bg-white"
                      style={{ gridTemplateColumns: "200px minmax(0, 1fr)" }}
                    >
                      <div className="self-end px-2.5 pb-2 text-[13px] font-bold">Model</div>
                      <div className="grid" style={{ gridTemplateColumns: "repeat(" + WIN + ", minmax(0, 1fr))" }}>
                        {availDays.map((day) => (
                          <div key={day.n} className="pb-2 pt-1.5 text-center leading-tight">
                            <span className="block min-h-[15px] text-xs text-[#70757a]">{day.mon}</span>
                            <span className="block text-xs text-[#70757a]">{day.dow}</span>
                            <strong
                              className={
                                "mt-0.5 inline-grid h-7 w-7 place-items-center rounded-full text-[13px] " +
                                (day.today ? "bg-[#1a73e8] text-white" : "")
                              }
                            >
                              {day.num}
                            </strong>
                          </div>
                        ))}
                      </div>
                    </div>
                    {modelAvail.map((row) => (
                      <div
                        key={row.model}
                        className="grid border-b border-[#dadce0] bg-white last:border-b-0"
                        style={{ gridTemplateColumns: "200px minmax(0, 1fr)" }}
                      >
                        <div className="flex flex-col justify-center border-r border-[#dadce0] px-2.5 py-1.5 text-sm leading-tight">
                          <strong>{row.model}</strong>
                          <span className="text-xs text-[#595959]">{plural(row.total, "vehicle")}</span>
                        </div>
                        <div className="grid gap-0.5 p-1" style={{ gridTemplateColumns: "repeat(" + WIN + ", minmax(0, 1fr))" }}>
                          {row.counts.map((free, index) => {
                            const bg = free === row.total ? "#e6f4ea" : free > 0 ? "#feefc3" : "#dadce0";
                            const fg = free === row.total ? "#0d5a2a" : free > 0 ? "#5f4400" : "#3c4043";
                            return (
                              <div
                                key={index}
                                title={short(isoOf(availDays[index].n)) + ": " + free + " of " + row.total + " free"}
                                className={
                                  "grid h-8 place-items-center rounded text-[13px] font-bold" +
                                  (availDays[index].today ? " ring-2 ring-[#1a73e8]" : "")
                                }
                                style={{ background: bg, color: fg }}
                              >
                                {free}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
              {quotes.length > 0 && (
                <div className="mt-4 rounded-[10px] bg-[#f5f5f3] px-3.5 py-3">
                  <strong className="text-sm">Quotes not on the calendar ({quotes.length})</strong>
                  <p className="text-[13px] text-[#595959]">
                    These requests do not hold a vehicle until you set the delivery charge and hold it.
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {quotes.map((booking) => (
                      <button key={booking.id} type="button" onClick={() => pick(booking.id)} className={btnLight}>
                        {booking.reference} · {booking.customerName} · {booking.model} · {short(booking.pickup)}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </section>

        {/* Booking detail */}
        {selected && (
          <section id="booking-detail" className={card + " mt-[22px] scroll-mt-28 p-[22px]"}>
            {selected.status === "quote" && needsDeliveryPrice(selected) && (
              <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#e6c97a] bg-[#fff8e1] px-3.5 py-2.5 text-sm text-[#5f4b00]">
                <span>
                  <strong>Delivery quote, not held yet.</strong> Set the delivery charge, then press Hold the vehicle.
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setDetailOpen(true);
                    window.setTimeout(() => {
                      document.getElementById("quote-delivery-" + selected.id)?.scrollIntoView({ behavior: "smooth", block: "center" });
                      document.getElementById("quote-fee-" + selected.id)?.focus({ preventScroll: true });
                    }, 80);
                  }}
                  className={btnLight}
                >
                  Set the delivery charge
                </button>
              </div>
            )}
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="text-[13px] font-bold uppercase tracking-[2px] text-[#595959]">Booking {selected.reference}</div>
                <h2 className="mt-1.5 text-[28px] font-bold tracking-[-0.02em]">{selected.customerName}</h2>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <ChipView chip={chipFor(selected, today)} />
                <button type="button" aria-expanded={detailOpen} onClick={() => setDetailOpen((v) => !v)} className={btnLight + " rounded-full"}>
                  {detailOpen ? "Hide details ▲" : "Show details ▼"}
                </button>
                {selected.status !== "cancelled" && editingId !== selected.id && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingId(selected.id);
                      setDetailOpen(true);
                      setNotice("");
                      setMessage("");
                    }}
                    className={btnDark + " rounded-full"}
                  >
                    Edit
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setSelectedId("");
                    setEditingId("");
                  }}
                  className={btnLight + " rounded-full"}
                >
                  Close
                </button>
              </div>
            </div>
            {editingId === selected.id && (
              <DeskEditBooking
                key={selected.id}
                booking={selected}
                fleet={fleet}
                holds={carHolds}
                onClose={() => setEditingId("")}
                onSaved={async () => {
                  setEditingId("");
                  setNotice(selected.reference + " updated.");
                  await loadBookings();
                }}
              />
            )}
            {detailOpen && (
              <DeskExtraVehicles
                key={"x" + selected.id}
                booking={selected}
                fleet={fleet}
                holds={carHolds}
                onChanged={async (message) => {
                  setNotice(message);
                  await loadBookings();
                }}
              />
            )}
            {detailOpen && (
              <DeskContract
                key={"c" + selected.id}
                booking={selected}
                onChanged={async (message) => {
                  setNotice(message);
                  await loadBookings();
                }}
              />
            )}
            {!detailOpen && (
              <p className="mt-2 text-sm text-[#595959]">
                {selected.model} · {short(selected.pickup)} to {short(selected.returnOn)} · {ksh(selected.total)}
              </p>
            )}
            {detailOpen && (
              <div className="mt-4 grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(330px,100%),1fr))]">
                <DetailBox title="Customer">
                  <Row label="Name">
                    <strong>{selected.customerName}</strong>
                  </Row>
                  <Row label="Phone">
                    {selected.phone ? (
                      <a href={"tel:" + selected.phone.replace(/\s/g, "")} className="underline">
                        {selected.phone}
                      </a>
                    ) : (
                      <span className="text-[#595959]">Not given</span>
                    )}
                  </Row>
                  <Row label="Email">
                    {selected.email ? (
                      <a href={"mailto:" + selected.email} className="break-all underline">
                        {selected.email}
                      </a>
                    ) : (
                      <span className="text-[#595959]">Not given</span>
                    )}
                  </Row>
                  <Row label="Booked">{formatDay(selected.createdAt.slice(0, 10))}</Row>
                  {selected.licenceOnFile && (
                    <Row label="Licence">
                      <span className="inline-block rounded-[10px] border border-[#f9d46b] bg-[#feefc3] px-2 py-0.5 text-xs font-bold text-[#5f4400]">
                        On file from an earlier booking: check it at handover
                      </span>
                    </Row>
                  )}
                </DetailBox>

                <DetailBox title="Hire">
                  <Row label="Vehicle">
                    <strong>
                      {selected.plate
                        ? selected.plate + " " + (fleet.find((v) => v.id === selected.vehicleId)?.make || selected.model)
                        : selected.model + " (not assigned yet)"}
                    </strong>
                    {(selected.overlapApproved || clashesFor(selected.vehicleId || "", selected.pickup, selected.returnOn, carHolds, selected.id).length > 0) && (
                      <span className="mt-1 block rounded-lg border border-[#f1a9a3] bg-[#fce8e6] px-2 py-1 text-xs text-[#5c0b0b]">
                        <strong>⇄ {selected.overlapApproved ? "Approved overlap" : "Shares this vehicle"}</strong>
                        {(() => {
                          const others = clashesFor(selected.vehicleId || "", selected.pickup, selected.returnOn, carHolds, selected.id);
                          return others.length ? " with " + others.map((b) => b.reference + " (" + b.customerName + ")").join(", ") : " (no longer overlapping)";
                        })()}
                        <span className="block">
                          {selected.overlapNote}
                          {selected.overlapBy ? " · approved by " + selected.overlapBy : ""}
                        </span>
                      </span>
                    )}
                    <DeskAllocate
                      key={selected.id + ":" + (selected.vehicleId || "")}
                      booking={selected}
                      fleet={fleet}
                      holds={carHolds}
                      canOverrideWorkshop={canOverrideWorkshop(signedIn)}
                      onSaved={async (text) => {
                        setMessage("");
                        setNotice(text);
                        await loadBookings();
                      }}
                    />
                  </Row>
                  <Row label="Pick-up">
                    {short(selected.pickup)}, {selected.pickTime}
                    <br />
                    <span className="text-[#595959]">{selected.location}</span>
                  </Row>
                  <Row label="Return">
                    {short(selected.returnOn)}, {selected.retTime}
                  </Row>
                  <Row label="Length">{plural(selected.days, "day")}</Row>
                  <Row label="Delivery">
                    {selected.deliverySummary}
                    {selected.deliveryDetail && <span className="block whitespace-pre-line text-[#595959]">{selected.deliveryDetail}</span>}
                    {(() => {
                      const pin = /(?:^|\n)Pin: (-?\d+\.\d+), (-?\d+\.\d+)/.exec(selected.deliveryDetail);
                      const back = /Collection pin: (-?\d+\.\d+), (-?\d+\.\d+)/.exec(selected.deliveryDetail);
                      const link = (m: RegExpExecArray, text: string) => (
                        <a
                          href={"https://www.google.com/maps/search/?api=1&query=" + m[1] + "%2C" + m[2]}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mt-1 block font-semibold underline"
                        >
                          {text}
                        </a>
                      );
                      return (
                        <>
                          {pin && link(pin, back ? "Open delivery pin in Google Maps" : "Open pin in Google Maps")}
                          {back && link(back, "Open collection pin in Google Maps")}
                        </>
                      );
                    })()}
                  </Row>
                  {selected.ooh && <Row label="Out of hours">{selected.oohNote || "No note"}</Row>}
                </DetailBox>

                {selected.hasDocuments && <DeskDocuments booking={selected} />}

                <DetailBox title="Payment">
                  <Row label="Hire">
                    {ksh(selected.hireTotal)}
                    {selected.daysCharged && (
                      <span data-detail-days-charged className="ml-1.5 text-[13px] text-[#5f4400]">
                        ({daysChargedLabel(selected.daysCharged.days, selected.days)}{selected.daysCharged.note ? ": " + selected.daysCharged.note : ""})
                      </span>
                    )}
                  </Row>
                  {selected.insuranceTotal > 0 && <Row label="Collision damage waiver">{ksh(selected.insuranceTotal)}</Row>}
                  {(selected.status === "pending" || selected.status === "confirmed") && (
                    <div data-calendar-days-charged>
                      {/* Change the days charged here too, not only in Past jobs (Homer, 21 Dec 2026). */}
                      {[
                        {
                          bookingId: selected.id,
                          reference: selected.reference,
                          days: selected.days,
                          pickup: selected.pickup,
                          pickTime: selected.pickTime,
                          returnOn: selected.returnOn,
                          retTime: selected.retTime,
                          status: selected.status,
                          charge: selected.hireTotal + selected.insuranceTotal,
                          fullCharge: selected.daysCharged?.full || selected.hireTotal + selected.insuranceTotal,
                          daysCharged: selected.daysCharged || null,
                          isExtra: false,
                          insuranceJob: Boolean(selected.insurer),
                          label: "",
                        },
                        ...(selected.extraVehicles || [])
                          .filter((x) => x.kind === "extra" || x.charge > 0 || x.daysCharged)
                          .map((x) => ({
                            bookingId: x.id,
                            reference: selected.reference,
                            days: x.days,
                            pickup: x.pickup,
                            pickTime: x.pickTime,
                            returnOn: x.returnOn,
                            retTime: x.retTime,
                            status: selected.status,
                            charge: x.charge,
                            fullCharge: x.daysCharged?.full || x.charge,
                            daysCharged: x.daysCharged || null,
                            isExtra: false, // already on this booking's invoice
                            insuranceJob: Boolean(selected.insurer),
                            label: (x.kind === "extra" ? "Extra car " : "Replacement car ") + x.plate,
                          })),
                      ].map((job) => (
                        <div key={job.bookingId}>
                          {job.label && <p className="mt-2 text-xs font-bold text-[#595959]">{job.label}</p>}
                          <DaysCharged
                            job={job}
                            canEdit={canSetInvoiceNumbers(signedIn)}
                            onDone={async (message) => {
                              setNotice(message);
                              await loadBookings();
                            }}
                          />
                        </div>
                      ))}
                    </div>
                  )}
                  <Row label="Delivery">
                    {selected.deliveryManual || selected.deliveryFee === null
                      ? "To be set"
                      : selected.deliveryFee
                        ? ksh(selected.deliveryFee)
                        : "None"}
                  </Row>
                  {(selected.discount || 0) > 0 && (
                    <>
                      <Row label="Normal price">{ksh(selected.total + (selected.discount || 0))}</Row>
                      <Row label="Discount">
                        <span className="font-bold text-[#0d5a2a]">− {ksh(selected.discount || 0)}</span>
                        <span className="block text-xs text-[#595959]">
                          {selected.discountNote}
                          {selected.discountBy ? " · by " + selected.discountBy : ""}
                          {selected.discountAt
                            ? " on " + short(new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi" }).format(new Date(selected.discountAt)))
                            : ""}
                        </span>
                      </Row>
                    </>
                  )}
                  <Row label="Total">
                    <strong>
                      {ksh(selected.total)}
                      {selected.deliveryManual ? " plus delivery" : ""}
                    </strong>
                    {selected.priceSetBy && (
                      <span className="block text-xs font-bold text-[#7a3e00]">
                        Price set by hand by {selected.priceSetBy} (hire {ksh(selected.hireTotal)}
                        {selected.insuranceTotal ? ", waiver " + ksh(selected.insuranceTotal) : ""})
                      </span>
                    )}
                  </Row>
                  {selected.insurer && (
                    <Row label="Insurance company">
                      <strong>{selected.insurer.company}</strong>
                      {selected.insurer.claimRef ? " · claim " + selected.insurer.claimRef : ""}
                      <span className={"block text-xs font-bold " + (insurerAuthorised(selected.insurer) ? "text-[#5f4400]" : "text-[#a50e0e]")}>
                        {insurerAuthorised(selected.insurer)
                          ? "Authorised by " + selected.insurer.authorisedBy + " (" + selected.insurer.company + "), " +
                            (selected.amountPaid >= selected.total ? "paid" : "awaiting payment")
                          : "Waiting for the company's authorisation"}
                        {selected.invoiceNumber ? " · invoice #" + selected.invoiceNumber : ""}
                      </span>
                    </Row>
                  )}
                  {selected.status !== "cancelled" && (
                    <Row label={(selected.discount || 0) > 0 ? "" : "Discount"}>
                      <DeskDiscount
                        key={selected.id + ":" + (selected.discount || 0)}
                        booking={selected}
                        onSaved={async (text) => {
                          setMessage("");
                          setNotice(text);
                          await loadBookings();
                        }}
                      />
                    </Row>
                  )}
                  <Row label="Paid so far">{ksh(selected.amountPaid)}</Row>
                  <Row label="Balance">
                    <strong className={balanceOf(selected) > 0 ? "text-[#a50e0e]" : "text-[#0d5a2a]"}>
                      {balanceOf(selected) > 0 ? ksh(balanceOf(selected)) : "Nothing owed"}
                      {selected.deliveryManual ? " plus delivery" : ""}
                    </strong>
                  </Row>
                  {holdInfo(selected).flagged && (
                    <Row label="Hold">
                      <span className="font-bold text-[#7a3e00]">
                        Unpaid for over 24 hours. Chase the customer, or release the hold if they won&apos;t be paying.
                      </span>
                    </Row>
                  )}
                  <Row label="M-Pesa code">
                    {selected.mpesaCode || "None sent yet"}
                    {selected.mpesaCode && !looksLikeMpesaCode(selected.mpesaCode) && (
                      <span className="block text-xs font-bold text-[#7a3e00]">Unusual format: check it on the statement</span>
                    )}
                    {bookingCodes(selected).some((code) => dupCodes.has(code)) && (
                      <span className="block text-xs font-bold text-[#a50e0e]">
                        This code is also on{" "}
                        {bookingCodes(selected)
                          .flatMap((code) => dupCodes.get(code) || [])
                          .filter((ref) => ref !== selected.reference)
                          .join(", ")}
                      </span>
                    )}
                  </Row>
                  {(selected.paymentLog || []).length > 0 && (
                    <Row label="Payments">
                      {(selected.paymentLog || []).map((entry, index) => (
                        <span key={index} className="block">
                          {ksh(entry.amount)}
                          {entry.code ? " · " + entry.code : ""}
                          <span className="text-xs text-[#595959]">
                            {" · "}
                            {short(new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi" }).format(new Date(entry.at)))} by {entry.by}
                          </span>
                        </span>
                      ))}
                    </Row>
                  )}
                  {selected.staffNote && <Row label="Note">{selected.staffNote}</Row>}
                  {(selected.status === "pending" || selected.status === "confirmed") && selected.pickup <= today && (
                    <Row label="Review">
                      <AskForReview key={selected.id} bookingId={selected.id} name={selected.customerName} phone={selected.phone} model={selected.model} />
                    </Row>
                  )}

                  {(selected.status === "pending" || selected.status === "confirmed" || selected.status === "quote") && (
                    <div className="mt-3 space-y-2.5">
                      <label className="block text-sm">
                        <span className="mb-1 block text-[13px] text-[#595959]">Note for the file (optional)</span>
                        <input
                          value={notes[selected.id] || ""}
                          onChange={(e) => setNotes((cur) => ({ ...cur, [selected.id]: e.target.value }))}
                          className={input}
                        />
                      </label>
                      {selected.status === "quote" && needsDeliveryPrice(selected) && (
                        <DeskQuoteDelivery
                          booking={selected}
                          category={(fleet.find((v) => v.model === selected.model)?.category as VehicleCategory) || "saloon"}
                          value={fees[selected.id] || ""}
                          onChange={(value) => setFees((cur) => ({ ...cur, [selected.id]: value }))}
                        />
                      )}
                      <div className="flex flex-wrap gap-2">
                        {selected.status === "pending" && (
                          <button
                            type="button"
                            className={btnGreen}
                            onClick={() => act(selected, "confirm", "Confirm that the full payment for " + selected.reference + " has arrived?")}
                          >
                            Confirm payment received
                          </button>
                        )}
                        {selected.status === "pending" && (
                          <button
                            type="button"
                            className={btnLight}
                            onClick={() => act(selected, "release", "Release the hold on " + (selected.plate || selected.model) + "?")}
                          >
                            Release hold
                          </button>
                        )}
                        {selected.status === "confirmed" && (
                          <button type="button" className={btnLight} onClick={() => undoConfirm(selected)}>
                            Undo payment confirmed
                          </button>
                        )}
                        {selected.status === "confirmed" && (
                          <button
                            type="button"
                            className={btnLight}
                            onClick={() => act(selected, "cancel", "Cancel " + selected.reference + " and free the vehicle?")}
                          >
                            Cancel booking
                          </button>
                        )}
                        {selected.status === "quote" && (
                          <button
                            type="button"
                            className={btnDark}
                            onClick={() =>
                              act(
                                selected,
                                "hold",
                                "Hold a " + selected.model + " for " + selected.reference + "? It stays unpaid until you confirm the full amount.",
                              )
                            }
                          >
                            Hold the vehicle
                          </button>
                        )}
                        {selected.status === "quote" && (
                          <button
                            type="button"
                            className={btnGreen}
                            onClick={() =>
                              act(
                                selected,
                                "settle",
                                "Confirm that the full payment for " + selected.reference + " has arrived, and hold a " + selected.model + "?",
                              )
                            }
                          >
                            Confirm payment received
                          </button>
                        )}
                        {selected.status === "quote" && (
                          <button
                            type="button"
                            className={btnLight}
                            onClick={() => act(selected, "dismiss", "Reject " + selected.reference + "? The vehicle will not be held.")}
                          >
                            Reject request
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </DetailBox>

                {selected.status !== "quote" && selected.status !== "cancelled" && (
                  <DetailBox title="Turnaround around this hire">
                    <div className="grid gap-2.5">
                      {[
                        before > 0
                          ? {
                              name: "Prep before hire",
                              when: bufferWhen(num(selected.pickup) - before, before),
                              color: BUFFER,
                            }
                          : null,
                        { name: "Pick-up", when: short(selected.pickup) + ", " + selected.pickTime, color: "#1a73e8" },
                        { name: "Return", when: short(selected.returnOn) + ", " + selected.retTime, color: "#188038" },
                        after > 0
                          ? {
                              name: "Clean and service after hire",
                              when: bufferWhen(num(lastHireDay(selected.pickup, selected.returnOn)) + 1, after),
                              color: BUFFER,
                            }
                          : null,
                      ]
                        .filter((step): step is { name: string; when: string; color: string } => Boolean(step))
                        .map((step) => (
                          <div key={step.name} className="flex items-start gap-2.5 text-sm">
                            <span className="mt-1.5 inline-block h-2.5 w-2.5 flex-none rounded-full" style={{ background: step.color }} />
                            <span>
                              <strong>{step.name}</strong>
                              <br />
                              <span className="text-[#595959]">{step.when}</span>
                            </span>
                          </div>
                        ))}
                    </div>
                  </DetailBox>
                )}
              </div>
            )}
          </section>
        )}

        {/* Bookings and payment status */}
        <section className={card + " mt-[22px] p-[22px]" + vis("table")}>
          <div className="mb-3.5 flex flex-wrap items-end justify-between gap-x-7 gap-y-3">
            <div>
              {sectionHead("table", "Bookings and payment status")}
              <p className="mt-1 text-sm text-[#595959]">
                Every booking is paid in full. A held booking waits for the payment until you confirm it or release the hold.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {TABLE_FILTERS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={tableFilter === item.id}
                  onClick={() => setTableFilter(item.id)}
                  className={pill + (tableFilter === item.id ? " bg-[#171717] text-white" : " bg-white text-[#171717]")}
                >
                  {item.label} ({tableCounts[item.id]})
                </button>
              ))}
            </div>
          </div>
          {open.table && (
            <>
              <DeskSourceStats refreshKey={bookings.map((b) => b.id + b.status).join()} />
              <div className="mb-3.5 flex flex-wrap items-center gap-3">
                <input
                  type="text"
                  aria-label="Search customer, vehicle or status"
                  value={tableQuery}
                  onChange={(e) => setTableQuery(e.target.value)}
                  placeholder="Search customer, vehicle or status"
                  className={search}
                />
                <label className="flex items-center gap-2 text-sm font-semibold">
                  Booked through
                  <select
                    id="tableSource"
                    value={tableSource}
                    onChange={(e) => setTableSource(e.target.value as "all" | "website" | "desk")}
                    className="min-h-[40px] rounded-lg border border-[#dadce0] bg-white px-3 text-sm"
                  >
                    <option value="all">Website and back end</option>
                    <option value="website">Website only</option>
                    <option value="desk">Back end only</option>
                  </select>
                </label>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[860px] border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-[#dadce0] text-[13px] text-[#595959]">
                      <th className="px-2 py-2 font-semibold">Vehicle</th>
                      <th className="px-2 py-2 font-semibold">Customer</th>
                      <th className="px-2 py-2 font-semibold">Collection</th>
                      <th className="px-2 py-2 font-semibold">Total due</th>
                      <th className="px-2 py-2 font-semibold">M-Pesa code</th>
                      <th className="px-2 py-2 font-semibold">Status</th>
                      <th className="px-2 py-2 font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tableRows.map((booking) => (
                      <tr key={booking.id} className="border-b border-[#eef0f2] align-top">
                        <td className="px-2 py-2.5">
                          <strong>{booking.plate ? booking.plate + " " : ""}{booking.model}</strong>
                          <span className="block text-xs text-[#595959]">{booking.reference}</span>
                        </td>
                        <td className="px-2 py-2.5">
                          {booking.customerName}
                          <span className="block text-xs text-[#595959]">{booking.phone || "No phone"}</span>
                          <SourceTag source={booking.source} />
                          <ContractTag contract={booking.contract} />
                        </td>
                        <td className="px-2 py-2.5">
                          {short(booking.pickup)}, {booking.pickTime}
                          <span className="block text-xs text-[#595959]">{booking.location}</span>
                        </td>
                        <td className="px-2 py-2.5 font-bold">
                          {ksh(booking.total)}
                          {booking.deliveryManual ? " + delivery" : ""}
                          {booking.amountPaid > 0 && balanceOf(booking) > 0 && (
                            <span className="block text-xs font-normal text-[#7a3e00]">
                              Paid {ksh(booking.amountPaid)} · balance {ksh(balanceOf(booking))}
                            </span>
                          )}
                        </td>
                        <td className="px-2 py-2.5">{booking.mpesaCode || <span className="text-[#595959]">—</span>}</td>
                        <td className="px-2 py-2.5">
                          <ChipView chip={chipFor(booking, today)} />
                        </td>
                        <td className="px-2 py-2.5">
                          <div className="flex flex-wrap gap-1.5">
                            <button type="button" className={btnLight + " min-h-[34px] px-3"} onClick={() => pick(booking.id)}>
                              Details
                            </button>
                            {booking.status === "pending" && (
                              <button
                                type="button"
                                className={btnGreen + " min-h-[34px] px-3"}
                                onClick={() => act(booking, "confirm", "Confirm that the full payment for " + booking.reference + " has arrived?")}
                              >
                                Confirm paid
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {tableRows.length === 0 && (
                <p className="mt-3 text-sm text-[#595959]">{tableQuery.trim() ? "Nothing matches your search." : "Nothing in this list."}</p>
              )}
            </>
          )}
        </section>

        {/* Payment codes */}
        <section className={card + " mt-[22px] p-[22px]" + vis("payments")}>
          <div className="mb-3.5 flex flex-wrap items-end justify-between gap-x-7 gap-y-3">
            <div>
              {sectionHead("payments", "Payments")}
              <p className="mt-1 max-w-[760px] text-sm text-[#595959]">
                M-Pesa codes sent by customers. A code shows as To check until you find the payment on the statement and
                confirm the booking. Nothing is charged on the website.
              </p>
            </div>
            <button type="button" onClick={downloadCsv} className={btnLight}>
              Download CSV
            </button>
          </div>
          {open.payments && (
            <>
              <div className="mb-4 grid gap-3.5 [grid-template-columns:repeat(auto-fit,minmax(200px,1fr))]">
                <MiniTile
                  label="Codes to check"
                  value={String(codesToCheck.length)}
                  note={ksh(codesToCheck.reduce((sum, b) => sum + b.total, 0)) + " if they all match"}
                />
                <MiniTile label="Received so far, current and upcoming" value={ksh(paidTotal)} note="Including part payments" />
                <MiniTile label="Still to collect" value={ksh(awaitingTotal)} note={plural(awaiting.length, "booking") + " held"} />
              </div>
              <DeskMatchPayment
                bookings={bookings}
                onOpen={pick}
                onRecorded={async (message) => {
                  setNotice(message);
                  await loadBookings();
                }}
              />
              <div className="mb-3.5">
                <label htmlFor="paySearch" className="mb-1.5 block text-[13px] text-[#595959]">
                  Search by name, phone, M-Pesa code or booking
                </label>
                <input
                  id="paySearch"
                  type="text"
                  value={payQuery}
                  onChange={(e) => setPayQuery(e.target.value)}
                  placeholder="For example QJK3X7AB12 or +254 700"
                  className={search + " max-w-[420px]"}
                />
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-[#dadce0] text-[13px] text-[#595959]">
                      <th className="px-2 py-2 font-semibold">Customer</th>
                      <th className="px-2 py-2 font-semibold">Booking</th>
                      <th className="px-2 py-2 font-semibold">M-Pesa code</th>
                      <th className="px-2 py-2 font-semibold">Still due</th>
                      <th className="px-2 py-2 font-semibold">Status</th>
                      <th className="px-2 py-2 font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {payRows.map((booking) => (
                      <tr key={booking.id} className="border-b border-[#eef0f2] align-top">
                        <td className="px-2 py-2.5">
                          <strong>{booking.customerName}</strong>
                          <span className="block text-xs text-[#595959]">{booking.phone || "No phone"}</span>
                        </td>
                        <td className="px-2 py-2.5">
                          <strong>{booking.reference}</strong>
                          <span className="block text-xs text-[#595959]">
                            {booking.model} · {short(booking.pickup)}
                          </span>
                        </td>
                        <td className="px-2 py-2.5">
                          <strong>{booking.mpesaCode}</strong>
                          {dupCodes.has(normaliseCode(booking.mpesaCode)) && (
                            <span className="mt-1 block w-fit rounded-[10px] border border-[#f1a9a3] bg-[#fce8e6] px-2 py-0.5 text-xs font-bold text-[#a50e0e]">
                              Also on {dupCodes.get(normaliseCode(booking.mpesaCode))!.filter((r) => r !== booking.reference).join(", ")}
                            </span>
                          )}
                          {!looksLikeMpesaCode(booking.mpesaCode) && (
                            <span className="mt-1 block w-fit rounded-[10px] border border-[#f9d46b] bg-[#feefc3] px-2 py-0.5 text-xs font-bold text-[#5f4400]">
                              Unusual format: check it
                            </span>
                          )}
                        </td>
                        <td className="px-2 py-2.5">
                          <strong>{ksh(balanceOf(booking))}</strong>
                          <span className="block text-xs text-[#595959]">
                            {booking.amountPaid > 0 ? "of " + ksh(booking.total) + " · paid " + ksh(booking.amountPaid) : "full amount"}
                          </span>
                        </td>
                        <td className="px-2 py-2.5">
                          <ChipView
                            chip={
                              booking.status === "confirmed"
                                ? { ...CHIP_PAID, label: "Confirmed" }
                                : { ...CHIP_CODE, label: "To check" }
                            }
                          />
                        </td>
                        <td className="px-2 py-2.5">
                          <div className="flex flex-wrap gap-1.5">
                            <button type="button" className={btnLight + " min-h-[34px] px-3"} onClick={() => pick(booking.id)}>
                              Open
                            </button>
                            {booking.status === "pending" && (
                              <button
                                type="button"
                                className={btnGreen + " min-h-[34px] px-3"}
                                onClick={() =>
                                  act(
                                    booking,
                                    "confirm",
                                    "Confirm that M-Pesa code " + booking.mpesaCode + " for " + ksh(booking.total) + " is on the statement?",
                                  )
                                }
                              >
                                Confirm payment
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {payRows.length === 0 && (
                <p className="mt-3 text-sm text-[#595959]">
                  {payQuery.trim() ? "No payments match your search." : "No M-Pesa codes have been sent yet."}
                </p>
              )}
            </>
          )}
        </section>


        {/* Customer log */}
        <section className={card + " mt-[22px] p-[22px]" + vis("customers")}>
          {sectionHead("customers", "Customer log")}
          <p className="mb-3.5 mt-1 max-w-[760px] text-sm text-[#595959]">
            Who hires from us, how often and how much. Customers are matched by mobile number. Open a customer to see
            their hire history.
          </p>
          {open.customers && <DeskCustomers
              bookings={bookings}
              today={today}
              licences={licences}
              onOpenBooking={pick}
              onLicenceRemoved={async (who) => {
                setNotice("Licence on file removed for " + who + ".");
                await loadBookings();
              }}
              canSetInvoiceNumbers={canSetInvoiceNumbers(signedIn)}
              canManageCompanies={canManageCompanies(signedIn)}
              onChanged={async (message) => {
                setNotice(message);
                await loadBookings();
              }}
            />}
        </section>

        {/* Performance (owners only: Homer and James). The server checks this too. */}
        {canSeePerformance(signedIn) && (
          <section className={card + " mt-[22px] p-[22px]" + vis("performance")}>
            {sectionHead("performance", "Performance")}
            <p className="mb-3.5 mt-1 max-w-[760px] text-sm text-[#595959]">
              Income, hire days and utilisation by month and by vehicle, against the 70% target. Only you and James can
              see this section.
            </p>
            {open.performance && <DeskPerformance today={today} canCorrect={canCorrectReport(signedIn)} />}
          </section>
        )}

        {/* Vehicle records */}
        <section className={card + " mt-[22px] p-[22px]" + vis("vehicles")}>
          {sectionHead("vehicles", "Vehicle records")}
          <p className="mb-3.5 mt-1 max-w-[760px] text-sm text-[#595959]">
            Make, plate, year, odometer, rates and condition notes for each vehicle, with what it is doing now. Open a
            vehicle and press Edit record to update it. When a vehicle comes back from a hire it is flagged until its record
            is updated. Past jobs lists every hire it has been out on, with fuel and mileage out and in, and notes; a
            mileage-in reading higher than the odometer updates the odometer.
          </p>
          {open.vehicles && (
            <>
              <div className="mb-3.5">
                <input
                  type="text"
                  aria-label="Search make, model, plate or year"
                  value={vehQuery}
                  onChange={(e) => setVehQuery(e.target.value)}
                  placeholder="Search make, model, plate or year"
                  className={search}
                />
              </div>
              <div className="mb-3 flex flex-wrap gap-2">
                {TYPES.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={vehType === item.id}
                    onClick={() => setVehType(item.id)}
                    className={pill + (vehType === item.id ? " bg-[#171717] text-white" : " bg-white text-[#171717]")}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              <div className="mb-3.5 flex flex-wrap gap-2">
                <button
                  type="button"
                  aria-pressed={vehFlagOnly}
                  onClick={() => setVehFlagOnly((value) => !value)}
                  className={
                    pill +
                    (vehFlagOnly
                      ? " border-[#a50e0e] bg-[#a50e0e] text-white"
                      : backFromHire.size
                        ? " border-[#f1a9a3] bg-[#fce8e6] text-[#a50e0e]"
                        : " bg-white text-[#171717]")
                  }
                >
                  Back from hire, to check ({backFromHire.size})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const next: Record<string, boolean> = {};
                    for (const c of vehCards) next[c.vehicle.id] = !allVehOpen;
                    setVehOpen((cur) => ({ ...cur, ...next }));
                  }}
                  className={pill + " bg-white text-[#171717]"}
                >
                  {allVehOpen ? "Close all records" : "Open all records"}
                </button>
              </div>
              {canManageFleet(signedIn) && (
                <DeskFleetManage
                  version={fleetVersion}
                  onChanged={async (message) => {
                    setNotice(message);
                    await loadBookings();
                  }}
                />
              )}
              <div className="grid gap-2.5 [grid-template-columns:repeat(auto-fill,minmax(min(340px,100%),1fr))]">
                {vehCards.map(({ vehicle, now, next }) => {
                  const isOpen = Boolean(vehOpen[vehicle.id]);
                  const inShop = vehicle.workshop?.inWorkshop ? vehicle.workshop : null;
                  const status: Chip = inShop
                    ? { label: "In workshop", bg: "#fff4e5", fg: "#8a4b00", bd: "#f5b971" }
                    : now
                      ? { label: "On hire now", bg: "#e8f0fe", fg: "#174ea6", bd: "#aecbfa" }
                      : { label: "Free today", bg: "#ceead6", fg: "#0d5a2a", bd: "#81c995" };
                  const shopJobs = (inShop?.jobs || [])
                    .map((j) => (j.jobNumber || "job") + (j.since ? " since " + short(j.since.slice(0, 10)) : ""))
                    .join(", ");
                  // A hire already booked on this car while it is in the workshop: staff must move it.
                  const clash = inShop && next ? next : null;
                  const fromWorkshop =
                    vehicle.workshop?.odometerKm && vehicle.km && vehicle.workshop.odometerKm === vehicle.km
                      ? "from the workshop (" + (vehicle.workshop.odometerSource || "reading") +
                        (vehicle.workshop.odometerAt ? ", " + short(vehicle.workshop.odometerAt.slice(0, 10)) : "") + ")"
                      : "";
                  const [make, ...rest] = (vehicle.make || vehicle.model).split(" ");
                  const back = backFromHire.get(vehicle.id);
                  const backNote = back
                    ? "Back from " +
                      back.booking.customerName +
                      "'s hire (" +
                      back.booking.reference +
                      ") on " +
                      short(back.booking.returnOn) +
                      " at " +
                      back.booking.retTime +
                      ". Check the vehicle, then update the odometer and notes."
                    : "";
                  return (
                    <div
                      key={vehicle.id}
                      className={
                        "self-start overflow-hidden rounded-[10px] border bg-white " +
                        (back ? "border-[#e58b84] shadow-[inset_4px_0_0_#d93025]" : "border-[#e5e5e5]")
                      }
                    >
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() => setVehOpen((cur) => ({ ...cur, [vehicle.id]: !cur[vehicle.id] }))}
                        className="flex w-full cursor-pointer items-center justify-between gap-3 bg-white px-3.5 py-3 text-left hover:bg-[#fafafa]"
                      >
                        <span className="min-w-0">
                          <strong className="block">{vehicle.make || vehicle.model}</strong>
                          <span className="text-[13px] text-[#595959]">Number plate {vehicle.plate}</span>
                          {back && (
                            <span className="mt-1 block">
                              <ChipView chip={{ label: "Back from hire: update record", bg: "#fce8e6", fg: "#a50e0e", bd: "#f1a9a3" }} />
                            </span>
                          )}
                          {clash && (
                            <span className="mt-1 block">
                              <ChipView chip={{ label: "Booked while in workshop: change the car", bg: "#fce8e6", fg: "#a50e0e", bd: "#f1a9a3" }} />
                            </span>
                          )}
                        </span>
                        <span className="flex flex-none items-center gap-2">
                          <ChipView chip={status} />
                          <span aria-hidden="true" className="text-[#595959]">
                            {isOpen ? "▲" : "▼"}
                          </span>
                        </span>
                      </button>
                      {isOpen && vehEditing === vehicle.id && (
                        <DeskVehicleEdit
                          vehicle={vehicle}
                          returnNote={backNote}
                          onClose={() => setVehEditing("")}
                          onSaved={async () => {
                            setVehEditing("");
                            setNotice(vehicle.plate + " record saved.");
                            await loadBookings();
                          }}
                        />
                      )}
                      {isOpen && vehEditing !== vehicle.id && (
                        <div className="grid gap-1.5 border-t border-[#e5e5e5] bg-[#f5f5f3] px-3.5 py-3">
                          {back && (
                            <p className="rounded-md border border-[#f1a9a3] bg-[#fce8e6] px-3 py-2 text-[13px] text-[#a50e0e]">{backNote}</p>
                          )}
                          {inShop && (
                            <p className="rounded-md border border-[#f5b971] bg-[#fff4e5] px-3 py-2 text-[13px] text-[#8a4b00]">
                              In the workshop{shopJobs ? " (" + shopJobs + ")" : ""}. It can&apos;t be hired until the workshop releases it
                              (Homer, James or Joyce can use it anyway with a reason, under Change vehicle).
                              {clash ? " " + clash.customerName + "'s hire on " + short(clash.pickup) + " is on this car: change the vehicle." : ""}
                            </p>
                          )}
                          <Row label="Make">{make}</Row>
                          <Row label="Model">{rest.join(" ")}</Row>
                          <Row label="Number plate">
                            <strong>{vehicle.plate}</strong>
                          </Row>
                          <Row label="Type">
                            {vehicle.category === "saloon" ? "Saloon" : vehicle.category === "suv" ? "SUV" : "4x4"}
                            {vehicle.seats ? " · " + vehicle.seats + " seats" : ""}
                          </Row>
                          <Row label="Fuel">{vehicle.fuel || "Not entered"}</Row>
                          <Row label="Year">
                            {vehicle.year ? vehicle.year + " (" + plural(thisYear - vehicle.year, "year") + " old)" : "Not entered"}
                          </Row>
                          <Row label="Odometer">
                            {vehicle.km ? vehicle.km.toLocaleString("en-US") + " km" : "Not entered"}
                            {fromWorkshop ? <span className="text-[#595959]"> · {fromWorkshop}</span> : null}
                          </Row>
                          <Row label="Daily rate">{vehicle.rate ? ksh(vehicle.rate) : "—"}</Row>
                          <Row label="Collision damage waiver">{vehicle.addon ? ksh(vehicle.addon) + " a day" : "—"}</Row>
                          <Row label="Now">
                            {now ? (
                              <button type="button" className="text-left underline" onClick={() => pick(now.id)}>
                                {now.customerName}, back {short(now.returnOn)}
                              </button>
                            ) : (
                              "Not on hire"
                            )}
                          </Row>
                          <Row label="Next hire">
                            {next ? (
                              <button type="button" className="text-left underline" onClick={() => pick(next.id)}>
                                {short(next.pickup)}, {next.customerName}
                              </button>
                            ) : (
                              "Nothing booked"
                            )}
                          </Row>
                          <Row label="Condition notes">
                            {vehicle.notes ? <span className="whitespace-pre-line">{vehicle.notes}</span> : <span className="text-[#595959]">None</span>}
                          </Row>
                          <Row label="Last updated">
                            {vehicle.updatedAt ? (
                              <span className="text-[#595959]">
                                {short(new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi" }).format(new Date(vehicle.updatedAt)))}
                                {vehicle.updatedBy ? " by " + vehicle.updatedBy : ""}
                              </span>
                            ) : (
                              <span className="text-[#595959]">Never</span>
                            )}
                          </Row>
                          <WorkshopHistory vehicleId={vehicle.id} className="mt-3" />
                          <VehicleInvoices
                            vehicleId={vehicle.id}
                            refresh={bookings
                              .filter((b) => b.vehicleId === vehicle.id && b.invoiceNumber)
                              .map((b) => b.invoiceNumber + "v" + (b.invoiceVersion || 1))
                              .join(",")}
                          />
                          <div className="mt-1.5">
                            <button type="button" onClick={() => setVehEditing(vehicle.id)} className={back ? btnDark : btnLight}>
                              {back ? "Update record" : "Edit record"}
                            </button>
                          </div>
                          {canManageFleet(signedIn) && (
                            <RemoveVehicle
                              vehicle={vehicle}
                              booked={Boolean(now || next)}
                              onRemoved={async (message) => {
                                setNotice(message);
                                setFleetVersion((n) => n + 1);
                                await loadBookings();
                              }}
                            />
                          )}
                          <DeskVehicleJobs
                            vehicleId={vehicle.id}
                            plate={vehicle.plate}
                            canEditDays={canSetInvoiceNumbers(signedIn)}
                            onSaved={async (text, odometerChanged) => {
                              setNotice(text);
                              if (odometerChanged) await loadBookings();
                            }}
                            onOpenBooking={(bookingId) => {
                              if (!bookings.some((b) => b.id === bookingId)) return false;
                              pick(bookingId);
                              return true;
                            }}
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              {vehCards.length === 0 && (
                <p className="mt-3 text-sm text-[#595959]">{vehQuery.trim() ? "Nothing matches your search." : "No vehicles listed."}</p>
              )}
            </>
          )}
        </section>

        <section
          className={
            "mt-[22px] grid gap-[22px] [grid-template-columns:repeat(auto-fit,minmax(min(420px,100%),1fr))]" +
            (view === "all" || view === "compare" || view === "schedule" ? "" : " hidden")
          }
        >
          {/* Paid vs awaiting */}
          <div className={card + " p-[22px]" + vis("compare")}>
            {sectionHead("compare", "Awaiting payment vs paid in full")}
            <p className="mb-3.5 mt-1 text-sm text-[#595959]">Current and upcoming hires, by whether the full amount has arrived.</p>
            {open.compare && (
              <>
                <div className="h-3.5 overflow-hidden rounded-full bg-[#f6aea9]">
                  <div className="h-full bg-[#137333]" style={{ width: collectedPct + "%" }} />
                </div>
                <div className="mt-2 flex flex-wrap justify-between gap-2 text-[13px]">
                  <span>
                    Paid {ksh(paidTotal)} ({collectedPct}%)
                  </span>
                  <span>Still to collect {ksh(awaitingTotal)}</span>
                </div>
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  <div className="rounded-[10px] border-l-4 border-[#c5221f] bg-[#f5f5f3] px-3.5 py-3">
                    <div className="text-[13px] font-bold">Awaiting payment</div>
                    <div className="text-[22px] font-bold">{plural(awaiting.length, "booking")}</div>
                    <div className="text-[13px] text-[#3f3f3f]">
                      Balance still due <strong>{ksh(awaitingTotal)}</strong>
                      <br />
                      {chase.length ? plural(chase.length, "booking") + " already at pick-up" : "None at pick-up yet"}
                    </div>
                  </div>
                  <div className="rounded-[10px] border-l-4 border-[#137333] bg-[#f5f5f3] px-3.5 py-3">
                    <div className="text-[13px] font-bold">Paid in full</div>
                    <div className="text-[22px] font-bold">{plural(paidCurrent.length, "booking")}</div>
                    <div className="text-[13px] text-[#3f3f3f]">
                      Collected <strong>{ksh(fullPaidTotal)}</strong>
                      <br />
                      Nothing due
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Cleaning schedule */}
          <div className={card + " p-[22px]" + vis("schedule")}>
            {sectionHead("schedule", "Cleaning and workshop schedule")}
            <p className="mb-3.5 mt-1 text-sm text-[#595959]">
              Next two weeks, in date order. Change the turnaround days on the calendar to see how it shifts.
            </p>
            {open.schedule && (
              <>
                <div className="mb-3">
                  <input
                    type="text"
                    aria-label="Search vehicle or task"
                    value={scheduleQuery}
                    onChange={(e) => setScheduleQuery(e.target.value)}
                    placeholder="Search vehicle or task"
                    className={search}
                  />
                </div>
                <div className="grid max-h-[420px] gap-2 overflow-y-auto pr-1">
                  {schedule.map((item, index) => (
                    <div key={index} className="flex items-start gap-2.5 rounded-lg bg-[#f5f5f3] px-3 py-2.5 text-sm">
                      <span className="mt-1.5 inline-block h-2.5 w-2.5 flex-none rounded-full" style={{ background: BUFFER }} />
                      <span>
                        <strong>{item.name}</strong> · {item.kind}
                        <br />
                        <span className="text-[13px] text-[#595959]">
                          {bufferWhen(item.s, item.len)} · {item.detail}
                        </span>
                      </span>
                    </div>
                  ))}
                </div>
                {schedule.length === 0 && (
                  <p className="text-sm text-[#595959]">
                    {scheduleQuery.trim() ? "Nothing matches your search." : "No prep or cleaning due in the next two weeks."}
                  </p>
                )}
              </>
            )}
          </div>
        </section>

        {/* Discount codes: Homer and James only */}
        {canManageDiscountCodes(signedIn) && (
          <section className={card + " mt-[22px] p-[22px]" + vis("codes")}>
            {sectionHead("codes", "Discount codes")}
            <p className="mb-3.5 mt-1 max-w-[760px] text-sm text-[#595959]">
              Write a code to share with a customer. They type it in at checkout on the hire page. Each code works once.
            </p>
            {open.codes && <DeskDiscountCodes />}
          </section>
        )}

        {/* Customer reviews */}
        <section className={card + " mt-[22px] p-[22px]" + vis("reviews")}>
          {sectionHead("reviews", "Customer reviews")}
          <p className="mb-3.5 mt-1 max-w-[760px] text-sm text-[#595959]">
            Reviews customers leave after their hire. Approve a review to show it on the hire page, or hide it. To ask a
            customer for a review, open their booking and press Ask for a review. The links below are for sending to
            customers: private feedback (only comes here) and our Google review page.
          </p>
          {/* Always mounted so the header can show how many are waiting; the list only shows when opened. */}
          <div hidden={!open.reviews}>
            {open.reviews && <DeskFeedback />}
            <DeskReviews onOpenBooking={pick} onCount={setReviewsWaiting} />
          </div>
        </section>
      </main>
      </div>
      {hover && !quick && <HoverCard hover={hover} booking={bookings.find((b) => b.id === hover.id) || null} fleetById={fleetById} today={today} />}
      {quick &&
        (() => {
          const main = bookings.find((b) => b.id === quick.id || b.extraVehicles?.some((x) => x.id === quick.id));
          if (!main) return null;
          return (
            <DeskQuickActions
              key={quick.id}
              booking={main}
              carId={quick.id}
              anchor={quick.anchor}
              canEditDays={canSetInvoiceNumbers(signedIn)}
              onClose={() => setQuick(null)}
              onOpenDetails={() => {
                setQuick(null);
                pick(quick.id);
              }}
              onChanged={async (message) => {
                setMessage("");
                setNotice(message);
                await loadBookings();
              }}
            />
          );
        })()}
    </div>
    </InvoiceNumberEditing.Provider>
  );
}

function HoverCard({
  hover,
  booking,
  fleetById,
  today,
}: {
  hover: { left: number; top: number; bottom: number };
  booking: StaffBooking | null;
  fleetById: Record<string, DeskVehicle>;
  today: string;
}) {
  if (!booking) return null;
  const vehicle = booking.vehicleId ? fleetById[booking.vehicleId] : null;
  const width = 300;
  const left = Math.max(8, Math.min(hover.left, window.innerWidth - width - 8));
  const below = hover.bottom + 190 < window.innerHeight;
  const collect = booking.deliverySummary && !booking.deliverySummary.startsWith("Collect at");
  return (
    <div
      id="cal-hover"
      role="tooltip"
      className="pointer-events-none fixed z-[60] rounded-[10px] border border-[#dadce0] bg-white px-3.5 py-3 text-[13px] leading-[1.55] text-[#171717] shadow-[0_8px_24px_rgba(0,0,0,0.18)]"
      style={{ left, width, ...(below ? { top: hover.bottom + 6 } : { bottom: window.innerHeight - hover.top + 6 }) }}
    >
      <div className="flex items-start justify-between gap-2">
        <strong className="text-sm">{booking.customerName}</strong>
        <ChipView chip={chipFor(booking, today)} />
      </div>
      <div className="text-[#595959]">
        {vehicle ? vehicle.plate + " " + (vehicle.make || vehicle.model) : booking.model} · {booking.reference}
      </div>
      <div className="mt-1.5">
        <strong>Collection:</strong> {short(booking.pickup)}, {booking.pickTime}
      </div>
      <div>
        <strong>Drop-off:</strong> {short(booking.returnOn)}, {booking.retTime}
      </div>
      <div>
        <strong>Location:</strong> {booking.location}
      </div>
      {collect && <div className="text-[#595959]">{booking.deliverySummary}</div>}
      <div className="mt-1">
        <strong>{booking.status === "confirmed" ? "Paid in full" : "Due in full"}:</strong> {ksh(booking.total)}
        {booking.deliveryManual ? " plus delivery" : ""}
        {booking.amountPaid > 0 && balanceOf(booking) > 0 && (
          <span className="block">
            <strong>Balance:</strong> {ksh(balanceOf(booking))} (paid {ksh(booking.amountPaid)})
          </span>
        )}
      </div>
    </div>
  );
}

function DeskHeader({ today, children }: { today: string; children?: React.ReactNode }) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-x-7 gap-y-3 bg-[#f5f5f3] px-[5.5%] py-3.5">
      <div className="flex items-center gap-3.5">
        <div className="flex flex-col leading-tight">
          <strong className="text-xl font-semibold tracking-[-0.01em]">Chequered Flag</strong>
          <span className="mt-[3px] text-xs tracking-[3px] text-[#595959]">FLEET DASHBOARD · STAFF VIEW</span>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[15px]">
        <span className="font-semibold">Today, {short(today)}</span>
        {children}
      </div>
    </header>
  );
}

function Stepper({ label, value, onLess, onMore }: { label: string; value: number; onLess: () => void; onMore: () => void }) {
  return (
    <div className="flex items-center gap-2 text-sm">
      <span>{label}</span>
      <button
        type="button"
        aria-label={"Quarter day less: " + label}
        onClick={onLess}
        className="h-9 w-9 cursor-pointer rounded-full border border-[#dadce0] bg-white text-lg"
      >
        −
      </button>
      <strong className="min-w-[96px] text-center">{spanText(value)}</strong>
      <button
        type="button"
        aria-label={"Quarter day more: " + label}
        onClick={onMore}
        className="h-9 w-9 cursor-pointer rounded-full border border-[#dadce0] bg-white text-lg"
      >
        +
      </button>
    </div>
  );
}

function Legend({ bg, h, label }: { bg: string; h: number; label: string }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span className="inline-block w-[22px] rounded" style={{ height: h, background: bg }} />
      {label}
    </span>
  );
}

function MiniTile({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="rounded-[10px] bg-[#f5f5f3] px-4 py-3">
      <div className="text-[13px] text-[#595959]">{label}</div>
      <div className="mt-0.5 text-[22px] font-bold tracking-[-0.02em]">{value}</div>
      <div className="text-[13px] text-[#3f3f3f]">{note}</div>
    </div>
  );
}

function DetailBox({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 rounded-[10px] bg-[#f5f5f3] px-4 py-3.5">
      <div className="mb-2 text-[13px] font-bold uppercase tracking-[1.5px] text-[#595959]">{title}</div>
      <div className="grid gap-1.5">{children}</div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[110px_minmax(0,1fr)] gap-2 text-sm">
      <span className="text-[#595959]">{label}</span>
      <span className="min-w-0">{children}</span>
    </div>
  );
}

// The hire contract check (Homer, 14 Dec 2026): signed, or still to sign (a new contract or an amendment).
function ContractTag({ contract }: { contract?: { version: number; signed: boolean } }) {
  if (!contract) return null;
  const amended = contract.version > 1;
  return (
    <span
      data-contract-tag={contract.signed ? "signed" : "unsigned"}
      className={
        "ml-1 mt-1 inline-block rounded-full px-2 py-0.5 text-[11px] font-bold " +
        (contract.signed ? "bg-[#ceead6] text-[#0d5a2a]" : "bg-[#fce8e6] text-[#a50e0e]")
      }
    >
      {contract.signed ? (amended ? "Amended contract signed" : "Contract signed") : amended ? "Amendment to sign" : "Contract to sign"}
    </span>
  );
}

// "Website" (blue) or "Back end" (grey): where the booking was made.
function SourceTag({ source }: { source?: "website" | "desk" }) {
  const desk = source === "desk";
  return (
    <span
      className={
        "mt-1 inline-block rounded-full px-2 py-0.5 text-[11px] font-bold " +
        (desk ? "bg-[#ecece8] text-[#3c3c3c]" : "bg-[#e3eefd] text-[#174ea6]")
      }
    >
      {desk ? "Back end" : "Website"}
    </span>
  );
}
