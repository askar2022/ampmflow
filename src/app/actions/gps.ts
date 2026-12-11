"use server";

import { getSession } from "@/lib/auth";
import { loadCompanySchools } from "@/lib/company-access";
import { todayKey } from "@/lib/dates";
import { loadSchoolNameHttp } from "@/lib/desk-http";
import {
  formatGpsStamp,
  loadGpsArrivalDays,
  loadGpsArrivals,
  loadGpsTripReport,
  recordLiveGpsBuses,
} from "@/lib/gps-log";
import { fetchOneStepLiveBuses, onestepGpsConfigured } from "@/lib/onestep-gps";

async function resolveGpsSchoolId(schoolId?: string) {
  const user = await getSession();
  if (!user) return { ok: false as const, error: "Sign in required." };

  let resolvedSchoolId = user.schoolId;
  if (user.role === "BUS_COMPANY") {
    if (schoolId) {
      const schools = await loadCompanySchools(user);
      if (!schools.some((school) => school.id === schoolId)) {
        return { ok: false as const, error: "That school is not on your list." };
      }
      resolvedSchoolId = schoolId;
    }
  } else if (
    !["COORDINATOR", "ADMINISTRATOR", "FRONT_DESK"].includes(user.role)
  ) {
    return { ok: false as const, error: "Not allowed." };
  } else if (schoolId && schoolId !== user.schoolId) {
    return { ok: false as const, error: "Not allowed for that school." };
  } else if (schoolId) {
    resolvedSchoolId = schoolId;
  }

  return { ok: true as const, user, schoolId: resolvedSchoolId };
}

export async function loadLiveGpsFeed(schoolId?: string) {
  const access = await resolveGpsSchoolId(schoolId);
  if (!access.ok) return access;

  try {
  const school = await loadSchoolNameHttp(access.schoolId).catch(() => null);
  const feed = await fetchOneStepLiveBuses(school?.name);
  const aimSchool = Boolean(school?.name && /aim/i.test(school.name));
  if (feed.live && aimSchool) {
    await recordLiveGpsBuses({
      schoolId: access.schoolId,
      company: "Minnehaha",
      buses: feed.buses,
    }).catch(() => undefined);
  }

  const day = todayKey();
  const [arrivals, days] = await Promise.all([
    loadGpsArrivals({ schoolId: access.schoolId, dayKey: day }),
    loadGpsArrivalDays(access.schoolId),
  ]);

  return {
    ok: true as const,
    configured: aimSchool ? onestepGpsConfigured() : false,
    feed,
    stamp: formatGpsStamp(),
    dayKey: day,
    arrivals: arrivals.map((row) => ({
      ...row,
      recordedAt: row.recordedAt.toISOString(),
      stamp: formatGpsStamp(row.recordedAt),
    })),
    arrivalDays: days,
  };
  } catch (error) {
    console.error("loadLiveGpsFeed failed", error);
    return { ok: false as const, error: "Live GPS is unavailable right now." };
  }
}

export async function loadGpsArrivalHistory(input: {
  schoolId?: string;
  dayKey: string;
}) {
  const access = await resolveGpsSchoolId(input.schoolId);
  if (!access.ok) return access;

  try {
    const arrivals = await loadGpsArrivals({
      schoolId: access.schoolId,
      dayKey: input.dayKey,
    });
    return {
      ok: true as const,
      dayKey: input.dayKey,
      arrivals: arrivals.map((row) => ({
        ...row,
        recordedAt: row.recordedAt.toISOString(),
        stamp: formatGpsStamp(row.recordedAt),
      })),
    };
  } catch (error) {
    console.error("loadGpsArrivalHistory failed", error);
    return { ok: false as const, error: "GPS history is unavailable right now." };
  }
}

function toIso(value: Date | string | null | undefined) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

function serializeTripRows(
  rows: Awaited<ReturnType<typeof loadGpsTripReport>>,
) {
  return rows.map((row) => ({
    ...row,
    firstPickupAt: toIso(row.firstPickupAt),
    arrivedSchoolAt: toIso(row.arrivedSchoolAt),
    leftSchoolAt: toIso(row.leftSchoolAt),
    lastStopAt: toIso(row.lastStopAt),
  }));
}

export async function loadGpsReportDay(input: {
  schoolId?: string;
  dayKey: string;
}) {
  const access = await resolveGpsSchoolId(input.schoolId);
  if (!access.ok) return access;

  try {
    const school = await loadSchoolNameHttp(access.schoolId).catch(() => null);
    const feed = await fetchOneStepLiveBuses(school?.name);
    const aimSchool = Boolean(school?.name && /aim/i.test(school.name));
    if (feed.live && aimSchool) {
      await recordLiveGpsBuses({
        schoolId: access.schoolId,
        company: "Minnehaha",
        buses: feed.buses,
      }).catch(() => undefined);
    }

    const [rows, days] = await Promise.all([
      loadGpsTripReport({
        schoolId: access.schoolId,
        dayKey: input.dayKey,
      }),
      loadGpsArrivalDays(access.schoolId),
    ]);

    return {
      ok: true as const,
      dayKey: input.dayKey,
      rows: serializeTripRows(rows),
      days,
    };
  } catch (error) {
    console.error("loadGpsReportDay failed", error);
    return { ok: false as const, error: "GPS report is unavailable right now." };
  }
}
