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

export type DeskViewFilter =
  | "all"
  | "assigned"
  | "unassigned"
  | "buses"
  | "vans";

export type DeskRideOption = { value: string; label: string };

export type DeskOverview = {
  totalStudents: number;
  activeBuses: number;
  activeVans: number;
  assigned: number;
  unassigned: number;
  grades: string[];
  teachers: string[];
  rides: DeskRideOption[];
  pageIds: string[];
  matchTotal: number;
};

type SlimStudent = {
  id: string;
  studentId?: string;
  firstName?: string;
  lastName?: string;
  grade?: string;
  classroomId?: string | null;
  vehicleId?: string | null;
};

const SLIM_PAGE = 9999;
const IN_CHUNK = 200;

function vanFromNotes(notes?: string | null) {
  return notes?.match(/Van\s+[A-Za-z0-9-]+/i)?.[0] || "";
}

function gradeRankValue(grade: string) {
  const value = grade.trim().toLowerCase();
  if (value.startsWith("k")) return 0;
  const number = Number.parseInt(value.replace(/\D/g, ""), 10);
  return Number.isFinite(number) ? number : 99;
}

async function fetchAllSlimStudents(
  schoolId: string,
): Promise<SlimStudent[] | null> {
  const db = supabaseAdmin();
  if (!db) return null;
  const columnSets = [
    "id, studentId, firstName, lastName, grade, classroomId, vehicleId",
    "id, studentId, firstName, lastName, grade, classroomId",
    "id, firstName, lastName, grade, classroomId",
  ];
  for (const columns of columnSets) {
    for (const useActive of [true, false]) {
      let list = db
        .from("Student")
        .select(columns)
        .eq("schoolId", schoolId)
        .order("lastName", { ascending: true })
        .range(0, SLIM_PAGE - 1);
      if (useActive) list = list.eq("active", true);
      const { data, error } = await list;
      if (error) {
        console.error(
          "Supabase slim roster failed",
          useActive ? "active" : "all",
          error.message,
        );
        break;
      }
      const rows = (data || []) as unknown as SlimStudent[];
      if (rows.length || !useActive) return rows;
    }
  }
  return [];
}

async function fetchAssignmentsForIds(ids: string[]): Promise<PlanRow[]> {
  const db = supabaseAdmin();
  if (!db || !ids.length) return [];
  const out: PlanRow[] = [];
  for (let i = 0; i < ids.length; i += IN_CHUNK) {
    const chunk = ids.slice(i, i + IN_CHUNK);
    const { data, error } = await db
      .from("TransportationAssignment")
      .select(
        "studentId, trip, type, destination, waitingForAssignment, notes, busRouteId, daycareId",
      )
      .in("studentId", chunk);
    if (error) {
      console.error("Supabase desk assignments failed", error.message);
      continue;
    }
    out.push(...((data || []) as unknown as PlanRow[]));
  }
  return out;
}

