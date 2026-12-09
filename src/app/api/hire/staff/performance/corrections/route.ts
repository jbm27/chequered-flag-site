import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { canCorrectReport } from "../../../../../../lib/access";
import { databaseConfigured, httpStatus, publicError, saveReportCorrection, staffFromToken } from "../../../../../../lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const COOKIE = "cf_hire_session";

// The accountant's sheet: POST {vehicleId, day, status ("in" | "out" | "ws" | ""), income, comment} saves one
// correction to the performance figures (all empty clears it). Joyce, Homer and James only (lib/access.ts).
export async function POST(request: Request) {
  if (!databaseConfigured()) return NextResponse.json({ error: "Bookings are not connected yet." }, { status: 503 });
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "The request could not be read." }, { status: 400 });
  }
  try {
    const staff = await staffFromToken(cookies().get(COOKIE)?.value);
    if (!staff) return NextResponse.json({ error: "Sign in to the hire desk." }, { status: 401 });
    if (!canCorrectReport(staff.username)) {
      return NextResponse.json({ error: "Only Joyce, Homer and James can correct the figures." }, { status: 403 });
    }
    return NextResponse.json(await saveReportCorrection(body, staff.username), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: publicError(error) }, { status: httpStatus(error) });
  }
}
