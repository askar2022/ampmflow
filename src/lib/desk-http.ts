import { displayTeacherName, formatAddress, locationFor } from "./format";
import { supabaseAdmin } from "./supabase-admin";
import type {
  Destination,
  EffectiveStudent,
  PlanSnapshot,
  TransportType,
  Trip,
} from "./types";

type StudentRow = {
  id: string;
  studentId?: string;
  firstName?: string;
  lastName?: string;
  grade?: string;
  parentName?: string;
  parentPhone?: string;
  parentPhone2?: string;
  parentEmail?: string;
  emergencyName?: string;
  emergencyPhone?: string;
  notes?: string;
  enrollmentSource?: string;
  classroomId?: string;
  vehicleId?: string | null;
  homeAddressId?: string | null;
  daycareId?: string | null;
};

type PlanRow = {
  studentId: string;
  trip: string;
  type?: string | null;
  destination?: string | null;
  waitingForAssignment?: boolean;
  notes?: string | null;
  pickupTime?: string | null;
  busRouteId?: string | null;
  daycareId?: string | null;
  durationType?: string | null;
};

function safeNeedle(raw: string) {
  return raw.replace(/[%_,()]/g, " ").trim();
}

function displayParentName(name: string, email = "") {
  const clean = name.trim();
  if (clean && clean !== "—") return clean;
  const local = email.split("@")[0] || "";
  const parts = local.split(/[._-]+/).filter(Boolean);
  if (!parts.length) return "";
  return parts
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(" ");
}

function emptyPlan(trip: Trip): PlanSnapshot {
  return {
    trip,
    type: null,
    destination: null,
    busNumber: null,
    daycareName: null,
    customAddress: null,
    waitingForAssignment: false,
    notes: "",
    pickupTime: "",
    source: "MISSING",
    location: "See coordinator",
  };
}

function asPlan(
  trip: Trip,
  row?: PlanRow,
  busNumber?: string | null,
  daycareName?: string | null,
  source: PlanSnapshot["source"] = "PERMANENT",
): PlanSnapshot {
  if (!row) return emptyPlan(trip);
  const type = (row.type as TransportType) || null;
  const plan: PlanSnapshot = {
    trip,
    type,
    destination: (row.destination as Destination) || null,
    busNumber: busNumber || null,
    daycareName: daycareName || null,
    customAddress: null,
    waitingForAssignment: Boolean(row.waitingForAssignment),
    notes: row.notes || "",
    pickupTime: row.pickupTime || "",
    source,
    location: type === "PARENT" ? "Parent pickup area" : "Bus loading area",
  };
  plan.location = locationFor(plan);
  return plan;
}

const STUDENT_SELECTS = [
  "id, studentId, firstName, lastName, grade, parentName, parentPhone, parentPhone2, parentEmail, emergencyName, emergencyPhone, notes, enrollmentSource, classroomId, vehicleId, homeAddressId, daycareId, active",
  "id, studentId, firstName, lastName, grade, parentName, parentPhone, classroomId, vehicleId, homeAddressId, daycareId, active",
  "id, studentId, firstName, lastName, grade, parentName, parentPhone, classroomId, homeAddressId, daycareId",
  "id, firstName, lastName, grade, classroomId",
];

async function fetchStudentRows(
  schoolId: string,
  options: {
    query?: string;
    studentIds?: string[];
    take?: number;
    skip?: number;
  },
): Promise<StudentRow[] | null> {
  const db = supabaseAdmin();
  if (!db) return null;
  const take = options.take ?? 40;
  const skip = options.skip ?? 0;
  const from = skip;
  const to = skip + Math.max(take, 1) - 1;
  const needle = options.query ? safeNeedle(options.query) : "";

  for (const columns of STUDENT_SELECTS) {
    for (const useActive of [true, false]) {
      let list = db
        .from("Student")
        .select(columns)
        .eq("schoolId", schoolId)
        .order("lastName", { ascending: true })
        .range(from, to);
      if (useActive) list = list.eq("active", true);
      if (options.studentIds?.length) list = list.in("id", options.studentIds);
      if (needle) {
        list = list.or(
          `firstName.ilike.%${needle}%,lastName.ilike.%${needle}%,studentId.ilike.%${needle}%`,
        );
      }
      const { data, error } = await list;
      if (error) {
        console.error(
          "Supabase student list failed",
          useActive ? "active" : "all",
          error.message,
        );
        break;
      }
      const rows = (data || []) as unknown as StudentRow[];
      if (rows.length || !useActive) return rows;
    }
  }
  return null;
}

