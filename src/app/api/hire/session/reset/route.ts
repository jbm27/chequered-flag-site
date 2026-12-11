import { NextResponse } from "next/server";
import {
  databaseConfigured,
  httpStatus,
  passwordResetTokenOk,
  publicError,
  resetStaffPasswordWithToken,
} from "../../../../../lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!databaseConfigured()) {
    return NextResponse.json({ ok: false, error: "Bookings are not connected yet." }, { status: 503 });
  }
  const token = new URL(request.url).searchParams.get("token") || "";
  try {
    const ok = await passwordResetTokenOk(token);
    return NextResponse.json({ ok }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ ok: false, error: publicError(error) }, { status: httpStatus(error) });
  }
}

export async function POST(request: Request) {
  if (!databaseConfigured()) {
    return NextResponse.json({ error: "Bookings are not connected yet." }, { status: 503 });
  }
  let body: { token?: string; password?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "The new password could not be read." }, { status: 400 });
  }
  try {
    const result = await resetStaffPasswordWithToken(body.token, String(body.password || ""));
    return NextResponse.json({ username: result.username }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: publicError(error) }, { status: httpStatus(error) });
  }
}
