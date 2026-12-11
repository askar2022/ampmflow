"use server";

import { getSession } from "@/lib/auth";
import { todayKey } from "@/lib/dates";
import { loadSchoolEmailsHttp } from "@/lib/desk-http";
import { loadDeskStudents } from "@/lib/transportation";

export type WaitingRequestStudent = {
  id: string;
  fullName: string;
  parentPhone: string;
  parentPhone2: string;
  parentEmail: string;
  teacherEmail: string;
  homeAddress: string;
  daycareName: string;
  daycareAddress: string;
  daycarePhone: string;
};

export type WaitingFormBootstrap = {
  busCompanyEmail: string;
  coordinatorEmail: string;
  frontDeskEmail: string;
  students: WaitingRequestStudent[];
};

/** Used after the form paints so Continue opens instantly. */
export async function bootstrapWaitingForm(): Promise<WaitingFormBootstrap> {
  const empty: WaitingFormBootstrap = {
    busCompanyEmail: "",
    coordinatorEmail: "",
    frontDeskEmail: "",
    students: [],
  };
  const session = await getSession();
  if (!session) return empty;

  const [emails, desk] = await Promise.all([
    loadSchoolEmailsHttp(session.schoolId).catch(() => empty),
    loadDeskStudents(session.schoolId, todayKey(), { take: 800 }).catch(
      () => null,
    ),
  ]);

  const students: WaitingRequestStudent[] = (desk?.students || []).map(
    (row) => ({
      id: row.id,
      fullName: row.fullName,
      parentPhone: row.parentPhone === "—" ? "" : row.parentPhone || "",
      parentPhone2: row.parentPhone2 || "",
      parentEmail: row.parentEmail || "",
      teacherEmail: row.teacherEmail || "",
      homeAddress: row.homeAddress || "",
      daycareName: row.daycareName || "",
      daycareAddress: row.daycareAddress || "",
      daycarePhone: row.daycarePhone || "",
    }),
  );

  return {
    busCompanyEmail: emails.busCompanyEmail,
    coordinatorEmail: emails.coordinatorEmail,
    frontDeskEmail: emails.frontDeskEmail,
    students,
  };
}

export async function bootstrapRouteFormEmail() {
  const session = await getSession();
  if (!session) return "";
  const emails = await loadSchoolEmailsHttp(session.schoolId).catch(() => ({
    busCompanyEmail: "",
  }));
  return emails.busCompanyEmail;
}
