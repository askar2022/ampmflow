import { addDays, format, parseISO, startOfWeek, subWeeks } from "date-fns";
import { AIM_FLEET_LABELS, isAimSchool } from "./aim-fleet";
import { schoolDayBounds, todayKey } from "./dates";
import { loadVehicles } from "./gate";
import { prisma } from "./prisma";

export type WeekBars = {
  label: string;
  start: string;
  end: string;
  changes: number;
  requests: number;
  route: number;
  daycare: number;
  address: number;
  discontinue: number;
  completed: number;
  pending: number;
};

export type AnalyticsRange = "week" | "month" | "30d" | "custom";

export type VehicleRiderCount = {
  name: string;
  riders: number;
};

export type RequestKindCounts = {
  route: number;
  daycare: number;
  address: number;
  discontinue: number;
  other: number;
};

export type CoordinatorAnalytics = {
  students: number;
  buses: number;
  vans: number;
  busRiders: number;
  vanRiders: number;
  busOnly: number;
  vanOnly: number;
  bothRides: number;
  otherRides: number;
  busCounts: VehicleRiderCount[];
  vanCounts: VehicleRiderCount[];
  busCountsAm: VehicleRiderCount[];
  vanCountsAm: VehicleRiderCount[];
  busCountsPm: VehicleRiderCount[];
  vanCountsPm: VehicleRiderCount[];
  waiting: number;
  changesWeek: number;
  changesMonth: number;
  requestsWeek: number;
  requestsMonth: number;
  pendingRequests: number;
  completedRange: number;
  totalRequestsRange: number;
  completionRate: number;
  avgCompletionMinutes: number | null;
  oldestPendingHours: number | null;
  requestKindsRange: RequestKindCounts;
  weekLabel: string;
  monthLabel: string;
  rangeLabel: string;
  weeks: WeekBars[];
  aimSchool: boolean;
  gpsConnected: boolean;
};

export const EMPTY_REQUEST_KINDS: RequestKindCounts = {
  route: 0,
  daycare: 0,
  address: 0,
  discontinue: 0,
  other: 0,
};

export const EMPTY_ANALYTICS: CoordinatorAnalytics = {
  students: 0,
  buses: 0,
  vans: 0,
  busRiders: 0,
  vanRiders: 0,
  busOnly: 0,
  vanOnly: 0,
  bothRides: 0,
  otherRides: 0,
  busCounts: [],
  vanCounts: [],
  busCountsAm: [],
  vanCountsAm: [],
  busCountsPm: [],
  vanCountsPm: [],
  waiting: 0,
  changesWeek: 0,
  changesMonth: 0,
  requestsWeek: 0,
  requestsMonth: 0,
  pendingRequests: 0,
  completedRange: 0,
  totalRequestsRange: 0,
  completionRate: 0,
  avgCompletionMinutes: null,
  oldestPendingHours: null,
  requestKindsRange: { ...EMPTY_REQUEST_KINDS },
  weekLabel: "",
  monthLabel: "",
  rangeLabel: "",
  weeks: [],
  aimSchool: false,
  gpsConnected: false,
};

function weekRange(offset = 0) {
  const today = parseISO(todayKey());
  const start = format(
    subWeeks(startOfWeek(today, { weekStartsOn: 1 }), offset),
    "yyyy-MM-dd",
  );
  const end = format(addDays(parseISO(start), 6), "yyyy-MM-dd");
  return { start, end };
}

function monthRange() {
  const today = todayKey();
  return { start: `${today.slice(0, 7)}-01`, end: today };
}

function sortCounts(rows: VehicleRiderCount[]) {
  return [...rows].sort((a, b) => {
    if (b.riders !== a.riders) return b.riders - a.riders;
    return a.name.localeCompare(b.name, undefined, { numeric: true });
  });
}

