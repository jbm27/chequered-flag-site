import { NextResponse } from "next/server";
import { deskOriginFromRequest } from "../../../../../lib/mail";
import { databaseConfigured, httpStatus, publicError, requestStaffPasswordReset } from "../../../../../lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!databaseConfigured()) {
    return NextResponse.json({ error: "Bookings are not connected yet." }, { status: 503 });
  }
  let body: { email?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "The reset request could not be read." }, { status: 400 });
  }
  try {
    const result = await requestStaffPasswordReset(body.email, deskOriginFromRequest(request));
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: publicError(error) }, { status: httpStatus(error) });
  }
}
