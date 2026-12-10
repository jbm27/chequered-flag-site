import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { canSetInvoiceNumbers } from "../../../../../lib/access";
import {
  databaseConfigured,
  httpStatus,
  invoiceSettings,
  findInvoice,
  invoicesForVehicle,
  issueInvoice,
  publicError,
  setInvoiceNumber,
  setProformaNumber,
  setNextInvoiceNumber,
  staffFromToken,
} from "../../../../../lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const COOKIE = "cf_hire_session";

// Invoices (desk → Customer log). GET: the next invoice number; GET ?vehicle=<id>: that vehicle's invoices. POST {action: "issue", bookingId}: gives the booking
// its invoice number if it has none, and returns what the invoice needs. POST {action: "setNext", value}: Homer or
// James set the next invoice number.
// POST {action: "setNumber", bookingId, value}: Homer or James change one booking's invoice number.
async function requireStaff() {
  const staff = await staffFromToken(cookies().get(COOKIE)?.value);
  if (!staff) {
    const error = new Error("Sign in to the hire desk.");
    (error as Error & { status?: number }).status = 401;
    throw error;
  }
  return staff;
}

export async function GET(request: Request) {
  if (!databaseConfigured()) return NextResponse.json({ error: "Bookings are not connected yet." }, { status: 503 });
  try {
    await requireStaff();
    // ?number=<n>: the booking with that invoice number (Customer log → Find an invoice).
    const number = new URL(request.url).searchParams.get("number");
    if (number !== null) {
      return NextResponse.json({ invoices: await findInvoice(number.slice(0, 20)) }, { headers: { "Cache-Control": "no-store" } });
    }
    // ?vehicle=<id>: every invoice made for that vehicle (Vehicle records → Invoices).
    const vehicle = new URL(request.url).searchParams.get("vehicle");
    if (vehicle !== null) {
      const invoices = await invoicesForVehicle(vehicle.trim().slice(0, 40));
      return NextResponse.json({ invoices }, { headers: { "Cache-Control": "no-store" } });
    }
    return NextResponse.json(await invoiceSettings(), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: publicError(error) }, { status: httpStatus(error) });
  }
}

export async function POST(request: Request) {
  if (!databaseConfigured()) return NextResponse.json({ error: "Bookings are not connected yet." }, { status: 503 });
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "The request could not be read." }, { status: 400 });
  }
  try {
    const staff = await requireStaff();
    if (body.action === "setNext") {
      if (!canSetInvoiceNumbers(staff.username)) {
        return NextResponse.json({ error: "Only Homer, James and Joyce can set invoice numbers." }, { status: 403 });
      }
      return NextResponse.json(await setNextInvoiceNumber(body.value, staff.username), { headers: { "Cache-Control": "no-store" } });
    }
    if (body.action === "setNumber") {
      if (!canSetInvoiceNumbers(staff.username)) {
        return NextResponse.json({ error: "Only Homer, James and Joyce can change invoice numbers." }, { status: 403 });
      }
      return NextResponse.json(await setInvoiceNumber(String(body.bookingId ?? ""), body.value, staff.username), {
        headers: { "Cache-Control": "no-store" },
      });
    }
    if (body.action === "setProforma") {
      if (!canSetInvoiceNumbers(staff.username)) {
        return NextResponse.json({ error: "Only Homer, James and Joyce can change pro-forma numbers." }, { status: 403 });
      }
      return NextResponse.json(await setProformaNumber(String(body.bookingId ?? ""), body.value, staff.username), {
        headers: { "Cache-Control": "no-store" },
      });
    }
    if (body.action === "issue") {
      return NextResponse.json(await issueInvoice(String(body.bookingId ?? ""), body.kind === "proforma" ? "proforma" : "final"), { headers: { "Cache-Control": "no-store" } });
    }
    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  } catch (error) {
    return NextResponse.json({ error: publicError(error) }, { status: httpStatus(error) });
  }
}
