import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { isNextNavigation } from "@/components/PageBusy";
import { isAimSchool } from "@/lib/aim-fleet";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { loadVehicles } from "@/lib/gate";
import { formatDateTime, schoolLocalTime } from "@/lib/dates";
import { companyFleetForSchool } from "@/lib/school-fleet";
import {
  companySchoolGroupIds,
  loadCompanySchools,
  type CompanySchool,
} from "@/lib/company-access";
import {
  companyAddressFor,
  companyChangeEmail,
  companyEffectiveDate,
  companyRequestKind,
  destinationFromStudent,
  planLine,
} from "@/lib/change-notify";
import { loadCompanyOpenRequests } from "@/lib/company-open-requests";
import { changeRequestLabel, isPlanWaiting, isWaitingRide } from "@/lib/format";
import {
  daycareScheduleSummary,
  normalizeWeekdays,
} from "@/lib/daycare-days";
import {
  parseRequestNotifyEmails,
  requestHasNotifyEmails,
} from "@/lib/request-notify-emails";
import type { EffectiveStudent, Trip } from "@/lib/types";
import {
  CompanyBoard,
  type CompanyDesk,
  type CompanyRequest,
} from "./CompanyBoard";

function gradeOnly(grade: string) {
  return String(grade).replace(/^grade\s+/i, "") || "—";
}

function isWaiting(student: EffectiveStudent) {
  return isWaitingRide(student);
}

function requestFor(student: EffectiveStudent) {
  for (const plan of [student.pm, student.am]) {
    if (plan.destination === "DAYCARE") {
      return plan.daycareName ? `Daycare · ${plan.daycareName}` : "Daycare";
    }
    if (plan.destination === "CUSTOM") {
      return plan.customAddress
        ? `New address · ${plan.customAddress}`
        : "New address";
    }
  }
  if (
    student.enrollmentSource === "ROUTE_REQUEST" ||
    student.enrollmentSource === "NEW_APPLICATION"
  ) {
    return student.homeAddress && student.homeAddress !== "—"
      ? `New student · ${student.homeAddress}`
      : "New student";
  }
  if (isWaiting(student)) return "New request";
  return "Needs bus";
}

function requestFromChange(row: {
  title: string;
  details: string;
  payload: string | null;
  student: EffectiveStudent;
}): { title: string; summary: string } {
  const blob = `${row.title} ${row.details} ${row.payload || ""}`;
  try {
    const payload = row.payload ? JSON.parse(row.payload) : null;
    if (payload?.kind === "DISCONTINUE" || /discontinue/i.test(row.title)) {
      return {
        title: "Discontinue transportation",
        summary: payload?.reason
          ? String(payload.reason)
          : "Remove bus or van service",
      };
    }
    if (payload?.destination === "DAYCARE" || payload?.daycareName) {
      const days = normalizeWeekdays(payload?.daycareDays);
      if (days.length) {
        return {
          title: "Daycare drop-off change",
          summary:
            payload?.daycareSchedule ||
            daycareScheduleSummary({
              daycareDays: days,
              daycareName:
                payload?.daycareName || row.student.daycareName || "Daycare",
              currentRide: payload?.currentRide || "current bus/van",
            }),
        };
      }
      return {
        title: "Daycare drop-off change",
        summary: payload?.daycareName
          ? `Daycare · ${payload.daycareName}`
          : "Daycare",
      };
    }
    if (payload?.customAddress) {
      return {
        title: "New address",
        summary: `New address · ${payload.customAddress}`,
      };
    }
  } catch {
    // ignore
  }
  if (/discontinue|removal/i.test(blob)) {
    return {
      title: "Discontinue transportation",
      summary: "Remove bus or van service",
    };
  }
  if (/daycare/i.test(blob)) {
    return {
      title: "Daycare drop-off change",
      summary: row.student.daycareName
        ? `Daycare · ${row.student.daycareName}`
        : "Daycare",
    };
  }
  if (/address|CUSTOM/i.test(blob)) {
    return { title: "New address", summary: requestFor(row.student) };
  }
  if (/request for route|new route|new student/i.test(blob)) {
    return {
      title: "New student transportation",
      summary:
        row.student.homeAddress && row.student.homeAddress !== "—"
          ? row.student.homeAddress
          : "New student",
    };
  }
  return { title: "Transportation request", summary: requestFor(row.student) };
}

function streetFromStudent(student: EffectiveStudent) {
  const where = sittingWhere(student);
  if (
    !where ||
    /^(bus or van|new request|daycare|new address|current bus\/van)$/i.test(
      where.trim(),
    )
  ) {
    return student.daycareAddress && student.daycareAddress !== "—"
      ? student.daycareAddress
      : "";
  }
  return where;
}

