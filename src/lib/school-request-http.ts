import { randomUUID } from "crypto";
import { saveSchoolEmailsHttp } from "@/lib/desk-http";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { todayKey } from "@/lib/dates";
import { durationLabel } from "@/lib/format";
import {
  daycareScheduleSummary,
  normalizeWeekdays,
  type WeekdayCode,
} from "@/lib/daycare-days";
import { requestNotifyEmailsPayload } from "@/lib/request-notify-emails";
import type {
  Destination,
  DurationType,
  EffectiveStudent,
  PlanSnapshot,
  SessionUser,
  Trip,
} from "@/lib/types";

type SaveArgs = {
  user: SessionUser;
  studentId: string;
  destination: Destination;
  trips: Trip[];
  duration: DurationType;
  startDate?: string;
  endDate?: string;
  customAddress?: string;
  daycareName?: string;
  daycareAddress?: string;
  daycarePhone?: string;
  daycareDays?: WeekdayCode[];
  parentPhone: string;
  parentPhone2: string;
  parentEmail: string;
  teacherEmail: string;
  busCompanyEmail: string;
  coordinatorEmail: string;
  frontDeskEmail: string;
  note: string;
  confirmPermanent?: boolean;
  confirmReplaceChange?: boolean;
  familyGroupId?: string;
  /** Update this open request instead of creating another one. */
  requestId?: string;
};

export type SchoolRequestHttpResult =
  | {
      ok: true;
      student: EffectiveStudent;
      previous: string;
      next: string;
      when: string;
      note: string;
    }
  | { ok: false; error: string; needsConfirm?: boolean };

function nowIso() {
  return new Date().toISOString();
}

function publicDbError(
  error: { message?: string } | null,
  fallback: string,
) {
  const message = error?.message?.trim() || "";
  if (message) console.error(fallback, message);
  if (!message || /password|secret|apikey|bearer/i.test(message)) {
    return fallback;
  }
  return `${fallback} ${message}`.slice(0, 220);
}

function emptyPlan(
  trip: Trip,
  destination: Destination,
  daycareName: string,
  customAddress: string,
  duration: DurationType,
): PlanSnapshot {
  return {
    trip,
    type: "BUS",
    destination,
    busNumber: "",
    daycareName: daycareName || null,
    customAddress: customAddress || null,
    waitingForAssignment: true,
    notes: "",
    source: duration,
    location: "",
  };
}

/**
 * Save a school daycare or address request over HTTPS.
 * The live Prisma pooler often throws, which the form shows as
 * "Could not send the request."
 * Returns null only when Supabase is not configured.
 */
