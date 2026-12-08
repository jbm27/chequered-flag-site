import { cookies } from "next/headers";
import WorkshopHistory from "../../../../components/WorkshopHistory";
import { databaseConfigured, ensureReady, staffFromToken } from "../../../../lib/db";
import { vehicleById } from "../../../../lib/fleet";
import { redirect } from "next/navigation";

export const metadata = {
  title: "Hire car",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

const COOKIE = "cf_hire_session";

function categoryLabel(category: "saloon" | "suv" | "4x4") {
  if (category === "suv") return "SUV";
  if (category === "4x4") return "4x4";
  return "Saloon";
}

export default async function HireCarPage({ params }: { params: { id: string } }) {
  if (!databaseConfigured()) redirect("/manage");

  let staff: { username: string } | null = null;
  try {
    staff = await staffFromToken(cookies().get(COOKIE)?.value);
  } catch {
    redirect("/manage");
  }
  if (!staff) redirect("/manage");

  await ensureReady().catch(() => undefined);
  const vehicle = vehicleById(params.id);
  if (!vehicle) {
    return (
      <main className="mx-auto max-w-3xl px-5 py-10">
        <a href="/manage" className="text-sm text-neutral-600 hover:text-neutral-800">
          ← Hire desk
        </a>
        <p className="mt-6 text-sm text-neutral-700">That hire car was not found.</p>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-3xl px-5 py-10">
      <a href="/manage" className="text-sm text-neutral-600 hover:text-neutral-800">
        ← Hire desk
      </a>
      <h1 className="mt-6 text-3xl font-semibold tracking-tight">{vehicle.make || vehicle.model}</h1>
      <p className="mt-2 text-sm text-neutral-600">
        {vehicle.plate} · {categoryLabel(vehicle.category)} · {vehicle.seats} seats
      </p>
      <WorkshopHistory vehicleId={vehicle.id} />
    </main>
  );
}
