import { Prisma } from "@prisma/client";
import { loadDeskStudentsHttp } from "./desk-http";
import { isDatabaseConfigured, prisma } from "./prisma";
import { dateInRange, schoolLocalTime, todayKey } from "./dates";
import { displayTeacherName, formatAddress, locationFor } from "./format";
import type {
  Destination,
  EffectiveStudent,
  PlanSnapshot,
  TransportType,
  Trip,
} from "./types";

function extraText(row: object, key: string) {
  const value = (row as Record<string, unknown>)[key];
  return typeof value === "string" ? value.trim() : "";
}

export function parentNameFromEmail(email: string) {
  const local = email.split("@")[0] || "";
  const parts = local.split(/[._-]+/).filter(Boolean);
  if (!parts.length) return "";
  return parts
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(" ");
}

export function displayParentName(name: string, email = "") {
  const clean = name.trim();
  if (clean && clean !== "—") return clean;
  return parentNameFromEmail(email) || "";
}

let contactReady: Promise<void> | null = null;

export async function ensureStudentContactColumns() {
  if (!contactReady) {
    contactReady = (async () => {
      // Fast path: columns already exist (normal production). Avoid ALTER on every click.
      try {
        await prisma.$queryRawUnsafe(
          `SELECT "parentEmail", "parentPhone2", "active", "emergencyName", "emergencyPhone"
           FROM "Student" LIMIT 0`,
        );
        await prisma.$queryRawUnsafe(`SELECT "phone" FROM "Daycare" LIMIT 0`);
        await prisma.$queryRawUnsafe(
          `SELECT "pickupTime" FROM "TransportationAssignment" LIMIT 0`,
        );
        return;
      } catch {
        // Fall through and add missing columns once.
      }
      await Promise.all([
        prisma.$executeRawUnsafe(
          `ALTER TABLE "Student" ADD COLUMN IF NOT EXISTS "parentEmail" TEXT NOT NULL DEFAULT ''`,
        ),
        prisma.$executeRawUnsafe(
          `ALTER TABLE "Student" ADD COLUMN IF NOT EXISTS "emergencyName" TEXT NOT NULL DEFAULT ''`,
        ),
        prisma.$executeRawUnsafe(
          `ALTER TABLE "Student" ADD COLUMN IF NOT EXISTS "emergencyPhone" TEXT NOT NULL DEFAULT ''`,
        ),
        prisma.$executeRawUnsafe(
          `ALTER TABLE "Daycare" ADD COLUMN IF NOT EXISTS "phone" TEXT NOT NULL DEFAULT ''`,
        ),
        prisma.$executeRawUnsafe(
          `ALTER TABLE "Student" ADD COLUMN IF NOT EXISTS "active" BOOLEAN NOT NULL DEFAULT true`,
        ),
        prisma.$executeRawUnsafe(
          `ALTER TABLE "Student" ADD COLUMN IF NOT EXISTS "parentPhone2" TEXT NOT NULL DEFAULT ''`,
        ),
        prisma.$executeRawUnsafe(
          `ALTER TABLE "TransportationAssignment" ADD COLUMN IF NOT EXISTS "pickupTime" TEXT NOT NULL DEFAULT ''`,
        ),
      ]).catch(() => undefined);
    })();
  }
  await contactReady;
}

const studentInclude = {
  classroom: {
    include: { teachers: { select: { id: true, name: true, email: true } } },
  },
  homeAddress: true,
  daycare: { include: { address: true } },
  assignments: {
    include: {
      busRoute: { select: { number: true, loadingLocation: true } },
      daycare: { select: { name: true } },
      customAddress: true,
    },
  },
  tempChanges: {
    where: { undone: false, status: "APPROVED" },
    include: {
      busRoute: { select: { number: true, loadingLocation: true } },
      daycare: { select: { name: true } },
      customAddress: true,
    },
  },
} as const;

