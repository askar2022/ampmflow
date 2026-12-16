"use server";

import { randomUUID } from "crypto";
import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { isDatabaseConfigured, prisma } from "@/lib/prisma";
import {
  archiveStudentHttp,
  loadStudentNotesHttp,
  updateStudentNotesHttp,
} from "@/lib/desk-http";
import { leavesSchoolReason } from "@/lib/leave-school";
import { withSpedTag } from "@/lib/sped";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { getSession } from "@/lib/auth";
import { todayKey } from "@/lib/dates";
import { updateTransportation } from "@/app/actions/transportation";
import { canRecordChange } from "@/lib/policy";
import {
  displayTeacherName,
  durationLabel,
  looksLikeGradeLabel,
  planSummary,
} from "@/lib/format";
import { loadStudent } from "@/lib/transportation";
import {
  notifyRouteRequest,
  notifyStudentLeft,
  notifyTransportationChange,
  planLine,
  queuedNoticeMessage,
  scheduleChangeNotify,
} from "@/lib/change-notify";
import {
  defaultBusCompanyEmail,
  saveSchoolBusCompanyEmail,
  saveSchoolDeskNotifyEmails,
  usableOpsEmail,
} from "@/lib/ops-change-emails";
import { canCompanyAccessSchool } from "@/lib/company-access";
import { ensureAddressGeoColumns, geocodeAndSaveAddress } from "@/lib/geocode";
import {
  normalizeBusNumber,
  normalizeVanLabel,
} from "@/lib/school-fleet";
import {
  daycareScheduleSummary,
  normalizeWeekdays,
  type WeekdayCode,
} from "@/lib/daycare-days";
import {
  parseRequestNotifyEmails,
  requestHasNotifyEmails,
  requestNotifyEmailsPayload,
} from "@/lib/request-notify-emails";
import { formatPhonePlus } from "@/lib/phone-format";
import { parentSmsNumbers } from "@/lib/sms";
import { usableTeacherEmail } from "@/lib/teacher-snapshot";
import { submitSchoolRequestHttp } from "@/lib/school-request-http";
import type { Destination, DurationType, Trip } from "@/lib/types";

export type ReceptionChangeInput = {
  studentId: string;
  destination: Destination;
  trips: Trip[];
  duration: DurationType;
  startDate?: string;
  endDate?: string;
  busNumber?: string;
  customAddress?: string;
  daycareName?: string;
  daycareAddress?: string;
  daycarePhone?: string;
  /** School days the student goes to daycare (other days stay on current bus/van). */
  daycareDays?: WeekdayCode[];
  parentPhone?: string;
  parentPhone2?: string;
  parentEmail?: string;
  teacherEmail?: string;
  /** Teacher address for each student on a family daycare request. */
  teacherByStudent?: Record<string, string>;
  busCompanyEmail?: string;
  coordinatorEmail?: string;
  frontDeskEmail?: string;
  note?: string;
  confirmPermanent?: boolean;
  confirmReplaceChange?: boolean;
  siblingIds?: string[];
  /** Shared id so one company assignment covers every sibling on this daycare request. */
  familyGroupId?: string;
};

async function attachDaycare(
  schoolId: string,
  studentId: string,
  name: string,
  line1: string,
  phone: string,
) {
  const daycareName = name.trim() || "Daycare";
  const street = line1.trim();
  let daycare = await prisma.daycare.findFirst({
    where: { schoolId, name: daycareName },
    select: { id: true, addressId: true },
  });
  if (!daycare) {
    const address = await prisma.address.create({
      data: {
        schoolId,
        line1: street || "Daycare address pending",
        city: "",
        state: "",
        zip: "",
        label: "daycare",
      },
    });
    daycare = await prisma.daycare.create({
      data: { schoolId, name: daycareName, addressId: address.id },
      select: { id: true, addressId: true },
    });
  } else if (street) {
    await prisma.address
      .update({
        where: { id: daycare.addressId },
        data: { line1: street, city: "", state: "", zip: "" },
      })
      .catch(() => undefined);
  }
  if (phone.trim()) {
    await prisma.$executeRaw`
      UPDATE "Daycare" SET "phone" = ${phone.trim()} WHERE "id" = ${daycare.id}
    `.catch(() => undefined);
  }
  await prisma.student.update({
    where: { id: studentId },
    data: { daycareId: daycare.id },
  });
  // Geocode in the background so Submit does not wait on the census API.
  const addressId = daycare.addressId;
  after(() =>
    ensureAddressGeoColumns()
      .then(() =>
        prisma.$executeRaw`
          UPDATE "Address"
          SET "latitude" = NULL, "longitude" = NULL
          WHERE "id" = ${addressId}
        `.catch(() => undefined),
      )
      .then(() => geocodeAndSaveAddress(addressId))
      .catch(() => undefined),
  );
  return daycare.id;
}

async function ensureVan(schoolId: string, name: string) {
  const vanName = normalizeVanLabel(name);
  if (!vanName) return null;
  const label = vanName.replace(/^Van\s+/i, "").trim();
  const existing = await prisma.$queryRaw<Array<{ id: string; name: string }>>`
    SELECT "id", "name" FROM "TransportVehicle"
    WHERE "schoolId" = ${schoolId}
      AND (
        lower("name") = ${vanName.toLowerCase()}
        OR lower("name") = ${label.toLowerCase()}
        OR lower("name") = ${`van ${label}`.toLowerCase()}
      )
  `.catch(() => []);
  if (existing[0]) return existing[0];
  const id = randomUUID();
  await prisma.$executeRaw`
    INSERT INTO "TransportVehicle"
      ("id", "schoolId", "name", "vehicleType", "driverName", "driverPhone", "createdAt", "updatedAt")
    VALUES
      (${id}, ${schoolId}, ${vanName}, 'VAN', '', '', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
  `;
  return { id, name: vanName };
}

async function routeId(schoolId: string, number: string, trip: Trip) {
  const clean = number.replace(/^Bus\s+/i, "").trim();
  if (!clean) return undefined;
  const route = await prisma.busRoute.upsert({
    where: { schoolId_number_trip: { schoolId, number: clean, trip } },
    create: {
      schoolId,
      number: clean,
      trip,
      name: `Route ${clean}`,
    },
    update: {},
    select: { id: true },
  });
  return route.id;
}

/** Names for a family daycare save. Skips Prisma — that pooler hangs in production. */
async function familyStudentNames(ids: string[]) {
  const names = new Map<string, string>();
  const db = supabaseAdmin();
  if (!db || !ids.length) return names;
  const { data } = await db
    .from("Student")
    .select("id, firstName, lastName")
    .in("id", ids);
  for (const row of data || []) {
    const name = `${row.firstName || ""} ${row.lastName || ""}`.trim();
    if (row.id && name) names.set(String(row.id), name);
  }
  return names;
}

/**
 * Students in this family who already have a short-term change.
 * null means the check could not run, so each student is checked on save.
 */
async function familyStudentsWithActiveTemp(
  ids: string[],
  names: Map<string, string>,
): Promise<string[] | null> {
  const db = supabaseAdmin();
  if (!db) return null;
  const { data, error } = await db
    .from("TemporaryChange")
    .select("studentId")
    .in("studentId", ids)
    .eq("undone", false)
    .eq("status", "APPROVED")
    .in("durationType", ["TODAY", "DATE_RANGE"])
    .gte("endDate", todayKey());
  if (error) return null;
  if (!data?.length) return [];
  return [
    ...new Set(
      data
        .map((row) => names.get(String(row.studentId || "")) || "")
        .filter(Boolean),
    ),
  ];
}

