"use server";

import { getSession } from "@/lib/auth";
import { todayKey } from "@/lib/dates";
import { normalizeWeekdays, type WeekdayCode } from "@/lib/daycare-days";
import { loadSchoolEmailsHttp } from "@/lib/desk-http";
import { isDatabaseConfigured, prisma } from "@/lib/prisma";
import { parseRequestNotifyEmails } from "@/lib/request-notify-emails";
import { isSpedNotes } from "@/lib/sped";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { loadDeskStudents } from "@/lib/transportation";
import type { DurationType, Trip } from "@/lib/types";

export type WaitingRequestStudent = {
  id: string;
  fullName: string;
  grade: string;
  teacherName: string;
  parentPhone: string;
  parentPhone2: string;
  parentEmail: string;
  teacherEmail: string;
  homeAddress: string;
  daycareName: string;
  daycareAddress: string;
  daycarePhone: string;
  amLabel: string;
  pmLabel: string;
};

export type WaitingFormEmails = {
  busCompanyEmail: string;
  coordinatorEmail: string;
  frontDeskEmail: string;
};

function mapStudent(
  row: Awaited<ReturnType<typeof loadDeskStudents>>["students"][number],
): WaitingRequestStudent {
  const label = (plan: typeof row.am) => {
    const van = plan.notes?.match(/Van\s+[A-Za-z0-9-]+/i)?.[0] || "";
    if (plan.busNumber) {
      return /^3rd/i.test(plan.busNumber) ? "3rd bus" : `Bus ${plan.busNumber}`;
    }
    if (van) return van;
    if (plan.waitingForAssignment) return "Pending";
    return "—";
  };
  return {
    id: row.id,
    fullName: row.fullName,
    grade: row.grade || "—",
    teacherName: row.teacherName || "",
    parentPhone: row.parentPhone === "—" ? "" : row.parentPhone || "",
    parentPhone2: row.parentPhone2 || "",
    parentEmail: row.parentEmail || "",
    teacherEmail: row.teacherEmail || "",
    homeAddress: row.homeAddress || "",
    daycareName: row.daycareName || "",
    daycareAddress: row.daycareAddress || "",
    daycarePhone: row.daycarePhone || "",
    amLabel: label(row.am),
    pmLabel: label(row.pm),
  };
}

export async function bootstrapWaitingEmails(): Promise<WaitingFormEmails> {
  const empty: WaitingFormEmails = {
    busCompanyEmail: "",
    coordinatorEmail: "",
    frontDeskEmail: "",
  };
  const session = await getSession();
  if (!session) return empty;
  return loadSchoolEmailsHttp(session.schoolId).catch(() => empty);
}

export async function bootstrapRouteFormEmail() {
  const emails = await bootstrapWaitingEmails();
  return emails.busCompanyEmail;
}

export async function searchWaitingStudents(query: string) {
  const session = await getSession();
  if (!session) return [] as WaitingRequestStudent[];
  const needle = query.trim();
  if (needle.length < 2) return [];
  const desk = await loadDeskStudents(session.schoolId, todayKey(), {
    query: needle,
    take: 12,
  }).catch(() => null);
  return (desk?.students || []).map(mapStudent);
}

export async function loadWaitingStudent(studentId: string) {
  const session = await getSession();
  if (!session || !studentId) return null;
  const desk = await loadDeskStudents(session.schoolId, todayKey(), {
    studentIds: [studentId],
    take: 1,
  }).catch(() => null);
  const row = desk?.students[0];
  return row ? mapStudent(row) : null;
}

function phoneTail(value?: string | null) {
  const digits = String(value || "").replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : "";
}

export async function loadWaitingSiblings(studentId: string) {
  const session = await getSession();
  if (!session || !studentId) return [] as WaitingRequestStudent[];

  type PhoneRow = {
    id: string;
    parentPhone?: string | null;
    parentPhone2?: string | null;
  };
  let rows: PhoneRow[] = [];
  const db = supabaseAdmin();
  if (db) {
    const { data, error } = await db
      .from("Student")
      .select("id, parentPhone, parentPhone2")
      .eq("schoolId", session.schoolId)
      .eq("active", true)
      .range(0, 999);
    if (error) {
      console.error("Supabase family lookup failed", error.message);
    } else {
      rows = (data || []) as PhoneRow[];
    }
  }
  if (!rows.length && isDatabaseConfigured()) {
    rows = await prisma.student
      .findMany({
        where: { schoolId: session.schoolId, active: true },
        select: { id: true, parentPhone: true, parentPhone2: true },
      })
      .catch(() => []);
  }

  const selected = rows.find((row) => row.id === studentId);
  const tails = [
    phoneTail(selected?.parentPhone),
    phoneTail(selected?.parentPhone2),
  ].filter(Boolean);
  if (!tails.length) {
    const one = await loadWaitingStudent(studentId);
    return one ? [one] : [];
  }

  const ids = rows
    .filter((row) => {
      const other = [phoneTail(row.parentPhone), phoneTail(row.parentPhone2)];
      return other.some((tail) => tail && tails.includes(tail));
    })
    .map((row) => row.id);
  if (!ids.includes(studentId)) ids.unshift(studentId);

  const desk = await loadDeskStudents(session.schoolId, todayKey(), {
    studentIds: ids,
    take: ids.length,
  }).catch(() => null);
  return (desk?.students || []).map(mapStudent);
}