async function loadVehicleCounts(schoolId: string, vans: Array<{ id: string; name: string }>) {
  const [assignments, vanStudents] = await Promise.all([
    prisma.transportationAssignment.findMany({
      where: {
        waitingForAssignment: false,
        busRouteId: { not: null },
        student: { schoolId, active: true },
      },
      select: {
        studentId: true,
        busRoute: { select: { number: true } },
      },
    }),
    vans.length
      ? prisma.student.findMany({
          where: {
            schoolId,
            active: true,
            vehicleId: { in: vans.map((van) => van.id) },
          },
          select: { vehicleId: true },
        })
      : Promise.resolve([]),
  ]);

  const ridersByBus = new Map<string, Set<string>>();
  for (const row of assignments) {
    const number = row.busRoute?.number?.trim();
    if (!number) continue;
    const set = ridersByBus.get(number) ?? new Set<string>();
    set.add(row.studentId);
    ridersByBus.set(number, set);
  }
  // Only buses that actually have riders — drop empty leftover Bus 3/4/5 routes.
  const busCounts = sortCounts(
    [...ridersByBus.entries()].map(([name, riders]) => ({
      name,
      riders: riders.size,
    })),
  );

  const ridersByVan = new Map<string, number>();
  for (const student of vanStudents) {
    if (!student.vehicleId) continue;
    ridersByVan.set(student.vehicleId, (ridersByVan.get(student.vehicleId) || 0) + 1);
  }
  const vanCounts = sortCounts(
    vans.map((van) => ({
      name: van.name,
      riders: ridersByVan.get(van.id) || 0,
    })),
  );

  return { busCounts, vanCounts };
}

async function countRequestKinds(
  schoolId: string,
  start: string,
  end: string,
) {
  const bounds = schoolDayBounds(start, end);
  const rows = await prisma.$queryRaw<
    Array<{ kind: string; count: number }>
  >`
    SELECT
      CASE
        WHEN "title" ILIKE ${"%request for route%"} THEN 'request'
        ELSE 'change'
      END AS kind,
      COUNT(*)::int AS count
    FROM "ChangeRequest"
    WHERE "schoolId" = ${schoolId}
      AND "createdAt" >= ${bounds.start}
      AND "createdAt" <= ${bounds.end}
    GROUP BY 1
  `;
  return {
    changes: rows.find((row) => row.kind === "change")?.count ?? 0,
    requests: rows.find((row) => row.kind === "request")?.count ?? 0,
  };
}

async function countRequestsByWeek(
  schoolId: string,
  start: string,
  end: string,
) {
  const bounds = schoolDayBounds(start, end);
  return prisma.$queryRaw<
    Array<{ week_start: string; changes: number; requests: number }>
  >`
    SELECT
      to_char(date_trunc('week', "createdAt"), 'YYYY-MM-DD') AS week_start,
      COUNT(*) FILTER (
        WHERE "title" NOT ILIKE ${"%request for route%"}
      )::int AS changes,
      COUNT(*) FILTER (
        WHERE "title" ILIKE ${"%request for route%"}
      )::int AS requests
    FROM "ChangeRequest"
    WHERE "schoolId" = ${schoolId}
      AND "createdAt" >= ${bounds.start}
      AND "createdAt" <= ${bounds.end}
    GROUP BY 1
  `;
}