export async function loadDeskStudentsHttp(
  schoolId: string,
  options: {
    query?: string;
    studentIds?: string[];
    take?: number;
    skip?: number;
  } = {},
): Promise<{
  students: EffectiveStudent[];
  studentVanId: Record<string, string>;
  total: number;
} | null> {
  const db = supabaseAdmin();
  if (!db) return null;

  const rows = await fetchStudentRows(schoolId, options);
  const studentVanId: Record<string, string> = {};
  if (!rows) return null;
  if (!rows.length) {
    return { students: [], studentVanId, total: 0 };
  }

  const ids = rows.map((row) => row.id);
  const classroomIds = [
    ...new Set(rows.map((row) => row.classroomId).filter(Boolean)),
  ] as string[];
  const addressIds = [
    ...new Set(rows.map((row) => row.homeAddressId).filter(Boolean)),
  ] as string[];
  const daycareIds = [
    ...new Set(rows.map((row) => row.daycareId).filter(Boolean)),
  ] as string[];

  const settle = <T,>(
    run: PromiseLike<{ data: T[] | null }>,
  ): Promise<{ data: T[] }> =>
    Promise.resolve(run)
      .then((result) => ({ data: result.data || [] }))
      .catch(() => ({ data: [] as T[] }));

  const [classrooms, teachers, addresses, daycares, assignmentResult, routes] =
    await Promise.all([
      classroomIds.length
        ? settle<{ id: string; name: string }>(
            db.from("Classroom").select("id, name").in("id", classroomIds),
          )
        : Promise.resolve({ data: [] as Array<{ id: string; name: string }> }),
      classroomIds.length
        ? settle<{ classroomId: string; name: string; email: string }>(
            db
              .from("Teacher")
              .select("classroomId, name, email")
              .in("classroomId", classroomIds),
          )
        : Promise.resolve({
            data: [] as Array<{
              classroomId: string;
              name: string;
              email: string;
            }>,
          }),
      addressIds.length
        ? settle<{
            id: string;
            line1: string;
            city: string;
            state: string;
            zip: string;
          }>(
            db
              .from("Address")
              .select("id, line1, city, state, zip")
              .in("id", addressIds),
          )
        : Promise.resolve({
            data: [] as Array<{
              id: string;
              line1: string;
              city: string;
              state: string;
              zip: string;
            }>,
          }),
      daycareIds.length
        ? settle<{ id: string; name: string; phone: string }>(
            db.from("Daycare").select("id, name, phone").in("id", daycareIds),
          )
        : Promise.resolve({
            data: [] as Array<{ id: string; name: string; phone: string }>,
          }),
      settle<PlanRow>(
        db
          .from("TransportationAssignment")
          .select(
            "studentId, trip, type, destination, waitingForAssignment, notes, busRouteId, daycareId",
          )
          .in("studentId", ids),
      ),
      settle<{ id: string; number: string }>(
        db.from("BusRoute").select("id, number").eq("schoolId", schoolId),
      ),
    ]);

  const classroomName = new Map(
    classrooms.data.map((row) => [row.id, row.name] as const),
  );
  const teacherByClass = new Map<string, { name: string; email: string }>();
  for (const row of teachers.data) {
    if (!teacherByClass.has(row.classroomId)) {
      teacherByClass.set(row.classroomId, {
        name: row.name,
        email: row.email,
      });
    }
  }
  const addressById = new Map(addresses.data.map((row) => [row.id, row] as const));
  const daycareById = new Map(daycares.data.map((row) => [row.id, row] as const));
  const routeById = new Map(
    routes.data.map((row) => [row.id, row.number] as const),
  );
  const assignmentByKey = new Map<string, PlanRow>();
  for (const row of assignmentResult.data) {
    assignmentByKey.set(`${row.studentId}:${row.trip}`, row);
  }

  const students: EffectiveStudent[] = rows.map((row) => {
    if (row.vehicleId) studentVanId[row.id] = row.vehicleId;
    const teacher = row.classroomId
      ? teacherByClass.get(row.classroomId)
      : undefined;
    const home = row.homeAddressId ? addressById.get(row.homeAddressId) : undefined;
    const daycare = row.daycareId ? daycareById.get(row.daycareId) : undefined;
    const am = assignmentByKey.get(`${row.id}:AM`);
    const pm = assignmentByKey.get(`${row.id}:PM`);
    return {
      id: row.id,
      studentId: row.studentId || "",
      firstName: row.firstName || "",
      lastName: row.lastName || "",
      fullName: `${row.firstName || ""} ${row.lastName || ""}`.trim(),
      grade: row.grade || "—",
      parentName: displayParentName(row.parentName || "", row.parentEmail || ""),
      parentPhone: row.parentPhone || "—",
      parentPhone2: row.parentPhone2 || "",
      parentEmail: row.parentEmail || "",
      emergencyName: row.emergencyName || "",
      emergencyPhone: row.emergencyPhone || "",
      homeAddress: formatAddress(home),
      daycareName: daycare?.name || null,
      daycareAddress: null,
      daycarePhone: daycare?.phone || null,
      classroomId: row.classroomId || "",
      classroomName: classroomName.get(row.classroomId || "") || "Unassigned",
      teacherName: displayTeacherName(teacher?.name),
      teacherEmail: teacher?.email || "",
      notes: row.notes || "",
      enrollmentSource: row.enrollmentSource || "RETURNING",
      am: asPlan(
        "AM",
        am,
        am?.busRouteId ? routeById.get(am.busRouteId) : null,
        am?.daycareId ? daycareById.get(am.daycareId)?.name : daycare?.name,
      ),
      pm: asPlan(
        "PM",
        pm,
        pm?.busRouteId ? routeById.get(pm.busRouteId) : null,
        pm?.daycareId ? daycareById.get(pm.daycareId)?.name : daycare?.name,
      ),
      lastUpdatedBy: null,
      lastUpdatedAt: null,
    };
  });

  return { students, studentVanId, total: students.length };
}