export async function saveReceptionChange(input: ReceptionChangeInput) {
  const extraIds = [
    ...new Set(
      (input.siblingIds || []).filter(
        (id) => id && id !== input.studentId,
      ),
    ),
  ];
  if (extraIds.length) {
    const ids = [input.studentId, ...extraIds];
    const names = await familyStudentNames(ids);
    let tempsClear = Boolean(input.confirmReplaceChange);
    if (!input.confirmReplaceChange) {
      const changed = await familyStudentsWithActiveTemp(ids, names);
      if (changed?.length) {
        return {
          ok: false as const,
          needsConfirm: true as const,
          error: `${changed.join(", ")} already ${changed.length === 1 ? "has" : "have"} a change. Confirm to save this daycare request for the family.`,
        };
      }
      if (changed) tempsClear = true;
    }

    const saved: string[] = [];
    const failed: string[] = [];
    const familyGroupId = input.familyGroupId || randomUUID();
    for (const studentId of ids) {
      const studentName = names.get(studentId) || "Student";
      const teacherEmail =
        usableTeacherEmail(input.teacherByStudent?.[studentId] || "") ||
        input.teacherEmail;
      const result: {
        ok: boolean;
        error?: string;
        needsConfirm?: boolean;
      } = await saveReceptionChange({
        ...input,
        studentId,
        siblingIds: undefined,
        familyGroupId,
        teacherEmail,
        confirmReplaceChange: tempsClear || Boolean(input.confirmReplaceChange),
      }).catch((error: unknown) => ({
        ok: false as const,
        error:
          error instanceof Error && error.message
            ? error.message
            : "Could not save this student.",
      }));
      if (!result.ok) {
        if ("needsConfirm" in result && result.needsConfirm && !saved.length) {
          return {
            ok: false as const,
            needsConfirm: true as const,
            error: String(result.error || "Confirm to save this daycare request."),
          };
        }
        failed.push(`${studentName}: ${result.error}`);
        continue;
      }
      saved.push(studentName);
    }
    if (!saved.length) {
      return {
        ok: false as const,
        error: failed[0] || "Could not save the family daycare request.",
      };
    }
    return {
      ok: true as const,
      waiting: true,
      message: queuedNoticeMessage(
        true,
        `Daycare request sent for ${saved.join(", ")}.${
          failed.length ? ` Could not send: ${failed.join("; ")}` : ""
        }`,
      ),
      sent: [] as string[],
      skipped: [] as string[],
    };
  }

  const user = await getSession();
  if (!user) return { ok: false as const, error: "Please sign in." };
  const daycarePermanent =
    input.destination === "DAYCARE" && input.duration === "PERMANENT";
  if (!canRecordChange(user.role, input.duration) && !daycarePermanent) {
    return {
      ok: false as const,
      error:
        user.role === "FRONT_DESK"
          ? "Reception can save today or a date range. An admin must save a permanent change."
          : "You cannot save this change.",
    };
  }
  if (!input.trips.length) {
    return { ok: false as const, error: "Choose morning, afternoon, or both." };
  }

  const destination = input.destination;
  const needsCompanyBus = destination === "DAYCARE" || destination === "CUSTOM";
  const busNumber = needsCompanyBus
    ? ""
    : input.busNumber?.replace(/^Bus\s+/i, "").trim() || "";
  const waiting = needsCompanyBus || !busNumber;
  const note = input.note?.trim() || "";
  const parentEmail = usableOpsEmail(input.parentEmail || "");
  const teacherEmail = usableTeacherEmail(input.teacherEmail || "");
  const busCompanyEmail = usableOpsEmail(input.busCompanyEmail || "");
  const coordinatorEmail = usableOpsEmail(input.coordinatorEmail || "");
  const frontDeskEmail = usableOpsEmail(input.frontDeskEmail || "");
  const parentPhone = formatPhonePlus(input.parentPhone?.trim() || "");
  const parentPhone2 = formatPhonePlus(input.parentPhone2?.trim() || "");

  if (!parentSmsNumbers(parentPhone, parentPhone2).length) {
    return { ok: false as const, error: "Primary 1 phone is required so we can text the change." };
  }
  if (!teacherEmail) {
    return { ok: false as const, error: "Teacher email is required." };
  }
  if (!busCompanyEmail) {
    return { ok: false as const, error: "Bus company email is required." };
  }
  if (!coordinatorEmail) {
    return { ok: false as const, error: "Family engagement email is required." };
  }

  const httpSaved = await submitSchoolRequestHttp({
    user,
    studentId: input.studentId,
    destination,
    trips: input.trips,
    duration: input.duration,
    startDate: input.startDate,
    endDate: input.endDate,
    customAddress: input.customAddress,
    daycareName: input.daycareName,
    daycareAddress: input.daycareAddress,
    daycarePhone: input.daycarePhone,
    daycareDays: input.daycareDays,
    parentPhone,
    parentPhone2,
    parentEmail,
    teacherEmail,
    busCompanyEmail,
    coordinatorEmail,
    frontDeskEmail,
    note,
    confirmPermanent: input.confirmPermanent,
    confirmReplaceChange: input.confirmReplaceChange,
    familyGroupId: input.familyGroupId,
  }).catch((error: unknown) => ({
    ok: false as const,
    error:
      error instanceof Error && error.message
        ? error.message.slice(0, 220)
        : "Could not send the request. Try again.",
  }));
  if (httpSaved) {
    if (!httpSaved.ok) return httpSaved;
    try {
      after(() =>
        Promise.all([
          saveSchoolBusCompanyEmail(user.schoolId, busCompanyEmail).catch(
            () => undefined,
          ),
          saveSchoolDeskNotifyEmails(user.schoolId, {
            coordinatorEmail,
            frontDeskEmail,
          }).catch(() => undefined),
        ]).then(
          () => undefined,
          () => undefined,
        ),
      );
    } catch {
      // The request is already saved. Desk email prefs can wait.
    }
    try {
      scheduleChangeNotify(() =>
        notifyTransportationChange({
          user,
          student: httpSaved.student,
          trips: input.trips,
          previous: httpSaved.previous,
          next: httpSaved.next,
          when: httpSaved.when,
          note: httpSaved.note,
          waiting: true,
          destination,
          parentSms:
            destination === "DAYCARE"
              ? "daycare-request"
              : destination === "CUSTOM"
                ? "address-request"
                : "ride-request",
          parentEmail: parentEmail || undefined,
          teacherEmail,
          teacherEmails: [teacherEmail],
          busCompanyEmail,
          notifySchool: Boolean(coordinatorEmail),
          schoolEmails: coordinatorEmail ? [coordinatorEmail] : [],
        }),
      );
    } catch {
      // The bus company already has the request.
    }
    revalidatePath("/changes");
    revalidatePath("/company");
    revalidatePath("/dashboard");
    return {
      ok: true as const,
      waiting: true,
      message: queuedNoticeMessage(true),
      sent: [] as string[],
      skipped: [] as string[],
    };
  }

  // HTTPS already returned. Prisma is only the fallback, and it often hangs live.
  const loaded = await loadStudent(input.studentId).catch(() => null);
  if (loaded && loaded.record.schoolId !== user.schoolId) {
    return { ok: false as const, error: "Student not found." };
  }
  const alreadyChanged = loaded
    ? loaded.effective.am.source === "TODAY" ||
      loaded.effective.am.source === "DATE_RANGE" ||
      loaded.effective.pm.source === "TODAY" ||
      loaded.effective.pm.source === "DATE_RANGE"
    : false;
  if (loaded && alreadyChanged && !input.confirmReplaceChange) {
    return {
      ok: false as const,
      needsConfirm: true as const,
      error: `${loaded.effective.fullName} already has a change. Morning: ${planSummary(loaded.effective.am, "AM")}. Afternoon: ${planSummary(loaded.effective.pm, "PM")}. Was that a mistake? Confirm to save a new change.`,
    };
  }
  const previous = loaded ? planLine(loaded.effective, input.trips) : "";
  if (!loaded) {
    return { ok: false as const, error: "Student not found." };
  }

  // Desk email prefs can wait — keep Submit on the student change only.
  after(() =>
    Promise.all([
      saveSchoolBusCompanyEmail(user.schoolId, busCompanyEmail).catch(
        () => undefined,
      ),
      saveSchoolDeskNotifyEmails(user.schoolId, {
        coordinatorEmail,
        frontDeskEmail,
      }).catch(() => undefined),
    ]).then(
      () => undefined,
      () => undefined,
    ),
  );
  await Promise.all([
    prisma.$executeRaw`
      UPDATE "Student"
      SET "parentEmail" = ${parentEmail || loaded.effective.parentEmail || ""},
          "parentPhone" = ${parentPhone || loaded.effective.parentPhone},
          "parentPhone2" = ${parentPhone2}
      WHERE "id" = ${input.studentId}
    `.catch(() => undefined),
    prisma.teacher
      .updateMany({
        where: { classroomId: loaded.effective.classroomId },
        data: { email: teacherEmail },
      })
      .catch(() => undefined),
  ]);
  loaded.effective.parentEmail =
    parentEmail || loaded.effective.parentEmail || "";
  loaded.effective.parentPhone = parentPhone || loaded.effective.parentPhone;
  loaded.effective.parentPhone2 = parentPhone2;
  loaded.effective.teacherEmail = teacherEmail;

  if (destination === "CUSTOM" && !input.customAddress?.trim()) {
    return { ok: false as const, error: "Enter the new drop-off address." };
  }

  const daycareDays =
    destination === "DAYCARE" ? normalizeWeekdays(input.daycareDays) : [];
  if (destination === "DAYCARE") {
    const hasDaycare =
      loaded.record.daycareId ||
      input.daycareName?.trim() ||
      loaded.effective.daycareName;
    if (!hasDaycare) {
      return {
        ok: false as const,
        error: "Enter the daycare name so we can send the student there.",
      };
    }
    if (!daycareDays.length) {
      return {
        ok: false as const,
        error:
          "Choose which school days go to daycare. Other days stay on the current bus or van.",
      };
    }
    if (!input.daycareAddress?.trim()) {
      return { ok: false as const, error: "Enter the daycare address." };
    }
    if (input.daycareName?.trim() || input.daycareAddress?.trim()) {
      await attachDaycare(
        user.schoolId,
        input.studentId,
        input.daycareName || loaded.effective.daycareName || "Daycare",
        input.daycareAddress || loaded.effective.daycareAddress || "",
        input.daycarePhone || "",
      );
    }
  }

  const currentRideLabels = [
    ...new Set(
      input.trips
        .map((trip) => {
          const plan = trip === "AM" ? loaded.effective.am : loaded.effective.pm;
          if (plan.busNumber) return `Bus ${plan.busNumber}`;
          return "";
        })
        .filter(Boolean),
    ),
  ];
  // Van stays on Student.vehicleId even when bus route is waiting.
  const vehicleName = await prisma.student
    .findUnique({
      where: { id: input.studentId },
      select: { vehicle: { select: { name: true } } },
    })
    .then((row) => row?.vehicle?.name || "")
    .catch(() => "");
  if (vehicleName) currentRideLabels.push(vehicleName);
  const currentRide = currentRideLabels.join(" / ") || "current bus/van";
  const daycareSchedule =
    destination === "DAYCARE"
      ? daycareScheduleSummary({
          daycareDays,
          daycareName:
            input.daycareName?.trim() ||
            loaded.effective.daycareName ||
            "Daycare",
          currentRide,
        })
      : "";

  const when =
    input.duration === "DATE_RANGE" && input.startDate && input.endDate
      ? `${input.startDate} – ${input.endDate}`
      : durationLabel(input.duration);

  for (const trip of input.trips) {
    const busRouteId = busNumber
      ? await routeId(user.schoolId, busNumber, trip)
      : undefined;
    const result = await updateTransportation({
      studentId: input.studentId,
      trips: [trip],
      type: "BUS",
      destination,
      duration: input.duration,
      startDate: input.startDate,
      endDate: input.endDate,
      busRouteId,
      waitingForAssignment: waiting,
      customAddress: input.customAddress,
      reason: note || `Transportation change entered by ${user.name}.`,
      confirmPermanent: input.confirmPermanent,
    });
    if (!result.ok) return result;
  }

  // Avoid a second full roster load — use the student we already have.
  const student = loaded.effective;
  student.parentPhone = parentPhone || student.parentPhone;
  student.parentPhone2 = parentPhone2;
  student.parentEmail = parentEmail || student.parentEmail || "";
  student.teacherEmail = teacherEmail;
  if (destination === "CUSTOM" && input.customAddress?.trim()) {
    for (const trip of input.trips) {
      const plan = trip === "AM" ? student.am : student.pm;
      plan.destination = "CUSTOM";
      plan.customAddress = input.customAddress.trim();
      plan.waitingForAssignment = true;
      plan.busNumber = "";
      plan.source =
        input.duration === "PERMANENT"
          ? "PERMANENT"
          : input.duration === "DATE_RANGE"
            ? "DATE_RANGE"
            : "TODAY";
    }
  }
  if (destination === "DAYCARE") {
    for (const trip of input.trips) {
      const plan = trip === "AM" ? student.am : student.pm;
      plan.destination = "DAYCARE";
      plan.daycareName =
        input.daycareName?.trim() || student.daycareName || plan.daycareName;
      plan.waitingForAssignment = true;
      plan.busNumber = "";
      plan.source =
        input.duration === "PERMANENT"
          ? "PERMANENT"
          : input.duration === "DATE_RANGE"
            ? "DATE_RANGE"
            : "TODAY";
    }
  }
  const requestTitle =
    destination === "DAYCARE"
      ? `Daycare change — ${student.fullName}`
      : destination === "CUSTOM"
        ? `Address change — ${student.fullName}`
        : `Transportation change — ${student.fullName}`;
  const requestDetail =
    destination === "DAYCARE"
      ? daycareSchedule ||
        input.daycareName?.trim() ||
        student.daycareName ||
        "Daycare"
      : destination === "CUSTOM"
        ? input.customAddress?.trim() || "New address"
        : planLine(student, input.trips);
  const scheduleNote = daycareSchedule
    ? `${daycareSchedule}. Assign daycare for those days only; leave home days on ${currentRide}.`
    : "";
  const combinedNote = [note, scheduleNote].filter(Boolean).join(" ");
  await prisma.changeRequest
    .create({
      data: {
        schoolId: user.schoolId,
        studentId: input.studentId,
        trip: input.trips.join("+"),
        source: user.role,
        title: requestTitle,
        details: [
          requestDetail,
          planLine(student, input.trips),
          when,
          combinedNote,
          waiting ? "Waiting for a daycare route on the selected days." : "",
          `Entered by ${user.name}.`,
        ]
          .filter(Boolean)
          .join(" · "),
        status: waiting ? "PENDING" : "COMPLETED",
        busNumber: busNumber || null,
        payload: JSON.stringify({
          destination,
          duration: input.duration,
          trips: input.trips,
          waiting,
          daycareName: input.daycareName || student.daycareName || "",
          daycareAddress:
            input.daycareAddress?.trim() ||
            student.daycareAddress ||
            "",
          daycarePhone:
            input.daycarePhone?.trim() || student.daycarePhone || "",
          customAddress: input.customAddress || "",
          daycareDays,
          currentRide,
          daycareSchedule,
          note: combinedNote || note || "",
          startDate: input.startDate || "",
          endDate: input.endDate || "",
          familyGroupId: input.familyGroupId || "",
          emails: requestNotifyEmailsPayload({
            parentEmail,
            parentPhone,
            parentPhone2,
            teacherEmail,
            busCompanyEmail,
            coordinatorEmail,
            frontDeskEmail,
          }),
        }),
        createdById: user.id,
        reviewedById: waiting ? null : user.id,
        reviewedAt: waiting ? null : new Date(),
      },
    })
    .catch(() => undefined);
  scheduleChangeNotify(() =>
    notifyTransportationChange({
      user,
      student,
      trips: input.trips,
      previous,
      next: daycareSchedule || planLine(student, input.trips),
      when,
      note: combinedNote,
      waiting,
      destination,
      parentSms:
        destination === "DAYCARE"
          ? "daycare-request"
          : destination === "CUSTOM"
            ? "address-request"
            : waiting
              ? "ride-request"
              : "assigned",
      parentEmail: parentEmail || undefined,
      teacherEmail,
      busCompanyEmail,
      notifySchool: Boolean(coordinatorEmail),
      schoolEmails: coordinatorEmail ? [coordinatorEmail] : [],
    }),
  );

  return {
    ok: true as const,
    waiting,
    message: queuedNoticeMessage(waiting),
    sent: [] as string[],
    skipped: [] as string[],
  };
}

