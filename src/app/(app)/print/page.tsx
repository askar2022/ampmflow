import { getSession } from "@/lib/auth";
import { todayKey } from "@/lib/dates";
import {
  loadVehicleRosterDetailHttp,
  loadVehicleRosterOverviewHttp,
  loadAllVehicleRosterDetailsHttp,
  parseVehicleKey,
  type VehicleRosterCard,
} from "@/lib/vehicle-rosters";
import { VehicleRosters } from "./VehicleRosters";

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

export default async function PrintPage({
  searchParams,
}: {
  searchParams: Promise<{ v?: string; date?: string; printAll?: string }>;
}) {
  const session = await getSession();
  if (!session) return null;
  const { v, date: dateRaw, printAll: printAllRaw } = await searchParams;
  const date = dateRaw || todayKey();
  const printAll = printAllRaw === "1";
  const selected = parseVehicleKey(v);

  const overview =
    (await loadVehicleRosterOverviewHttp(session.schoolId, date).catch(
      (error) => {
        console.error("Vehicle roster overview failed", error);
        return null;
      },
    )) || EMPTY_OVERVIEW;

  const card = selected
    ? [...overview.buses, ...overview.vans].find((row) => row.key === selected.key) ||
      ({
        key: selected.key,
        kind: selected.kind,
        id: selected.id,
        name: selected.kind === "bus" ? `Bus ${selected.id}` : selected.id,
        driverName: "",
        driverPhone: "",
        amCount: 0,
        pmCount: 0,
        uniqueCount: 0,
      } satisfies VehicleRosterCard)
    : null;

  const allDetails = printAll
    ? (
        await loadAllVehicleRosterDetailsHttp(session.schoolId, date).catch(
          (error) => {
            console.error("Vehicle roster print-all failed", error);
            return null;
          },
        )
      )?.details || []
    : [];

  const detail =
    !printAll && card
      ? await loadVehicleRosterDetailHttp(session.schoolId, card, date).catch(
          (error) => {
            console.error("Vehicle roster detail failed", error);
            return null;
          },
        )
      : printAll
        ? allDetails[0] || null
        : null;

  return (
    <VehicleRosters
      overview={overview}
      detail={printAll ? null : detail}
      allDetails={allDetails}
      date={date}
      selectedKey={selected?.key || ""}
      printAll={printAll}
      basePath="/print"
      showContacts={session.role !== "TEACHER"}
    />
  );
}