export async function loadRosterListHttp(
  schoolId: string,
  options: { query?: string; take?: number; skip?: number } = {},
) {
  const db = supabaseAdmin();
  if (!db) return null;
  const take = options.take ?? 40;
  const skip = options.skip ?? 0;
  const needle = options.query ? safeNeedle(options.query) : "";
  const from = skip;
  const to = skip + Math.max(take, 1) - 1;
  let list = db
    .from("Student")
    .select("id, firstName, lastName, grade, classroomId", { count: "exact" })
    .eq("schoolId", schoolId)
    .order("lastName", { ascending: true })
    .range(from, to);
  if (needle) {
    list = list.or(
      `firstName.ilike.%${needle}%,lastName.ilike.%${needle}%,studentId.ilike.%${needle}%`,
    );
  }
  let { data, error, count } = await list;
  if (error) {
    console.error("Supabase roster list failed", error.message);
    return null;
  }
  type RosterRow = {
    id: string;
    firstName: string;
    lastName: string;
    grade: string;
    classroomId?: string | null;
  };
  const rows = (data || []) as unknown as RosterRow[];
  const classroomIds = [
    ...new Set(rows.map((row) => row.classroomId).filter(Boolean)),
  ] as string[];
  const teachers = classroomIds.length
    ? (
        await db
          .from("Teacher")
          .select("classroomId, name")
          .in("classroomId", classroomIds)
      ).data || []
    : [];
  const teacherByClass = new Map<string, string>();
  for (const row of teachers) {
    if (!teacherByClass.has(row.classroomId)) {
      teacherByClass.set(row.classroomId, row.name);
    }
  }
  return {
    rows: rows.map((row) => ({
      id: row.id as string,
      firstName: (row.firstName as string) || "",
      lastName: (row.lastName as string) || "",
      grade: (row.grade as string) || "",
      teacherName: teacherByClass.get(row.classroomId as string) || "—",
    })),
    total: count ?? rows.length,
  };
}

