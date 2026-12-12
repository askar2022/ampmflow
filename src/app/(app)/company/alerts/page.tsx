import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { isNextNavigation } from "@/components/PageBusy";
import { loadCompanySchools } from "@/lib/company-access";
import { loadLateRides } from "@/lib/late-alert";
import { loadLateAlertStaffPhones } from "@/lib/late-alert-staff";
import { LateAlertBoard } from "./LateAlertBoard";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

export default async function CompanyLateAlertPage({
  searchParams,
}: {
  searchParams: Promise<{ school?: string }>;
}) {
  const session = await getSession();
  if (!session) return null;
  if (session.role !== "BUS_COMPANY") redirect("/changes");

  const { school: wanted } = await searchParams;
  let schools: Awaited<ReturnType<typeof loadCompanySchools>> = [];
  try {
    schools = await loadCompanySchools(session);
  } catch (error) {
    if (isNextNavigation(error)) throw error;
    console.error("Company schools failed", error);
    schools = [];
  }
  const selected =
    schools.find((school) => school.id === wanted || school.slug === wanted) ||
    schools[0];
  const liveName = session.name || "Bus company";

  if (!selected) {
    return (
      <div>
        <h1 className="font-serif text-4xl text-navy">{liveName}</h1>
        <p className="mt-1 text-lg font-semibold text-navy">Late Bus Alert</p>
        <p className="mt-2 text-muted">
          No school is assigned to this login yet. Ask AMPM Flow to add the
          schools you serve.
        </p>
      </div>
    );
  }

  let rides: Awaited<ReturnType<typeof loadLateRides>>;
  let staffPhones: Awaited<ReturnType<typeof loadLateAlertStaffPhones>>;
  try {
    [rides, staffPhones] = await Promise.all([
      loadLateRides(selected.id),
      loadLateAlertStaffPhones(selected.id),
    ]);
  } catch (error) {
    if (isNextNavigation(error)) throw error;
    console.error("Company late alert failed", error);
    rides = [];
    staffPhones = { phone1: "", phone2: "" };
  }

  return (
    <LateAlertBoard
      companyName={liveName}
      schools={schools}
      schoolId={selected.id}
      schoolName={selected.name}
      rides={rides}
      staffPhone1={staffPhones.phone1}
      staffPhone2={staffPhones.phone2}
    />
  );
}