/** School-wide counts plus paged ids. Slim rows only — no addresses or emails. */
export async function loadDeskOverviewHttp(
  schoolId: string,
  options: {
    query?: string;
    grade?: string;
    teacher?: string;
    ride?: string;
    view?: DeskViewFilter;
    take?: number;
    skip?: number;
  } = {},
): Promise<DeskOverview | null> {
  const db = supabaseAdmin();
  if (!db) return null;

  const slim = await fetchAllSlimStudents(schoolId);
  if (!slim) return null;

  const ids = slim.map((row) => row.id);
  const classroomIds = [
    ...new Set(slim.map((row) => row.classroomId).filter(Boolean)),
  ] as string[];

  const settle = <T,>(
    run: PromiseLike<{ data: T[] | null }>,
  ): Promise<T[]> =>
    Promise.resolve(run)
      .then((result) => result.data || [])
      .catch(() => [] as T[]);

  const [teachers, routes, vehicles, assignments] = await Promise.all([
    classroomIds.length
      ? settle<{ classroomId: string; name: string }>(
          db
            .from("Teacher")
            .select("classroomId, name")
            .in("classroomId", classroomIds),
        )
      : Promise.resolve([] as Array<{ classroomId: string; name: string }>),
    settle<{ id: string; number: string }>(
      db.from("BusRoute").select("id, number").eq("schoolId", schoolId),
    ),
    settle<{ id: string; name: string }>(
      db
        .from("TransportVehicle")
        .select("id, name")
        .eq("schoolId", schoolId)
        .order("name", { ascending: true }),
    ),
    fetchAssignmentsForIds(ids),
  ]);

  const teacherByClass = new Map<string, string>();
  for (const row of teachers) {
    const name = displayTeacherName(row.name);
    if (!teacherByClass.has(row.classroomId)) {
      teacherByClass.set(row.classroomId, name);
    }
  }
  const routeById = new Map(routes.map((row) => [row.id, row.number] as const));
  const vehicleById = new Map(vehicles.map((row) => [row.id, row.name] as const));
  const assignmentByKey = new Map<string, PlanRow>();
  for (const row of assignments) {
    assignmentByKey.set(`${row.studentId}:${row.trip}`, row);
  }

  const busUsed = new Set<string>();
  const vanUsed = new Set<string>();
  const rideMap = new Map<string, DeskRideOption>();
  let assigned = 0;

  type RideInfo = {
    buses: string[];
    vans: string[];
    vanIds: string[];
    hasRide: boolean;
    waiting: boolean;
    teacher: string;
  };

  const infoById = new Map<string, RideInfo>();
  for (const row of slim) {
    const am = assignmentByKey.get(`${row.id}:AM`);
    const pm = assignmentByKey.get(`${row.id}:PM`);
    const busAm = am?.busRouteId ? routeById.get(am.busRouteId) || "" : "";
    const busPm = pm?.busRouteId ? routeById.get(pm.busRouteId) || "" : "";
    const vanAm = vanFromNotes(am?.notes);
    const vanPm = vanFromNotes(pm?.notes);
    const vanName = row.vehicleId ? vehicleById.get(row.vehicleId) || "" : "";
    const buses = [...new Set([busAm, busPm].filter(Boolean))];
    const vans = [
      ...new Set([vanName, vanAm, vanPm].filter(Boolean)),
    ];
    const vanIds = row.vehicleId ? [row.vehicleId] : [];
    const waiting = Boolean(
      am?.waitingForAssignment || pm?.waitingForAssignment,
    );
    const hasRide = Boolean(buses.length || vans.length || vanIds.length);
    if (hasRide) assigned += 1;
    for (const bus of buses) {
      busUsed.add(bus);
      const label = /^3rd/i.test(bus) ? "3rd bus" : `Bus ${bus}`;
      rideMap.set(`bus:${bus}`, { value: `bus:${bus}`, label });
    }
    if (row.vehicleId && vanName) {
      vanUsed.add(row.vehicleId);
      rideMap.set(`van:${row.vehicleId}`, {
        value: `van:${row.vehicleId}`,
        label: vanName,
      });
    } else {
      for (const van of vans) {
        vanUsed.add(van.toLowerCase());
        const key = `ride:van:${van.toLowerCase()}`;
        rideMap.set(key, { value: key, label: van });
      }
    }
    infoById.set(row.id, {
      buses,
      vans: vans.map((item) => item.toLowerCase()),
      vanIds,
      hasRide,
      waiting: waiting && !hasRide,
      teacher: row.classroomId
        ? teacherByClass.get(row.classroomId) || "Unassigned"
        : "Unassigned",
    });
  }

  const routeNumbers = [
    ...new Set(routes.map((row) => row.number).filter(Boolean)),
  ];
  const activeBuses = busUsed.size || routeNumbers.length;
  const activeVans = vanUsed.size || vehicles.length;
  const totalStudents = slim.length;
  const unassigned = Math.max(0, totalStudents - assigned);

  const grades = [
    ...new Set(slim.map((row) => row.grade || "—").filter(Boolean)),
  ].sort((a, b) => gradeRankValue(a) - gradeRankValue(b) || a.localeCompare(b));
  const teacherNames = [
    ...new Set([...infoById.values()].map((item) => item.teacher)),
  ].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  const rides = [...rideMap.values()].sort((a, b) =>
    a.label.localeCompare(b.label, undefined, {
      numeric: true,
      sensitivity: "base",
    }),
  );

  const needle = (options.query || "").trim().toLowerCase().replace(/\s+/g, " ");
  const tokens = needle.split(" ").filter(Boolean);
  const grade = (options.grade || "").trim();
  const teacher = (options.teacher || "").trim();
  const ride = (options.ride || "").trim();
  const view = options.view || "all";

  const matched = slim.filter((row) => {
    const info = infoById.get(row.id);
    if (!info) return false;
    if (grade && (row.grade || "—") !== grade) return false;
    if (teacher && info.teacher !== teacher) return false;
    if (view === "assigned" && !info.hasRide) return false;
    if (view === "unassigned" && info.hasRide) return false;
    if (view === "buses" && !info.buses.length) return false;
    if (view === "vans" && !info.vans.length && !info.vanIds.length) return false;
    if (ride === "none" && info.hasRide) return false;
    if (ride === "waiting" && !info.waiting) return false;
    if (ride.startsWith("bus:")) {
      const wanted = ride.slice(4);
      if (!info.buses.some((bus) => bus.toLowerCase() === wanted.toLowerCase())) {
        return false;
      }
    } else if (ride.startsWith("van:")) {
      if (!info.vanIds.includes(ride.slice(4))) return false;
    } else if (ride.startsWith("ride:van:")) {
      const wanted = ride.slice("ride:van:".length);
      if (!info.vans.includes(wanted)) return false;
    } else if (ride && ride !== "none" && ride !== "waiting") {
      return false;
    }
    if (!needle) return true;
    const hay = [
      row.firstName,
      row.lastName,
      `${row.firstName || ""} ${row.lastName || ""}`,
      row.studentId,
      row.grade,
      info.teacher,
    ]
      .join(" ")
      .toLowerCase();
    return hay.includes(needle) || tokens.every((part) => hay.includes(part));
  });

  const take = Math.max(1, options.take ?? 20);
  const skip = Math.max(0, options.skip ?? 0);
  const pageIds = matched.slice(skip, skip + take).map((row) => row.id);

  return {
    totalStudents,
    activeBuses,
    activeVans,
    assigned,
    unassigned,
    grades,
    teachers: teacherNames,
    rides,
    pageIds,
    matchTotal: matched.length,
  };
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
