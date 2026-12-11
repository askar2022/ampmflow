import { getSession } from "@/lib/auth";
import { AIM_FLEET_LABELS, isAimSchool } from "@/lib/aim-fleet";
import { PageBusy, isNextNavigation } from "@/components/PageBusy";
import { todayKey } from "@/lib/dates";
import { prisma } from "@/lib/prisma";
import { countDeskStudents, loadDeskStudents } from "@/lib/transportation";
import { ReceptionDesk } from "./ReceptionDesk";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ student?: string; q?: string }>;
}) {
  const session = await getSession();
  if (!session) return null;
  const { student: selectedId = "", q = "" } = await searchParams;
  const query = q.trim();
  const DESK_CAP = 250;

  let school: { name: string } | null = null;
  let students: Awaited<ReturnType<typeof loadDeskStudents>>["students"] = [];
  let studentVanId: Record<string, string> = {};
  let rosterTotal = 0;
  let rosterCapped = false;

  try {
    school = await prisma.school.findUnique({
      where: { id: session.schoolId },
      select: { name: true },
    });
    rosterTotal = await countDeskStudents(session.schoolId, {
      query: query || undefined,
    });
    rosterCapped = !query && rosterTotal > DESK_CAP;
    const desk = await loadDeskStudents(session.schoolId, todayKey(), {
      query: query || undefined,
      take: rosterCapped ? DESK_CAP : undefined,
    });
    students = desk.students;
    studentVanId = desk.studentVanId;
  } catch (error) {
    if (isNextNavigation(error)) throw error;
    return <PageBusy title="Front Desk is busy" href="/dashboard" />;
  }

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
  const buses = aim
    ? AIM_FLEET_LABELS.map((label) =>
        label.replace(/^Bus\s+/i, "").trim() || label,
      )
    : fromPlans;

  let vans: { id: string; name: string }[] = [];
  let busCompanyEmail = "";

  if (!aim) {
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

  const settings = await prisma
    .$queryRaw<Array<{ busCompanyEmail: string }>>`
      SELECT "busCompanyEmail"
      FROM "SchoolSettings"
      WHERE "schoolId" = ${session.schoolId}
      LIMIT 1
    `
    .catch(() => [] as Array<{ busCompanyEmail: string }>);
  busCompanyEmail = settings[0]?.busCompanyEmail || "";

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
