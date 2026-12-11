import { getSession } from "@/lib/auth";
import { isAimSchool } from "@/lib/aim-fleet";
import { todayKey } from "@/lib/dates";
import {
  loadBusCompanyEmailHttp,
  loadSchoolNameHttp,
} from "@/lib/desk-http";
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

  const school = await loadSchoolNameHttp(session.schoolId).catch(() => null);
  const fleet = companyFleetForSchool(school?.name);
  const aim = isAimSchool(school?.name);

  let students: Awaited<ReturnType<typeof loadDeskStudents>>["students"] = [];
  let studentVanId: Record<string, string> = {};
  let rosterCapped = false;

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

  const busCompanyEmail = await loadBusCompanyEmailHttp(session.schoolId).catch(
    () => "",
  );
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
  const vans = fleet?.locked
    ? fleet.hideVan
      ? []
      : fleet.vans
    : [];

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