/** Fill grade / parent / teacher after a Dayib route load (bus file has no school fields). */
export async function saveReceptionStudentInfo(input: {
  studentId: string;
  grade?: string;
  parentName?: string;
  teacherName?: string;
  teacherEmail?: string;
  parentPhone?: string;
}) {
  const user = await getSession();
  if (!user) return { ok: false as const, error: "Please sign in." };
  if (!["FRONT_DESK", "COORDINATOR", "ADMINISTRATOR"].includes(user.role)) {
    return { ok: false as const, error: "You cannot edit student info." };
  }

  const loaded = await loadStudent(input.studentId);
  if (!loaded || loaded.record.schoolId !== user.schoolId) {
    return { ok: false as const, error: "Student not found." };
  }

  const grade = (input.grade || "").trim() || loaded.record.grade || "—";
  const parentName =
    (input.parentName || "").trim() || loaded.record.parentName || "—";
  const rawTeacher = (input.teacherName || "").trim();
  if (rawTeacher && looksLikeGradeLabel(rawTeacher)) {
    return {
      ok: false as const,
      error:
        "Teacher name looks like a grade. Enter the teacher’s name (for example Ms. Azzam).",
    };
  }
  const teacherName =
    displayTeacherName(rawTeacher || loaded.effective.teacherName) ||
    "Unassigned";
  const teacherEmail =
    usableTeacherEmail(input.teacherEmail || "") ||
    usableTeacherEmail(loaded.effective.teacherEmail || "") ||
    "";
  const parentPhone =
    formatPhonePlus((input.parentPhone || "").trim()) ||
    formatPhonePlus(loaded.record.parentPhone || "") ||
    "—";

  await prisma.student.update({
    where: { id: loaded.record.id },
    data: {
      grade,
      parentName,
      parentPhone,
    },
  });

  const classroomName =
    teacherName === "Unassigned" ? `${grade} classroom` : teacherName;
  let classroom = await prisma.classroom.findFirst({
    where: { schoolId: user.schoolId, name: classroomName },
    select: { id: true },
  });
  if (!classroom) {
    classroom = await prisma.classroom.create({
      data: {
        schoolId: user.schoolId,
        name: classroomName,
        grade,
      },
      select: { id: true },
    });
  }
  const teacher = await prisma.teacher.findFirst({
    where: { classroomId: classroom.id },
    select: { id: true, email: true },
  });
  if (!teacher) {
    await prisma.teacher.create({
      data: {
        schoolId: user.schoolId,
        classroomId: classroom.id,
        name: teacherName,
        email: teacherEmail,
      },
    });
  } else {
    const patch: { name?: string; email?: string } = {};
    if (teacherName !== "Unassigned") patch.name = teacherName;
    if (teacherEmail) patch.email = teacherEmail;
    else if (input.teacherEmail !== undefined && !String(input.teacherEmail || "").trim()) {
      patch.email = "";
    }
    if (Object.keys(patch).length) {
      await prisma.teacher
        .update({ where: { id: teacher.id }, data: patch })
        .catch(() => undefined);
    }
  }
  await prisma.student.update({
    where: { id: loaded.record.id },
    data: { classroomId: classroom.id },
  });

  // Same phone = same family for later sibling grouping.
  const phoneKey = parentPhone.replace(/\D/g, "");
  if (phoneKey.length >= 10) {
    const familyKey = `PHONE-${phoneKey.slice(-10)}`;
    let family = await prisma.family
      .findFirst({
        where: { schoolId: user.schoolId, familyKey },
        select: { id: true },
      })
      .catch(() => null);
    if (!family) {
      try {
        family = await prisma.family.create({
          data: {
            schoolId: user.schoolId,
            familyKey,
            reviewNeeded: false,
            reviewNote: "",
          },
          select: { id: true },
        });
      } catch {
        family = await prisma.family
          .findFirst({
            where: { schoolId: user.schoolId, familyKey },
            select: { id: true },
          })
          .catch(() => null);
      }
    }
    if (family) {
      await prisma.student
        .updateMany({
          where: {
            schoolId: user.schoolId,
            active: true,
            OR: [
              { id: loaded.record.id },
              { parentPhone },
            ],
          },
          data: { familyId: family.id },
        })
        .catch(() => undefined);
    }
  }

  revalidatePath("/dashboard");
  revalidatePath("/changes");
  revalidatePath(`/students/${loaded.record.id}`);
  return { ok: true as const, message: "Student info saved." };
}

async function archiveStudentRecord(schoolId: string, studentId: string) {
  const saved = await archiveStudentHttp(schoolId, studentId);
  if (saved) return true;
  if (supabaseAdmin() || !isDatabaseConfigured()) return false;
  const updated = await prisma.student
    .updateMany({
      where: { id: studentId, schoolId },
      data: { active: false, vehicleId: null },
    })
    .catch(() => null);
  return Boolean(updated?.count);
}

export async function saveStudentSped(input: {
  studentId: string;
  sped: boolean;
}) {
  const user = await getSession();
  if (!user) return { ok: false as const, error: "Please sign in." };
  if (!["FRONT_DESK", "COORDINATOR", "ADMINISTRATOR"].includes(user.role)) {
    return { ok: false as const, error: "You cannot edit student info." };
  }

  const httpsReady = Boolean(supabaseAdmin());
  let current: string | null = await loadStudentNotesHttp(
    user.schoolId,
    input.studentId,
  );
  if (current === null && !httpsReady && isDatabaseConfigured()) {
    const row = await prisma.student
      .findFirst({
        where: { id: input.studentId, schoolId: user.schoolId },
        select: { notes: true },
      })
      .catch(() => null);
    if (row) current = row.notes || "";
  }
  if (current === null) {
    return { ok: false as const, error: "Student not found." };
  }

  const nextNotes = withSpedTag(current, input.sped);
  const savedHttp = await updateStudentNotesHttp(
    user.schoolId,
    input.studentId,
    nextNotes,
  );
  if (!savedHttp) {
    if (httpsReady || !isDatabaseConfigured()) {
      return { ok: false as const, error: "Could not save the SPED mark." };
    }
    const updated = await prisma.student
      .updateMany({
        where: { id: input.studentId, schoolId: user.schoolId },
        data: { notes: nextNotes },
      })
      .catch(() => null);
    if (!updated?.count) {
      return { ok: false as const, error: "Could not save the SPED mark." };
    }
  }

  revalidatePath("/dashboard");
  revalidatePath("/print");
  revalidatePath("/company/print");
  return {
    ok: true as const,
    message: input.sped ? "Marked as SPED." : "SPED mark removed.",
    notes: nextNotes,
  };
}

export async function removeReceptionStudent(input: {
  studentId: string;
  reason: string;
  note?: string;
  parentPhone?: string;
  parentPhone2?: string;
  parentEmail?: string;
  teacherEmail?: string;
  busCompanyEmail?: string;
}) {
  const user = await getSession();
  if (!user) return { ok: false as const, error: "Please sign in." };
  if (!["FRONT_DESK", "COORDINATOR", "ADMINISTRATOR"].includes(user.role)) {
    return { ok: false as const, error: "You cannot remove a student." };
  }

  const loaded = await loadStudent(input.studentId);
  if (!loaded || loaded.record.schoolId !== user.schoolId) {
    return { ok: false as const, error: "Student not found." };
  }
  if (!loaded.record.active) {
    return { ok: false as const, error: "This student is already off the list." };
  }

  const parentEmail = usableOpsEmail(input.parentEmail || "");
  const teacherEmail = usableTeacherEmail(input.teacherEmail || "");
  const busCompanyEmail = usableOpsEmail(input.busCompanyEmail || "");
  const parentPhone = formatPhonePlus(input.parentPhone?.trim() || "");
  const parentPhone2 = formatPhonePlus(input.parentPhone2?.trim() || "");
  const reason = input.reason.trim();
  const note = input.note?.trim() || "";
  if (!reason) {
    return { ok: false as const, error: "Choose why this student is leaving." };
  }
  if (!parentSmsNumbers(parentPhone, parentPhone2).length) {
    return { ok: false as const, error: "Primary 1 phone is required so we can text the parent." };
  }
  if (!teacherEmail) return { ok: false as const, error: "Teacher email is required." };
  if (!busCompanyEmail) {
    return { ok: false as const, error: "Bus company email is required." };
  }

  await saveSchoolBusCompanyEmail(user.schoolId, busCompanyEmail).catch(
    () => undefined,
  );
  await prisma.$executeRaw`
    UPDATE "Student"
    SET "parentEmail" = ${parentEmail || loaded.effective.parentEmail || ""},
        "parentPhone" = ${parentPhone || loaded.effective.parentPhone},
        "parentPhone2" = ${parentPhone2},
        "active" = false
    WHERE "id" = ${input.studentId}
  `;

  const student = loaded.effective;
  student.parentEmail = parentEmail || student.parentEmail || "";
  student.parentPhone = parentPhone || student.parentPhone;
  student.parentPhone2 = parentPhone2;
  const previous = planLine(student, ["AM", "PM"]);

  await prisma.changeRequest
    .create({
      data: {
        schoolId: user.schoolId,
        studentId: input.studentId,
        trip: "AM+PM",
        source: user.role,
        title: `Student left — ${student.fullName}`,
        details: [reason, note, `Entered by ${user.name}.`]
          .filter(Boolean)
          .join(" "),
        status: "COMPLETED",
        payload: JSON.stringify({ left: true, reason }),
        createdById: user.id,
        reviewedById: user.id,
        reviewedAt: new Date(),
      },
    })
    .catch(() => undefined);

  scheduleChangeNotify(() =>
    notifyStudentLeft({
      user,
      student,
      previous,
      reason,
      note,
      teacherEmail,
      busCompanyEmail,
    }),
  );

  revalidatePath("/dashboard");
  revalidatePath("/buses");
  revalidatePath("/print");
  revalidatePath("/changes");
  revalidatePath("/waiting");

  return {
    ok: true as const,
    message: queuedNoticeMessage(
      false,
      `${student.fullName} is off Front Desk and Reports. Put them back from Roster Archive if this was a mistake.`,
    ),
  };
}

async function createRequestedStudent(args: {
  schoolId: string;
  firstName: string;
  lastName: string;
  grade: string;
  teacherName: string;
  parentPhone: string;
  parentEmail: string;
  address: string;
  emergency: string;
  sped?: boolean;
}) {
  const teacherName = args.teacherName.trim() || "Unassigned";
  const classroomName =
    teacherName === "Unassigned" ? `${args.grade} classroom` : teacherName;
  let classroom = await prisma.classroom.findFirst({
    where: { schoolId: args.schoolId, name: classroomName },
    select: { id: true },
  });
  if (!classroom) {
    classroom = await prisma.classroom.create({
      data: {
        schoolId: args.schoolId,
        name: classroomName,
        grade: args.grade,
      },
      select: { id: true },
    });
  }
  const teacher = await prisma.teacher.findFirst({
    where: { classroomId: classroom.id },
    select: { id: true },
  });
  if (!teacher) {
    await prisma.teacher.create({
      data: {
        schoolId: args.schoolId,
        classroomId: classroom.id,
        name: teacherName,
        email: "",
      },
    });
  }
  const home = await prisma.address.create({
    data: {
      schoolId: args.schoolId,
      line1: args.address,
      city: "Minneapolis",
      state: "MN",
      zip: "",
      label: "home",
    },
  });
  after(() => geocodeAndSaveAddress(home.id).catch(() => undefined));
  const student = await prisma.student.create({
    data: {
      schoolId: args.schoolId,
      studentId: `REQ-${randomUUID().slice(0, 8)}`,
      firstName: args.firstName,
      lastName: args.lastName,
      grade: args.grade,
      classroomId: classroom.id,
      parentName: "",
      parentPhone: args.parentPhone,
      parentEmail: args.parentEmail,
      emergencyName: args.emergency,
      emergencyPhone: args.emergency,
      homeAddressId: home.id,
      enrollmentSource: "ROUTE_REQUEST",
      notes: withSpedTag("", Boolean(args.sped)),
    },
  });
  return loadStudent(student.id);
}

