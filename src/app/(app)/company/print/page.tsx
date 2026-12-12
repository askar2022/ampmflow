import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { isNextNavigation } from "@/components/PageBusy";
import { loadCompanySchools } from "@/lib/company-access";
import { todayKey } from "@/lib/dates";
import {
  loadAllVehicleRosterDetailsHttp,
  loadVehicleRosterDetailHttp,
  loadVehicleRosterOverviewHttp,
  parseVehicleKey,
  type VehicleRosterCard,
} from "@/lib/vehicle-rosters";
import { VehicleRosters } from "@/app/(app)/print/VehicleRosters";
import { CompanyPrintSchoolPicker } from "./CompanyPrintSchoolPicker";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const EMPTY_OVERVIEW = {
  schoolName: "School",
  schoolLogoUrl: null,
  companyName: "Bus company",
  companyEmail: "",
  aimSchool: false,
  assigned: 0,
  waiting: 0,
  spedCount: 0,
  buses: [] as VehicleRosterCard[],
  vans: [] as VehicleRosterCard[],
  searchIndex: [],
};

export default async function CompanyPrintPage({
  searchParams,
}: {
  searchParams: Promise<{
    school?: string;
    v?: string;
    date?: string;
    printAll?: string;
  }>;
}) {
  const session = await getSession();
  if (!session) return null;
  if (session.role !== "BUS_COMPANY") redirect("/print");

  const { school: wanted, v, date: dateRaw, printAll: printAllRaw } =
    await searchParams;
  let schools: Awaited<ReturnType<typeof loadCompanySchools>> = [];
  try {
    schools = await loadCompanySchools(session);
  } catch (error) {
    if (isNextNavigation(error)) throw error;
    schools = [];
  }
  const selected =
    schools.find((school) => school.id === wanted || school.slug === wanted) ||
    schools[0];
  const companyName = session.name || "Bus company";

  if (!selected) {
    return (
      <div>
        <h1 className="font-serif text-4xl text-navy">{companyName}</h1>
        <p className="mt-1 text-lg font-semibold text-navy">Vehicle Rosters</p>
        <p className="mt-2 text-muted">
          No school is assigned to this login yet. Ask AMPM Flow to add the
          schools you serve.
        </p>
      </div>
    );
  }

  const date = dateRaw || todayKey();
  const printAll = printAllRaw === "1";
  const picked = parseVehicleKey(v);
  const overview =
    (await loadVehicleRosterOverviewHttp(selected.id, date).catch((error) => {
      console.error("Company vehicle roster overview failed", error);
      return null;
    })) || { ...EMPTY_OVERVIEW, schoolName: selected.name, companyName };

  const card = picked
    ? [...overview.buses, ...overview.vans].find((row) => row.key === picked.key) ||
      null
    : null;

  const allDetails = printAll
    ? (
        await loadAllVehicleRosterDetailsHttp(selected.id, date).catch((error) => {
          console.error("Company vehicle roster print-all failed", error);
          return null;
        })
      )?.details || []
    : [];

  const detail =
    !printAll && card
      ? await loadVehicleRosterDetailHttp(selected.id, card, date).catch((error) => {
          console.error("Company vehicle roster detail failed", error);
          return null;
        })
      : null;

  return (
    <div className="space-y-6">
      <div className="no-print">
        <CompanyPrintSchoolPicker
          schools={schools}
          schoolId={selected.id}
          schoolName={selected.name}
        />
      </div>
      <VehicleRosters
        overview={overview}
        detail={detail}
        allDetails={allDetails}
        date={date}
        selectedKey={picked?.key || ""}
        printAll={printAll}
        basePath="/company/print"
        extraParams={{ school: selected.id }}
        viewOnly
        showContacts
      />
    </div>
  );
}
