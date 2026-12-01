import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { canSeePerformance } from "../../../../../../lib/access";
import { databaseConfigured, httpStatus, publicError, staffFromToken } from "../../../../../../lib/db";
import { dayNumber } from "../../../../../../lib/hire";
import { fleetMaintenanceCost } from "../../../../../../lib/workshopMaintenance";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const COOKIE = "cf_hire_session";

function isoDate(value: string | null) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value) || dayNumber(value) === null) return null;
  return value;
}

// Workshop invoice total for the hire fleet in a date range. Owners only, same as the performance section.
export async function GET(request: Request) {
  if (!databaseConfigured()) {
    return NextResponse.json({ error: "Bookings are not connected yet." }, { status: 503 });
  }
  try {
    const staff = await staffFromToken(cookies().get(COOKIE)?.value);
    if (!staff) return NextResponse.json({ error: "Sign in to the hire desk." }, { status: 401 });
    if (!canSeePerformance(staff.username)) {
      return NextResponse.json({ error: "Performance is only available to the owners." }, { status: 403 });
    }
    const url = new URL(request.url);
    const from = isoDate(url.searchParams.get("from"));
    const to = isoDate(url.searchParams.get("to"));
    if (!from || !to || from > to) {
      return NextResponse.json({ error: "Choose a start date and an end date." }, { status: 400 });
    }
    const span = dayNumber(to)! - dayNumber(from)! + 1;
    if (span > 366) {
      return NextResponse.json({ error: "Choose a period of up to a year." }, { status: 400 });
    }
    const cost = await fleetMaintenanceCost(from, to);
    return NextResponse.json({ ...cost, from, to }, { headers: { "Cache-Control": "no-store, private" } });
  } catch (error) {
    return NextResponse.json({ error: publicError(error) }, { status: httpStatus(error) });
  }
}
