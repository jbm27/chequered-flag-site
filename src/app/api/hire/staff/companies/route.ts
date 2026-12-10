import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { canManageCompanies } from "../../../../../lib/access";
import { addDirectoryEntry, databaseConfigured, httpStatus, importDirectory, publicError, searchDirectory, setDirectoryInsurer, staffFromToken } from "../../../../../lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const COOKIE = "cf_hire_session";
const headers = { "Cache-Control": "no-store" };

// Regular customers and companies (Homer, 10 Dec 2026).
// GET ?kind=insurer|customer|all&q=: search (any desk user). POST {action: "import", file: <base64 .xlsx>}: upload the
// company list. POST {action: "add", name, insurer, kraPin, ...}: add one company by hand. POST {action: "insurer", id, insurer}: move a company into or out of the insurance company list.
// The POSTs are for Homer, James and Joyce only.
export async function GET(request: Request) {
  if (!databaseConfigured()) return NextResponse.json({ error: "Bookings are not connected yet." }, { status: 503 });
  try {
    const staff = await staffFromToken(cookies().get(COOKIE)?.value);
    if (!staff) return NextResponse.json({ error: "Sign in to the hire desk." }, { status: 401 });
    const url = new URL(request.url);
    const kind = url.searchParams.get("kind");
    const companies = await searchDirectory(url.searchParams.get("q") || "", kind === "insurer" ? "insurer" : kind === "all" ? "all" : "customer");
    return NextResponse.json({ companies }, { headers });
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
    return NextResponse.json({ error: "The file could not be read. Is it under 5 MB?" }, { status: 400 });
  }
  try {
    const staff = await staffFromToken(cookies().get(COOKIE)?.value);
    if (!staff) return NextResponse.json({ error: "Sign in to the hire desk." }, { status: 401 });
    if (!canManageCompanies(staff.username)) {
      return NextResponse.json({ error: "Only Homer, James and Joyce can change the company list." }, { status: 403 });
    }
    if (body.action === "import") {
      const base64 = String(body.file ?? "").replace(/^data:[^,]*,/, "");
      const bytes = Buffer.from(base64, "base64");
      if (bytes.length < 100 || bytes.length > 5 * 1024 * 1024) return NextResponse.json({ error: "Choose the .xlsx file (under 5 MB)." }, { status: 400 });
      return NextResponse.json(await importDirectory(bytes, staff.username), { headers });
    }
    if (body.action === "add") {
      return NextResponse.json({ company: await addDirectoryEntry(body, staff.username) }, { headers });
    }
    if (body.action === "insurer") {
      return NextResponse.json({ company: await setDirectoryInsurer(body.id, body.insurer === true, staff.username) }, { headers });
    }
    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  } catch (error) {
    return NextResponse.json({ error: publicError(error) }, { status: httpStatus(error) });
  }
}