export async function submitSchoolRequestHttp(
  args: SaveArgs,
): Promise<SchoolRequestHttpResult | null> {
  if (args.destination !== "DAYCARE" && args.destination !== "CUSTOM") {
    return null;
  }
  const db = supabaseAdmin();
  if (!db) return null;

  const { data: student, error: studentError } = await db
    .from("Student")
    .select(
      "id, schoolId, studentId, firstName, lastName, grade, parentName, parentPhone, parentPhone2, parentEmail, emergencyName, emergencyPhone, classroomId, daycareId, vehicleId, notes, enrollmentSource, homeAddressId",
    )
    .eq("id", args.studentId)
    .eq("schoolId", args.user.schoolId)
    .maybeSingle();
  if (studentError) {
    return {
      ok: false,
      error: publicDbError(studentError, "Could not open this student."),
    };
  }
  if (!student) return { ok: false, error: "Student not found." };

  let existingPayload: Record<string, unknown> = {};
  if (args.requestId) {
    const { data: openRequest, error: openError } = await db
      .from("ChangeRequest")
      .select("id, status, payload")
      .eq("id", args.requestId)
      .eq("schoolId", args.user.schoolId)
      .maybeSingle();
    if (openError) {
      return {
        ok: false,
        error: publicDbError(openError, "Could not open this request."),
      };
    }
    if (!openRequest) return { ok: false, error: "Request not found." };
    if (
      openRequest.status !== "PENDING" &&
      openRequest.status !== "NEEDS_CLARIFICATION"
    ) {
      return {
        ok: false,
        error:
          "The bus company already assigned this request. It can no longer be edited.",
      };
    }
    if (openRequest.payload && typeof openRequest.payload === "object") {
      existingPayload = openRequest.payload as Record<string, unknown>;
    } else if (openRequest.payload) {
      try {
        existingPayload = JSON.parse(String(openRequest.payload));
      } catch {
        existingPayload = {};
      }
    }
  }

  if (!args.confirmReplaceChange && !args.requestId) {
    const { data: temps, error: tempError } = await db
      .from("TemporaryChange")
      .select("id")
      .eq("studentId", args.studentId)
      .eq("undone", false)
      .eq("status", "APPROVED")
      .in("durationType", ["TODAY", "DATE_RANGE"])
      .gte("endDate", todayKey())
      .limit(1);
    if (!tempError && temps?.length) {
      const fullName = `${student.firstName || ""} ${student.lastName || ""}`.trim();
      return {
        ok: false,
        needsConfirm: true,
        error: `${fullName} already has a change. Confirm to save a new change.`,
      };
    }
  }

  const daycareDays =
    args.destination === "DAYCARE" ? normalizeWeekdays(args.daycareDays) : [];
  if (args.destination === "DAYCARE") {
    if (!args.daycareName?.trim() && !student.daycareId) {
      return {
        ok: false,
        error: "Enter the daycare name so we can send the student there.",
      };
    }
    if (!daycareDays.length) {
      return {
        ok: false,
        error:
          "Choose which school days go to daycare. Other days stay on the current bus or van.",
      };
    }
    if (!args.daycareAddress?.trim()) {
      return { ok: false, error: "Enter the daycare address." };
    }
  }
  if (args.destination === "CUSTOM" && !args.customAddress?.trim()) {
    return { ok: false, error: "Enter the new drop-off address." };
  }
  if (args.duration === "PERMANENT" && !args.confirmPermanent) {
    return {
      ok: false,
      error: "Confirm this permanent change before saving.",
    };
  }

  const stamp = nowIso();
  let daycareId = (student.daycareId as string | null) || null;
  const daycareName = args.daycareName?.trim() || "";
  const daycareAddress = args.daycareAddress?.trim() || "";

  if (args.destination === "DAYCARE" && (daycareName || daycareAddress)) {
    const name = daycareName || "Daycare";
    const { data: existing, error: findError } = await db
      .from("Daycare")
      .select("id, addressId")
      .eq("schoolId", args.user.schoolId)
      .eq("name", name)
      .limit(1);
    if (findError) {
      return {
        ok: false,
        error: publicDbError(findError, "Could not save the daycare."),
      };
    }
    const found = existing?.[0];
    if (found?.id) {
      daycareId = found.id;
      if (daycareAddress && found.addressId) {
        await db
          .from("Address")
          .update({
            line1: daycareAddress,
            city: "",
            state: "",
            zip: "",
          })
          .eq("id", found.addressId);
      }
      if (args.daycarePhone?.trim()) {
        await db
          .from("Daycare")
          .update({ phone: args.daycarePhone.trim() })
          .eq("id", found.id);
      }
    } else {
      const addressId = randomUUID();
      const createdDaycareId = randomUUID();
      const addressInsert = await db.from("Address").insert({
        id: addressId,
        schoolId: args.user.schoolId,
        line1: daycareAddress || "Daycare address pending",
        city: "",
        state: "",
        zip: "",
        label: "daycare",
        createdAt: stamp,
      });
      if (addressInsert.error) {
        return {
          ok: false,
          error: publicDbError(addressInsert.error, "Could not save the daycare address."),
        };
      }
      const daycareInsert = await db.from("Daycare").insert({
        id: createdDaycareId,
        schoolId: args.user.schoolId,
        addressId,
        name,
        phone: args.daycarePhone?.trim() || "",
        createdAt: stamp,
      });
      if (daycareInsert.error) {
        return {
          ok: false,
          error: publicDbError(daycareInsert.error, "Could not save the daycare."),
        };
      }
      daycareId = createdDaycareId;
    }
  }

  let customAddressId: string | null = null;
  if (args.destination === "CUSTOM" && args.customAddress?.trim()) {
    customAddressId = randomUUID();
    const raw = args.customAddress.trim();
    const zip = raw.match(/\b(\d{5})(?:-\d{4})?\b/)?.[1] || "";
    const created = await db.from("Address").insert({
      id: customAddressId,
      schoolId: args.user.schoolId,
      line1: raw,
      city: "Minneapolis",
      state: "MN",
      zip,
      label: "custom",
      createdAt: stamp,
    });
    if (created.error) {
      return {
        ok: false,
        error: publicDbError(created.error, "Could not save the new address."),
      };
    }
  }

  const studentUpdate = await db
    .from("Student")
    .update({
      parentEmail: args.parentEmail || student.parentEmail || "",
      parentPhone: args.parentPhone || student.parentPhone || "",
      parentPhone2: args.parentPhone2 || "",
      daycareId,
      updatedAt: stamp,
    })
    .eq("id", args.studentId)
    .eq("schoolId", args.user.schoolId);
  if (studentUpdate.error) {
    return {
      ok: false,
      error: publicDbError(studentUpdate.error, "Could not update the student."),
    };
  }

  if (args.teacherEmail && student.classroomId) {
    await db
      .from("Teacher")
      .update({ email: args.teacherEmail })
      .eq("classroomId", student.classroomId);
  }

  const { data: plans } = await db
    .from("TransportationAssignment")
    .select("trip, busRouteId")
    .eq("studentId", args.studentId);
  const routeIds = [
    ...new Set((plans || []).map((row) => row.busRouteId).filter(Boolean)),
  ] as string[];
  const routeNumber = new Map<string, string>();
  if (routeIds.length) {
    const { data: routes } = await db
      .from("BusRoute")
      .select("id, number")
      .in("id", routeIds);
    for (const route of routes || []) {
      if (route.id && route.number) routeNumber.set(route.id, route.number);
    }
  }
  const rideLabels: string[] = [];
  for (const trip of args.trips) {
    const plan = (plans || []).find((row) => row.trip === trip);
    const number = plan?.busRouteId ? routeNumber.get(plan.busRouteId) : "";
    if (number) rideLabels.push(`Bus ${number}`);
  }
  if (student.vehicleId) {
    const { data: van } = await db
      .from("TransportVehicle")
      .select("name")
      .eq("id", student.vehicleId)
      .maybeSingle();
    if (van?.name) rideLabels.push(van.name);
  }
  const currentRide = [...new Set(rideLabels)].join(" / ") || "current bus/van";

  const when =
    args.duration === "DATE_RANGE" && args.startDate && args.endDate
      ? `${args.startDate} – ${args.endDate}`
      : durationLabel(args.duration);
  const daycareSchedule =
    args.destination === "DAYCARE"
      ? daycareScheduleSummary({
          daycareDays,
          daycareName: daycareName || "Daycare",
          currentRide,
        })
      : "";
  const scheduleNote = daycareSchedule
    ? `${daycareSchedule}. Assign daycare for those days only; leave home days on ${currentRide}.`
    : "";
  const combinedNote = [args.note, scheduleNote].filter(Boolean).join(" ");
  const fullName = `${student.firstName || ""} ${student.lastName || ""}`.trim();
  const requestTitle =
    args.destination === "DAYCARE"
      ? `Daycare change — ${fullName}`
      : `Address change — ${fullName}`;
  const requestDetail =
    args.destination === "DAYCARE"
      ? daycareSchedule || daycareName || "Daycare"
      : args.customAddress?.trim() || "New address";

  const startDate =
    args.duration === "DATE_RANGE" ? args.startDate || todayKey() : todayKey();
  const endDate =
    args.duration === "DATE_RANGE" ? args.endDate || startDate : todayKey();

  for (const trip of args.trips) {
    if (args.duration === "PERMANENT") {
      const { data: existingPlan } = await db
        .from("TransportationAssignment")
        .select("id")
        .eq("studentId", args.studentId)
        .eq("trip", trip)
        .maybeSingle();
      const planRow = {
        type: "BUS",
        destination: args.destination,
        busRouteId: null,
        daycareId: args.destination === "DAYCARE" ? daycareId : null,
        customAddressId,
        waitingForAssignment: true,
        notes: combinedNote || args.note || "",
        updatedById: args.user.id,
        updatedAt: stamp,
      };
      const saved = existingPlan?.id
        ? await db
            .from("TransportationAssignment")
            .update(planRow)
            .eq("id", existingPlan.id)
        : await db.from("TransportationAssignment").insert({
            ...planRow,
            id: randomUUID(),
            studentId: args.studentId,
            trip,
            pickupTime: "",
            effectiveStart: stamp,
            createdAt: stamp,
          });
      if (saved.error) {
        return {
          ok: false,
          error: publicDbError(saved.error, "Could not save the ride change."),
        };
      }
    } else {
      const created = await db.from("TemporaryChange").insert({
        id: randomUUID(),
        studentId: args.studentId,
        trip,
        type: "BUS",
        destination: args.destination,
        busRouteId: null,
        daycareId: args.destination === "DAYCARE" ? daycareId : null,
        customAddressId,
        waitingForAssignment: true,
        durationType: args.duration,
        startDate,
        endDate,
        reason: combinedNote || args.note || "",
        status: "APPROVED",
        undone: false,
        createdById: args.user.id,
        approvedById: args.user.id,
        approvedAt: stamp,
        createdAt: stamp,
        updatedAt: stamp,
      });
      if (created.error) {
        return {
          ok: false,
          error: publicDbError(created.error, "Could not save the ride change."),
        };
      }
    }
  }

  let classroomName = "Unassigned";
  let teacherName = "Unassigned";
  if (student.classroomId) {
    const { data: room } = await db
      .from("Classroom")
      .select("name")
      .eq("id", student.classroomId)
      .maybeSingle();
    if (room?.name) classroomName = room.name;
    const { data: teachers } = await db
      .from("Teacher")
      .select("name")
      .eq("classroomId", student.classroomId)
      .limit(1);
    if (teachers?.[0]?.name) teacherName = teachers[0].name;
  }

  let homeAddress = "";
  if (student.homeAddressId) {
    const { data: home } = await db
      .from("Address")
      .select("line1, city, state, zip")
      .eq("id", student.homeAddressId)
      .maybeSingle();
    if (home?.line1) {
      homeAddress = [home.line1, home.city, home.state, home.zip]
        .filter(Boolean)
        .join(", ");
    }
  }

  const familyGroupId =
    args.familyGroupId || String(existingPayload.familyGroupId || "");
  const requestPayload = JSON.stringify({
      destination: args.destination,
      duration: args.duration,
      trips: args.trips,
      waiting: true,
      daycareName: daycareName || "",
      daycareAddress,
      daycarePhone: args.daycarePhone?.trim() || "",
      customAddress: args.customAddress?.trim() || "",
      daycareDays,
      currentRide,
      daycareSchedule,
      note: combinedNote || args.note || "",
      startDate: args.startDate || "",
      endDate: args.endDate || "",
      familyGroupId,
      emails: requestNotifyEmailsPayload({
        parentEmail: args.parentEmail,
        parentPhone: args.parentPhone,
        parentPhone2: args.parentPhone2,
        teacherEmail: args.teacherEmail,
        busCompanyEmail: args.busCompanyEmail,
        coordinatorEmail: args.coordinatorEmail,
        frontDeskEmail: args.frontDeskEmail,
      }),
    });
  const details = [
    requestDetail,
    when,
    combinedNote,
    args.destination === "DAYCARE"
      ? "Waiting for a daycare route on the selected days."
      : "Waiting for the bus company to assign this stop.",
    args.requestId
      ? `Updated by ${args.user.name}.`
      : `Entered by ${args.user.name}.`,
  ]
    .filter(Boolean)
    .join(" · ");
  const request = args.requestId
    ? await db
        .from("ChangeRequest")
        .update({
          studentId: args.studentId,
          trip: args.trips.join("+"),
          title: requestTitle,
          details,
          payload: requestPayload,
          updatedAt: stamp,
        })
        .eq("id", args.requestId)
        .eq("schoolId", args.user.schoolId)
    : await db.from("ChangeRequest").insert({
        id: randomUUID(),
        schoolId: args.user.schoolId,
        studentId: args.studentId,
        trip: args.trips.join("+"),
        source: args.user.role,
        title: requestTitle,
        details,
        status: "PENDING",
        busNumber: null,
        companyNote: "",
        payload: requestPayload,
        createdById: args.user.id,
        reviewedById: null,
        reviewedAt: null,
        createdAt: stamp,
        updatedAt: stamp,
      });
  if (request.error) {
    return {
      ok: false,
      error: publicDbError(request.error, "Could not send the request to the bus company."),
    };
  }

  await saveSchoolEmailsHttp(args.user.schoolId, {
    busCompanyEmail: args.busCompanyEmail,
    coordinatorEmail: args.coordinatorEmail,
  }).catch(() => undefined);

  const planFor = (trip: Trip) =>
    emptyPlan(
      trip,
      args.destination,
      daycareName,
      args.customAddress?.trim() || "",
      args.duration,
    );

  return {
    ok: true,
    previous: currentRide,
    next: daycareSchedule || requestDetail,
    when,
    note: combinedNote,
    student: {
      id: student.id,
      studentId: student.studentId || "",
      firstName: student.firstName || "",
      lastName: student.lastName || "",
      fullName,
      grade: student.grade || "—",
      parentName: student.parentName || "—",
      parentPhone: args.parentPhone || student.parentPhone || "",
      parentPhone2: args.parentPhone2 || "",
      parentEmail: args.parentEmail || student.parentEmail || "",
      emergencyName: student.emergencyName || "",
      emergencyPhone: student.emergencyPhone || "",
      homeAddress,
      daycareName: daycareName || null,
      daycareAddress: daycareAddress || null,
      daycarePhone: args.daycarePhone?.trim() || null,
      classroomId: student.classroomId || "",
      classroomName,
      teacherName,
      teacherEmail: args.teacherEmail,
      notes: student.notes || "",
      enrollmentSource: student.enrollmentSource || "RETURNING",
      am: planFor("AM"),
      pm: planFor("PM"),
      lastUpdatedBy: args.user.name,
      lastUpdatedAt: stamp,
    },
  };
}