export type RouteRequestInput = {
  studentId?: string;
  firstName: string;
  lastName: string;
  grade: string;
  teacherName: string;
  parentPhone: string;
  parentEmail: string;
  busCompanyEmail: string;
  teacherEmail?: string;
  coordinatorEmail?: string;
  frontDeskEmail?: string;
  address: string;
  emergencyContact: string;
  sped?: boolean;
};

export async function requestRoute(input: RouteRequestInput) {
  const user = await getSession();
  if (!user) return { ok: false as const, error: "Please sign in." };
  if (!["FRONT_DESK", "COORDINATOR", "ADMINISTRATOR"].includes(user.role)) {
    return { ok: false as const, error: "You cannot request a route." };
  }

  const firstName = input.firstName.trim();
  const lastName = input.lastName.trim();
  const grade = input.grade.trim();
  const teacherName = input.teacherName.trim();
  const parentPhone = formatPhonePlus(input.parentPhone.trim());
  const parentEmail = usableOpsEmail(input.parentEmail || "");
  const busCompanyEmail = usableOpsEmail(input.busCompanyEmail || "");
  const teacherEmail = usableTeacherEmail(input.teacherEmail || "");
  const coordinatorEmail = usableOpsEmail(input.coordinatorEmail || "");
  const frontDeskEmail = usableOpsEmail(input.frontDeskEmail || "");
  const address = input.address.trim();
  const emergency = input.emergencyContact.trim();

  if (!firstName || !lastName) {
    return { ok: false as const, error: "Enter the student’s first and last name." };
  }
  if (!parentPhone) return { ok: false as const, error: "Enter the Primary 1 phone." };
  if (!busCompanyEmail) {
    return { ok: false as const, error: "Enter the bus company email." };
  }
  if (!coordinatorEmail) {
    return { ok: false as const, error: "Enter the family engagement email." };
  }
  if (!address) return { ok: false as const, error: "Enter the student address." };
  if (!grade) return { ok: false as const, error: "Enter the grade." };

  await saveSchoolBusCompanyEmail(user.schoolId, busCompanyEmail).catch(
    () => undefined,
  );

  let loaded = input.studentId
    ? await loadStudent(input.studentId)
    : null;
  if (!loaded || loaded.record.schoolId !== user.schoolId) {
    const match = await prisma.student.findFirst({
      where: {
        schoolId: user.schoolId,
        firstName: { equals: firstName, mode: "insensitive" },
        lastName: { equals: lastName, mode: "insensitive" },
      },
      select: { id: true },
    });
    loaded = match ? await loadStudent(match.id) : null;
  }

  if (!loaded || loaded.record.schoolId !== user.schoolId) {
    loaded = await createRequestedStudent({
      schoolId: user.schoolId,
      firstName,
      lastName,
      grade,
      teacherName,
      parentPhone,
      parentEmail,
      address,
      emergency,
      sped: Boolean(input.sped),
    });
  }

  if (loaded && loaded.record.schoolId === user.schoolId) {
    const nextNotes = input.sped
      ? withSpedTag(loaded.record.notes || "", true)
      : loaded.record.notes || "";
    await prisma.student.update({
      where: { id: loaded.record.id },
      data: {
        firstName,
        lastName,
        grade: grade || loaded.record.grade,
        parentPhone,
        notes: nextNotes,
      },
    });
    if (input.sped) {
      await updateStudentNotesHttp(
        user.schoolId,
        loaded.record.id,
        nextNotes,
      ).catch(() => false);
    }
    await prisma.$executeRaw`
      UPDATE "Student"
      SET "parentEmail" = ${parentEmail || loaded.effective.parentEmail || ""},
          "emergencyName" = ${emergency},
          "emergencyPhone" = ${emergency}
      WHERE "id" = ${loaded.record.id}
    `.catch(() => undefined);
    if (address) {
      await prisma.address
        .update({
          where: { id: loaded.record.homeAddressId },
          data: { line1: address },
        })
        .catch(() => undefined);
      const homeAddressId = loaded.record.homeAddressId;
      after(() =>
        ensureAddressGeoColumns()
          .then(() =>
            prisma.$executeRaw`
              UPDATE "Address"
              SET "latitude" = NULL, "longitude" = NULL
              WHERE "id" = ${homeAddressId}
            `.catch(() => undefined),
          )
          .then(() => geocodeAndSaveAddress(homeAddressId))
          .catch(() => undefined),
      );
    }
    if (teacherName) {
      await prisma.teacher
        .updateMany({
          where: { classroomId: loaded.effective.classroomId },
          data: { name: teacherName },
        })
        .catch(() => undefined);
    }
    const reason = `Request for route entered by ${user.name}.`;
    for (const trip of ["AM", "PM"] as const) {
      await prisma.transportationAssignment.upsert({
        where: { studentId_trip: { studentId: loaded.record.id, trip } },
        create: {
          studentId: loaded.record.id,
          trip,
          type: "BUS",
          destination: "HOME",
          busRouteId: null,
          waitingForAssignment: true,
          notes: reason,
          effectiveStart: new Date(),
          updatedById: user.id,
        },
        update: {
          type: "BUS",
          destination: "HOME",
          busRouteId: null,
          waitingForAssignment: true,
          notes: reason,
          updatedById: user.id,
        },
      });
    }
  }

  if (!loaded?.record.id) {
    return {
      ok: false as const,
      error: "Could not save the student for this request. Try again.",
    };
  }

  try {
    await prisma.changeRequest.create({
      data: {
        schoolId: user.schoolId,
        studentId: loaded.record.id,
        trip: "AM+PM",
        source: user.role,
        title: `Request for route — ${firstName} ${lastName}`,
        details: [
          grade ? `Grade ${grade}` : "",
          teacherName,
          parentPhone,
          parentEmail,
          busCompanyEmail,
          address,
          emergency,
          input.sped ? "SPED student" : "",
          `Entered by ${user.name}.`,
        ]
          .filter(Boolean)
          .join(" · "),
        status: "PENDING",
        busNumber: null,
        payload: JSON.stringify({
          kind: "ROUTE_REQUEST",
          sped: Boolean(input.sped),
          emails: requestNotifyEmailsPayload({
            parentEmail,
            parentPhone,
            teacherEmail,
            busCompanyEmail,
            coordinatorEmail,
            frontDeskEmail,
          }),
        }),
        createdById: user.id,
      },
    });
  } catch {
    return {
      ok: false as const,
      error: "Could not save the route request for the bus company. Try again.",
    };
  }

  revalidatePath("/dashboard");
  revalidatePath("/waiting");
  revalidatePath("/changes");
  revalidatePath("/company");
  revalidatePath("/print");

  scheduleChangeNotify(() =>
    notifyRouteRequest({
      user,
      studentName: `${firstName} ${lastName}`,
      studentId: loaded?.effective.studentId,
      grade,
      teacherName,
      parentPhone,
      parentEmail: parentEmail || undefined,
      busCompanyEmail,
      teacherEmail,
      coordinatorEmail,
      address,
      emergency,
    }),
  );

  return {
    ok: true as const,
    waiting: true,
    message: queuedNoticeMessage(
      true,
      "The student stays here until the bus company assigns a bus or van.",
    ),
    sent: [] as string[],
    skipped: [] as string[],
  };
}

export async function requestDiscontinueTransportation(input: {
  studentId: string;
  reason: string;
  lastDay: string;
  trips: Trip[];
  note?: string;
  parentPhone?: string;
  parentPhone2?: string;
  parentEmail?: string;
  teacherEmail?: string;
  busCompanyEmail?: string;
  coordinatorEmail?: string;
  frontDeskEmail?: string;
}) {
  const user = await getSession();
  if (!user) return { ok: false as const, error: "Please sign in." };
  if (!["FRONT_DESK", "COORDINATOR", "ADMINISTRATOR"].includes(user.role)) {
    return { ok: false as const, error: "You cannot submit this request." };
  }

  const trips = (input.trips || []).filter(
    (trip): trip is Trip => trip === "AM" || trip === "PM",
  );
  if (!trips.length) {
    return { ok: false as const, error: "Choose morning, afternoon, or both." };
  }
  const reason = input.reason.trim();
  const lastDay = input.lastDay.trim();
  const note = input.note?.trim() || "";
  if (!reason) return { ok: false as const, error: "Choose a reason." };
  if (!lastDay) {
    return { ok: false as const, error: "Choose the last day of service." };
  }

  const loaded = await loadStudent(input.studentId);
  if (!loaded || loaded.record.schoolId !== user.schoolId) {
    return { ok: false as const, error: "Student not found." };
  }

  const parentEmail = usableOpsEmail(input.parentEmail || "");
  const teacherEmail = usableTeacherEmail(input.teacherEmail || "");
  const busCompanyEmail = usableOpsEmail(input.busCompanyEmail || "");
  const coordinatorEmail = usableOpsEmail(input.coordinatorEmail || "");
  const frontDeskEmail = usableOpsEmail(input.frontDeskEmail || "");
  const parentPhone = formatPhonePlus(input.parentPhone?.trim() || "");
  const parentPhone2 = formatPhonePlus(input.parentPhone2?.trim() || "");
  if (!parentSmsNumbers(parentPhone, parentPhone2).length) {
    return { ok: false as const, error: "Primary 1 phone is required." };
  }
  if (!teacherEmail) return { ok: false as const, error: "Teacher email is required." };
  if (!busCompanyEmail) {
    return { ok: false as const, error: "Bus company email is required." };
  }
  if (!coordinatorEmail) {
    return { ok: false as const, error: "Family engagement email is required." };
  }

  after(() =>
    Promise.all([
      saveSchoolBusCompanyEmail(user.schoolId, busCompanyEmail).catch(
        () => undefined,
      ),
      saveSchoolDeskNotifyEmails(user.schoolId, {
        coordinatorEmail,
        frontDeskEmail,
      }).catch(() => undefined),
    ]).then(
      () => undefined,
      () => undefined,
    ),
  );

  const student = loaded.effective;
  student.parentEmail = parentEmail || student.parentEmail || "";
  student.parentPhone = parentPhone || student.parentPhone;
  student.parentPhone2 = parentPhone2;
  student.teacherEmail = teacherEmail;
  const previous = planLine(student, trips);
  const next = `Discontinue ${trips.join(" + ")} transportation after ${lastDay}`;

  try {
    await prisma.changeRequest.create({
      data: {
        schoolId: user.schoolId,
        studentId: loaded.record.id,
        trip: trips.join("+"),
        source: user.role,
        title: `Discontinue transportation — ${student.fullName}`,
        details: [reason, `Last day ${lastDay}`, note, `Entered by ${user.name}.`]
          .filter(Boolean)
          .join(" · "),
        status: "PENDING",
        busNumber: null,
        payload: JSON.stringify({
          kind: "DISCONTINUE",
          reason,
          lastDay,
          trips,
          note,
          leaveSchool: leavesSchoolReason(reason),
          emails: requestNotifyEmailsPayload({
            parentEmail,
            parentPhone,
            parentPhone2,
            teacherEmail,
            busCompanyEmail,
            coordinatorEmail,
            frontDeskEmail,
          }),
        }),
        createdById: user.id,
      },
    });
  } catch {
    return {
      ok: false as const,
      error: "Could not save the removal request. Try again.",
    };
  }

  scheduleChangeNotify(() =>
    notifyTransportationChange({
      user,
      student,
      trips,
      previous,
      next,
      when: `Last day ${lastDay}`,
      note: `${reason}${note ? `. ${note}` : ""}`,
      waiting: true,
      parentSms: "ride-request",
      parentEmail,
      teacherEmail,
      busCompanyEmail,
      notifySchool: Boolean(coordinatorEmail),
      schoolEmails: coordinatorEmail ? [coordinatorEmail] : [],
    }),
  );

  const leaveSchool = leavesSchoolReason(reason);
  if (leaveSchool) {
    await archiveStudentRecord(user.schoolId, loaded.record.id);
  }

  revalidatePath("/dashboard");
  revalidatePath("/waiting");
  revalidatePath("/changes");
  revalidatePath("/company");
  revalidatePath("/buses");
  revalidatePath("/print");

  return {
    ok: true as const,
    waiting: true,
    message: queuedNoticeMessage(
      true,
      leaveSchool
        ? "Student is in Archive, not deleted. Bus or van removal is waiting for the bus company."
        : "Removal is waiting for the bus company. The student record stays on file.",
    ),
  };
}

