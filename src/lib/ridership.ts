import { isAimSchool } from "./aim-fleet";
import { dateInRange, formatLongDate, schoolNow, todayKey } from "./dates";
import {
  loadDeskStudentsHttp,
  loadSchoolNameHttp,
  loadVehiclesHttp,
} from "./desk-http";
import { formatAddress, planSummary } from "./format";
import { loadVehicles } from "./gate";
import { loadSavedOpsEmails, usableOpsEmail } from "./ops-change-emails";
import { isDatabaseConfigured, prisma } from "./prisma";
import { groupByBus, stamp } from "./reports";
import { companyFleetForSchool, vanNameKey } from "./school-fleet";
import { loadStudents } from "./transportation";
import type { EffectiveStudent } from "./types";

function isVanVehicle(vehicle: { name: string; vehicleType: string }) {
  return (
    vehicle.vehicleType.toUpperCase() === "VAN" ||
    /^van\b/i.test(vehicle.name.trim())
  );
}

export type VanRider = {
  id: string;
  name: string;
  grade: string;
  parentName: string;
  parentPhone: string;
};

export type VanGroup = {
  id: string;
  name: string;
  driverName: string;
  riders: VanRider[];
};

export type Ridership = {
  buses: [string, EffectiveStudent[]][];
  vans: VanGroup[];
  busRiders: number;
  vanRiders: number;
};

export type DriverRider = {
  id: string;
  name: string;
  studentId: string;
  grade: string;
  teacherName: string;
  parentName: string;
  parentPhone: string;
  parentPhone2: string;
  homeAddress: string;
  buses: string[];
  vanId: string | null;
  /** Normalized van label (e.g. "van 8") for print matching when ids differ. */
  vanKey?: string | null;
};

export type DriverVan = {
  id: string;
  name: string;
  driverName?: string;
};

/** Named fleet rows selected by vehicleId (Aim Bus 4/5/3rd bus, or true vans elsewhere). */
export type DriverFleetVehicle = DriverVan & {
  kind: "bus" | "van";
};

export function studentBusNumbers(student: EffectiveStudent) {
  return [
    ...new Set(
      [student.am.busNumber, student.pm.busNumber].filter(
        (value): value is string => Boolean(value),
      ),
    ),
  ];
}

export async function loadRidership(schoolId: string): Promise<Ridership> {
  const [students, routes, vehicles] = await Promise.all([
    loadStudents(schoolId),
    prisma.busRoute.findMany({
      where: { schoolId },
      select: { number: true },
      orderBy: { number: "asc" },
    }),
    loadVehicles(schoolId).catch(() => []),
  ]);

  const buses = groupByBus(students, "PM");
  const busMap = new Map(buses);
  for (const route of routes) {
    if (!busMap.has(route.number)) busMap.set(route.number, []);
  }
  const busCards = [...busMap.entries()]
    .filter(([, riders]) => riders.length)
    .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }));

  const vans = vehicles.filter((vehicle) => isVanVehicle(vehicle));
  const vanIds = vans.map((vehicle) => vehicle.id);
  const vanStudents = vanIds.length
    ? await prisma.student.findMany({
        where: { schoolId, active: true, vehicleId: { in: vanIds } },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          grade: true,
          parentName: true,
          parentPhone: true,
          vehicleId: true,
        },
        orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
      })
    : [];
  const vanCards = vans
    .map((vehicle) => ({
      id: vehicle.id,
      name: vehicle.name,
      driverName: vehicle.driverName,
      riders: vanStudents
        .filter((student) => student.vehicleId === vehicle.id)
        .map((student) => ({
          id: student.id,
          name: `${student.firstName} ${student.lastName}`,
          grade: student.grade,
          parentName: student.parentName,
          parentPhone: student.parentPhone,
        })),
    }))
    .filter((van) => van.riders.length);

  return {
    buses: busCards,
    vans: vanCards,
    busRiders: busCards.reduce((sum, [, riders]) => sum + riders.length, 0),
    vanRiders: vanCards.reduce((sum, van) => sum + van.riders.length, 0),
  };
}

