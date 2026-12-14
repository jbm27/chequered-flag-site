import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { bookingHistory, databaseConfigured, httpStatus, publicError, staffFromToken } from "../../../../../../lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const COOKIE = "cf_hire_session";

// Customer log → All bookings: every booking, newest pick-up first, 50 at a time. ?q= searches, ?offset= pages.
export async function GET(request: Request) {
  if (!databaseConfigured()) return NextResponse.json({ error: "Bookings are not connected yet." }, { status: 503 });
  try {
    const staff = await staffFromToken(cookies().get(COOKIE)?.value);
    if (!staff) return NextResponse.json({ error: "Sign in to the hire desk." }, { status: 401 });
    const url = new URL(request.url);
    return NextResponse.json(await bookingHistory(url.searchParams.get("q"), url.searchParams.get("offset")), {
      headers: { "Cache-Control": "no-store, private" },
    });
  } catch (error) {
    return NextResponse.json({ error: publicError(error) }, { status: httpStatus(error) });
  }
}