export async function confirmDiscontinueTransportation(input: {
  requestId: string;
  studentId: string;
}) {
  const user = await getSession();
  if (!user) return { ok: false as const, error: "Please sign in." };
  if (user.role !== "BUS_COMPANY") {
    return { ok: false as const, error: "The bus company confirms removal." };
  }

  const request = await prisma.changeRequest.findFirst({
    where: { id: input.requestId },
    select: {
      id: true,
      schoolId: true,
      studentId: true,
      payload: true,
      status: true,
    },
  });
  if (!request) return { ok: false as const, error: "Request not found." };
  if (!(await canCompanyAccessSchool(user, request.schoolId))) {
    return { ok: false as const, error: "That school is not on your list." };
  }
  if (request.status !== "PENDING" && request.status !== "NEEDS_CLARIFICATION") {
    return { ok: false as const, error: "This removal is already confirmed." };
  }

  const studentId = input.studentId || request.studentId || "";
  const loaded = await loadStudent(studentId);
  if (!loaded || loaded.record.schoolId !== request.schoolId) {
    return { ok: false as const, error: "Student not found." };
  }

  let payload: Record<string, unknown> = {};
  try {
    payload = request.payload ? JSON.parse(request.payload) : {};
  } catch {
    payload = {};
  }
  const trips = (Array.isArray(payload.trips) ? payload.trips : ["AM", "PM"]).filter(
    (trip): trip is Trip => trip === "AM" || trip === "PM",
  );
  const lastDay = String(payload.lastDay || todayKey());
  const reason = String(payload.reason || "Transportation discontinued");
  const note = String(payload.note || "");
  const emails = parseRequestNotifyEmails(request.payload);
  const dueNow = lastDay <= todayKey();
  const leaveSchool =
    payload.leaveSchool === true || leavesSchoolReason(reason);

  if (dueNow) {
    for (const trip of trips) {
      const result = await updateTransportation({
        studentId,
        trips: [trip],
        type: "PARENT",
        destination: "HOME",
        duration: "PERMANENT",
        waitingForAssignment: false,
        reason: `Discontinued: ${reason}`,
        confirmPermanent: true,
      });
      if (!result.ok) return result;
    }
    if (leaveSchool) {
      await archiveStudentRecord(request.schoolId, studentId);
    }
  } else {
    await prisma.transportationAssignment
      .updateMany({
        where: { studentId, trip: { in: trips } },
        data: {
          notes: `Removal scheduled ${lastDay}. ${reason}`,
        },
      })
      .catch(() => undefined);
  }

  const nextPayload = {
    ...payload,
    confirmed: true,
    removalScheduled: !dueNow,
    confirmedAt: new Date().toISOString(),
  };
  await prisma.changeRequest.update({
    where: { id: request.id },
    data: {
      status: "COMPLETED",
      companyNote: dueNow
        ? `Removed · ${reason}`
        : `Removal scheduled ${lastDay}`,
      reviewedById: user.id,
      reviewedAt: new Date(),
      payload: JSON.stringify(nextPayload),
    },
  });

  const student = loaded.effective;
  student.parentEmail = emails.parentEmail || student.parentEmail;
  student.parentPhone = emails.parentPhone || student.parentPhone;
  student.parentPhone2 = emails.parentPhone2 || student.parentPhone2;
  student.teacherEmail = emails.teacherEmail || student.teacherEmail;

  scheduleChangeNotify(() =>
    notifyTransportationChange({
      user,
      student,
      trips,
      previous: planLine(student, trips),
      next: dueNow
        ? "Transportation discontinued"
        : `Removal scheduled ${lastDay}`,
      when: `Last day ${lastDay}`,
      note: `${reason}${note ? `. ${note}` : ""}`,
      waiting: false,
      parentSms: "discontinued",
      sendParentSms: Boolean(emails.parentPhone || emails.parentPhone2),
      parentEmail: emails.parentEmail || undefined,
      teacherEmail: emails.teacherEmail,
      busCompanyEmail: emails.busCompanyEmail,
      notifySchool: Boolean(emails.coordinatorEmail),
      schoolEmails: emails.coordinatorEmail ? [emails.coordinatorEmail] : [],
    }),
  );

  revalidatePath("/company");
  revalidatePath("/changes");
  revalidatePath("/dashboard");

  return {
    ok: true as const,
    message: dueNow
      ? "Transportation removed. The student record is preserved."
      : `Removal scheduled for ${lastDay}. Rides stay until that date.`,
  };
}

async function saveCorrectedAddressLine(addressId: string, address: string) {
  await prisma.address.update({
    where: { id: addressId },
    data: { line1: address, city: "", state: "", zip: "" },
  });
  after(() =>
    ensureAddressGeoColumns()
      .then(() => geocodeAndSaveAddress(addressId))
      .catch(() => undefined),
  );
}

/** School fixes a stop address after the request is already sent. */
export async function correctSubmittedRequestAddress(input: {
  requestId: string;
  address: string;
}) {
  const user = await getSession();
  if (!user) return { ok: false as const, error: "Please sign in." };
  if (!["FRONT_DESK", "COORDINATOR", "ADMINISTRATOR"].includes(user.role)) {
    return { ok: false as const, error: "You cannot edit this request." };
  }
  const address = input.address.trim();
  if (!address) return { ok: false as const, error: "Enter the address." };

  if (input.requestId.startsWith("temp-")) {
    const temp = await prisma.temporaryChange.findFirst({
      where: { id: input.requestId.slice("temp-".length) },
      select: {
        destination: true,
        customAddressId: true,
        daycare: { select: { addressId: true } },
        student: {
          select: {
            schoolId: true,
            homeAddressId: true,
            daycare: { select: { addressId: true } },
          },
        },
      },
    });
    if (!temp || temp.student.schoolId !== user.schoolId) {
      return { ok: false as const, error: "Request not found." };
    }
    const addressId =
      temp.destination === "DAYCARE"
        ? temp.daycare?.addressId || temp.student.daycare?.addressId
        : temp.customAddressId || temp.student.homeAddressId;
    if (!addressId) {
      return { ok: false as const, error: "No address is saved on this request yet." };
    }
    await saveCorrectedAddressLine(addressId, address).catch(() => undefined);
    revalidatePath("/changes");
    revalidatePath("/company");
    revalidatePath("/dashboard");
    return { ok: true as const };
  }

  const request = await prisma.changeRequest.findFirst({
    where: { id: input.requestId, schoolId: user.schoolId },
    select: { id: true, studentId: true, payload: true },
  });
  if (!request?.studentId) {
    return { ok: false as const, error: "Request not found." };
  }
  let payload: Record<string, unknown> = {};
  try {
    payload = request.payload ? JSON.parse(request.payload) : {};
  } catch {
    payload = {};
  }
  const isDaycare =
    payload.destination === "DAYCARE" ||
    /daycare/i.test(String(payload.kind || "")) ||
    Boolean(payload.daycareName) ||
    Boolean(payload.daycareAddress);
  payload.correctedAddress = address;
  if (isDaycare) payload.daycareAddress = address;
  else {
    payload.address = address;
    payload.customAddress = address;
  }
  const student = await prisma.student.findUnique({
    where: { id: request.studentId },
    select: {
      homeAddressId: true,
      daycare: { select: { addressId: true } },
    },
  });
  const addressId = isDaycare
    ? student?.daycare?.addressId || student?.homeAddressId
    : student?.homeAddressId;
  if (addressId) {
    await saveCorrectedAddressLine(addressId, address).catch(() => undefined);
  }
  await prisma.changeRequest
    .update({
      where: { id: request.id },
      data: { payload: JSON.stringify(payload) },
    })
    .catch(() => undefined);
  revalidatePath("/changes");
  revalidatePath("/company");
  revalidatePath("/dashboard");
  return { ok: true as const };
}

async function moveRequestRide(
  fromId: string,
  toId: string,
  trips: string[],
  userId: string,
  moveVehicle: boolean,
) {
  if (!fromId || fromId === toId) return;
  const rows = await prisma.transportationAssignment.findMany({
    where: { studentId: fromId, trip: { in: trips.length ? trips : ["AM", "PM"] } },
  });
  for (const row of rows) {
    await prisma.transportationAssignment.upsert({
      where: { studentId_trip: { studentId: toId, trip: row.trip } },
      create: {
        studentId: toId,
        trip: row.trip,
        type: row.type,
        destination: row.destination,
        busRouteId: row.busRouteId,
        daycareId: row.daycareId,
        customAddressId: row.customAddressId,
        waitingForAssignment: row.waitingForAssignment,
        notes: row.notes,
        pickupTime: row.pickupTime,
        effectiveStart: row.effectiveStart,
        effectiveEnd: row.effectiveEnd,
        updatedById: userId,
      },
      update: {
        type: row.type,
        destination: row.destination,
        busRouteId: row.busRouteId,
        daycareId: row.daycareId,
        customAddressId: row.customAddressId,
        waitingForAssignment: row.waitingForAssignment,
        notes: row.notes,
        pickupTime: row.pickupTime,
        updatedById: userId,
      },
    });
    await prisma.transportationAssignment
      .delete({ where: { id: row.id } })
      .catch(() => undefined);
  }
  await prisma.temporaryChange
    .updateMany({
      where: {
        studentId: fromId,
        undone: false,
        ...(trips.length ? { trip: { in: trips } } : {}),
      },
      data: { studentId: toId },
    })
    .catch(() => undefined);
  if (moveVehicle) {
    const from = await prisma.student.findUnique({
      where: { id: fromId },
      select: { vehicleId: true },
    });
    if (from?.vehicleId) {
      await prisma.student.update({
        where: { id: toId },
        data: { vehicleId: from.vehicleId },
      });
      await prisma.student.update({
        where: { id: fromId },
        data: { vehicleId: null },
      });
    }
  }
}