/** @deprecated Use searchWaitingStudents — kept so old imports still typecheck. */
export async function bootstrapWaitingForm() {
  const emails = await bootstrapWaitingEmails();
  return { ...emails, students: [] as WaitingRequestStudent[] };
}

export type EditableRequestDraft = {
  requestId: string;
  kind: "daycare" | "address" | "route";
  studentId: string;
  siblingIds: string[];
  trips: Trip[];
  duration: DurationType;
  startDate: string;
  endDate: string;
  daycareName: string;
  daycareAddress: string;
  daycarePhone: string;
  daycareDays: WeekdayCode[];
  customAddress: string;
  note: string;
  parentPhone: string;
  parentPhone2: string;
  parentEmail: string;
  teacherEmail: string;
  busCompanyEmail: string;
  coordinatorEmail: string;
  frontDeskEmail: string;
  firstName: string;
  lastName: string;
  grade: string;
  teacherName: string;
  address: string;
  emergencyContact: string;
  sped: boolean;
};

function draftKind(title: string, payload: Record<string, unknown>) {
  if (
    payload.destination === "DAYCARE" ||
    payload.daycareName ||
    /daycare/i.test(title)
  ) {
    return "daycare" as const;
  }
  if (
    payload.kind === "ROUTE_REQUEST" ||
    /request for route|new route/i.test(title)
  ) {
    return "route" as const;
  }
  return "address" as const;
}