function sittingWhere(student: EffectiveStudent) {
  for (const plan of [student.pm, student.am]) {
    if (plan.destination === "DAYCARE") {
      return (
        student.daycareAddress ||
        plan.daycareName ||
        student.daycareName ||
        "Daycare"
      );
    }
    if (plan.destination === "CUSTOM") {
      return plan.customAddress || "New address";
    }
  }
  if (student.homeAddress && student.homeAddress !== "—") {
    return student.homeAddress;
  }
  return changeRequestLabel(student);
}

function companyEmail(student: EffectiveStudent, trips: Trip[]) {
  const used = trips.length ? trips : (["PM"] as Trip[]);
  const kind = companyRequestKind({
    destination: destinationFromStudent(student),
    waiting: isWaiting(student),
    enrollmentSource: student.enrollmentSource,
  });
  const mail = companyChangeEmail({
    studentName: student.fullName,
    grade: student.grade,
    trips: used,
    next: planLine(student, used),
    when: companyEffectiveDate(student, used),
    kind,
    address: companyAddressFor({ kind, student }),
    amPickup: used.includes("AM") ? student.am.pickupTime : "",
    pmPickup: used.includes("PM") ? student.pm.pickupTime : "",
  });
  return { subject: mail.subject, body: mail.text };
}

function savedRideLabel(student: EffectiveStudent) {
  for (const plan of [student.pm, student.am]) {
    if (plan.busNumber && !/^van/i.test(plan.busNumber)) {
      return /^3rd/i.test(plan.busNumber)
        ? "3rd bus"
        : `Bus ${plan.busNumber.replace(/^bus\s+/i, "")}`;
    }
    const van = plan.notes?.match(/Van\s+[A-Za-z0-9-]+/i)?.[0];
    if (van) return van.replace(/^van/i, "Van");
  }
  return "";
}

function groupFamilyRequests(rows: CompanyRequest[]) {
  const seen = new Set<string>();
  const grouped: CompanyRequest[] = [];
  for (const row of rows) {
    const groupId = row.familyGroupId || "";
    if (!groupId) {
      grouped.push(row);
      continue;
    }
    if (seen.has(groupId)) continue;
    seen.add(groupId);
    const members = rows.filter((item) => item.familyGroupId === groupId);
    if (members.length < 2) {
      grouped.push(row);
      continue;
    }
    grouped.push({
      ...row,
      name: members.map((item) => item.name).join(", "),
      memberNames: members.map((item) => item.name),
      grade: [...new Set(members.map((item) => item.grade))].join(", "),
      teacher: [...new Set(members.map((item) => item.teacher))].join(", "),
      changed: members.every((item) => item.changed),
    });
  }
  return grouped;
}

