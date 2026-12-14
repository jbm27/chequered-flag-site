import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { addExtraVehicle, databaseConfigured, httpStatus, publicError, removeExtraVehicle, staffFromToken } from "../../../../../../lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const COOKIE = "cf_hire_session";

// Replacement and extra cars on a booking (Homer, 10 Dec 2026), e.g. a saloon while the hired Prado is repaired.
// POST {action: "add", bookingId, vehicleId, pickup, returnOn, pickTime, retTime, charge, note}
// POST {action: "remove", extraId}. Desk staff only.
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
    const headers = { "Cache-Control": "no-store" };
    if (body.action === "add") return NextResponse.json(await addExtraVehicle(String(body.bookingId ?? ""), body, staff.username), { headers });
    if (body.action === "remove") return NextResponse.json(await removeExtraVehicle(String(body.extraId ?? ""), staff.username), { headers });
    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  } catch (error) {
    return NextResponse.json({ error: publicError(error) }, { status: httpStatus(error) });
  }
}
