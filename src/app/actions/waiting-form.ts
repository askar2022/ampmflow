"use server";

import { getSession } from "@/lib/auth";
import { todayKey } from "@/lib/dates";
import { loadSchoolEmailsHttp } from "@/lib/desk-http";
import { isDatabaseConfigured, prisma } from "@/lib/prisma";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { loadDeskStudents } from "@/lib/transportation";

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
