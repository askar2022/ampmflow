import { getSession } from "@/lib/auth";
import { isAimSchool } from "@/lib/aim-fleet";
import { todayKey } from "@/lib/dates";
import {
  loadBusCompanyEmailHttp,
  loadDeskOverviewHttp,
  loadSchoolNameHttp,
  loadVehiclesHttp,
  type DeskOverview,
  type DeskViewFilter,
} from "@/lib/desk-http";
import {
  companyFleetForSchool,
  fleetVanSlotId,
} from "@/lib/school-fleet";
import { loadDeskStudents } from "@/lib/transportation";
import { ReceptionDesk } from "./ReceptionDesk";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const PAGE_SIZE = 20;

const EMPTY_OVERVIEW: DeskOverview = {
  totalStudents: 0,
  activeBuses: 0,
  activeVans: 0,
  assigned: 0,
  unassigned: 0,
  spedCount: 0,
  grades: [],
  teachers: [],
  rides: [],
  pageIds: [],
  matchTotal: 0,
};

function asView(value?: string): DeskViewFilter {
  if (
    value === "assigned" ||
    value === "unassigned" ||
    value === "buses" ||
    value === "vans"
  ) {
    return value;
  }
  return "all";
}

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{
    student?: string;
    q?: string;
    grade?: string;
    teacher?: string;
    ride?: string;
    view?: string;
    page?: string;
  }>;
}) {
  const session = await getSession();
  if (!session) return null;
  const {
    student: selectedId = "",
    q = "",
    grade = "",
    teacher = "",
    ride = "",
    view: viewRaw = "",
    page: pageRaw = "",
  } = await searchParams;
  const query = q.trim();
  const view = asView(viewRaw);
  const page = Math.max(1, Number.parseInt(pageRaw, 10) || 1);
  const skip = (page - 1) * PAGE_SIZE;

  const school = await loadSchoolNameHttp(session.schoolId).catch(() => null);
  const fleet = companyFleetForSchool(school?.name);
  const aim = isAimSchool(school?.name);

  const overview =
    (await loadDeskOverviewHttp(session.schoolId, {
      query: query || undefined,
      grade: grade || undefined,
      teacher: teacher || undefined,
      ride: ride || undefined,
      view,
      take: PAGE_SIZE,
      skip,
    }).catch((error) => {
      console.error("Front Desk overview failed", error);
      return null;
    })) || EMPTY_OVERVIEW;

  let students: Awaited<ReturnType<typeof loadDeskStudents>>["students"] = [];
  let studentVanId: Record<string, string> = {};

  const pageIds = overview.pageIds;
  if (pageIds.length) {
    const desk = await loadDeskStudents(session.schoolId, todayKey(), {
      studentIds: pageIds,
      take: pageIds.length,
    }).catch((error) => {
      console.error("Front Desk page load failed", error);
      return null;
    });
    if (desk) {
      const order = new Map(pageIds.map((id, index) => [id, index]));
      students = [...desk.students].sort(
        (a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0),
      );
      studentVanId = desk.studentVanId;
    }
  } else if (!query && view === "all" && !grade && !teacher && !ride) {
    const desk = await loadDeskStudents(session.schoolId, todayKey(), {
      take: PAGE_SIZE,
      skip,
    }).catch((error) => {
      console.error("Front Desk load failed", error);
      return null;
    });
    if (desk) {
      students = desk.students;
      studentVanId = desk.studentVanId;
    }
  }

  let profileStudent: (typeof students)[number] | null =
    students.find((row) => row.id === selectedId) || null;
  if (selectedId && !profileStudent) {
    const extra = await loadDeskStudents(session.schoolId, todayKey(), {
      studentIds: [selectedId],
    }).catch(() => null);
    if (extra?.students[0]) {
      profileStudent = extra.students[0];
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
  if (fleet?.locked && vans.length && Object.keys(studentVanId).length) {
    const vehicles =
      (await loadVehiclesHttp(session.schoolId).catch(() => null)) || [];
    if (vehicles.length) {
      const byId = new Map(vehicles.map((vehicle) => [vehicle.id, vehicle]));
      const remapped: Record<string, string> = {};
      for (const [studentId, vehicleId] of Object.entries(studentVanId)) {
        const vehicle = byId.get(vehicleId);
        remapped[studentId] =
          (vehicle ? fleetVanSlotId(vehicle.name, fleet) : "") || vehicleId;
      }
      studentVanId = remapped;
    }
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
        profileStudent={profileStudent}
        serverQuery={query}
        serverGrade={grade}
        serverTeacher={teacher}
        serverRide={ride}
        serverView={view}
        page={page}
        pageSize={PAGE_SIZE}
        matchTotal={overview.matchTotal}
        overview={overview}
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