export type StudentRecord = Awaited<
  ReturnType<typeof prisma.student.findFirst<{ include: typeof studentInclude }>>
>;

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
    source: "MISSING",
    location: "See coordinator",
  };
}

function fromAssignment(
  assignment: NonNullable<StudentRecord>["assignments"][number],
): PlanSnapshot {
  const type = assignment.type as TransportType;
  const plan: PlanSnapshot = {
    trip: assignment.trip as Trip,
    type,
    destination: assignment.destination as Destination,
    busNumber: assignment.busRoute?.number ?? null,
    daycareName: assignment.daycare?.name ?? null,
    customAddress: assignment.customAddress
      ? formatAddress(assignment.customAddress)
      : null,
    waitingForAssignment: assignment.waitingForAssignment,
    notes: assignment.notes,
    pickupTime: extraText(assignment, "pickupTime"),
    source: "PERMANENT",
    location:
      type === "PARENT"
        ? "Parent pickup area"
        : assignment.busRoute?.loadingLocation || "Bus loading area",
    startDate: assignment.effectiveStart
      ? assignment.effectiveStart.toISOString().slice(0, 10)
      : null,
    endDate: assignment.effectiveEnd
      ? assignment.effectiveEnd.toISOString().slice(0, 10)
      : null,
  };
  plan.location = locationFor(plan);
  return plan;
}

function fromTemp(
  change: NonNullable<StudentRecord>["tempChanges"][number],
): PlanSnapshot {
  const type = change.type as TransportType;
  const source = change.durationType === "TODAY" ? "TODAY" : "DATE_RANGE";
  const plan: PlanSnapshot = {
    trip: change.trip as Trip,
    type,
    destination: change.destination as Destination,
    busNumber: change.busRoute?.number ?? null,
    daycareName: change.daycare?.name ?? null,
    customAddress: change.customAddress
      ? formatAddress(change.customAddress)
      : null,
    waitingForAssignment: change.waitingForAssignment,
    notes: change.reason,
    source,
    location:
      type === "PARENT"
        ? "Parent pickup area"
        : change.busRoute?.loadingLocation || "Bus loading area",
    startDate: change.startDate,
    endDate: change.endDate,
  };
  plan.location = locationFor(plan);
  return plan;
}

export function resolveTrip(
  student: NonNullable<StudentRecord>,
  trip: Trip,
  day = todayKey(),
): PlanSnapshot {
  const active = student.tempChanges.filter(
    (change) =>
      change.trip === trip &&
      !change.undone &&
      change.status === "APPROVED" &&
      dateInRange(day, change.startDate, change.endDate),
  );

  const today = active.find((change) => change.durationType === "TODAY");
  if (today) return fromTemp(today);

  const range = active.find((change) => change.durationType === "DATE_RANGE");
  if (range) return fromTemp(range);

  const permanent = student.assignments.find((item) => item.trip === trip);
  if (permanent) return fromAssignment(permanent);

  return emptyPlan(trip);
}

