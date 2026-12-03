import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { databaseConfigured, deskUserFromToken, gateList, gateReviewLink, httpStatus, publicError, saveGateLog } from "../../../../lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const COOKIE = "cf_hire_session";
const headers = { "Cache-Control": "no-store, private" };

// The gate log: for the Askari login (and desk staff). Hire cars going out and coming back, and logging their
// mileage and fuel. No prices, phone numbers or payments.
//   GET                                          the cars to log
//   POST { bookingId, stage: "out" | "in", km, fuel, note }   log a car going out or coming back
//   POST { action: "reviewLink", bookingId }                 the hire's private review link, to send to the customer
export async function GET() {
  if (!databaseConfigured()) return NextResponse.json({ error: "Bookings are not connected yet." }, { status: 503 });
  try {
    const user = await deskUserFromToken(cookies().get(COOKIE)?.value);
    if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
    return NextResponse.json(await gateList(), { headers });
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
    return NextResponse.json({ error: "The log could not be read." }, { status: 400 });
  }
  try {
    const user = await deskUserFromToken(cookies().get(COOKIE)?.value);
    if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
    if (body.action === "reviewLink") return NextResponse.json(await gateReviewLink(String(body.bookingId ?? "")), { headers });
    return NextResponse.json(await saveGateLog(body, user.username), { headers });
  } catch (error) {
    return NextResponse.json({ error: publicError(error) }, { status: httpStatus(error) });
  }
}
