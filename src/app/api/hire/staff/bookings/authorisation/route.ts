import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  databaseConfigured,
  httpStatus,
  publicError,
  readInsurerAuthorisation,
  saveInsurerAuthorisation,
  staffFromToken,
} from "../../../../../../lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const COOKIE = "cf_hire_session";

// The insurance company's authorisation for a booking (a letter, email or LPO as a PDF or photo). Desk staff only.
async function requireStaff() {
  const staff = await staffFromToken(cookies().get(COOKIE)?.value);
  if (!staff) {
    const error = new Error("Sign in to the hire desk.");
    (error as Error & { status?: number }).status = 401;
    throw error;
  }
  return staff;
}

export async function GET(request: Request) {
  if (!databaseConfigured()) return NextResponse.json({ error: "Bookings are not connected yet." }, { status: 503 });
  try {
    await requireStaff();
    const file = await readInsurerAuthorisation(new URL(request.url).searchParams.get("id") || "");
    const safeName = file.name.replace(/[^A-Za-z0-9._ -]/g, "_") || "authorisation";
    return new NextResponse(new Uint8Array(file.bytes), {
      headers: {
        "Content-Type": file.mime,
        "Content-Disposition": 'inline; filename="' + safeName + '"',
        "Cache-Control": "no-store, private",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return NextResponse.json({ error: publicError(error) }, { status: httpStatus(error) });
  }
}

export async function POST(request: Request) {
  if (!databaseConfigured()) return NextResponse.json({ error: "Bookings are not connected yet." }, { status: 503 });
  try {
    const staff = await requireStaff();
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return NextResponse.json({ error: "The file could not be read." }, { status: 400 });
    }
    const file = form.get("file");
    if (!(file instanceof Blob)) return NextResponse.json({ error: "Choose a file to attach." }, { status: 400 });
    const name = (file as File).name || "authorisation";
    let mime = file.type;
    if (!mime && /\.pdf$/i.test(name)) mime = "application/pdf";
    if (!mime && /\.hei[cf]$/i.test(name)) mime = "image/heic";
    const result = await saveInsurerAuthorisation(
      String(form.get("id") ?? ""),
      { bytes: Buffer.from(await file.arrayBuffer()), mime, name },
      staff.username,
    );
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: publicError(error) }, { status: httpStatus(error) });
  }
}