export function ridershipText(list: Ridership) {
  const header = stamp();
  const lines = [
    "AMPM Flow — bus and van list",
    formatLongDate(schoolNow()),
    header.generated,
    "",
    `Buses: ${list.busRiders} students · Vans: ${list.vanRiders} students`,
    "Parent pickup is not on this list.",
    "",
  ];

  for (const [number, riders] of list.buses) {
    lines.push(`Bus ${number} (${riders.length})`);
    for (const student of riders) {
      lines.push(
        `  ${student.fullName}  Parent: ${student.parentName && student.parentName !== "—" ? student.parentName : "—"}  ${student.parentPhone || "—"}  Grade ${student.grade}  ${planSummary(student.pm, "PM")}`,
      );
    }
    lines.push("");
  }

  for (const van of list.vans) {
    lines.push(`${van.name} (${van.riders.length})`);
    for (const student of van.riders) {
      lines.push(
        `  ${student.name}  Parent: ${student.parentName && student.parentName !== "—" ? student.parentName : "—"}  ${student.parentPhone || "—"}  Grade ${student.grade}`,
      );
    }
    lines.push("");
  }

  if (!list.buses.length && !list.vans.length) {
    lines.push("No bus or van students today.");
  }

  return lines.join("\n");
}

function listsFromRiders(args: {
  schoolName?: string | null;
  riders: DriverRider[];
  vehicles: Array<{
    id: string;
    name: string;
    vehicleType: string;
    driverName?: string;
  }>;
}) {
  const aim = isAimSchool(args.schoolName);
  const locked = companyFleetForSchool(args.schoolName);
  const vehicleById = new Map(
    args.vehicles.map((vehicle) => [vehicle.id, vehicle] as const),
  );
  for (const rider of args.riders) {
    const vehicle = rider.vanId ? vehicleById.get(rider.vanId) : null;
    rider.vanKey =
      vehicle && isVanVehicle(vehicle) ? vanNameKey(vehicle.name) : rider.vanKey;
  }
  const routeBuses = [
    ...new Set(args.riders.flatMap((rider) => rider.buses)),
  ].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const busDrivers: Record<string, string> = {};
  const dbVans = args.vehicles
    .filter((vehicle) => isVanVehicle(vehicle))
    .map((vehicle) => ({
      id: vehicle.id,
      name: /^van\s+/i.test(vehicle.name.trim())
        ? `Van ${vehicle.name.replace(/^van\s+/i, "").trim()}`
        : vehicle.name.trim(),
      driverName: vehicle.driverName || "",
    }));
  for (const vehicle of args.vehicles) {
    if (isVanVehicle(vehicle)) continue;
    if (
      vehicle.vehicleType.toUpperCase() !== "BUS" &&
      !/^bus\b/i.test(vehicle.name)
    ) {
      continue;
    }
    const number = vehicle.name.replace(/^Bus\s+/i, "").trim();
    if (number) busDrivers[number] = vehicle.driverName || "";
  }
  const vansByName = new Map<string, DriverVan>();
  for (const van of dbVans) {
    vansByName.set(vanNameKey(van.name), van);
    const num = van.name.replace(/^van\s+/i, "").trim();
    if (num) vansByName.set(vanNameKey(`Van ${num}`), van);
  }
  const vans: DriverVan[] = locked?.locked
    ? locked.vans.map((slot) => {
        const matched = vansByName.get(vanNameKey(slot.name));
        if (matched) return { ...matched, name: slot.name };
        return { id: slot.id, name: slot.name, driverName: "" };
      })
    : aim
      ? []
      : dbVans;
  for (const rider of args.riders) {
    if (!rider.vanKey) continue;
    const matched =
      vansByName.get(rider.vanKey) ||
      vans.find((van) => vanNameKey(van.name) === rider.vanKey);
    if (matched) rider.vanId = matched.id;
  }
  const buses = locked?.locked
    ? [...new Set([...locked.buses, ...routeBuses])].sort((a, b) =>
        a.localeCompare(b, undefined, { numeric: true }),
      )
    : aim
      ? []
      : routeBuses;
  const fleetVehicles: DriverFleetVehicle[] = [
    ...buses.map((number) => ({
      id: number,
      name: /^3rd/i.test(number) ? "3rd bus" : `Bus ${number}`,
      driverName: busDrivers[number] || "",
      kind: "bus" as const,
    })),
    ...vans.map((van) => ({ ...van, kind: "van" as const })),
  ];
  return {
    riders: args.riders,
    buses,
    vans,
    fleetVehicles,
    busDrivers,
    aimSchool: aim,
    schoolName: args.schoolName || "",
  };
}