export async function loadCoordinatorAnalytics(
  schoolId: string,
): Promise<CoordinatorAnalytics> {
  const thisWeek = weekRange(0);
  const month = monthRange();
  const weekWindows = [3, 2, 1, 0].map((offset) => weekRange(offset));
  const school = await prisma.school.findUnique({
    where: { id: schoolId },
    select: { name: true },
  });
  const aimSchool = isAimSchool(school?.name);
  // Do not rewrite Aim fleet on every Analytics open — labels come from AIM_FLEET_LABELS.

  const [
    students,
    routes,
    vehicles,
    busRiders,
    vanRiders,
    waiting,
    pendingRequests,
    weekKinds,
    monthKinds,
    weekRows,
  ] = await Promise.all([
    prisma.student.count({ where: { schoolId, active: true } }),
    prisma.busRoute.findMany({
      where: { schoolId },
      select: { number: true },
    }),
    loadVehicles(schoolId).catch(() => []),
    prisma.student.count({
      where: {
        schoolId,
        active: true,
        assignments: {
          some: { waitingForAssignment: false, busRouteId: { not: null } },
        },
      },
    }),
    prisma.student.count({
      where: { schoolId, active: true, vehicleId: { not: null } },
    }),
    prisma.student.count({
      where: {
        schoolId,
        active: true,
        assignments: { some: { waitingForAssignment: true } },
      },
    }),
    prisma.changeRequest.count({
      where: { schoolId, status: "PENDING" },
    }),
    countRequestKinds(schoolId, thisWeek.start, thisWeek.end),
    countRequestKinds(schoolId, month.start, month.end),
    countRequestsByWeek(
      schoolId,
      weekWindows[0].start,
      weekWindows[weekWindows.length - 1].end,
    ),
  ]);
  const weekByStart = new Map(
    weekRows.map((row) => [row.week_start, row]),
  );
  const weekCounts = weekWindows.map((window) => {
    const match = weekByStart.get(window.start);
    return {
      ...window,
      label: format(parseISO(window.start), "MMM d"),
      changes: match?.changes ?? 0,
      requests: match?.requests ?? 0,
      route: match?.requests ?? 0,
      daycare: 0,
      address: 0,
      discontinue: 0,
      completed: 0,
      pending: 0,
    };
  });
  const changesWeek = weekKinds.changes;
  const requestsWeek = weekKinds.requests;
  const changesMonth = monthKinds.changes;
  const requestsMonth = monthKinds.requests;

  const vanList = aimSchool
    ? []
    : vehicles.filter(
        (vehicle) =>
          vehicle.vehicleType.toUpperCase() === "VAN" ||
          /van/i.test(vehicle.name),
      );
  const vans = vanList.length;
  let { busCounts, vanCounts } = await loadVehicleCounts(schoolId, vanList);

  if (aimSchool) {
    const aimKeys = AIM_FLEET_LABELS.map((label) =>
      label.replace(/^Bus\s+/i, "").trim().toLowerCase(),
    );
    const byName = new Map(
      busCounts.map((row) => [row.name.trim().toLowerCase(), row]),
    );
    busCounts = AIM_FLEET_LABELS.map((label) => {
      const key = label.replace(/^Bus\s+/i, "").trim().toLowerCase();
      const match =
        byName.get(key) ||
        byName.get(label.toLowerCase()) ||
        byName.get(`bus ${key}`);
      return { name: label, riders: match?.riders || 0 };
    });
    // Drop any leftover Bus 1/2/3 etc.
    busCounts = busCounts.filter((row) =>
      aimKeys.includes(row.name.replace(/^Bus\s+/i, "").trim().toLowerCase()) ||
      AIM_FLEET_LABELS.some(
        (label) => label.toLowerCase() === row.name.toLowerCase(),
      ),
    );
    vanCounts = [];
  }

  const buses = aimSchool
    ? AIM_FLEET_LABELS.length
    : busCounts.filter((row) => row.riders > 0).length ||
      new Set(routes.map((route) => route.number.trim()).filter(Boolean)).size;

  return {
    students,
    buses,
    vans: aimSchool ? 0 : vans,
    busRiders,
    vanRiders: aimSchool ? 0 : vanRiders,
    busOnly: busRiders,
    vanOnly: aimSchool ? 0 : vanRiders,
    bothRides: 0,
    otherRides: 0,
    busCounts,
    vanCounts: aimSchool ? [] : vanCounts,
    busCountsAm: busCounts,
    vanCountsAm: aimSchool ? [] : vanCounts,
    busCountsPm: busCounts,
    vanCountsPm: aimSchool ? [] : vanCounts,
    waiting,
    changesWeek,
    changesMonth,
    requestsWeek,
    requestsMonth,
    pendingRequests,
    completedRange: 0,
    totalRequestsRange: changesWeek + requestsWeek,
    completionRate: 0,
    avgCompletionMinutes: null,
    oldestPendingHours: null,
    requestKindsRange: {
      route: requestsWeek,
      daycare: 0,
      address: 0,
      discontinue: 0,
      other: changesWeek,
    },
    weekLabel: `${format(parseISO(thisWeek.start), "MMM d")} – ${format(parseISO(thisWeek.end), "MMM d")}`,
    monthLabel: format(parseISO(month.start), "MMMM yyyy"),
    rangeLabel: `${format(parseISO(thisWeek.start), "MMM d")} – ${format(parseISO(thisWeek.end), "MMM d")}`,
    weeks: weekCounts,
    aimSchool,
    gpsConnected: false,
  };
}
