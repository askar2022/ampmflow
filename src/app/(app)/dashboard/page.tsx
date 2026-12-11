import { getSession } from "@/lib/auth";
import { AIM_FLEET_LABELS, isAimSchool } from "@/lib/aim-fleet";
import { PageBusy, isNextNavigation } from "@/components/PageBusy";
import { prisma } from "@/lib/prisma";
import { loadStudents } from "@/lib/transportation";
import { ReceptionDesk } from "./ReceptionDesk";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ student?: string }>;
}) {
  const session = await getSession();
  if (!session) return null;
  const { student: selectedId = "" } = await searchParams;

  let school: { name: string } | null = null;
  let students: Awaited<ReturnType<typeof loadStudents>> = [];

  try {
    school = await prisma.school.findUnique({
      where: { id: session.schoolId },
      select: { name: true },
    });
    students = await loadStudents(session.schoolId);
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
  let studentVanId: Record<string, string> = {};
  let busCompanyEmail = "";

  if (!aim) {
    const [vanRows, vehicleRows] = await Promise.all([
      prisma.student
        .findMany({
          where: {
            schoolId: session.schoolId,
            active: true,
            vehicleId: { not: null },
          },
          select: { id: true, vehicleId: true },
        })
        .catch(() => [] as Array<{ id: string; vehicleId: string | null }>),
      prisma
        .$queryRaw<Array<{ id: string; name: string; vehicleType: string }>>`
          SELECT "id", "name", "vehicleType"
          FROM "TransportVehicle"
          WHERE "schoolId" = ${session.schoolId}
          ORDER BY "name"
        `
        .catch(() => [] as Array<{ id: string; name: string; vehicleType: string }>),
    ]);
    vans = vehicleRows
      .filter(
        (vehicle) =>
          vehicle.vehicleType.toUpperCase() === "VAN" ||
          /van/i.test(vehicle.name),
      )
      .map((vehicle) => ({ id: vehicle.id, name: vehicle.name }));
    studentVanId = Object.fromEntries(
      vanRows
        .filter((row) => row.vehicleId)
        .map((row) => [row.id, row.vehicleId as string]),
    );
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
