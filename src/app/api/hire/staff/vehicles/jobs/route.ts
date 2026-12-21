import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { canSetInvoiceNumbers } from "../../../../../../lib/access";
import { databaseConfigured, httpStatus, listVehicleJobs, moveJobDates, publicError, saveVehicleJob, setDaysCharged, staffFromToken } from "../../../../../../lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const COOKIE = "cf_hire_session";
const headers = { "Cache-Control": "no-store, private" };

// Past jobs on a vehicle (Vehicle records on the desk). Needs a desk session.
//   GET  ?id=<vehicle id>   every hire the vehicle has been out on, newest first, with its fuel/mileage log
//   POST { bookingId, vehicleId, fuelOut, fuelIn, kmOut, kmIn, notes }   enter or correct a job's log
//   POST { action: "daysCharged", bookingId, days, note }   fewer days charged than the car was out (changes the
//        charge and the invoice, so only those who can change invoice numbers: Homer, James and Joyce)
//   POST { action: "moveDates", bookingId, pickup, returnOn, pickTime, retTime, check?, approve?, note? }   move
//        the job's dates (check: just report the clashes and new charge); the same people
export async function GET(request: Request) {
  if (!databaseConfigured()) return NextResponse.json({ error: "Bookings are not connected yet." }, { status: 503 });
  try {
    const staff = await staffFromToken(cookies().get(COOKIE)?.value);
    if (!staff) return NextResponse.json({ error: "Sign in to the hire desk." }, { status: 401 });
    const id = new URL(request.url).searchParams.get("id") || "";
    return NextResponse.json({ jobs: await listVehicleJobs(id) }, { headers });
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
    return NextResponse.json({ error: "The job details could not be read." }, { status: 400 });
  }
  try {
    const staff = await staffFromToken(cookies().get(COOKIE)?.value);
    if (!staff) return NextResponse.json({ error: "Sign in to the hire desk." }, { status: 401 });
    if (body.action === "daysCharged") {
      if (!canSetInvoiceNumbers(staff.username)) {
        return NextResponse.json({ error: "Only Homer, James and Joyce can change the days charged." }, { status: 403 });
      }
      return NextResponse.json(await setDaysCharged(body, staff.username), { headers });
    }
    if (body.action === "moveDates") {
      if (!canSetInvoiceNumbers(staff.username)) {
        return NextResponse.json({ error: "Only Homer, James and Joyce can move a job's dates here." }, { status: 403 });
      }
      return NextResponse.json(await moveJobDates(body, staff.username), { headers });
    }
    return NextResponse.json(await saveVehicleJob(body, staff.username), { headers });
  } catch (error) {
    return NextResponse.json({ error: publicError(error) }, { status: httpStatus(error) });
  }
}
