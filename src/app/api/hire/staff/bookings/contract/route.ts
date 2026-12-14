import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { contractEmailReady } from "../../../../../../lib/notify";
import { bookingContracts, contractLink, contractMessages, databaseConfigured, emailContractNow, httpStatus, publicError, signContractAtDesk, staffFromToken } from "../../../../../../lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const COOKIE = "cf_hire_session";
const headers = { "Cache-Control": "no-store" };

// A booking's hire contract on the desk (Homer, 14 Dec 2026). Desk staff only.
// GET ?id=: every version (issued first if the booking has none). POST {action: "sign", bookingId, version,
// signature}: signed on the desk screen. POST {action: "link", bookingId}: the link for the customer to sign.
// POST {action: "email", bookingId}: email the customer the link (when email sending is set up).
export async function GET(request: Request) {
  if (!databaseConfigured()) return NextResponse.json({ error: "Bookings are not connected yet." }, { status: 503 });
  try {
    const staff = await staffFromToken(cookies().get(COOKIE)?.value);
    if (!staff) return NextResponse.json({ error: "Sign in to the hire desk." }, { status: 401 });
    const id = String(new URL(request.url).searchParams.get("id") ?? "");
    const versions = await bookingContracts(id, staff.username);
    return NextResponse.json({ versions, messages: await contractMessages(id), emailReady: contractEmailReady() }, { headers });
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
    const staff = await staffFromToken(cookies().get(COOKIE)?.value);
    if (!staff) return NextResponse.json({ error: "Sign in to the hire desk." }, { status: 401 });
    const bookingId = String(body.bookingId ?? "");
    if (body.action === "sign") return NextResponse.json(await signContractAtDesk(bookingId, body.version, body.signature), { headers });
    if (body.action === "email") return NextResponse.json(await emailContractNow(bookingId, staff.username, new URL(request.url).origin), { headers });
    if (body.action === "link") return NextResponse.json(await contractLink(bookingId, staff.username), { headers });
    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  } catch (error) {
    return NextResponse.json({ error: publicError(error) }, { status: httpStatus(error) });
  }
}
