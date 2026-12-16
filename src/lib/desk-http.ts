import { addDays, format, parseISO, startOfWeek, subWeeks } from "date-fns";
import { isAimSchool } from "./aim-fleet";
import {
  EMPTY_REQUEST_KINDS,
  type AnalyticsRange,
  type CoordinatorAnalytics,
  type RequestKindCounts,
  type VehicleRiderCount,
  type WeekBars,
} from "./analytics";
import { schoolDayBounds, todayKey } from "./dates";
import { displayTeacherName, formatAddress, locationFor } from "./format";
import { onestepGpsConfigured } from "./onestep-gps";
import {
  companyFleetForSchool,
  isNiaSchool,
  vanNameKey,
} from "./school-fleet";
import { isSpedNotes } from "./sped";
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
        ? settle<{
            id: string;
            name: string;
            phone: string;
            addressId: string;
          }>(
            db
              .from("Daycare")
              .select("id, name, phone, addressId")
              .in("id", daycareIds),
          )
        : Promise.resolve({
            data: [] as Array<{
              id: string;
              name: string;
              phone: string;
              addressId: string;
            }>,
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
  const daycareAddressIds = [
    ...new Set(
      daycares.data
        .map((row) => row.addressId)
        .filter((id) => id && !addressById.has(id)),
    ),
  ];
  if (daycareAddressIds.length) {
    const extra = await db
      .from("Address")
      .select("id, line1, city, state, zip")
      .in("id", daycareAddressIds);
    for (const row of extra.data || []) {
      if (row?.id) addressById.set(row.id, row);
    }
  }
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
    const daycareStreet = daycare?.addressId
      ? addressById.get(daycare.addressId)
      : undefined;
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
      daycareAddress: daycareStreet ? formatAddress(daycareStreet) : null,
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
  spedCount: number;
  grades: string[];
  teachers: string[];
  rides: DeskRideOption[];
  pageIds: string[];
  matchTotal: number;
};

export type SlimStudent = {
  id: string;
  studentId?: string;
  firstName?: string;
  lastName?: string;
  grade?: string;
  classroomId?: string | null;
  vehicleId?: string | null;
  notes?: string | null;
};

const SLIM_PAGE = 9999;
const IN_CHUNK = 200;

export function vanFromNotes(notes?: string | null) {
  return notes?.match(/Van\s+[A-Za-z0-9-]+/i)?.[0] || "";
}

function gradeRankValue(grade: string) {
  const value = grade.trim().toLowerCase();
  if (value.startsWith("k")) return 0;
  const number = Number.parseInt(value.replace(/\D/g, ""), 10);
  return Number.isFinite(number) ? number : 99;
}

export async function updateStudentNotesHttp(
  schoolId: string,
  studentId: string,
  notes: string,
) {
  const db = supabaseAdmin();
  if (!db) return false;
  const { error } = await db
    .from("Student")
    .update({ notes })
    .eq("id", studentId)
    .eq("schoolId", schoolId);
  if (error) {
    console.error("Supabase student notes update failed", error.message);
    return false;
  }
  return true;
}

export async function archiveStudentHttp(schoolId: string, studentId: string) {
  const db = supabaseAdmin();
  if (!db) return false;
  const attempts = [{ active: false, vehicleId: null }, { active: false }];
  for (const data of attempts) {
    const { error } = await db
      .from("Student")
      .update(data)
      .eq("id", studentId)
      .eq("schoolId", schoolId);
    if (!error) return true;
    console.error("Supabase student archive failed", error.message);
  }
  return false;
}

export async function loadStudentNotesHttp(schoolId: string, studentId: string) {
  const db = supabaseAdmin();
  if (!db) return null;
  const { data, error } = await db
    .from("Student")
    .select("id, notes")
    .eq("id", studentId)
    .eq("schoolId", schoolId)
    .maybeSingle();
  if (error || !data) {
    if (error) console.error("Supabase student notes lookup failed", error.message);
    return null;
  }
  return typeof data.notes === "string" ? data.notes : "";
}

export async function fetchAllSlimStudents(
  schoolId: string,
): Promise<SlimStudent[] | null> {
  const db = supabaseAdmin();
  if (!db) return null;
  const columnSets = [
    "id, studentId, firstName, lastName, grade, classroomId, vehicleId, notes",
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

function settleQuery<T>(
  run: PromiseLike<{ data: T[] | null }>,
): Promise<T[]> {
  return Promise.resolve(run)
    .then((result) => result.data || [])
    .catch(() => [] as T[]);
}

export async function fetchAssignmentsForIds(ids: string[]): Promise<PlanRow[]> {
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

  const [teachers, routes, vehicles, assignments] = await Promise.all([
    classroomIds.length
      ? settleQuery<{ classroomId: string; name: string }>(
          db
            .from("Teacher")
            .select("classroomId, name")
            .in("classroomId", classroomIds),
        )
      : Promise.resolve([] as Array<{ classroomId: string; name: string }>),
    settleQuery<{ id: string; number: string }>(
      db.from("BusRoute").select("id, number").eq("schoolId", schoolId),
    ),
    settleQuery<{ id: string; name: string }>(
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
  const spedCount = slim.filter((row) => isSpedNotes(row.notes)).length;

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
    if (ride === "sped" && !isSpedNotes(row.notes)) return false;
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
    } else if (
      ride &&
      ride !== "none" &&
      ride !== "waiting" &&
      ride !== "sped"
    ) {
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
    spedCount,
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
  const withLogo = await sb
    .from("School")
    .select("name, logoUrl")
    .eq("id", schoolId)
    .maybeSingle();
  if (!withLogo.error && withLogo.data) {
    const name = String(withLogo.data.name || "");
    if (name) {
      return {
        name,
        logoUrl: String(withLogo.data.logoUrl || "") || null,
      };
    }
  }
  const named = await sb
    .from("School")
    .select("name")
    .eq("id", schoolId)
    .maybeSingle();
  if (named.error || !named.data) return null;
  const name = String(named.data.name || "");
  return name ? { name, logoUrl: null } : null;
}

export async function loadBusCompanyEmailHttp(schoolId: string) {
  const emails = await loadSchoolEmailsHttp(schoolId);
  return emails.busCompanyEmail;
}

export async function saveSchoolEmailsHttp(
  schoolId: string,
  emails: { busCompanyEmail?: string; coordinatorEmail?: string },
) {
  const db = supabaseAdmin();
  if (!db || !schoolId) return;
  const patch: Record<string, string> = {};
  const busCompanyEmail = (emails.busCompanyEmail || "").trim();
  const coordinatorEmail = (emails.coordinatorEmail || "").trim();
  if (busCompanyEmail) patch.busCompanyEmail = busCompanyEmail;
  if (coordinatorEmail) patch.coordinatorEmail = coordinatorEmail;
  if (!Object.keys(patch).length) return;
  const { data: existing } = await db
    .from("SchoolSettings")
    .select("id")
    .eq("schoolId", schoolId)
    .maybeSingle();
  if (existing?.id) {
    const saved = await db
      .from("SchoolSettings")
      .update(patch)
      .eq("schoolId", schoolId);
    if (saved.error) {
      console.error("Could not remember school emails", saved.error.message);
    }
    return;
  }
  const { randomUUID } = await import("crypto");
  const created = await db.from("SchoolSettings").insert({
    id: randomUUID(),
    schoolId,
    changeDeadline: "14:15",
    snapshotTime: "14:45",
    weeklyReportTime: "12:00",
    opsChangeEmails: "",
    leadershipEmails: "",
    lateAlertStaffPhone1: "",
    lateAlertStaffPhone2: "",
    ...patch,
  });
  if (created.error) {
    console.error("Could not remember school emails", created.error.message);
  }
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

function classifyChangeRequest(title: string, payload: string | null) {
  try {
    const parsed = payload ? (JSON.parse(payload) as Record<string, unknown>) : null;
    const kind = String(parsed?.kind || "").toUpperCase();
    const destination = String(parsed?.destination || "").toUpperCase();
    if (kind === "DISCONTINUE") return "discontinue" as const;
    if (kind === "ROUTE_REQUEST") return "route" as const;
    if (
      kind === "DAYCARE" ||
      destination === "DAYCARE" ||
      Boolean(parsed?.daycareName)
    ) {
      return "daycare" as const;
    }
    if (
      kind === "CUSTOM" ||
      destination === "CUSTOM" ||
      Boolean(parsed?.customAddress)
    ) {
      return "address" as const;
    }
  } catch {
    // Fall through to title matching.
  }
  const blob = `${title} ${payload || ""}`;
  if (/discontinue|"DISCONTINUE"|student left|removal/i.test(blob)) {
    return "discontinue" as const;
  }
  if (/daycare|"DAYCARE"/i.test(blob)) return "daycare" as const;
  if (/address change|new address|"CUSTOM"/i.test(blob)) return "address" as const;
  if (/request for route|new route|ROUTE_REQUEST/i.test(blob)) {
    return "route" as const;
  }
  return "other" as const;
}

function emptyKinds(): RequestKindCounts {
  return { ...EMPTY_REQUEST_KINDS };
}

function bumpKind(counts: RequestKindCounts, kind: ReturnType<typeof classifyChangeRequest>) {
  counts[kind] += 1;
}

function busKey(name: string) {
  return name.replace(/^bus\s+/i, "").trim().toLowerCase();
}

function vehicleCountsFromMap(
  rows: Map<string, Set<string>>,
  fleetNames: string[] | null,
  keyOf: (name: string) => string,
): VehicleRiderCount[] {
  if (fleetNames?.length) {
    const byKey = new Map<string, number>();
    for (const [name, riders] of rows) {
      byKey.set(keyOf(name), riders.size);
    }
    return fleetNames.map((name) => ({
      name,
      riders: byKey.get(keyOf(name)) || 0,
    }));
  }
  return [...rows.entries()]
    .map(([name, riders]) => ({ name, riders: riders.size }))
    .sort(
      (a, b) =>
        b.riders - a.riders ||
        a.name.localeCompare(b.name, undefined, { numeric: true }),
    );
}

function weekWindow(offset = 0) {
  const today = parseISO(todayKey());
  const start = format(
    subWeeks(startOfWeek(today, { weekStartsOn: 1 }), offset),
    "yyyy-MM-dd",
  );
  const end = format(addDays(parseISO(start), 6), "yyyy-MM-dd");
  return { start, end };
}

export async function loadAnalyticsHttp(
  schoolId: string,
  schoolName?: string | null,
  options: { range?: AnalyticsRange; from?: string; to?: string } = {},
): Promise<CoordinatorAnalytics | null> {
  const db = supabaseAdmin();
  if (!db) return null;
  const aimSchool = isAimSchool(schoolName);
  const slim = await fetchAllSlimStudents(schoolId);
  if (!slim) return null;

  const ids = slim.map((row) => row.id);
  const [routes, vehicles, assignments] = await Promise.all([
    settleQuery<{ id: string; number: string }>(
      db.from("BusRoute").select("id, number").eq("schoolId", schoolId),
    ),
    settleQuery<{ id: string; name: string }>(
      db.from("TransportVehicle").select("id, name").eq("schoolId", schoolId),
    ),
    fetchAssignmentsForIds(ids),
  ]);

  const routeById = new Map(routes.map((row) => [row.id, row.number] as const));
  const vehicleById = new Map(vehicles.map((row) => [row.id, row.name] as const));
  const assignmentByKey = new Map<string, PlanRow>();
  for (const row of assignments) {
    assignmentByKey.set(`${row.studentId}:${row.trip}`, row);
  }

  const fleet = companyFleetForSchool(schoolName);
  const busAll = new Map<string, Set<string>>();
  const vanAll = new Map<string, Set<string>>();
  const busAm = new Map<string, Set<string>>();
  const vanAm = new Map<string, Set<string>>();
  const busPm = new Map<string, Set<string>>();
  const vanPm = new Map<string, Set<string>>();
  let busOnly = 0;
  let vanOnly = 0;
  let bothRides = 0;
  let otherRides = 0;
  let waiting = 0;

  function addRide(
    map: Map<string, Set<string>>,
    key: string,
    studentId: string,
  ) {
    if (!key) return;
    const set = map.get(key) ?? new Set<string>();
    set.add(studentId);
    map.set(key, set);
  }

  function tripRide(student: SlimStudent, trip: "AM" | "PM") {
    const plan = assignmentByKey.get(`${student.id}:${trip}`);
    const bus = plan?.busRouteId
      ? String(routeById.get(plan.busRouteId) || "")
      : "";
    const vanNote = vanFromNotes(plan?.notes);
    const rosterVan = student.vehicleId
      ? String(vehicleById.get(student.vehicleId) || "")
      : "";
    const van = bus ? vanNote : vanNote || rosterVan;
    const parent = (plan?.type || "").toUpperCase() === "PARENT";
    return { bus, van, parent };
  }

  for (const row of slim) {
    const am = tripRide(row, "AM");
    const pm = tripRide(row, "PM");
    if (am.bus) {
      addRide(busAll, am.bus, row.id);
      addRide(busAm, am.bus, row.id);
    }
    if (pm.bus) {
      addRide(busAll, pm.bus, row.id);
      addRide(busPm, pm.bus, row.id);
    }
    if (am.van) {
      addRide(vanAll, am.van, row.id);
      addRide(vanAm, am.van, row.id);
    }
    if (pm.van) {
      addRide(vanAll, pm.van, row.id);
      addRide(vanPm, pm.van, row.id);
    }
    const hasBus = Boolean(am.bus || pm.bus);
    const hasVan = Boolean(am.van || pm.van);
    if (hasBus && hasVan) bothRides += 1;
    else if (hasBus) busOnly += 1;
    else if (hasVan) vanOnly += 1;
    else if (am.parent || pm.parent) otherRides += 1;
    else waiting += 1;
  }

  const fleetBuses = fleet?.buses?.length ? [...fleet.buses] : null;
  const fleetVans = aimSchool
    ? []
    : fleet?.vans?.length
      ? fleet.vans.map((van) => van.name)
      : null;
  const busCounts = vehicleCountsFromMap(busAll, fleetBuses, busKey);
  const vanCounts = aimSchool
    ? []
    : vehicleCountsFromMap(vanAll, fleetVans, vanNameKey);
  const busRiders = busOnly + bothRides;
  const vanRiders = vanOnly + bothRides;
  const activeBuses = busCounts.filter((row) => row.riders > 0).length;
  const activeVans = aimSchool
    ? 0
    : vanCounts.filter((row) => row.riders > 0).length;

  const thisWeek = weekWindow(0);
  const month = {
    start: `${todayKey().slice(0, 7)}-01`,
    end: todayKey(),
  };
  const thirty = {
    start: format(addDays(parseISO(todayKey()), -29), "yyyy-MM-dd"),
    end: todayKey(),
  };
  const rangeKey: AnalyticsRange = options.range || "month";
  let selected =
    rangeKey === "week"
      ? thisWeek
      : rangeKey === "30d"
        ? thirty
        : rangeKey === "custom"
          ? {
              start: (options.from || month.start).slice(0, 10),
              end: (options.to || month.end).slice(0, 10),
            }
          : month;
  if (selected.start > selected.end) {
    selected = { start: selected.end, end: selected.start };
  }
  const weekWindows = [3, 2, 1, 0].map((offset) => weekWindow(offset));
  const historyStart =
    selected.start < weekWindows[0].start ? selected.start : weekWindows[0].start;
  const historyEnd =
    selected.end > weekWindows[3].end ? selected.end : weekWindows[3].end;
  const bounds = schoolDayBounds(historyStart, historyEnd);

  type RequestRow = {
    title: string | null;
    payload: string | null;
    status: string | null;
    createdAt: string | null;
    reviewedAt: string | null;
  };
  const [requestResult, pendingResult] = await Promise.all([
    db
      .from("ChangeRequest")
      .select("title, payload, status, createdAt, reviewedAt")
      .eq("schoolId", schoolId)
      .gte("createdAt", bounds.start.toISOString())
      .lte("createdAt", bounds.end.toISOString()),
    db
      .from("ChangeRequest")
      .select("createdAt, status")
      .eq("schoolId", schoolId)
      .in("status", ["PENDING", "NEEDS_CLARIFICATION"]),
  ]);
  if (requestResult.error) {
    console.error(
      "Supabase analytics requests failed",
      requestResult.error.message,
    );
  }
  if (pendingResult.error) {
    console.error(
      "Supabase analytics pending failed",
      pendingResult.error.message,
    );
  }
  const requests = (requestResult.data || []) as RequestRow[];
  const pendingRows = (pendingResult.data || []) as Array<{
    createdAt: string | null;
    status: string | null;
  }>;

  function inRange(iso: string | null, start: string, end: string) {
    if (!iso) return false;
    const key = iso.slice(0, 10);
    return key >= start && key <= end;
  }

  const kindsRange = emptyKinds();
  const kindsWeek = emptyKinds();
  const kindsMonth = emptyKinds();
  let completedRange = 0;
  const pendingRequests = pendingRows.length;
  let oldestPending: string | null = null;
  for (const row of pendingRows) {
    const created = row.createdAt || "";
    if (created && (!oldestPending || created < oldestPending)) {
      oldestPending = created;
    }
  }
  const completionMinutes: number[] = [];
  const weekBuckets = new Map<string, WeekBars>();
  for (const window of weekWindows) {
    weekBuckets.set(window.start, {
      ...window,
      label: format(parseISO(window.start), "MMM d"),
      changes: 0,
      requests: 0,
      route: 0,
      daycare: 0,
      address: 0,
      discontinue: 0,
      completed: 0,
      pending: 0,
    });
  }

  for (const row of requests) {
    const kind = classifyChangeRequest(row.title || "", row.payload);
    const created = row.createdAt || "";
    const status = (row.status || "").toUpperCase();
    const pending = status === "PENDING" || status === "NEEDS_CLARIFICATION";
    if (inRange(created, selected.start, selected.end)) {
      bumpKind(kindsRange, kind);
      if (status === "COMPLETED") {
        completedRange += 1;
        if (row.reviewedAt && row.createdAt) {
          const minutes =
            (new Date(row.reviewedAt).getTime() -
              new Date(row.createdAt).getTime()) /
            60000;
          if (Number.isFinite(minutes) && minutes >= 0) {
            completionMinutes.push(minutes);
          }
        }
      }
    }
    if (inRange(created, thisWeek.start, thisWeek.end)) bumpKind(kindsWeek, kind);
    if (inRange(created, month.start, month.end)) bumpKind(kindsMonth, kind);
    const day = created.slice(0, 10);
    if (!day) continue;
    const weekStart = format(
      startOfWeek(parseISO(day), { weekStartsOn: 1 }),
      "yyyy-MM-dd",
    );
    const bucket = weekBuckets.get(weekStart);
    if (!bucket) continue;
    if (kind === "route") {
      bucket.route += 1;
      bucket.requests += 1;
    } else if (kind === "daycare") {
      bucket.daycare += 1;
      bucket.changes += 1;
    } else if (kind === "address") {
      bucket.address += 1;
      bucket.changes += 1;
    } else if (kind === "discontinue") {
      bucket.discontinue += 1;
      bucket.changes += 1;
    } else {
      bucket.changes += 1;
    }
    if (status === "COMPLETED") bucket.completed += 1;
    if (pending) bucket.pending += 1;
  }

  const totalRequestsRange =
    kindsRange.route +
    kindsRange.daycare +
    kindsRange.address +
    kindsRange.discontinue +
    kindsRange.other;
  const completionRate = totalRequestsRange
    ? Math.round((completedRange / totalRequestsRange) * 1000) / 10
    : 0;
  const avgCompletionMinutes = completionMinutes.length
    ? Math.round(
        completionMinutes.reduce((sum, value) => sum + value, 0) /
          completionMinutes.length,
      )
    : null;
  const oldestPendingHours = oldestPending
    ? Math.max(
        0,
        Math.round(
          (Date.now() - new Date(oldestPending).getTime()) / 3600000,
        ),
      )
    : null;

  return {
    students: slim.length,
    buses: activeBuses,
    vans: activeVans,
    busRiders,
    vanRiders: aimSchool ? 0 : vanRiders,
    busOnly,
    vanOnly: aimSchool ? 0 : vanOnly,
    bothRides: aimSchool ? 0 : bothRides,
    otherRides,
    busCounts,
    vanCounts: aimSchool ? [] : vanCounts,
    busCountsAm: vehicleCountsFromMap(busAm, fleetBuses, busKey),
    vanCountsAm: aimSchool
      ? []
      : vehicleCountsFromMap(vanAm, fleetVans, vanNameKey),
    busCountsPm: vehicleCountsFromMap(busPm, fleetBuses, busKey),
    vanCountsPm: aimSchool
      ? []
      : vehicleCountsFromMap(vanPm, fleetVans, vanNameKey),
    waiting,
    changesWeek: kindsWeek.daycare + kindsWeek.address + kindsWeek.other,
    changesMonth: kindsMonth.daycare + kindsMonth.address + kindsMonth.other,
    requestsWeek: kindsWeek.route,
    requestsMonth: kindsMonth.route,
    pendingRequests,
    completedRange,
    totalRequestsRange,
    completionRate,
    avgCompletionMinutes,
    oldestPendingHours,
    requestKindsRange: kindsRange,
    weekLabel: `${format(parseISO(thisWeek.start), "MMM d")} – ${format(parseISO(thisWeek.end), "MMM d")}`,
    monthLabel: format(parseISO(month.start), "MMMM yyyy"),
    rangeLabel: `${format(parseISO(selected.start), "MMM d")} – ${format(parseISO(selected.end), "MMM d")}`,
    weeks: weekWindows.map((window) => weekBuckets.get(window.start)!),
    aimSchool,
    gpsConnected: !isNiaSchool(schoolName) && onestepGpsConfigured(),
  };
}
