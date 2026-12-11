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
  const sb = supabaseAdmin();
  if (!sb) return null;

  const take = options.take ?? 40;
  const skip = options.skip ?? 0;
  let list = sb
    .from("Student")
    .select(
      "id, studentId, firstName, lastName, grade, parentName, parentPhone, parentPhone2, parentEmail, emergencyName, emergencyPhone, notes, enrollmentSource, classroomId, vehicleId, homeAddressId, daycareId",
    )
    .eq("schoolId", schoolId)
    .eq("active", true)
    .order("lastName", { ascending: true })
    .order("firstName", { ascending: true })
    .range(skip, skip + Math.max(take, 1) - 1);

  if (options.studentIds?.length) {
    list = list.in("id", options.studentIds);
  }
  const needle = options.query ? safeNeedle(options.query) : "";
  if (needle) {
    list = list.or(
      `firstName.ilike.%${needle}%,lastName.ilike.%${needle}%,studentId.ilike.%${needle}%,parentName.ilike.%${needle}%`,
    );
  }

  const { data, error } = await list;
  if (error) {
    console.error("Supabase student list failed", error.message);
    return null;
  }
  const rows = (data || []) as StudentRow[];
  const studentVanId: Record<string, string> = {};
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

  const [classrooms, teachers, addresses, daycares, assignments, routes] =
    await Promise.all([
      classroomIds.length
        ? sb.from("Classroom").select("id, name").in("id", classroomIds)
        : Promise.resolve({ data: [] as Array<{ id: string; name: string }> }),
      classroomIds.length
        ? sb
            .from("Teacher")
            .select("classroomId, name, email")
            .in("classroomId", classroomIds)
        : Promise.resolve({
            data: [] as Array<{
              classroomId: string;
              name: string;
              email: string;
            }>,
          }),
      addressIds.length
        ? sb
            .from("Address")
            .select("id, line1, city, state, zip")
            .in("id", addressIds)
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
        ? sb.from("Daycare").select("id, name, phone").in("id", daycareIds)
        : Promise.resolve({
            data: [] as Array<{ id: string; name: string; phone: string }>,
          }),
      sb
        .from("TransportationAssignment")
        .select(
          "studentId, trip, type, destination, waitingForAssignment, notes, pickupTime, busRouteId, daycareId",
        )
        .in("studentId", ids),
      sb.from("BusRoute").select("id, number").eq("schoolId", schoolId),
    ]);

  const classroomName = new Map(
    (classrooms.data || []).map((row) => [row.id, row.name]),
  );
  const teacherByClass = new Map<string, { name: string; email: string }>();
  for (const row of teachers.data || []) {
    if (!teacherByClass.has(row.classroomId)) {
      teacherByClass.set(row.classroomId, {
        name: row.name,
        email: row.email,
      });
    }
  }
  const addressById = new Map(
    (addresses.data || []).map((row) => [row.id, row]),
  );
  const daycareById = new Map((daycares.data || []).map((row) => [row.id, row]));
  const routeById = new Map(
    (routes.data || []).map((row) => [row.id, row.number as string]),
  );
  const assignmentByKey = new Map<string, PlanRow>();
  for (const row of (assignments.data || []) as PlanRow[]) {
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
  const sb = supabaseAdmin();
  if (!sb) return null;
  const take = options.take ?? 40;
  const skip = options.skip ?? 0;
  let list = sb
    .from("Student")
    .select("id, firstName, lastName, grade, classroomId, active", {
      count: "exact",
    })
    .eq("schoolId", schoolId)
    .eq("active", true)
    .order("lastName", { ascending: true })
    .order("firstName", { ascending: true })
    .range(skip, skip + Math.max(take, 1) - 1);
  const needle = options.query ? safeNeedle(options.query) : "";
  if (needle) {
    list = list.or(
      `firstName.ilike.%${needle}%,lastName.ilike.%${needle}%,studentId.ilike.%${needle}%`,
    );
  }
  const { data, error, count } = await list;
  if (error) {
    console.error("Supabase roster list failed", error.message);
    return null;
  }
  const rows = data || [];
  const classroomIds = [
    ...new Set(rows.map((row) => row.classroomId).filter(Boolean)),
  ] as string[];
  const teachers = classroomIds.length
    ? (
        await sb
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
  const sb = supabaseAdmin();
  if (!sb) return "";
  const { data } = await sb
    .from("SchoolSettings")
    .select("busCompanyEmail")
    .eq("schoolId", schoolId)
    .maybeSingle();
  return (data?.busCompanyEmail as string) || "";
}
