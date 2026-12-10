import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { canManageFleet } from "../../../../../../lib/access";
import {
  addFleetVehicle,
  databaseConfigured,
  httpStatus,
  listRemovedVehicles,
  publicError,
  removeFleetVehicle,
  restoreFleetVehicle,
  staffFromToken,
} from "../../../../../../lib/db";
import { joinableModels } from "../../../../../../lib/fleet";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const COOKIE = "cf_hire_session";

// Add, remove and put back vehicles (desk → Vehicle records). Only the users in lib/access.ts (Homer and James).
async function requireFleetUser() {
  const staff = await staffFromToken(cookies().get(COOKIE)?.value);
  if (!staff) {
    const error = new Error("Sign in to the hire desk.");
    (error as Error & { status?: number }).status = 401;
    throw error;
  }
  if (!canManageFleet(staff.username)) {
    const error = new Error("Only Homer, James and Joyce can add or remove vehicles.");
    (error as Error & { status?: number }).status = 403;
    throw error;
  }
  return staff;
}

export async function GET() {
  if (!databaseConfigured()) return NextResponse.json({ error: "Bookings are not connected yet." }, { status: 503 });
  try {
    await requireFleetUser();
    const removed = await listRemovedVehicles();
    return NextResponse.json({ removed, models: joinableModels() }, { headers: { "Cache-Control": "no-store" } });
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
    const staff = await requireFleetUser();
    const action = String(body.action ?? "");
    let result: unknown;
    if (action === "add") {
      result = await addFleetVehicle({ model: body.model, make: body.make, plate: body.plate, year: body.year, km: body.km }, staff.username);
    } else if (action === "remove") {
      result = await removeFleetVehicle(String(body.id ?? ""), staff.username);
    } else if (action === "restore") {
      result = await restoreFleetVehicle(String(body.id ?? ""));
    } else {
      return NextResponse.json({ error: "Unknown action." }, { status: 400 });
    }
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: publicError(error) }, { status: httpStatus(error) });
  }
}
