import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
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

/** Front Desk / lists — skip expired temp changes so roster queries stay small. */
function deskStudentInclude(day: string) {
  return {
    classroom: {
      include: {
        teachers: { select: { id: true, name: true, email: true }, take: 1 },
      },
    },
    homeAddress: {
      select: { line1: true, city: true, state: true, zip: true },
    },
    daycare: {
      select: {
        name: true,
        phone: true,
        address: { select: { line1: true, city: true, state: true, zip: true } },
      },
    },
    assignments: {
      include: {
        busRoute: { select: { number: true, loadingLocation: true } },
        daycare: { select: { name: true } },
        customAddress: {
          select: { line1: true, city: true, state: true, zip: true },
        },
      },
    },
    tempChanges: {
      where: {
        undone: false,
        status: "APPROVED",
        endDate: { gte: day },
      },
      include: {
        busRoute: { select: { number: true, loadingLocation: true } },
        daycare: { select: { name: true } },
        customAddress: {
          select: { line1: true, city: true, state: true, zip: true },
        },
      },
    },
  } as const;
}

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
  const temps = await prisma.temporaryChange.findMany({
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
  });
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

  const effectiveToday = changeListCompat(
    (await loadStudents(schoolId, day)).filter(
      (student) => !byStudent.has(student.id),
    ),
  );
  const entered = await Promise.all(
    [...byStudent.entries()].map(async ([studentId, meta]) => {
      const loaded = await loadStudent(studentId, meta.startDate);
      if (!loaded || loaded.record.active === false) return null;
      return {
        ...loaded.effective,
        lastUpdatedBy: meta.enteredBy,
        lastUpdatedAt: meta.createdAt,
      };
    }),
  );
  return [...entered.filter(Boolean), ...effectiveToday] as EffectiveStudent[];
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
  durationType?: string | null;
};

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
    daycareName: null,
    customAddress: null,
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

/** Front Desk only — three flat SQL queries instead of a nested Prisma include. */
export async function loadDeskStudents(schoolId: string, day = todayKey()) {
  const rows = await prisma.$queryRaw<DeskSqlRow[]>`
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
      a.zip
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
    WHERE s."schoolId" = ${schoolId} AND s.active = true
    ORDER BY s."lastName", s."firstName"
  `;

  const studentVanId = Object.fromEntries(
    rows
      .filter((row) => row.vehicleId)
      .map((row) => [row.id, row.vehicleId as string]),
  );
  if (!rows.length) {
    return { students: [] as EffectiveStudent[], studentVanId };
  }

  const ids = Prisma.join(rows.map((row) => row.id));
  const [assignments, temps] = await Promise.all([
    prisma.$queryRaw<DeskPlanSqlRow[]>`
      SELECT
        ta."studentId",
        ta.trip,
        ta.type,
        ta.destination,
        ta."waitingForAssignment",
        ta.notes,
        ta."pickupTime",
        br.number AS "busNumber"
      FROM "TransportationAssignment" ta
      LEFT JOIN "BusRoute" br ON br.id = ta."busRouteId"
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
        tc."durationType" AS "durationType"
      FROM "TemporaryChange" tc
      LEFT JOIN "BusRoute" br ON br.id = tc."busRouteId"
      WHERE tc.undone = false
        AND tc.status = 'APPROVED'
        AND tc."endDate" >= ${day}
        AND tc."studentId" IN (${ids})
    `,
  ]);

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
      daycareName: null,
      daycareAddress: null,
      daycarePhone: null,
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

  return { students, studentVanId };
}

export async function loadStudents(schoolId: string, day = todayKey()) {
  // Schema is already migrated in production — do not DDL on every Front Desk open.
  // Only keep temp changes that still cover today (big win on large schools).
  const rows = await prisma.student.findMany({
    where: { schoolId, active: true },
    include: deskStudentInclude(day),
    orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
  });
  const students: EffectiveStudent[] = [];
  for (const row of rows) {
    try {
      students.push(
        toEffective(row as unknown as NonNullable<StudentRecord>, day),
      );
    } catch {
      // Skip a bad roster row so one broken import cannot crash Front Desk.
    }
  }
  return students;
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
