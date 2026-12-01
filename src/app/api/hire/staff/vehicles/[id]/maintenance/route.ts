import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { databaseConfigured, httpStatus, publicError, staffFromToken } from "../../../../../../../lib/db";
import { vehicleById } from "../../../../../../../lib/fleet";
import { maintenanceForPlate } from "../../../../../../../lib/workshopMaintenance";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const COOKIE = "cf_hire_session";

async function requireStaff() {
  const staff = await staffFromToken(cookies().get(COOKIE)?.value);
  if (!staff) {
    const error = new Error("Sign in to the hire desk.");
    (error as Error & { status?: number }).status = 401;
    throw error;
  }
  return staff;
}

export async function GET(_request: Request, { params }: { params: { id: string } }) {
  if (!databaseConfigured()) {
    return NextResponse.json({ error: "Bookings are not connected yet." }, { status: 503 });
  }
  try {
    await requireStaff();
    const vehicle = vehicleById(params.id);
    if (!vehicle) {
      return NextResponse.json({ error: "That hire car was not found." }, { status: 404 });
    }
    const history = await maintenanceForPlate(vehicle.plate);
    return NextResponse.json(history, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: publicError(error) }, { status: httpStatus(error) });
  }
}
