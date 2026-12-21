import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  createStaff,
  databaseConfigured,
  httpStatus,
  listStaff,
  publicError,
  setStaffEmail,
  setStaffPassword,
  staffFromToken,
} from "../../../../../lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const COOKIE = "cf_hire_session";

async function requireStaff() {
  const token = cookies().get(COOKIE)?.value;
  const staff = await staffFromToken(token);
  if (!staff) {
    const error = new Error("Sign in to the hire desk.");
    (error as Error & { status?: number }).status = 401;
    throw error;
  }
  return { ...staff, token };
}

export async function GET() {
  if (!databaseConfigured()) {
    return NextResponse.json({ error: "Bookings are not connected yet." }, { status: 503 });
  }
  try {
    await requireStaff();
    const team = await listStaff();
    return NextResponse.json({ team }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: publicError(error) }, { status: httpStatus(error) });
  }
}

export async function POST(request: Request) {
  if (!databaseConfigured()) {
    return NextResponse.json({ error: "Bookings are not connected yet." }, { status: 503 });
  }
  let body: { username?: string; password?: string; role?: string; email?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "The new sign-in could not be read." }, { status: 400 });
  }
  try {
    await requireStaff();
    const member = await createStaff(String(body.username || ""), String(body.password || ""), body.role, body.email);
    const team = await listStaff();
    return NextResponse.json({ username: member.username, team }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: publicError(error) }, { status: httpStatus(error) });
  }
}

// Set a new password and/or recovery email for an existing team member.
export async function PATCH(request: Request) {
  if (!databaseConfigured()) {
    return NextResponse.json({ error: "Bookings are not connected yet." }, { status: 503 });
  }
  let body: { username?: string; password?: string; email?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "The update could not be read." }, { status: 400 });
  }
  try {
    const staff = await requireStaff();
    const username = String(body.username || "");
    const hasPassword = body.password !== undefined && String(body.password) !== "";
    const hasEmail = body.email !== undefined && String(body.email).trim() !== "";
    if (!hasPassword && !hasEmail) {
      return NextResponse.json({ error: "Enter a new password or a recovery email." }, { status: 400 });
    }
    let memberUsername = username.trim().toLowerCase();
    if (hasPassword) {
      const keepToken = username.trim().toLowerCase() === staff.username ? staff.token : undefined;
      const member = await setStaffPassword(username, String(body.password || ""), keepToken);
      memberUsername = member.username;
    }
    if (hasEmail) {
      const member = await setStaffEmail(memberUsername || username, body.email);
      memberUsername = member.username;
    }
    const team = await listStaff();
    return NextResponse.json({ username: memberUsername, team }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: publicError(error) }, { status: httpStatus(error) });
  }
}