/**
 * Lean Print list loader — HTTPS first, Prisma only if that is missing.
 */
export async function loadPrintDriverLists(schoolId: string) {
  const school =
    (await loadSchoolNameHttp(schoolId).catch(() => null)) ||
    (isDatabaseConfigured()
      ? await prisma.school
          .findUnique({
            where: { id: schoolId },
            select: { name: true },
          })
          .catch(() => null)
      : null);
  const locked = companyFleetForSchool(school?.name);
  const viaHttp = await loadDeskStudentsHttp(schoolId, { take: 1000 }).catch(
    () => null,
  );
  if (viaHttp) {
    const vehicles =
      (await loadVehiclesHttp(schoolId).catch(() => null)) || [];
    const riders: DriverRider[] = viaHttp.students.map((row) => {
      const vanId = viaHttp.studentVanId[row.id] || null;
      const vehicle = vanId
        ? vehicles.find((item) => item.id === vanId)
        : undefined;
      const noteVan =
        row.am.notes?.match(/Van\s+[A-Za-z0-9-]+/i)?.[0] ||
        row.pm.notes?.match(/Van\s+[A-Za-z0-9-]+/i)?.[0] ||
        "";
      return {
        id: row.id,
        name: row.fullName,
        studentId: row.studentId,
        grade: row.grade || "—",
        teacherName: row.teacherName || "—",
        parentName: row.parentName || "—",
        parentPhone: row.parentPhone === "—" ? "" : row.parentPhone || "",
        parentPhone2: row.parentPhone2 || "",
        homeAddress: row.homeAddress || "—",
        buses: studentBusNumbers(row),
        vanId,
        vanKey: vehicle
          ? vanNameKey(vehicle.name)
          : noteVan
            ? vanNameKey(noteVan)
            : null,
      };
    });
    return listsFromRiders({
      schoolName: school?.name,
      riders,
      vehicles: vehicles.length
        ? vehicles
        : locked?.locked
          ? locked.vans.map((van) => ({
              id: van.id,
              name: van.name,
              vehicleType: "VAN",
              driverName: "",
            }))
          : [],
    });
  }

  if (!isDatabaseConfigured()) {
    return listsFromRiders({
      schoolName: school?.name,
      riders: [],
      vehicles: locked?.locked
        ? locked.vans.map((van) => ({
            id: van.id,
            name: van.name,
            vehicleType: "VAN",
            driverName: "",
          }))
        : [],
    });
  }

  const day = todayKey();

  const [rows, vehicles] = await Promise.all([
    prisma.student.findMany({
      where: { schoolId, active: true },
      select: {
        id: true,
        studentId: true,
        firstName: true,
        lastName: true,
        grade: true,
        parentName: true,
        parentPhone: true,
        parentPhone2: true,
        vehicleId: true,
        homeAddress: {
          select: { line1: true, city: true, state: true, zip: true },
        },
        classroom: {
          select: {
            teachers: { select: { name: true }, take: 1 },
          },
        },
        assignments: {
          select: {
            trip: true,
            waitingForAssignment: true,
            notes: true,
            busRoute: { select: { number: true } },
          },
        },
        tempChanges: {
          where: {
            undone: false,
            status: "APPROVED",
            endDate: { gte: day },
          },
          select: {
            trip: true,
            startDate: true,
            endDate: true,
            waitingForAssignment: true,
            busRoute: { select: { number: true } },
          },
        },
      },
      orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
    }),
    // Always load vehicles — locked fleet buttons need real TransportVehicle ids
    // so student.vehicleId matches Van 1–9 (otherwise every van roster looks empty).
    loadVehicles(schoolId).catch(() => []),
  ]);

  const vehicleById = new Map(
    vehicles.map((vehicle) => [vehicle.id, vehicle] as const),
  );

  const riders: DriverRider[] = rows.map((row) => {
    const buses = new Set<string>();
    for (const trip of ["AM", "PM"] as const) {
      const temps = row.tempChanges.filter(
        (change) =>
          change.trip === trip &&
          !change.waitingForAssignment &&
          dateInRange(day, change.startDate, change.endDate) &&
          change.busRoute?.number,
      );
      if (temps[0]?.busRoute?.number) {
        buses.add(temps[0].busRoute.number);
        continue;
      }
      const assignment = row.assignments.find(
        (item) =>
          item.trip === trip &&
          !item.waitingForAssignment &&
          item.busRoute?.number,
      );
      if (assignment?.busRoute?.number) {
        buses.add(assignment.busRoute.number);
      }
    }
    const vehicle = row.vehicleId ? vehicleById.get(row.vehicleId) : null;
    const vanKey =
      vehicle && isVanVehicle(vehicle) ? vanNameKey(vehicle.name) : null;
    return {
      id: row.id,
      name: `${row.firstName} ${row.lastName}`.trim(),
      studentId: row.studentId,
      grade: row.grade || "—",
      teacherName: row.classroom.teachers[0]?.name || "—",
      parentName: row.parentName || "—",
      parentPhone: row.parentPhone || "",
      parentPhone2: row.parentPhone2 || "",
      homeAddress: formatAddress(row.homeAddress),
      buses: [...buses],
      vanId: row.vehicleId || null,
      vanKey,
    };
  });

  return listsFromRiders({
    schoolName: school?.name,
    riders,
    vehicles,
  });
}