export function toEffective(
  student: NonNullable<StudentRecord>,
  day = todayKey(),
): EffectiveStudent {
  const teacher = student.classroom?.teachers?.[0];
  const amUpdated = student.assignments.find((item) => item.trip === "AM");
  const pmUpdated = student.assignments.find((item) => item.trip === "PM");
  const latestAssignment = [amUpdated, pmUpdated]
    .filter(Boolean)
    .sort((a, b) => {
      const aTime = a?.updatedAt.getTime() ?? 0;
      const bTime = b?.updatedAt.getTime() ?? 0;
      return bTime - aTime;
    })[0];

  return {
    id: student.id,
    studentId: student.studentId,
    firstName: student.firstName,
    lastName: student.lastName,
    fullName: `${student.firstName} ${student.lastName}`,
    grade: student.grade || "—",
    parentName: displayParentName(
      student.parentName,
      extraText(student, "parentEmail"),
    ),
    parentPhone: student.parentPhone || "—",
    parentPhone2: extraText(student, "parentPhone2"),
    parentEmail: extraText(student, "parentEmail"),
    emergencyName: extraText(student, "emergencyName"),
    emergencyPhone: extraText(student, "emergencyPhone"),
    homeAddress: formatAddress(student.homeAddress),
    daycareName: student.daycare?.name ?? null,
    daycareAddress: student.daycare?.address
      ? formatAddress(student.daycare.address)
      : null,
    daycarePhone: student.daycare
      ? extraText(student.daycare, "phone") || null
      : null,
    classroomId: student.classroomId,
    classroomName: student.classroom?.name || "Unassigned",
    teacherName: displayTeacherName(teacher?.name),
    teacherEmail: extraText(teacher ?? {}, "email"),
    notes: student.notes || "",
    enrollmentSource: student.enrollmentSource || "RETURNING",
    am: resolveTrip(student, "AM", day),
    pm: resolveTrip(student, "PM", day),
    lastUpdatedBy: null,
    lastUpdatedAt: latestAssignment?.updatedAt?.toISOString() ?? null,
  };
}

export async function loadFrontDeskChangesToday(schoolId: string) {
  const day = todayKey();
  const since = new Date(Date.now() - 4 * 24 * 60 * 60 * 1000);
  const [temps, desk] = await Promise.all([
    prisma.temporaryChange.findMany({
      where: {
        undone: false,
        status: "APPROVED",
        createdAt: { gte: since },
        student: { schoolId, active: true },
      },
      select: {
        studentId: true,
        startDate: true,
        createdAt: true,
        createdBy: { select: { name: true } },
      },
      orderBy: { createdAt: "desc" },
    }),
    loadDeskStudents(schoolId, day),
  ]);
  const enteredToday = temps.filter(
    (row) => schoolLocalTime(row.createdAt).dateKey === day,
  );
  const byStudent = new Map<
    string,
    { startDate: string; enteredBy: string; createdAt: string }
  >();
  for (const row of enteredToday) {
    if (byStudent.has(row.studentId)) continue;
    byStudent.set(row.studentId, {
      startDate: row.startDate || day,
      enteredBy: row.createdBy.name,
      createdAt: row.createdAt.toISOString(),
    });
  }

  const entered: EffectiveStudent[] = [];
  const rest: EffectiveStudent[] = [];
  for (const student of desk.students) {
    const meta = byStudent.get(student.id);
    if (meta) {
      entered.push({
        ...student,
        lastUpdatedBy: meta.enteredBy,
        lastUpdatedAt: meta.createdAt,
      });
    } else {
      rest.push(student);
    }
  }
  return [...entered, ...changeListCompat(rest)];
}

function changeListCompat(students: EffectiveStudent[]) {
  return students.filter(
    (student) =>
      student.am.source === "TODAY" ||
      student.am.source === "DATE_RANGE" ||
      student.pm.source === "TODAY" ||
      student.pm.source === "DATE_RANGE",
  );
}

type DeskSqlRow = {
  id: string;
  studentId: string;
  firstName: string;
  lastName: string;
  grade: string;
  parentName: string;
  parentPhone: string;
  parentPhone2: string;
  parentEmail: string;
  emergencyName: string;
  emergencyPhone: string;
  notes: string;
  enrollmentSource: string;
  classroomId: string;
  vehicleId: string | null;
  classroomName: string | null;
  teacherName: string | null;
  teacherEmail: string | null;
  line1: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  daycareName: string | null;
  daycarePhone: string | null;
  daycareLine1: string | null;
  daycareCity: string | null;
  daycareState: string | null;
  daycareZip: string | null;
};

type DeskPlanSqlRow = {
  studentId: string;
  trip: string;
  type: string;
  destination: string;
  waitingForAssignment: boolean;
  notes: string;
  pickupTime: string;
  busNumber: string | null;
  daycareName: string | null;
  customAddress: string | null;
  durationType?: string | null;
};

