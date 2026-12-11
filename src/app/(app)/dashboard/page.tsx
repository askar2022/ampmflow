import { getSession } from "@/lib/auth";
import { isAimSchool } from "@/lib/aim-fleet";
import { todayKey } from "@/lib/dates";
import {
  loadBusCompanyEmailHttp,
  loadSchoolNameHttp,
} from "@/lib/desk-http";
import { prisma } from "@/lib/prisma";
import { companyFleetForSchool } from "@/lib/school-fleet";
import { loadDeskStudents } from "@/lib/transportation";
import { ReceptionDesk } from "./ReceptionDesk";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const DESK_CAP = 40;
const SEARCH_CAP = 40;

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ student?: string; q?: string }>;
}) {
  const session = await getSession();
  if (!session) return null;
  const { student: selectedId = "", q = "" } = await searchParams;
  const query = q.trim();
  const cap = query ? SEARCH_CAP : DESK_CAP;

  const school =
    (await loadSchoolNameHttp(session.schoolId).catch(() => null)) ||
    (await prisma.school
      .findUnique({
        where: { id: session.schoolId },
        select: { name: true },
      })
      .catch(() => null));
  const fleet = companyFleetForSchool(school?.name);
  const aim = isAimSchool(school?.name);

  let students: Awaited<ReturnType<typeof loadDeskStudents>>["students"] = [];
  let studentVanId: Record<string, string> = {};
  let rosterCapped = false;
  let busCompanyEmail = "";

  const desk = await loadDeskStudents(session.schoolId, todayKey(), {
    query: query || undefined,
    take: cap,
  }).catch((error) => {
    console.error("Front Desk load failed", error);
    return null;
  });
  if (desk) {
    students = desk.students;
    studentVanId = desk.studentVanId;
    rosterCapped = !query && students.length >= DESK_CAP;
  }

  if (selectedId && !students.some((row) => row.id === selectedId)) {
    const extra = await loadDeskStudents(session.schoolId, todayKey(), {
      studentIds: [selectedId],
    }).catch(() => null);
    if (extra?.students[0]) {
      students = [extra.students[0], ...students];
      studentVanId = { ...extra.studentVanId, ...studentVanId };
    }
  }

  busCompanyEmail =
    (await loadBusCompanyEmailHttp(session.schoolId).catch(() => "")) ||
    (
      await prisma
        .$queryRaw<Array<{ busCompanyEmail: string }>>`
          SELECT "busCompanyEmail"
          FROM "SchoolSettings"
          WHERE "schoolId" = ${session.schoolId}
          LIMIT 1
        `
        .catch(() => [] as Array<{ busCompanyEmail: string }>)
    )[0]?.busCompanyEmail ||
    "";

  const fromPlans = [
    ...new Set(
      students.flatMap((row) =>
        [row.am.busNumber, row.pm.busNumber].filter(
          (value): value is string => Boolean(value),
        ),
      ),
    ),
  ];
  const buses = fleet?.buses ?? fromPlans;
  let vans: { id: string; name: string }[] = fleet?.locked
    ? fleet.hideVan
      ? []
      : fleet.vans
    : [];
  if (!fleet?.locked) {
    const vehicleRows = await prisma
      .$queryRaw<Array<{ id: string; name: string; vehicleType: string }>>`
        SELECT "id", "name", "vehicleType"
        FROM "TransportVehicle"
        WHERE "schoolId" = ${session.schoolId}
        ORDER BY "name"
      `
      .catch(
        () => [] as Array<{ id: string; name: string; vehicleType: string }>,
      );
    vans = vehicleRows
      .filter(
        (vehicle) =>
          vehicle.vehicleType.toUpperCase() === "VAN" ||
          /van/i.test(vehicle.name),
      )
      .map((vehicle) => ({ id: vehicle.id, name: vehicle.name }));
  }

  return (
    <div>
      <ReceptionDesk
        students={students}
        buses={buses}
        vans={vans}
        aimSchool={aim}
        studentVanId={studentVanId}
        busCompanyEmail={busCompanyEmail}
        initialStudentId={selectedId}
        serverQuery={query}
        rosterTotal={students.length}
        rosterCapped={rosterCapped}
        canPermanent={
          session.role === "ADMINISTRATOR" || session.role === "COORDINATOR"
        }
        canSeeEmergency={
          session.role === "ADMINISTRATOR" ||
          session.role === "COORDINATOR" ||
          session.role === "FRONT_DESK"
        }
      />
    </div>
  );
}