/** @deprecated Prefer loadPrintDriverLists for Print pages. */
export async function loadDriverLists(schoolId: string) {
  return loadPrintDriverLists(schoolId);
}

export function oneVehicleText(args: {
  riders: DriverRider[];
  vans: DriverVan[];
  bus?: string;
  van?: string;
}) {
  const title = args.bus
    ? `Bus ${args.bus}`
    : args.vans.find((van) => van.id === args.van)?.name || "Van";
  const rows = args.riders.filter((rider) =>
    args.bus
      ? rider.buses.includes(args.bus)
      : Boolean(args.van && rider.vanId === args.van),
  );
  const lines = [
    "AMPM Flow — driver list",
    formatLongDate(schoolNow()),
    title,
    `${rows.length} student${rows.length === 1 ? "" : "s"}`,
    "Parent pickup is not on this list.",
    "",
    "Student name  |  Parent name  |  Primary 1 / 2 phone  |  Address",
    ...rows.map(
      (rider) =>
        `  ${rider.name}  |  ${rider.parentName && rider.parentName !== "—" ? rider.parentName : "—"}  |  ${[rider.parentPhone, rider.parentPhone2].filter(Boolean).join(" / ") || "—"}  |  ${rider.homeAddress || "—"}`,
    ),
  ];
  if (!rows.length) lines.push("No students on this vehicle.");
  return { title, rows, text: lines.join("\n") };
}

export async function ridershipRecipients(schoolId: string) {
  const [saved, users] = await Promise.all([
    loadSavedOpsEmails(schoolId),
    prisma.user.findMany({
      where: {
        schoolId,
        active: true,
        role: { in: ["BUS_COMPANY", "COORDINATOR", "ADMINISTRATOR"] },
      },
      select: { email: true },
    }),
  ]);
  return [
    ...new Set(
      [...saved, process.env.BUS_COMPANY_EMAIL || "", ...users.map((user) => user.email)]
        .map((email) => usableOpsEmail(email))
        .filter(Boolean),
    ),
  ];
}