export type RosterOptions = {
  classroomId?: string;
  query?: string;
  studentIds?: string[];
  take?: number;
  skip?: number;
};

function rosterWhereSql(schoolId: string, options: RosterOptions = {}) {
  const parts = [
    Prisma.sql`s."schoolId" = ${schoolId}`,
    Prisma.sql`s.active = true`,
  ];
  if (options.classroomId) {
    parts.push(Prisma.sql`s."classroomId" = ${options.classroomId}`);
  }
  if (options.studentIds?.length) {
    parts.push(Prisma.sql`s.id IN (${Prisma.join(options.studentIds)})`);
  }
  const needle = options.query?.trim();
  if (needle) {
    const like = `%${needle.replace(/[%_]/g, "\\$&")}%`;
    parts.push(
      Prisma.sql`(
        s."firstName" ILIKE ${like}
        OR s."lastName" ILIKE ${like}
        OR (s."firstName" || ' ' || s."lastName") ILIKE ${like}
        OR s."studentId" ILIKE ${like}
        OR COALESCE(s."parentName", '') ILIKE ${like}
      )`,
    );
  }
  return Prisma.join(parts, " AND ");
}

async function loadDeskPageIds(schoolId: string, options: RosterOptions) {
  const needle = options.query?.trim();
  return prisma.student.findMany({
    where: {
      schoolId,
      active: true,
      ...(options.classroomId ? { classroomId: options.classroomId } : {}),
      ...(options.studentIds?.length ? { id: { in: options.studentIds } } : {}),
      ...(needle
        ? {
            OR: [
              { firstName: { contains: needle, mode: "insensitive" } },
              { lastName: { contains: needle, mode: "insensitive" } },
              { studentId: { contains: needle, mode: "insensitive" } },
              { parentName: { contains: needle, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    select: { id: true },
    orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
    take: options.take,
    skip: options.skip ?? 0,
  });
}

export async function countDeskStudents(
  schoolId: string,
  options: RosterOptions = {},
) {
  const whereSql = rosterWhereSql(schoolId, options);
  const rows = await prisma.$queryRaw<Array<{ count: number }>>`
    SELECT COUNT(*)::int AS count
    FROM "Student" s
    WHERE ${whereSql}
  `;
  return rows[0]?.count ?? 0;
}

function deskPlan(
  trip: Trip,
  row?: DeskPlanSqlRow,
  source: PlanSnapshot["source"] = "PERMANENT",
): PlanSnapshot {
  if (!row) return emptyPlan(trip);
  const type = (row.type as TransportType) || null;
  const plan: PlanSnapshot = {
    trip,
    type,
    destination: (row.destination as Destination) || null,
    busNumber: row.busNumber || null,
    daycareName: row.daycareName || null,
    customAddress: row.customAddress || null,
    waitingForAssignment: Boolean(row.waitingForAssignment),
    notes: row.notes || "",
    pickupTime: row.pickupTime || "",
    source,
    location:
      type === "PARENT" ? "Parent pickup area" : "Bus loading area",
  };
  plan.location = locationFor(plan);
  return plan;
}

/** Slim school roster — HTTPS (same as other apps) first, Prisma pooler only as fallback. */
export async function loadDeskStudents(
  schoolId: string,
  day = todayKey(),
  options: RosterOptions = {},
) {
  const viaHttp = await loadDeskStudentsHttp(schoolId, {
    query: options.query,
    studentIds: options.studentIds,
    take: options.take,
    skip: options.skip,
  }).catch((error) => {
    console.error("HTTP desk load failed", error);
    return null;
  });
  if (viaHttp && (viaHttp.students.length || !isDatabaseConfigured())) {
    return viaHttp;
  }
  if (!isDatabaseConfigured()) {
    return viaHttp || { students: [], studentVanId: {}, total: 0 };
  }

  let pageRows: Array<{ id: string }> = [];
  try {
    pageRows = await loadDeskPageIds(schoolId, options);
    if (
      !pageRows.length &&
      !options.query &&
      !options.studentIds?.length
    ) {
      pageRows = await prisma.student.findMany({
        where: { schoolId },
        select: { id: true },
        orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
        take: options.take,
        skip: options.skip ?? 0,
      });
    }
  } catch (error) {
    console.error("Prisma desk fallback failed", error);
    return viaHttp || { students: [], studentVanId: {}, total: 0 };
  }
  const pageIds = pageRows.map((row) => row.id);
  const studentVanId: Record<string, string> = {};
  if (!pageIds.length) {
    return { students: [] as EffectiveStudent[], studentVanId, total: 0 };
  }

  const ids = Prisma.join(pageIds);
  let detailRows: DeskSqlRow[] = [];
  let assignments: DeskPlanSqlRow[] = [];
  let temps: DeskPlanSqlRow[] = [];
  try {
    [detailRows, assignments, temps] = await Promise.all([
    prisma.$queryRaw<DeskSqlRow[]>`
      SELECT
        s.id,
        s."studentId",
        s."firstName",
        s."lastName",
        s.grade,
        s."parentName",
        s."parentPhone",
        s."parentPhone2",
        s."parentEmail",
        s."emergencyName",
        s."emergencyPhone",
        s.notes,
        s."enrollmentSource",
        s."classroomId",
        s."vehicleId",
        c.name AS "classroomName",
        t.name AS "teacherName",
        t.email AS "teacherEmail",
        a.line1,
        a.city,
        a.state,
        a.zip,
        d.name AS "daycareName",
        d.phone AS "daycarePhone",
        da.line1 AS "daycareLine1",
        da.city AS "daycareCity",
        da.state AS "daycareState",
        da.zip AS "daycareZip"
      FROM "Student" s
      LEFT JOIN "Classroom" c ON c.id = s."classroomId"
      LEFT JOIN LATERAL (
        SELECT name, email
        FROM "Teacher"
        WHERE "classroomId" = s."classroomId"
        ORDER BY name
        LIMIT 1
      ) t ON true
      LEFT JOIN "Address" a ON a.id = s."homeAddressId"
      LEFT JOIN "Daycare" d ON d.id = s."daycareId"
      LEFT JOIN "Address" da ON da.id = d."addressId"
      WHERE s.id IN (${ids})
    `,
    prisma.$queryRaw<DeskPlanSqlRow[]>`
      SELECT
        ta."studentId",
        ta.trip,
        ta.type,
        ta.destination,
        ta."waitingForAssignment",
        ta.notes,
        ta."pickupTime",
        br.number AS "busNumber",
        d.name AS "daycareName",
        ca.line1 AS "customAddress"
      FROM "TransportationAssignment" ta
      LEFT JOIN "BusRoute" br ON br.id = ta."busRouteId"
      LEFT JOIN "Daycare" d ON d.id = ta."daycareId"
      LEFT JOIN "Address" ca ON ca.id = ta."customAddressId"
      WHERE ta."studentId" IN (${ids})
    `,
    prisma.$queryRaw<DeskPlanSqlRow[]>`
      SELECT
        tc."studentId",
        tc.trip,
        tc.type,
        tc.destination,
        tc."waitingForAssignment",
        tc.reason AS notes,
        '' AS "pickupTime",
        br.number AS "busNumber",
        d.name AS "daycareName",
        ca.line1 AS "customAddress",
        tc."durationType" AS "durationType"
      FROM "TemporaryChange" tc
      LEFT JOIN "BusRoute" br ON br.id = tc."busRouteId"
      LEFT JOIN "Daycare" d ON d.id = tc."daycareId"
      LEFT JOIN "Address" ca ON ca.id = tc."customAddressId"
      WHERE tc.undone = false
        AND tc.status = 'APPROVED'
        AND tc."endDate" >= ${day}
        AND tc."studentId" IN (${ids})
    `,
  ]);
  } catch (error) {
    console.error("Desk detail SQL failed, using Prisma fallback", error);
    const fallback = await prisma.student.findMany({
      where: { id: { in: pageIds } },
      select: {
        id: true,
        studentId: true,
        firstName: true,
        lastName: true,
        grade: true,
        parentName: true,
        parentPhone: true,
        parentPhone2: true,
        parentEmail: true,
        emergencyName: true,
        emergencyPhone: true,
        notes: true,
        enrollmentSource: true,
        classroomId: true,
        vehicleId: true,
        classroom: {
          select: {
            name: true,
            teachers: {
              select: { name: true, email: true },
              take: 1,
              orderBy: { name: "asc" },
            },
          },
        },
        homeAddress: {
          select: { line1: true, city: true, state: true, zip: true },
        },
      },
    });
    detailRows = fallback.map((row) => ({
      id: row.id,
      studentId: row.studentId,
      firstName: row.firstName,
      lastName: row.lastName,
      grade: row.grade,
      parentName: row.parentName,
      parentPhone: row.parentPhone,
      parentPhone2: row.parentPhone2,
      parentEmail: row.parentEmail,
      emergencyName: row.emergencyName,
      emergencyPhone: row.emergencyPhone,
      notes: row.notes,
      enrollmentSource: row.enrollmentSource,
      classroomId: row.classroomId,
      vehicleId: row.vehicleId,
      classroomName: row.classroom?.name ?? null,
      teacherName: row.classroom?.teachers[0]?.name ?? null,
      teacherEmail: row.classroom?.teachers[0]?.email ?? null,
      line1: row.homeAddress?.line1 ?? null,
      city: row.homeAddress?.city ?? null,
      state: row.homeAddress?.state ?? null,
      zip: row.homeAddress?.zip ?? null,
      daycareName: null,
      daycarePhone: null,
      daycareLine1: null,
      daycareCity: null,
      daycareState: null,
      daycareZip: null,
    }));
  }

  const byId = new Map(detailRows.map((row) => [row.id, row]));
  const rows = pageIds
    .map((id) => byId.get(id))
    .filter((row): row is DeskSqlRow => Boolean(row));

  for (const row of rows) {
    if (row.vehicleId) studentVanId[row.id] = row.vehicleId;
  }
  const total = rows.length;

  const assignmentByKey = new Map<string, DeskPlanSqlRow>();
  for (const row of assignments) {
    assignmentByKey.set(`${row.studentId}:${row.trip}`, row);
  }
  const tempByKey = new Map<string, DeskPlanSqlRow>();
  for (const row of temps) {
    const key = `${row.studentId}:${row.trip}`;
    const current = tempByKey.get(key);
    if (!current || row.durationType === "TODAY") {
      tempByKey.set(key, row);
    }
  }

  const students: EffectiveStudent[] = rows.map((row) => {
    const amTemp = tempByKey.get(`${row.id}:AM`);
    const pmTemp = tempByKey.get(`${row.id}:PM`);
    return {
      id: row.id,
      studentId: row.studentId,
      firstName: row.firstName,
      lastName: row.lastName,
      fullName: `${row.firstName} ${row.lastName}`,
      grade: row.grade || "—",
      parentName: displayParentName(row.parentName, row.parentEmail),
      parentPhone: row.parentPhone || "—",
      parentPhone2: row.parentPhone2 || "",
      parentEmail: row.parentEmail || "",
      emergencyName: row.emergencyName || "",
      emergencyPhone: row.emergencyPhone || "",
      homeAddress: formatAddress({
        line1: row.line1 || "",
        city: row.city || "",
        state: row.state || "",
        zip: row.zip || "",
      }),
      daycareName: row.daycareName || null,
      daycareAddress: row.daycareLine1
        ? formatAddress({
            line1: row.daycareLine1 || "",
            city: row.daycareCity || "",
            state: row.daycareState || "",
            zip: row.daycareZip || "",
          })
        : null,
      daycarePhone: row.daycarePhone || null,
      classroomId: row.classroomId,
      classroomName: row.classroomName || "Unassigned",
      teacherName: displayTeacherName(row.teacherName),
      teacherEmail: row.teacherEmail || "",
      notes: row.notes || "",
      enrollmentSource: row.enrollmentSource || "RETURNING",
      am: deskPlan(
        "AM",
        amTemp || assignmentByKey.get(`${row.id}:AM`),
        amTemp
          ? amTemp.durationType === "TODAY"
            ? "TODAY"
            : "DATE_RANGE"
          : "PERMANENT",
      ),
      pm: deskPlan(
        "PM",
        pmTemp || assignmentByKey.get(`${row.id}:PM`),
        pmTemp
          ? pmTemp.durationType === "TODAY"
            ? "TODAY"
            : "DATE_RANGE"
          : "PERMANENT",
      ),
      lastUpdatedBy: null,
      lastUpdatedAt: null,
    };
  });

  return { students, studentVanId, total };
}

export async function loadStudents(schoolId: string, day = todayKey()) {
  return (await loadDeskStudents(schoolId, day)).students;
}

export async function loadStudent(id: string, day = todayKey()) {
  const row = await prisma.student.findUnique({
    where: { id },
    include: studentInclude,
  });
  if (!row) return null;
  return { record: row, effective: toEffective(row, day) };
}

export function searchStudents(students: EffectiveStudent[], query: string) {
  const q = query.trim().toLowerCase().replace(/\s+/g, " ");
  if (!q) return students;
  const tokens = q.split(" ").filter(Boolean);
  return students.filter((student) => {
    const hay = [
      student.fullName,
      student.studentId,
      student.grade,
      student.teacherName,
      student.classroomName,
      student.parentName,
      student.parentPhone,
      student.parentPhone2,
      student.am.busNumber,
      student.pm.busNumber,
      student.homeAddress,
      student.daycareName,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase()
      .replace(/\s+/g, " ");
    return hay.includes(q) || tokens.every((part) => hay.includes(part));
  });
}

export function dashboardSummary(students: EffectiveStudent[]) {
  const busRiders = students.filter(
    (s) => s.pm.type === "BUS" && !s.pm.waitingForAssignment && s.pm.busNumber,
  ).length;
  const parentPickup = students.filter((s) => s.pm.type === "PARENT").length;
  const temporaryChanges = students.filter(
    (s) =>
      s.am.source === "TODAY" ||
      s.am.source === "DATE_RANGE" ||
      s.pm.source === "TODAY" ||
      s.pm.source === "DATE_RANGE",
  ).length;
  const missingAssignments = students.filter(
    (s) =>
      s.am.source === "MISSING" ||
      s.pm.source === "MISSING" ||
      s.am.waitingForAssignment ||
      s.pm.waitingForAssignment ||
      (s.am.type === "BUS" && !s.am.busNumber) ||
      (s.pm.type === "BUS" && !s.pm.busNumber),
  ).length;

  return {
    busRiders,
    parentPickup,
    temporaryChanges,
    missingAssignments,
    total: students.length,
  };
}

export function studentsOnBothLists(students: EffectiveStudent[]) {
  const busIds = new Set(
    students
      .filter((s) => s.pm.type === "BUS" && Boolean(s.pm.busNumber))
      .map((s) => s.id),
  );
  const pickupIds = new Set(
    students.filter((s) => s.pm.type === "PARENT").map((s) => s.id),
  );
  return students.filter((s) => busIds.has(s.id) && pickupIds.has(s.id));
}

export function addressHasNoRoute(args: {
  type: TransportType;
  destination: Destination;
  busNumber?: string | null;
  waitingForAssignment?: boolean;
}) {
  return (
    args.type === "BUS" &&
    (args.waitingForAssignment || !args.busNumber) &&
    (args.destination === "HOME" ||
      args.destination === "DAYCARE" ||
      args.destination === "CUSTOM")
  );
}
