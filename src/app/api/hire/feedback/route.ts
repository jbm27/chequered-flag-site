import crypto from "crypto";
import { NextResponse } from "next/server";
import { databaseConfigured, httpStatus, publicError, saveCustomerFeedback } from "../../../../lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Private feedback from /feedback. It only goes to the hire desk: never published, never sent to Google.
export async function POST(request: Request) {
  if (!databaseConfigured()) {
    return NextResponse.json({ error: "Feedback can't be sent right now. Please call or WhatsApp us." }, { status: 503 });
  }
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Your message could not be read." }, { status: 400 });
  }
  // A hidden field people can't see: anything in it means an automated sender, so it's quietly dropped.
  if (String(body.website ?? "").trim()) return NextResponse.json({ ok: true });
  try {
    const forwarded = request.headers.get("x-forwarded-for") || "";
    const sender = crypto
      .createHash("sha256")
      .update("feedback|" + (forwarded.split(",")[0] || "").trim() + "|" + (request.headers.get("user-agent") || ""))
      .digest("hex")
      .slice(0, 32);
    return NextResponse.json(await saveCustomerFeedback(body, sender), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: publicError(error) }, { status: httpStatus(error) });
  }
}