function readPayload(value: unknown): Record<string, unknown> {
  if (!value) return {};
  if (typeof value === "object") return value as Record<string, unknown>;
  try {
    return JSON.parse(String(value)) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function asDuration(value: unknown): DurationType {
  if (value === "TODAY" || value === "DATE_RANGE" || value === "PERMANENT") {
    return value;
  }
  return "PERMANENT";
}

function asTrips(value: unknown): Trip[] {
  const trips = Array.isArray(value)
    ? value.filter((trip): trip is Trip => trip === "AM" || trip === "PM")
    : [];
  return trips.length ? trips : ["PM"];
}

function addressLine(address?: {
  line1?: string | null;
  city?: string | null;
  state?: string | null;
  zip?: string | null;
} | null) {
  if (!address?.line1) return "";
  if (!address.city) return address.line1;
  return [address.line1, address.city, address.state, address.zip]
    .filter(Boolean)
    .join(", ");
}

type EditableRequestRow = {
  id: string;
  studentId: string | null;
  title: string;
  details: string;
  payload: string | null;
  status: string;
};

async function loadChangeRequestRow(
  schoolId: string,
  requestId: string,
): Promise<EditableRequestRow | null> {
  const db = supabaseAdmin();
  if (db) {
    const { data, error } = await db
      .from("ChangeRequest")
      .select("id, studentId, title, details, payload, status")
      .eq("id", requestId)
      .eq("schoolId", schoolId)
      .maybeSingle();
    if (!error && data) {
      const payload = data.payload;
      return {
        id: String(data.id),
        studentId: (data.studentId as string | null) || null,
        title: String(data.title || ""),
        details: String(data.details || ""),
        payload:
          payload == null
            ? null
            : typeof payload === "string"
              ? payload
              : JSON.stringify(payload),
        status: String(data.status || ""),
      };
    }
  }
  return prisma.changeRequest
    .findFirst({
      where: { id: requestId, schoolId },
      select: {
        id: true,
        studentId: true,
        title: true,
        details: true,
        payload: true,
        status: true,
      },
    })
    .catch(() => null);
}

async function loadFamilySiblingIds(
  schoolId: string,
  studentId: string | null,
  familyGroupId: string,
) {
  if (!familyGroupId) return [] as string[];
  const db = supabaseAdmin();
  let rows: Array<{ studentId: string | null; payload: string | null }> = [];
  if (db) {
    const { data, error } = await db
      .from("ChangeRequest")
      .select("studentId, payload, status")
      .eq("schoolId", schoolId)
      .in("status", ["PENDING", "NEEDS_CLARIFICATION", "COMPLETED"])
      .order("createdAt", { ascending: false })
      .limit(200);
    if (!error && data) {
      rows = data.map((row) => ({
        studentId: (row.studentId as string | null) || null,
        payload:
          row.payload == null
            ? null
            : typeof row.payload === "string"
              ? row.payload
              : JSON.stringify(row.payload),
      }));
    }
  }
  if (!rows.length) {
    rows = await prisma.changeRequest
      .findMany({
        where: {
          schoolId,
          status: { in: ["PENDING", "NEEDS_CLARIFICATION", "COMPLETED"] },
        },
        select: { studentId: true, payload: true },
        orderBy: { createdAt: "desc" },
        take: 200,
      })
      .catch(() => []);
  }
  return [
    ...new Set(
      rows
        .filter((row) => {
          if (!row.studentId || row.studentId === studentId) return false;
          return readPayload(row.payload).familyGroupId === familyGroupId;
        })
        .map((row) => row.studentId as string),
    ),
  ];
}

/** Prefill the original wizard when the school edits a request already sent. */
export async function loadEditableRequest(
  requestId: string,
): Promise<EditableRequestDraft | { closed: true } | null> {
  const session = await getSession();
  if (!session || !requestId || requestId.startsWith("temp-")) return null;
  const request = await loadChangeRequestRow(session.schoolId, requestId);
  if (!request) return null;
  if (request.status !== "PENDING" && request.status !== "NEEDS_CLARIFICATION") {
    return { closed: true };
  }

  const payload = readPayload(request.payload);
  const emails = parseRequestNotifyEmails(
    typeof request.payload === "string"
      ? request.payload
      : JSON.stringify(payload),
  );
  const kind = draftKind(request.title, payload);
  const familyGroupId = String(payload.familyGroupId || "");
  const siblingIds = await loadFamilySiblingIds(
    session.schoolId,
    request.studentId,
    familyGroupId,
  );

  const range = `${request.details || ""}`.match(
    /(\d{4}-\d{2}-\d{2})\s*[–-]\s*(\d{4}-\d{2}-\d{2})/,
  );
  const student = request.studentId
    ? await loadEditableStudent(session.schoolId, request.studentId)
    : null;
  const titleName = request.title
    .replace(/^.*[—-]\s*/, "")
    .trim();
  const [titleFirst = "", ...titleRest] = titleName.split(/\s+/);

  return {
    requestId: request.id,
    kind,
    studentId: request.studentId || "",
    siblingIds,
    trips: asTrips(payload.trips),
    duration: asDuration(payload.duration),
    startDate: String(payload.startDate || range?.[1] || ""),
    endDate: String(payload.endDate || range?.[2] || ""),
    daycareName: String(payload.daycareName || ""),
    daycareAddress: String(
      payload.daycareAddress || payload.correctedAddress || "",
    ),
    daycarePhone: String(payload.daycarePhone || ""),
    daycareDays: normalizeWeekdays(payload.daycareDays),
    customAddress: String(
      payload.customAddress || payload.correctedAddress || payload.address || "",
    ),
    note: String(payload.note || ""),
    parentPhone: emails.parentPhone,
    parentPhone2: emails.parentPhone2,
    parentEmail: emails.parentEmail,
    teacherEmail: emails.teacherEmail,
    busCompanyEmail: emails.busCompanyEmail,
    coordinatorEmail: emails.coordinatorEmail,
    frontDeskEmail: emails.frontDeskEmail,
    firstName: student?.firstName || titleFirst,
    lastName: student?.lastName || titleRest.join(" "),
    grade: String(student?.grade || "").replace(/^grade\s+/i, ""),
    teacherName: student?.teacherName || "",
    address: student?.address || "",
    emergencyContact: student?.emergencyContact || "",
    sped: isSpedNotes(student?.notes),
  };
}

async function loadEditableStudent(schoolId: string, studentId: string) {
  const db = supabaseAdmin();
  if (db) {
    const { data, error } = await db
      .from("Student")
      .select(
        "firstName, lastName, grade, notes, emergencyName, emergencyPhone, homeAddressId, classroomId",
      )
      .eq("id", studentId)
      .eq("schoolId", schoolId)
      .maybeSingle();
    if (!error && data) {
      const addressId = (data.homeAddressId as string | null) || "";
      const classroomId = (data.classroomId as string | null) || "";
      const [address, teacher] = await Promise.all([
        addressId
          ? db
              .from("Address")
              .select("line1, city, state, zip")
              .eq("id", addressId)
              .maybeSingle()
              .then((result) => result.data)
          : Promise.resolve(null),
        classroomId
          ? db
              .from("Teacher")
              .select("name")
              .eq("classroomId", classroomId)
              .limit(1)
              .then((result) => result.data?.[0]?.name || "")
          : Promise.resolve(""),
      ]);
      return {
        firstName: String(data.firstName || ""),
        lastName: String(data.lastName || ""),
        grade: String(data.grade || ""),
        notes: String(data.notes || ""),
        teacherName: String(teacher || ""),
        address: addressLine(address),
        emergencyContact: String(
          data.emergencyName || data.emergencyPhone || "",
        ),
      };
    }
  }
  const row = await prisma.student
    .findFirst({
      where: { id: studentId, schoolId },
      select: {
        firstName: true,
        lastName: true,
        grade: true,
        notes: true,
        emergencyName: true,
        emergencyPhone: true,
        homeAddress: {
          select: { line1: true, city: true, state: true, zip: true },
        },
        classroom: {
          select: { teachers: { select: { name: true }, take: 1 } },
        },
      },
    })
    .catch(() => null);
  if (!row) return null;
  return {
    firstName: row.firstName,
    lastName: row.lastName,
    grade: row.grade,
    notes: row.notes,
    teacherName: row.classroom?.teachers?.[0]?.name || "",
    address: addressLine(row.homeAddress),
    emergencyContact: row.emergencyName || row.emergencyPhone || "",
  };
}