async function loadSchoolDesk(school: CompanySchool): Promise<CompanyDesk> {
  const aim = isAimSchool(school.name);
  const locked = companyFleetForSchool(school.name);
  const schoolIds = await companySchoolGroupIds(school);

  // Locked fleets (NIA / Aim) skip vehicle + route scans on every Open requests click.
  const [openRows, vehicleLists, routeLists] = await Promise.all([
    loadCompanyOpenRequests(schoolIds),
    locked
      ? Promise.resolve([[]] as Awaited<ReturnType<typeof loadVehicles>>[])
      : Promise.all(
          schoolIds.map((schoolId) => loadVehicles(schoolId).catch(() => [])),
        ),
    locked
      ? Promise.resolve([[]] as Array<Array<{ number: string }>>)
      : Promise.all(
          schoolIds.map(async (schoolId) => {
            const db = supabaseAdmin();
            if (!db) return [];
            const { data } = await db
              .from("BusRoute")
              .select("number")
              .eq("schoolId", schoolId);
            return (data || []).map((row) => ({
              number: String(row.number || ""),
            }));
          }),
        ),
  ]);
  const vehicles = vehicleLists.flat();
  const routes = routeLists.flat();

  const vans = locked
    ? locked.vans
    : aim
      ? []
      : vehicles
          .filter(
            (vehicle) =>
              vehicle.vehicleType.toUpperCase() === "VAN" ||
              /van/i.test(vehicle.name),
          )
          .map((vehicle) => ({ id: vehicle.id, name: vehicle.name }));

  const buses = locked
    ? locked.buses
    : [
        ...new Set([
          ...routes.map((route) => route.number),
          ...vehicles
            .filter(
              (vehicle) =>
                vehicle.vehicleType.toUpperCase() === "BUS" &&
                !/van/i.test(vehicle.name),
            )
            .map((vehicle) =>
              vehicle.name.replace(/^Bus\s+/i, "").trim(),
            )
            .filter(Boolean),
        ]),
      ].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  const rows: CompanyRequest[] = openRows.map((row) => {
    const { student, requestedAt, status, busNumber } = row;
    const requestInfo = requestFromChange(row);
    const stillOpen =
      status === "PENDING" || status === "NEEDS_CLARIFICATION";
    const trips: Trip[] = stillOpen
      ? [
          ...(isPlanWaiting(student.am) ? (["AM"] as const) : []),
          ...(isPlanWaiting(student.pm) ? (["PM"] as const) : []),
        ]
      : (["AM", "PM"] as Trip[]);
    const used = trips.length ? trips : (["AM", "PM"] as Trip[]);
    const notifyEmails = parseRequestNotifyEmails(row.payload);
    let daycareSchedule = "";
    let daycareDays: ReturnType<typeof normalizeWeekdays> = [];
    let familyGroupId = "";
    let payloadTrips: Trip[] = [];
    let submittedAddress = "";
    try {
      const payload = row.payload ? JSON.parse(row.payload) : null;
      familyGroupId = String(payload?.familyGroupId || "");
      submittedAddress = String(
        payload?.daycareAddress ||
          payload?.customAddress ||
          payload?.correctedAddress ||
          "",
      ).trim();
      if (Array.isArray(payload?.trips)) {
        payloadTrips = payload.trips.filter(
          (trip: unknown): trip is Trip => trip === "AM" || trip === "PM",
        );
      }
      daycareDays = normalizeWeekdays(payload?.daycareDays);
      if (daycareDays.length) {
        daycareSchedule =
          payload?.daycareSchedule ||
          daycareScheduleSummary({
            daycareDays,
            daycareName:
              payload?.daycareName || student.daycareName || "Daycare",
            currentRide: payload?.currentRide || "current bus/van",
          });
      }
    } catch {
      // ignore
    }
    return {
      id: row.id,
      studentId: student.id,
      name: student.fullName,
      memberNames: [student.fullName],
      grade: gradeOnly(student.grade),
      teacher: student.teacherName || "—",
      parent:
        student.parentName && student.parentName !== "—"
          ? student.parentName
          : "—",
      requestTitle: requestInfo.title,
      request: requestInfo.summary,
      daycareSchedule: daycareSchedule || undefined,
      daycareDays: daycareDays.length ? daycareDays : undefined,
      sitting: submittedAddress || streetFromStudent(student),
      requestDate: formatDateTime(requestedAt),
      requestDateKey: schoolLocalTime(requestedAt).dateKey,
      effectiveDate: companyEffectiveDate(student, used),
      email: companyEmail(student, trips),
      trips: !stillOpen && payloadTrips.length ? payloadTrips : used,
      // Permanent log: completed stays green; unfinished stay yellow.
      changed: !stillOpen,
      assignedVehicle: stillOpen
        ? undefined
        : (busNumber || "").trim() || savedRideLabel(student) || undefined,
      savedAmPickup: stillOpen ? undefined : student.am.pickupTime || undefined,
      savedPmPickup: stillOpen ? undefined : student.pm.pickupTime || undefined,
      removal: requestInfo.title === "Discontinue transportation",
      notifyEmails: requestHasNotifyEmails(notifyEmails)
        ? notifyEmails
        : undefined,
      familyGroupId: familyGroupId || undefined,
    };
  });

  const groupedRows = groupFamilyRequests(rows);

  return {
    schoolId: school.id,
    schoolName: school.name,
    buses,
    vans,
    aimSchool: aim,
    hideVan: locked?.hideVan ?? aim,
    rows: groupedRows,
  };
}

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export default async function CompanyPage({
  searchParams,
}: {
  searchParams: Promise<{ school?: string }>;
}) {
  const session = await getSession();
  if (!session) return null;
  if (session.role !== "BUS_COMPANY") redirect("/changes");

  const { school: wanted } = await searchParams;
  let schools: Awaited<ReturnType<typeof loadCompanySchools>> = [];
  const liveName = session.name || "Bus company";
  try {
    schools = await loadCompanySchools(session);
  } catch (error) {
    if (isNextNavigation(error)) throw error;
    console.error("Company schools failed", error);
    schools = [];
  }
  const selected =
    schools.find((school) => school.id === wanted || school.slug === wanted) ||
    schools[0];
  if (!selected) {
    return (
      <div>
        <h1 className="font-serif text-4xl text-navy">{liveName}</h1>
        <p className="mt-1 text-lg font-semibold text-navy">Open requests</p>
        <p className="mt-2 text-muted">
          No school is assigned to this login yet. Ask AMPM Flow to add the
          schools you serve.
        </p>
      </div>
    );
  }

  const fleet = companyFleetForSchool(selected.name);
  let desk: CompanyDesk;
  try {
    desk = await loadSchoolDesk(selected);
  } catch (error) {
    if (isNextNavigation(error)) throw error;
    console.error("Company desk failed", error);
    desk = {
      schoolId: selected.id,
      schoolName: selected.name,
      buses: fleet?.buses ?? [],
      vans: fleet?.vans ?? [],
      aimSchool: isAimSchool(selected.name),
      hideVan: fleet?.hideVan ?? isAimSchool(selected.name),
      rows: [],
    };
  }

  return (
    <CompanyBoard
      companyName={liveName}
      schools={schools}
      schoolId={selected.id}
      desks={[desk]}
    />
  );
}