/** School reopens the original steps and corrects a request already sent. */
export async function reviseReceptionChange(
  input: ReceptionChangeInput & { requestId: string },
) {
  const user = await getSession();
  if (!user) return { ok: false as const, error: "Please sign in." };
  if (!["FRONT_DESK", "COORDINATOR", "ADMINISTRATOR"].includes(user.role)) {
    return { ok: false as const, error: "You cannot edit this request." };
  }
  const editParentPhone = formatPhonePlus(input.parentPhone?.trim() || "");
  const editParentPhone2 = formatPhonePlus(input.parentPhone2?.trim() || "");
  const editParentEmail = usableOpsEmail(input.parentEmail || "");
  const editTeacherEmail = usableTeacherEmail(input.teacherEmail || "");
  const editBusCompanyEmail = usableOpsEmail(input.busCompanyEmail || "");
  const editCoordinatorEmail = usableOpsEmail(input.coordinatorEmail || "");
  const editFrontDeskEmail = usableOpsEmail(input.frontDeskEmail || "");
  const edited = await submitSchoolRequestHttp({
    user,
    requestId: input.requestId,
    studentId: input.studentId,
    destination: input.destination,
    trips: input.trips,
    duration: input.duration,
    startDate: input.startDate,
    endDate: input.endDate,
    customAddress: input.customAddress,
    daycareName: input.daycareName,
    daycareAddress: input.daycareAddress,
    daycarePhone: input.daycarePhone,
    daycareDays: input.daycareDays,
    parentPhone: editParentPhone,
    parentPhone2: editParentPhone2,
    parentEmail: editParentEmail,
    teacherEmail: editTeacherEmail,
    busCompanyEmail: editBusCompanyEmail,
    coordinatorEmail: editCoordinatorEmail,
    frontDeskEmail: editFrontDeskEmail,
    note: input.note?.trim() || "",
    confirmPermanent: input.confirmPermanent,
    confirmReplaceChange: true,
    familyGroupId: input.familyGroupId,
  }).catch((error: unknown) => ({
    ok: false as const,
    error:
      error instanceof Error && error.message
        ? error.message.slice(0, 220)
        : "Could not send the request. Try again.",
  }));
  if (edited) {
    if (!edited.ok) return edited;
    try {
      scheduleChangeNotify(() =>
        notifyTransportationChange({
          user,
          student: edited.student,
          trips: input.trips,
          previous: edited.previous,
          next: edited.next,
          when: edited.when,
          note: edited.note,
          waiting: true,
          destination: input.destination,
          parentSms:
            input.destination === "DAYCARE"
              ? "daycare-request"
              : input.destination === "CUSTOM"
                ? "address-request"
                : "ride-request",
          parentEmail: editParentEmail || undefined,
          teacherEmail: editTeacherEmail,
          teacherEmails: [editTeacherEmail],
          busCompanyEmail: editBusCompanyEmail,
          notifySchool: Boolean(editCoordinatorEmail),
          schoolEmails: editCoordinatorEmail ? [editCoordinatorEmail] : [],
        }),
      );
    } catch {
      // The bus company already has the correction.
    }
    revalidatePath("/changes");
    revalidatePath("/company");
    revalidatePath("/dashboard");
    revalidatePath("/waiting");
    return {
      ok: true as const,
      waiting: true,
      message: "Submitted to the bus company.",
      sent: [] as string[],
      skipped: [] as string[],
    };
  }
  const request = await prisma.changeRequest.findFirst({
    where: { id: input.requestId, schoolId: user.schoolId },
    select: {
      id: true,
      studentId: true,
      status: true,
      payload: true,
    },
  });
  if (!request) return { ok: false as const, error: "Request not found." };
  if (request.status !== "PENDING" && request.status !== "NEEDS_CLARIFICATION") {
    return {
      ok: false as const,
      error: "The bus company already assigned this request. It can no longer be edited.",
    };
  }

  const parentPhone = formatPhonePlus(input.parentPhone?.trim() || "");
  const parentPhone2 = formatPhonePlus(input.parentPhone2?.trim() || "");
  const parentEmail = usableOpsEmail(input.parentEmail || "");
  const teacherEmail = usableTeacherEmail(input.teacherEmail || "");
  const busCompanyEmail = usableOpsEmail(input.busCompanyEmail || "");
  const coordinatorEmail = usableOpsEmail(input.coordinatorEmail || "");
  const frontDeskEmail = usableOpsEmail(input.frontDeskEmail || "");
  if (!parentSmsNumbers(parentPhone, parentPhone2).length) {
    return { ok: false as const, error: "Primary 1 phone is required so we can text the change." };
  }
  if (!teacherEmail) return { ok: false as const, error: "Teacher email is required." };
  if (!busCompanyEmail) {
    return { ok: false as const, error: "Bus company email is required." };
  }
  if (!coordinatorEmail) {
    return { ok: false as const, error: "Family engagement email is required." };
  }
  if (input.destination === "DAYCARE" && !input.daycareName?.trim()) {
    return { ok: false as const, error: "Enter the daycare name." };
  }
  if (input.destination === "DAYCARE" && !input.daycareAddress?.trim()) {
    return { ok: false as const, error: "Enter the daycare address." };
  }
  if (input.destination === "CUSTOM" && !input.customAddress?.trim()) {
    return { ok: false as const, error: "Enter the new drop-off address." };
  }

  let existingPayload: Record<string, unknown> = {};
  try {
    existingPayload = request.payload ? JSON.parse(request.payload) : {};
  } catch {
    existingPayload = {};
  }
  const targetIds = [
    ...new Set(
      [input.studentId, ...(input.siblingIds || [])].filter(Boolean),
    ),
  ];
  const familyGroupId =
    String(existingPayload.familyGroupId || "") ||
    (targetIds.length > 1 ? randomUUID() : "");
  const related = await prisma.changeRequest.findMany({
    where: {
      schoolId: user.schoolId,
      status: { in: ["PENDING", "NEEDS_CLARIFICATION", "COMPLETED"] },
    },
    select: { id: true, studentId: true, status: true, payload: true },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  const group = related.filter((row) => {
    if (row.id === request.id) return true;
    try {
      const parsed = row.payload ? JSON.parse(row.payload) : {};
      return familyGroupId && parsed.familyGroupId === familyGroupId;
    } catch {
      return false;
    }
  });

  const used = new Set<string>();
  const corrected = await writeRequestCorrection({
    requestId: request.id,
    studentId: input.studentId,
    previousStudentId: request.studentId,
    moveVehicle: false,
    familyGroupId,
    input: {
      ...input,
      parentPhone,
      parentPhone2,
      parentEmail,
      teacherEmail,
      busCompanyEmail,
      coordinatorEmail,
      frontDeskEmail,
    },
    userId: user.id,
    userName: user.name,
    schoolId: user.schoolId,
    basePayload: existingPayload,
  });
  if (!corrected.ok) return corrected;
  used.add(request.id);

  for (const studentId of targetIds) {
    if (studentId === input.studentId) continue;
    const existing = group.find(
      (row) => row.studentId === studentId && !used.has(row.id),
    );
    if (existing) {
      if (
        existing.status !== "PENDING" &&
        existing.status !== "NEEDS_CLARIFICATION"
      ) {
        used.add(existing.id);
        continue;
      }
      let siblingPayload: Record<string, unknown> = {};
      try {
        siblingPayload = existing.payload ? JSON.parse(existing.payload) : {};
      } catch {
        siblingPayload = {};
      }
      const siblingEmails = parseRequestNotifyEmails(existing.payload);
      const siblingLoaded = await loadStudent(studentId);
      const siblingTeacher =
        usableTeacherEmail(siblingEmails.teacherEmail) ||
        usableTeacherEmail(siblingLoaded?.effective.teacherEmail || "") ||
        teacherEmail;
      const saved = await writeRequestCorrection({
        requestId: existing.id,
        studentId,
        previousStudentId: existing.studentId,
        moveVehicle: false,
        familyGroupId,
        input: {
          ...input,
          studentId,
          parentPhone,
          parentPhone2,
          parentEmail,
          teacherEmail: siblingTeacher,
          busCompanyEmail,
          coordinatorEmail,
          frontDeskEmail,
        },
        userId: user.id,
        userName: user.name,
        schoolId: user.schoolId,
        basePayload: siblingPayload,
      });
      if (!saved.ok) return saved;
      used.add(existing.id);
      continue;
    }
    const siblingLoaded = await loadStudent(studentId);
    const created = await saveReceptionChange({
      ...input,
      studentId,
      siblingIds: undefined,
      familyGroupId,
      confirmReplaceChange: true,
      parentPhone,
      parentPhone2,
      parentEmail,
      teacherEmail:
        usableTeacherEmail(siblingLoaded?.effective.teacherEmail || "") ||
        teacherEmail,
      busCompanyEmail,
      coordinatorEmail,
      frontDeskEmail,
    });
    if (!created.ok) return created;
  }

  for (const extra of group) {
    if (used.has(extra.id)) continue;
    if (extra.status === "PENDING" || extra.status === "NEEDS_CLARIFICATION") {
      await prisma.changeRequest
        .update({
          where: { id: extra.id },
          data: { status: "CANCELLED" },
        })
        .catch(() => undefined);
    }
  }

  revalidatePath("/changes");
  revalidatePath("/company");
  revalidatePath("/dashboard");
  revalidatePath("/waiting");
  return {
    ok: true as const,
    waiting: true,
    message: "Request updated. The bus company will see this correction.",
    sent: [] as string[],
    skipped: [] as string[],
  };
}

async function writeRequestCorrection(args: {
  requestId: string;
  studentId: string;
  previousStudentId: string | null;
  moveVehicle: boolean;
  familyGroupId: string;
  input: ReceptionChangeInput;
  userId: string;
  userName: string;
  schoolId: string;
  basePayload: Record<string, unknown>;
}) {
  const loaded = await loadStudent(args.studentId);
  if (!loaded || loaded.record.schoolId !== args.schoolId) {
    return { ok: false as const, error: "Select a student at this school." };
  }
  const input = args.input;
  const trips = input.trips?.length ? input.trips : (["PM"] as Trip[]);
  await moveRequestRide(
    args.previousStudentId || "",
    args.studentId,
    trips,
    args.userId,
    args.moveVehicle,
  );
  if (
    args.previousStudentId &&
    args.previousStudentId !== args.studentId &&
    input.destination === "DAYCARE"
  ) {
    await prisma.student
      .update({
        where: { id: args.previousStudentId },
        data: { daycareId: null },
      })
      .catch(() => undefined);
  }

  const parentPhone = input.parentPhone?.trim() || "";
  const parentPhone2 = input.parentPhone2?.trim() || "";
  await prisma.$executeRaw`
    UPDATE "Student"
    SET "parentEmail" = ${input.parentEmail || loaded.effective.parentEmail || ""},
        "parentPhone" = ${parentPhone || loaded.effective.parentPhone},
        "parentPhone2" = ${parentPhone2}
    WHERE "id" = ${args.studentId}
  `.catch(() => undefined);

  let daycareId = loaded.record.daycareId;
  if (input.destination === "DAYCARE") {
    daycareId = await attachDaycare(
      args.schoolId,
      args.studentId,
      input.daycareName || loaded.effective.daycareName || "Daycare",
      input.daycareAddress || "",
      input.daycarePhone || "",
    );
    await prisma.transportationAssignment
      .updateMany({
        where: { studentId: args.studentId, destination: "DAYCARE" },
        data: { daycareId },
      })
      .catch(() => undefined);
  } else if (input.customAddress?.trim()) {
    const address = input.customAddress.trim();
    const customIds = await prisma.transportationAssignment.findMany({
      where: { studentId: args.studentId, customAddressId: { not: null } },
      select: { customAddressId: true },
    });
    const ids = [
      ...new Set(
        customIds
          .map((row) => row.customAddressId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    if (!ids.length && loaded.record.homeAddressId) ids.push(loaded.record.homeAddressId);
    for (const addressId of ids) {
      await saveCorrectedAddressLine(addressId, address).catch(() => undefined);
    }
  }

  const daycareDays =
    input.destination === "DAYCARE" ? normalizeWeekdays(input.daycareDays) : [];
  const currentRide =
    String(args.basePayload.currentRide || "").trim() || "current bus/van";
  const daycareName =
    input.daycareName?.trim() || loaded.effective.daycareName || "Daycare";
  const daycareSchedule =
    input.destination === "DAYCARE"
      ? daycareScheduleSummary({ daycareDays, daycareName, currentRide })
      : "";
  const when =
    input.duration === "DATE_RANGE" && input.startDate && input.endDate
      ? `${input.startDate} – ${input.endDate}`
      : durationLabel(input.duration);
  const note = input.note?.trim() || "";
  const student = loaded.effective;
  const requestDetail =
    input.destination === "DAYCARE"
      ? daycareSchedule || daycareName
      : input.customAddress?.trim() || "New address";
  const title =
    input.destination === "DAYCARE"
      ? `Daycare change — ${student.fullName}`
      : `Address change — ${student.fullName}`;
  const payload = {
    ...args.basePayload,
    destination: input.destination,
    duration: input.duration,
    trips,
    daycareName: input.destination === "DAYCARE" ? daycareName : "",
    daycareAddress:
      input.destination === "DAYCARE" ? input.daycareAddress?.trim() || "" : "",
    daycarePhone:
      input.destination === "DAYCARE" ? input.daycarePhone?.trim() || "" : "",
    customAddress:
      input.destination === "CUSTOM" ? input.customAddress?.trim() || "" : "",
    correctedAddress:
      input.destination === "DAYCARE"
        ? input.daycareAddress?.trim() || ""
        : input.customAddress?.trim() || "",
    daycareDays,
    daycareSchedule,
    currentRide,
    note,
    startDate: input.startDate || "",
    endDate: input.endDate || "",
    familyGroupId: args.familyGroupId,
    emails: requestNotifyEmailsPayload({
      parentEmail: input.parentEmail,
      parentPhone,
      parentPhone2,
      teacherEmail: input.teacherEmail,
      busCompanyEmail: input.busCompanyEmail,
      coordinatorEmail: input.coordinatorEmail,
      frontDeskEmail: input.frontDeskEmail,
    }),
  };
  await prisma.changeRequest.update({
    where: { id: args.requestId },
    data: {
      studentId: args.studentId,
      trip: trips.join("+"),
      title,
      details: [requestDetail, planLine(student, trips), when, note, `Updated by ${args.userName}.`]
        .filter(Boolean)
        .join(" · "),
      payload: JSON.stringify(payload),
    },
  });
  return { ok: true as const };
}

export async function reviseRouteRequest(
  input: RouteRequestInput & { requestId: string },
) {
  const user = await getSession();
  if (!user) return { ok: false as const, error: "Please sign in." };
  if (!["FRONT_DESK", "COORDINATOR", "ADMINISTRATOR"].includes(user.role)) {
    return { ok: false as const, error: "You cannot edit this request." };
  }
  const request = await prisma.changeRequest.findFirst({
    where: { id: input.requestId, schoolId: user.schoolId },
    select: { id: true, studentId: true, payload: true, status: true },
  });
  if (!request?.studentId) {
    return { ok: false as const, error: "Request not found." };
  }
  if (request.status !== "PENDING" && request.status !== "NEEDS_CLARIFICATION") {
    return {
      ok: false as const,
      error: "The bus company already assigned this request. It can no longer be edited.",
    };
  }
  const firstName = input.firstName.trim();
  const lastName = input.lastName.trim();
  const grade = input.grade.trim();
  const teacherName = input.teacherName.trim();
  const parentPhone = formatPhonePlus(input.parentPhone.trim());
  const parentEmail = usableOpsEmail(input.parentEmail || "");
  const busCompanyEmail = usableOpsEmail(input.busCompanyEmail || "");
  const teacherEmail = usableTeacherEmail(input.teacherEmail || "");
  const coordinatorEmail = usableOpsEmail(input.coordinatorEmail || "");
  const frontDeskEmail = usableOpsEmail(input.frontDeskEmail || "");
  const address = input.address.trim();
  const emergency = input.emergencyContact.trim();
  if (!firstName || !lastName) {
    return { ok: false as const, error: "Enter the student’s first and last name." };
  }
  if (!grade) return { ok: false as const, error: "Enter the grade." };
  if (!parentPhone) return { ok: false as const, error: "Enter the Primary 1 phone." };
  if (!address) return { ok: false as const, error: "Enter the student address." };
  if (!busCompanyEmail) {
    return { ok: false as const, error: "Enter the bus company email." };
  }
  if (!coordinatorEmail) {
    return { ok: false as const, error: "Enter the family engagement email." };
  }

  const loaded = await loadStudent(request.studentId);
  if (!loaded || loaded.record.schoolId !== user.schoolId) {
    return { ok: false as const, error: "Request not found." };
  }
  const nextNotes = withSpedTag(loaded.record.notes || "", Boolean(input.sped));
  await prisma.student.update({
    where: { id: loaded.record.id },
    data: {
      firstName,
      lastName,
      grade: grade || loaded.record.grade,
      parentPhone,
      notes: nextNotes,
    },
  });
  await prisma.$executeRaw`
    UPDATE "Student"
    SET "parentEmail" = ${parentEmail || loaded.effective.parentEmail || ""},
        "emergencyName" = ${emergency},
        "emergencyPhone" = ${emergency}
    WHERE "id" = ${loaded.record.id}
  `.catch(() => undefined);
  if (address && loaded.record.homeAddressId) {
    await saveCorrectedAddressLine(loaded.record.homeAddressId, address).catch(
      () => undefined,
    );
  }
  if (teacherName) {
    await prisma.teacher
      .updateMany({
        where: { classroomId: loaded.effective.classroomId },
        data: { name: teacherName, ...(teacherEmail ? { email: teacherEmail } : {}) },
      })
      .catch(() => undefined);
  }
  let payload: Record<string, unknown> = {};
  try {
    payload = request.payload ? JSON.parse(request.payload) : {};
  } catch {
    payload = {};
  }
  payload.kind = "ROUTE_REQUEST";
  payload.sped = Boolean(input.sped);
  payload.emails = requestNotifyEmailsPayload({
    parentEmail,
    parentPhone,
    teacherEmail,
    busCompanyEmail,
    coordinatorEmail,
    frontDeskEmail,
  });
  await prisma.changeRequest.update({
    where: { id: request.id },
    data: {
      title: `Request for route — ${firstName} ${lastName}`,
      details: [
        grade ? `Grade ${grade}` : "",
        teacherName,
        parentPhone,
        parentEmail,
        address,
        emergency,
        input.sped ? "SPED student" : "",
        `Updated by ${user.name}.`,
      ]
        .filter(Boolean)
        .join(" · "),
      payload: JSON.stringify(payload),
    },
  });
  revalidatePath("/changes");
  revalidatePath("/company");
  revalidatePath("/dashboard");
  revalidatePath("/waiting");
  return {
    ok: true as const,
    message: "Request updated. The bus company will see this correction.",
  };
}

async function rememberAssignedVehicle(
  requestId: string | undefined,
  schoolId: string,
  assignedLabel: string,
  userId: string,
) {
  if (!requestId || !assignedLabel) return;
  await prisma.changeRequest
    .updateMany({
      where: { id: requestId, schoolId },
      data: {
        status: "COMPLETED",
        busNumber: assignedLabel,
        reviewedById: userId,
        reviewedAt: new Date(),
      },
    })
    .catch(() => undefined);
}

export async function assignRequestedBus(input: {
  requestId?: string;
  studentId?: string;
  busNumber?: string;
  vehicle?: "bus" | "van";
  trips?: Trip[];
  amPickupTime?: string;
  pmPickupTime?: string;
  /** Company-confirmed daycare weekdays (other days stay on current bus/van). */
  daycareDays?: WeekdayCode[];
  /** Corrected stop address when the school typed it wrong. */
  address?: string;
  /** Internal: already applying this vehicle to the rest of the family. */
  skipFamily?: boolean;
}) {
  const user = await getSession();
  if (!user) return { ok: false as const, error: "Please sign in." };
  if (user.role !== "BUS_COMPANY") {
    return {
      ok: false as const,
      error: "The bus company assigns the bus or van.",
    };
  }

  const vehicle = input.vehicle === "van" ? "van" : "bus";
  const rideName = (input.busNumber || "").trim();
  if (!rideName) {
    return {
      ok: false as const,
      error:
        vehicle === "van"
          ? "Type the van the company sent."
          : "Type the bus number the company sent.",
    };
  }

  // Slim parallel load — skip full Front Desk student graph.
  const [request, student] = await Promise.all([
    input.requestId
      ? prisma.changeRequest.findFirst({
          where: { id: input.requestId },
          select: {
            id: true,
            studentId: true,
            schoolId: true,
            payload: true,
            status: true,
          },
        })
      : Promise.resolve(null),
    input.studentId
      ? prisma.student.findUnique({
          where: { id: input.studentId },
          select: {
            id: true,
            schoolId: true,
            firstName: true,
            lastName: true,
            assignments: {
              select: {
                trip: true,
                destination: true,
                waitingForAssignment: true,
                busRoute: { select: { number: true } },
                daycare: { select: { name: true } },
              },
            },
          },
        })
      : Promise.resolve(null),
  ]);

  const studentId = input.studentId || request?.studentId || "";
  if (!studentId) {
    return {
      ok: false as const,
      error: "Open Front Desk and search this student first.",
    };
  }

  const row =
    student?.id === studentId
      ? student
      : await prisma.student.findUnique({
          where: { id: studentId },
          select: {
            id: true,
            schoolId: true,
            firstName: true,
            lastName: true,
            assignments: {
              select: {
                trip: true,
                destination: true,
                waitingForAssignment: true,
                busRoute: { select: { number: true } },
                daycare: { select: { name: true } },
              },
            },
          },
        });
  if (!row) {
    return { ok: false as const, error: "Student not found." };
  }
  const schoolId = row.schoolId;
  if (!(await canCompanyAccessSchool(user, schoolId))) {
    return { ok: false as const, error: "That school is not on your list." };
  }

  const requestedTrips = (input.trips || []).filter(
    (trip): trip is Trip => trip === "AM" || trip === "PM",
  );
  const trips: Trip[] = requestedTrips.length ? [...requestedTrips] : [];
  if (!trips.length) {
    for (const trip of ["AM", "PM"] as const) {
      const assignment = row.assignments.find((item) => item.trip === trip);
      if (
        assignment?.waitingForAssignment ||
        !assignment?.busRoute?.number
      ) {
        trips.push(trip);
      }
    }
  }
  if (!trips.length) trips.push("AM", "PM");
  const amPickup = (input.amPickupTime || "").trim();
  const pmPickup = (input.pmPickupTime || "").trim();
  if (trips.includes("AM") && !amPickup) {
    return { ok: false as const, error: "Type the AM pickup time." };
  }
  if (trips.includes("PM") && !pmPickup) {
    return { ok: false as const, error: "Type the PM pickup time." };
  }

  const previous = trips
    .map((trip) => {
      const assignment = row.assignments.find((item) => item.trip === trip);
      if (!assignment) return `${trip}: —`;
      if (assignment.waitingForAssignment) return `${trip}: Waiting for route`;
      if (assignment.busRoute?.number) {
        return `${trip}: Bus ${assignment.busRoute.number}`;
      }
      if (assignment.daycare?.name) {
        return `${trip}: Daycare · ${assignment.daycare.name}`;
      }
      return `${trip}: ${assignment.destination || "—"}`;
    })
    .join(" · ");

  let assignedLabel = "";
  if (vehicle === "van") {
    const van = await ensureVan(schoolId, rideName);
    if (!van) {
      return {
        ok: false as const,
        error: "Type a real van number (Van 1–Van 9). Van 0 is not valid.",
      };
    }
    assignedLabel = van.name;
    await Promise.all([
      prisma.$executeRaw`
        UPDATE "Student"
        SET "vehicleId" = ${van.id}, "updatedAt" = CURRENT_TIMESTAMP
        WHERE "id" = ${studentId}
      `,
      ...trips.map(async (trip) => {
        const current = row.assignments.find((item) => item.trip === trip);
        const time = trip === "AM" ? amPickup : pmPickup;
        await prisma.transportationAssignment.upsert({
          where: { studentId_trip: { studentId, trip } },
          create: {
            studentId,
            trip,
            type: "BUS",
            destination: current?.destination || "HOME",
            busRouteId: null,
            waitingForAssignment: false,
            notes: `${van.name} assigned by ${user.name}.`,
            pickupTime: time,
            effectiveStart: new Date(),
            updatedById: user.id,
          },
          update: {
            type: "BUS",
            busRouteId: null,
            waitingForAssignment: false,
            notes: `${van.name} assigned by ${user.name}.`,
            pickupTime: time,
            updatedById: user.id,
          },
        });
      }),
      prisma.changeRequest.updateMany({
        where: {
          schoolId,
          status: { in: ["PENDING", "NEEDS_CLARIFICATION"] },
          OR: [
            ...(request?.id ? [{ id: request.id }] : []),
            { studentId },
          ],
        },
        data: {
          status: "COMPLETED",
          busNumber: assignedLabel,
          reviewedById: user.id,
          reviewedAt: new Date(),
        },
      }),
    ]);
  } else {
    const busNumber = normalizeBusNumber(rideName);
    if (!busNumber || busNumber === "0") {
      return {
        ok: false as const,
        error: "Type a real bus number (Bus 1 or Bus 2 for NIA).",
      };
    }
    assignedLabel = `Bus ${busNumber}`;
    const routeIds = await Promise.all(
      trips.map((trip) => routeId(schoolId, busNumber, trip)),
    );
    await Promise.all([
      prisma.$executeRaw`
        UPDATE "Student"
        SET "vehicleId" = NULL, "updatedAt" = CURRENT_TIMESTAMP
        WHERE "id" = ${studentId}
      `.catch(() => undefined),
      ...trips.map(async (trip, index) => {
        const current = row.assignments.find((item) => item.trip === trip);
        const time = trip === "AM" ? amPickup : pmPickup;
        await prisma.transportationAssignment.upsert({
          where: { studentId_trip: { studentId, trip } },
          create: {
            studentId,
            trip,
            type: "BUS",
            destination: current?.destination || "HOME",
            busRouteId: routeIds[index],
            waitingForAssignment: false,
            notes: `Bus ${busNumber} assigned by ${user.name}.`,
            pickupTime: time,
            effectiveStart: new Date(),
            updatedById: user.id,
          },
          update: {
            type: "BUS",
            busRouteId: routeIds[index],
            waitingForAssignment: false,
            notes: `Bus ${busNumber} assigned by ${user.name}.`,
            pickupTime: time,
            updatedById: user.id,
          },
        });
      }),
      prisma.changeRequest.updateMany({
        where: {
          schoolId,
          status: { in: ["PENDING", "NEEDS_CLARIFICATION"] },
          OR: [
            ...(request?.id ? [{ id: request.id }] : []),
            { studentId },
          ],
        },
        data: {
          status: "COMPLETED",
          busNumber: assignedLabel,
          reviewedById: user.id,
          reviewedAt: new Date(),
        },
      }),
    ]);
  }

  await rememberAssignedVehicle(request?.id, schoolId, assignedLabel, user.id);

  const companyDaycareDays = normalizeWeekdays(input.daycareDays);
  let payloadText =
    request?.payload ??
    (
      await prisma.changeRequest.findFirst({
        where: {
          schoolId,
          studentId,
          status: { in: ["PENDING", "NEEDS_CLARIFICATION", "COMPLETED"] },
        },
        orderBy: { createdAt: "desc" },
        select: { payload: true },
      })
    )?.payload;

  let parsedPayload: Record<string, unknown> = {};
  try {
    parsedPayload = payloadText ? JSON.parse(payloadText) : {};
  } catch {
    parsedPayload = {};
  }
  const correctedAddress = (input.address || "").trim();
  if (correctedAddress) {
    const isDaycare =
      parsedPayload.destination === "DAYCARE" ||
      Boolean(parsedPayload.daycareName) ||
      Boolean(parsedPayload.daycareAddress);
    parsedPayload.correctedAddress = correctedAddress;
    if (isDaycare) parsedPayload.daycareAddress = correctedAddress;
    else {
      parsedPayload.address = correctedAddress;
      parsedPayload.customAddress = correctedAddress;
    }
    const located = await prisma.student.findUnique({
      where: { id: studentId },
      select: {
        homeAddressId: true,
        daycare: { select: { addressId: true } },
      },
    });
    const addressId = isDaycare
      ? located?.daycare?.addressId || located?.homeAddressId
      : located?.homeAddressId;
    if (addressId) {
      await prisma.address
        .update({
          where: { id: addressId },
          data: {
            line1: correctedAddress,
            city: "",
            state: "",
            zip: "",
          },
        })
        .catch(() => undefined);
      after(() =>
        ensureAddressGeoColumns()
          .then(() => geocodeAndSaveAddress(addressId))
          .catch(() => undefined),
      );
    }
  }

  const currentRide =
    String(parsedPayload.currentRide || "").trim() || "current bus/van";
  const daycareName =
    String(parsedPayload.daycareName || "").trim() || "Daycare";
  const daycareSchedule = companyDaycareDays.length
    ? daycareScheduleSummary({
        daycareDays: companyDaycareDays,
        daycareName,
        currentRide,
      })
    : "";

  if (companyDaycareDays.length && request?.id) {
    const nextPayload = {
      ...parsedPayload,
      daycareDays: companyDaycareDays,
      daycareSchedule,
      currentRide,
      daycareName,
    };
    payloadText = JSON.stringify(nextPayload);
    await prisma.changeRequest
      .update({
        where: { id: request.id },
        data: {
          payload: payloadText,
          details: [
            daycareSchedule,
            `Assigned ${assignedLabel}.`,
            `Company confirmed daycare days; other school days stay on ${currentRide}.`,
          ]
            .filter(Boolean)
            .join(" · "),
        },
      })
      .catch(() => undefined);
  } else if (correctedAddress && request?.id) {
    payloadText = JSON.stringify(parsedPayload);
    await prisma.changeRequest
      .update({
        where: { id: request.id },
        data: { payload: payloadText },
      })
      .catch(() => undefined);
  }

  const nextLabel = [
    vehicle === "van" ? `${assignedLabel} · ${previous}` : previous,
    daycareSchedule,
  ]
    .filter(Boolean)
    .join(" · ");
  const note = [
    `Bus company assigned ${assignedLabel}.`,
    daycareSchedule
      ? `${daycareSchedule}. Other school days stay on ${currentRide}.`
      : "",
    trips.includes("AM") && amPickup ? `AM pickup ${amPickup}.` : "",
    trips.includes("PM") && pmPickup ? `PM pickup ${pmPickup}.` : "",
    correctedAddress ? `Address: ${correctedAddress}.` : "",
  ]
    .filter(Boolean)
    .join(" ");

  const fromRequest = parseRequestNotifyEmails(payloadText);
  const when = vehicle === "van" ? "Assigned van" : "Assigned bus";
  const studentName = `${row.firstName} ${row.lastName}`.trim();

  // Don't block Assign on cache refresh.
  after(() => {
    revalidatePath("/company");
    revalidatePath("/changes");
    revalidatePath("/dashboard");
  });

  const familyGroupId = String(parsedPayload.familyGroupId || "");
  if (!input.skipFamily && familyGroupId && request?.id) {
    const others = await prisma.changeRequest.findMany({
      where: {
        schoolId,
        status: {
          in:
            request.status === "COMPLETED"
              ? ["PENDING", "NEEDS_CLARIFICATION", "COMPLETED"]
              : ["PENDING", "NEEDS_CLARIFICATION"],
        },
        id: { not: request.id },
      },
      select: { id: true, studentId: true, payload: true },
    });
    for (const other of others) {
      let otherPayload: { familyGroupId?: string } = {};
      try {
        otherPayload = other.payload ? JSON.parse(other.payload) : {};
      } catch {
        otherPayload = {};
      }
      if (otherPayload.familyGroupId !== familyGroupId || !other.studentId) {
        continue;
      }
      await assignRequestedBus({
        ...input,
        requestId: other.id,
        studentId: other.studentId,
        skipFamily: true,
      });
    }
  }

  return {
    ok: true as const,
    assigned: assignedLabel,
    notifyPending: true as const,
    emailsFromRequest: requestHasNotifyEmails(fromRequest),
    sent: [] as string[],
    skipped: [] as string[],
    parentEmail: fromRequest.parentEmail,
    parentPhone: fromRequest.parentPhone,
    parentPhone2: fromRequest.parentPhone2,
    teacherEmail: fromRequest.teacherEmail,
    busCompanyEmail: fromRequest.busCompanyEmail,
    coordinatorEmail: fromRequest.coordinatorEmail,
    frontDeskEmail: fromRequest.frontDeskEmail,
    daycareDays: companyDaycareDays,
    daycareSchedule,
    trips,
    amPickup: trips.includes("AM") ? amPickup : "",
    pmPickup: trips.includes("PM") ? pmPickup : "",
    previous,
    next: nextLabel,
    when,
    note,
    message: `${assignedLabel} is saved for ${studentName}. Review who gets the update, then send.`,
  };
}

/** After Assign: send only the emails/phones the company kept on the review screen. */
export async function sendAssignedBusNotice(input: {
  studentId: string;
  trips: Trip[];
  previous: string;
  next: string;
  when: string;
  note: string;
  amPickup?: string;
  pmPickup?: string;
  parentEmail?: string;
  parentPhone?: string;
  parentPhone2?: string;
  teacherEmail?: string;
  busCompanyEmail?: string;
  coordinatorEmail?: string;
  frontDeskEmail?: string;
  sendParentSms?: boolean;
}) {
  const user = await getSession();
  if (!user) return { ok: false as const, error: "Please sign in." };
  if (user.role !== "BUS_COMPANY") {
    return {
      ok: false as const,
      error: "The bus company sends this update.",
    };
  }

  const loaded = await loadStudent(input.studentId);
  if (!loaded) {
    return { ok: false as const, error: "Student not found." };
  }
  const schoolId = loaded.record.schoolId;
  if (!(await canCompanyAccessSchool(user, schoolId))) {
    return { ok: false as const, error: "That school is not on your list." };
  }

  const trips = (input.trips || []).filter(
    (trip): trip is Trip => trip === "AM" || trip === "PM",
  );
  if (!trips.length) {
    return { ok: false as const, error: "Missing trip for this update." };
  }

  const parentEmail = usableOpsEmail(input.parentEmail || "");
  const teacherEmail = usableTeacherEmail(input.teacherEmail || "");
  const busCompanyEmail = usableOpsEmail(input.busCompanyEmail || "");
  const coordinatorEmail = usableOpsEmail(input.coordinatorEmail || "");
  const frontDeskEmail = usableOpsEmail(input.frontDeskEmail || "");
  const schoolEmails = coordinatorEmail ? [coordinatorEmail] : [];

  const student = {
    ...loaded.effective,
    parentEmail,
    parentPhone: formatPhonePlus((input.parentPhone || "").trim()),
    parentPhone2: formatPhonePlus((input.parentPhone2 || "").trim()),
    teacherEmail,
  };

  const notice = await notifyTransportationChange({
    user,
    student,
    trips,
    previous: input.previous || "",
    next: input.next || planLine(student, trips),
    when: input.when || "Assigned bus",
    note: input.note || "",
    waiting: false,
    amPickup: input.amPickup || "",
    pmPickup: input.pmPickup || "",
    parentSms: "assigned",
    sendParentSms: input.sendParentSms !== false,
    parentEmail,
    teacherEmail,
    teacherEmails: teacherEmail ? [teacherEmail] : [],
    busCompanyEmail,
    notifySchool: schoolEmails.length > 0,
    schoolEmails,
  });

  revalidatePath("/company");

  return {
    ok: true as const,
    sent: notice.sent,
    skipped: notice.skipped,
    parentEmail,
    parentPhone: student.parentPhone,
    parentPhone2: student.parentPhone2,
    teacherEmail,
    busCompanyEmail,
    coordinatorEmail,
    frontDeskEmail,
    message: "Update sent.",
  };
}
