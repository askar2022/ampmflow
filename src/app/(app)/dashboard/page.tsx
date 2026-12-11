import { getSession } from "@/lib/auth";
import { isAimSchool } from "@/lib/aim-fleet";
import { PageBusy, isNextNavigation } from "@/components/PageBusy";
import { todayKey } from "@/lib/dates";
import { prisma } from "@/lib/prisma";
import { companyFleetForSchool } from "@/lib/school-fleet";
import { loadDeskStudents } from "@/lib/transportation";
import { ReceptionDesk } from "./ReceptionDesk";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const DESK_CAP = 80;

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ student?: string; q?: string }>;
}) {
  const session = await getSession();
  if (!session) return null;
  const { student: selectedId = "", q = "" } = await searchParams;
  const query = q.trim();

  let school: { name: string } | null = null;
  let students: Awaited<ReturnType<typeof loadDeskStudents>>["students"] = [];
  let studentVanId: Record<string, string> = {};
  let rosterTotal = 0;
  let rosterCapped = false;
  let vans: { id: string; name: string }[] = [];
  let busCompanyEmail = "";

  try {
    const [schoolRow, desk, settings] = await Promise.all([
      prisma.school.findUnique({
        where: { id: session.schoolId },
        select: { name: true },
      }),
      loadDeskStudents(session.schoolId, todayKey(), {
        query: query || undefined,
        take: DESK_CAP,
      }),
      prisma
        .$queryRaw<Array<{ busCompanyEmail: string }>>`
          SELECT "busCompanyEmail"
          FROM "SchoolSettings"
          WHERE "schoolId" = ${session.schoolId}
          LIMIT 1
        `
        .catch(() => [] as Array<{ busCompanyEmail: string }>),
    ]);
    school = schoolRow;
    students = desk.students;
    studentVanId = desk.studentVanId;
    rosterTotal = desk.total;
    rosterCapped = rosterTotal > DESK_CAP;
    busCompanyEmail = settings[0]?.busCompanyEmail || "";
  } catch (error) {
    if (isNextNavigation(error)) throw error;
    console.error("Front Desk load failed", error);
    return <PageBusy title="Front Desk is busy" href="/dashboard" />;
  }

  const fleet = companyFleetForSchool(school?.name);
  const aim = isAimSchool(school?.name);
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

  if (fleet?.locked) {
    vans = fleet.hideVan ? [] : fleet.vans;
  } else {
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
        rosterTotal={rosterTotal}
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