export async function loadVehiclesHttp(schoolId: string) {
  const db = supabaseAdmin();
  if (!db) return null;
  const selects = [
    "id, name, vehicleType, driverName, driverPhone",
    "id, name, vehicleType, driverName",
    "id, name, vehicleType",
    "id, name",
  ];
  for (const columns of selects) {
    const { data, error } = await db
      .from("TransportVehicle")
      .select(columns)
      .eq("schoolId", schoolId)
      .order("name", { ascending: true });
    if (error) {
      console.error("Supabase vehicles failed", error.message);
      continue;
    }
    return ((data || []) as unknown as Array<Record<string, unknown>>).map((row) => ({
      id: String(row.id || ""),
      name: String(row.name || ""),
      vehicleType: String(row.vehicleType || "VAN"),
      driverName: String(row.driverName || ""),
      driverPhone: String(row.driverPhone || ""),
    }));
  }
  return null;
}

export async function loadSchoolNameHttp(schoolId: string) {
  const sb = supabaseAdmin();
  if (!sb) return null;
  const { data, error } = await sb
    .from("School")
    .select("name")
    .eq("id", schoolId)
    .maybeSingle();
  if (error) return null;
  return data?.name ? { name: data.name as string } : null;
}

export async function loadBusCompanyEmailHttp(schoolId: string) {
  const emails = await loadSchoolEmailsHttp(schoolId);
  return emails.busCompanyEmail;
}

export async function loadSchoolEmailsHttp(schoolId: string) {
  const empty = {
    busCompanyEmail: "",
    coordinatorEmail: "",
    frontDeskEmail: "",
  };
  const sb = supabaseAdmin();
  if (!sb) return empty;
  const [{ data: settings }, { data: users }] = await Promise.all([
    sb
      .from("SchoolSettings")
      .select("busCompanyEmail, coordinatorEmail, frontDeskEmail")
      .eq("schoolId", schoolId)
      .maybeSingle(),
    sb
      .from("User")
      .select("email, role")
      .eq("schoolId", schoolId)
      .eq("active", true)
      .in("role", ["BUS_COMPANY", "COORDINATOR", "FRONT_DESK"]),
  ]);
  const fromUser = (role: string) =>
    (users || []).find((row) => row.role === role)?.email || "";
  return {
    busCompanyEmail:
      (settings?.busCompanyEmail as string) || fromUser("BUS_COMPANY") || "",
    coordinatorEmail:
      (settings?.coordinatorEmail as string) || fromUser("COORDINATOR") || "",
    frontDeskEmail:
      (settings?.frontDeskEmail as string) || fromUser("FRONT_DESK") || "",
  };
}

export async function loadAnalyticsHttp(schoolId: string, schoolName?: string | null) {
  const sb = supabaseAdmin();
  if (!sb) return null;
  let counted = await sb
    .from("Student")
    .select("id", { count: "exact", head: true })
    .eq("schoolId", schoolId)
    .eq("active", true);
  if (counted.error || counted.count === 0) {
    if (counted.error) {
      console.error("Supabase analytics count failed", counted.error.message);
    }
    counted = await sb
      .from("Student")
      .select("id", { count: "exact", head: true })
      .eq("schoolId", schoolId);
  }
  if (counted.error) {
    console.error("Supabase analytics count retry failed", counted.error.message);
    return null;
  }
  const count = counted.count;
  const aim = Boolean(schoolName && /aim/i.test(schoolName));
  const nia = Boolean(schoolName && /nia|nur/i.test(schoolName));
  return {
    students: count ?? 0,
    buses: aim ? 3 : nia ? 2 : 0,
    vans: aim ? 0 : nia ? 9 : 0,
    busRiders: 0,
    vanRiders: 0,
    busCounts: (aim ? ["Bus 4", "Bus 5", "3rd bus"] : nia ? ["1", "2"] : []).map(
      (name) => ({ name, riders: 0 }),
    ),
    vanCounts: (nia
      ? ["Van 1", "Van 2", "Van 3", "Van 4", "Van 5", "Van 6", "Van 7", "Van 8", "Van 9"]
      : []
    ).map((name) => ({ name, riders: 0 })),
    waiting: 0,
    changesWeek: 0,
    changesMonth: 0,
    requestsWeek: 0,
    requestsMonth: 0,
    pendingRequests: 0,
    weekLabel: "",
    monthLabel: "",
    weeks: [],
    aimSchool: aim,
  };
}
