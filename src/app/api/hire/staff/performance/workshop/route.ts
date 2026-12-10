import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { canSeePerformance } from "../../../../../../lib/access";
import { databaseConfigured, httpStatus, publicError, staffFromToken } from "../../../../../../lib/db";
import { todayNairobi } from "../../../../../../lib/hire";
import { fleetWorkshopDays } from "../../../../../../lib/workshopMaintenance";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const COOKIE = "cf_hire_session";

// Days each hire car spent in the workshop in one year ("ws" in the monthly report). Read from the workshop
// system's job cards; owners only, same as the performance section.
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
    const raw = Number(new URL(request.url).searchParams.get("year"));
    const thisYear = new Date().getUTCFullYear();
    const year = Number.isInteger(raw) && raw >= 2020 && raw <= thisYear + 1 ? raw : thisYear;
    const days = await fleetWorkshopDays(year + "-01-01", year + "-12-31", todayNairobi());
    return NextResponse.json({ year, ...days }, { headers: { "Cache-Control": "no-store, private" } });
  } catch (error) {
    return NextResponse.json({ error: publicError(error) }, { status: httpStatus(error) });
  }
}
