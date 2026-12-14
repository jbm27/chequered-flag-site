import { NextResponse } from "next/server";
import { contractByToken, databaseConfigured, httpStatus, publicError, signContractByToken } from "../../../../lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The customer's hire contract signing link (Homer, 14 Dec 2026). The private token in the link is the only key.
// GET ?t=: the contract version to read. POST {t, signature}: sign it.
export async function GET(request: Request) {
  if (!databaseConfigured()) return NextResponse.json({ error: "Bookings are not connected yet." }, { status: 503 });
  try {
    const contract = await contractByToken(new URL(request.url).searchParams.get("t"));
    return NextResponse.json(contract, { headers: { "Cache-Control": "no-store, private" } });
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
    return NextResponse.json({ error: "The signature could not be read. Please try again." }, { status: 400 });
  }
  try {
    const result = await signContractByToken(body.t, body.signature);
    return NextResponse.json({ ok: true, version: result.version }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: publicError(error) }, { status: httpStatus(error) });
  }
}
