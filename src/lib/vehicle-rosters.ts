import { isAimSchool } from "./aim-fleet";
import { dateInRange, todayKey } from "./dates";
import {
  fetchAllSlimStudents,
  fetchAssignmentsForIds,
  loadDeskStudentsHttp,
  loadSchoolEmailsHttp,
  loadSchoolNameHttp,
  loadVehiclesHttp,
  vanFromNotes,
} from "./desk-http";
import { formatAddress } from "./format";
import { companyFleetForSchool, vanNameKey } from "./school-fleet";
import { familyPhones, printRowsForTrip } from "./roster-print";
import { isSpedNotes } from "./sped";
import { supabaseAdmin } from "./supabase-admin";
import type { EffectiveStudent } from "./types";

export type VehicleRosterCard = {
  key: string;
  kind: "bus" | "van";
  id: string;
  name: string;
  driverName: string;
  driverPhone: string;
  amCount: number;
  pmCount: number;
  uniqueCount: number;
};

export type VehicleSearchHit = {
  id: string;
  name: string;
  studentId: string;
  grade: string;
  vehicles: string[];
  sped: boolean;
};

export type VehicleRosterOverview = {
  schoolName: string;
  schoolLogoUrl: string | null;
  companyName: string;
  companyEmail: string;
  aimSchool: boolean;
  assigned: number;
  waiting: number;
  spedCount: number;
  buses: VehicleRosterCard[];
  vans: VehicleRosterCard[];
  searchIndex: VehicleSearchHit[];
};

export type VehicleRosterStudent = {
  id: string;
  name: string;
  studentId: string;
  grade: string;
  teacherName: string;
  parentName: string;
  parentPhone: string;
  parentPhone2: string;
  homeAddress: string;
  am: boolean;
  pm: boolean;
  amPickup: string;
  pmDropoff: string;
  daycareName: string;
  daycareSchedule: string;
  sped: boolean;
};

export type VehicleRosterDetail = {
  vehicle: VehicleRosterCard;
  students: VehicleRosterStudent[];
  date: string;
};

type TempRow = {
  studentId: string;
  trip: string;
  type?: string | null;
  destination?: string | null;
  busRouteId?: string | null;
  waitingForAssignment?: boolean;
  notes?: string | null;
  reason?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  durationType?: string | null;
  status?: string | null;
  undone?: boolean | null;
};

function busKey(number: string) {
  return `bus:${number}`;
}

function vanKey(id: string) {
  return `van:${id}`;
}

function busLabel(number: string, aimSchool: boolean) {
  if (aimSchool) {
    if (/^3rd/i.test(number)) return "3rd bus";
    return /^bus\b/i.test(number) ? number : `Bus ${number}`;
  }
  return /^bus\b/i.test(number) ? number : `Bus ${number}`;
}

function assignmentStillActive(
  row: { effectiveEnd?: string | null; effectiveStart?: string | null },
  day: string,
) {
  const start = row.effectiveStart ? String(row.effectiveStart).slice(0, 10) : "";
  const end = row.effectiveEnd ? String(row.effectiveEnd).slice(0, 10) : "";
  if (start && day < start) return false;
  if (end && day > end) return false;
  return true;
}

async function fetchTempsForIds(ids: string[], day: string): Promise<TempRow[]> {
  const db = supabaseAdmin();
  if (!db || !ids.length) return [];
  const out: TempRow[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const { data, error } = await db
      .from("TemporaryChange")
      .select(
        "studentId, trip, type, destination, busRouteId, waitingForAssignment, reason, startDate, endDate, durationType, status, undone",
      )
      .in("studentId", chunk)
      .eq("undone", false)
      .eq("status", "APPROVED")
      .lte("startDate", day)
      .gte("endDate", day);
    if (error) {
      console.error("Supabase roster temps failed", error.message);
      continue;
    }
    out.push(...((data || []) as unknown as TempRow[]));
  }
  return out.filter((row) =>
    dateInRange(day, row.startDate || day, row.endDate || day),
  );
}

async function fetchAddresses(ids: string[]) {
  const db = supabaseAdmin();
  if (!db || !ids.length) return new Map<string, string>();
  const { data } = await db
    .from("Address")
    .select("id, line1, city, state, zip")
    .in("id", ids);
  const map = new Map<string, string>();
  for (const row of data || []) {
    map.set(
      String((row as { id: string }).id),
      formatAddress(row as { line1?: string; city?: string; state?: string; zip?: string }),
    );
  }
  return map;
}

export async function loadVehicleRosterOverviewHttp(
  schoolId: string,
  day = todayKey(),
): Promise<VehicleRosterOverview | null> {
  const db = supabaseAdmin();
  if (!db) return null;
  const [school, vehicles, emails, slim] = await Promise.all([
    loadSchoolNameHttp(schoolId),
    loadVehiclesHttp(schoolId),
    loadSchoolEmailsHttp(schoolId),
    fetchAllSlimStudents(schoolId),
  ]);
  if (!slim) return null;

  const aimSchool = isAimSchool(school?.name);
  const fleet = companyFleetForSchool(school?.name);
  const ids = slim.map((row) => row.id);
  const [routes, assignments, temps, companyUser] = await Promise.all([
    Promise.resolve(
      db.from("BusRoute").select("id, number").eq("schoolId", schoolId),
    )
      .then(
        (result) =>
          (result.data || []) as Array<{ id: string; number: string }>,
      )
      .catch(() => [] as Array<{ id: string; number: string }>),
    fetchAssignmentsForIds(ids),
    fetchTempsForIds(ids, day),
    Promise.resolve(
      db
        .from("User")
        .select("name, email")
        .eq("schoolId", schoolId)
        .eq("role", "BUS_COMPANY")
        .eq("active", true)
        .limit(1)
        .maybeSingle(),
    )
      .then(
        (result) =>
          (result.data as { name?: string; email?: string } | null) || null,
      )
      .catch(() => null),
  ]);

  const routeById = new Map(routes.map((row) => [row.id, row.number] as const));
  const vehicleById = new Map(
    (vehicles || []).map((row) => [row.id, row] as const),
  );
  const assignmentByKey = new Map<string, (typeof assignments)[number]>();
  for (const row of assignments) {
    assignmentByKey.set(`${row.studentId}:${row.trip}`, row);
  }
  const tempByKey = new Map<string, TempRow>();
  for (const row of temps) {
    const key = `${row.studentId}:${row.trip}`;
    const current = tempByKey.get(key);
    if (!current || row.durationType === "TODAY") tempByKey.set(key, row);
  }

  const busAm = new Map<string, Set<string>>();
  const busPm = new Map<string, Set<string>>();
  const vanAm = new Map<string, Set<string>>();
  const vanPm = new Map<string, Set<string>>();
  const searchIndex: VehicleSearchHit[] = [];
  let assigned = 0;

  function add(map: Map<string, Set<string>>, key: string, studentId: string) {
    if (!key) return;
    const set = map.get(key) ?? new Set<string>();
    set.add(studentId);
    map.set(key, set);
  }

  function tripRide(studentId: string, vehicleId: string | null | undefined, trip: "AM" | "PM") {
    const temp = tempByKey.get(`${studentId}:${trip}`);
    const plan = assignmentByKey.get(`${studentId}:${trip}`);
    const source = temp || plan;
    if (
      source &&
      !assignmentStillActive(
        {
          effectiveStart: (source as { effectiveStart?: string | null }).effectiveStart,
          effectiveEnd: (source as { effectiveEnd?: string | null }).effectiveEnd,
        },
        day,
      )
    ) {
      return { bus: "", van: "", parent: false };
    }
    const bus = source?.busRouteId
      ? routeById.get(source.busRouteId) || ""
      : "";
    const vanNote = vanFromNotes(
      (source as { notes?: string | null; reason?: string | null })?.notes ||
        (source as { reason?: string | null })?.reason,
    );
    const rosterVan = vehicleId ? vehicleById.get(vehicleId)?.name || "" : "";
    const van = bus ? vanNote : vanNote || rosterVan;
    const parent = String(source?.type || "").toUpperCase() === "PARENT";
    return { bus, van, parent };
  }

  const vansByName = new Map<string, string>();
  for (const vehicle of vehicles || []) {
    if (/van/i.test(vehicle.vehicleType) || /van/i.test(vehicle.name)) {
      vansByName.set(vanNameKey(vehicle.name), vehicle.id);
    }
  }
  if (fleet?.vans.length) {
    for (const slot of fleet.vans) {
      const matched = vansByName.get(vanNameKey(slot.name));
      vansByName.set(vanNameKey(slot.name), matched || slot.id);
    }
  }

  function vanIdForName(name: string) {
    return vansByName.get(vanNameKey(name)) || name;
  }

  for (const row of slim) {
    const am = tripRide(row.id, row.vehicleId, "AM");
    const pm = tripRide(row.id, row.vehicleId, "PM");
    const vehiclesForStudent: string[] = [];
    if (am.bus) {
      add(busAm, am.bus, row.id);
      vehiclesForStudent.push(busKey(am.bus));
    }
    if (pm.bus) {
      add(busPm, pm.bus, row.id);
      vehiclesForStudent.push(busKey(pm.bus));
    }
    if (am.van) {
      const id = vanIdForName(am.van);
      add(vanAm, id, row.id);
      vehiclesForStudent.push(vanKey(id));
    }
    if (pm.van) {
      const id = vanIdForName(pm.van);
      add(vanPm, id, row.id);
      vehiclesForStudent.push(vanKey(id));
    }
    const hasRide = Boolean(am.bus || pm.bus || am.van || pm.van);
    if (hasRide) assigned += 1;
    searchIndex.push({
      id: row.id,
      name: `${row.firstName || ""} ${row.lastName || ""}`.trim(),
      studentId: row.studentId || "",
      grade: row.grade || "—",
      vehicles: [...new Set(vehiclesForStudent)],
      sped: isSpedNotes(row.notes),
    });
  }

  const busNumbers = fleet?.buses?.length
    ? [...fleet.buses]
    : [
        ...new Set([
          ...busAm.keys(),
          ...busPm.keys(),
          ...routes.map((row) => row.number).filter(Boolean),
        ]),
      ].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  const vanSlots = aimSchool
    ? []
    : fleet?.vans?.length
      ? fleet.vans.map((van) => ({
          id: vansByName.get(vanNameKey(van.name)) || van.id,
          name: van.name,
        }))
      : (vehicles || [])
          .filter(
            (vehicle) =>
              /van/i.test(vehicle.vehicleType) || /van/i.test(vehicle.name),
          )
          .map((vehicle) => ({ id: vehicle.id, name: vehicle.name }));

  const busDriverByNumber = new Map<string, { name: string; phone: string }>();
  for (const vehicle of vehicles || []) {
    if (/van/i.test(vehicle.vehicleType) || /van/i.test(vehicle.name)) continue;
    const number = vehicle.name.replace(/^Bus\s+/i, "").trim();
    if (number) {
      busDriverByNumber.set(number, {
        name: vehicle.driverName || "",
        phone: vehicle.driverPhone || "",
      });
    }
  }

  const buses: VehicleRosterCard[] = busNumbers.map((number) => {
    const amSet = busAm.get(number) ?? new Set<string>();
    const pmSet = busPm.get(number) ?? new Set<string>();
    const unique = new Set([...amSet, ...pmSet]);
    const driver = busDriverByNumber.get(number);
    return {
      key: busKey(number),
      kind: "bus",
      id: number,
      name: busLabel(number, aimSchool),
      driverName: driver?.name || "",
      driverPhone: driver?.phone || "",
      amCount: amSet.size,
      pmCount: pmSet.size,
      uniqueCount: unique.size,
    };
  });

  const vans: VehicleRosterCard[] = vanSlots.map((slot) => {
    const amSet = vanAm.get(slot.id) ?? new Set<string>();
    const pmSet = vanPm.get(slot.id) ?? new Set<string>();
    const unique = new Set([...amSet, ...pmSet]);
    const vehicle = (vehicles || []).find((row) => row.id === slot.id);
    return {
      key: vanKey(slot.id),
      kind: "van",
      id: slot.id,
      name: slot.name,
      driverName: vehicle?.driverName || "",
      driverPhone: vehicle?.driverPhone || "",
      amCount: amSet.size,
      pmCount: pmSet.size,
      uniqueCount: unique.size,
    };
  });

  return {
    schoolName: school?.name || "School",
    schoolLogoUrl: school?.logoUrl || null,
    companyName: companyUser?.name || "Bus company",
    companyEmail: emails.busCompanyEmail || companyUser?.email || "",
    aimSchool,
    assigned,
    waiting: Math.max(0, slim.length - assigned),
    spedCount: searchIndex.filter((hit) => hit.sped).length,
    buses,
    vans,
    searchIndex,
  };
}

function pickupLabel(student: EffectiveStudent, trip: "AM" | "PM") {
  const plan = trip === "AM" ? student.am : student.pm;
  if (plan.destination === "DAYCARE") {
    return student.daycareName || plan.daycareName || "Daycare";
  }
  if (plan.destination === "CUSTOM") {
    return plan.customAddress || student.homeAddress || "Custom address";
  }
  return student.homeAddress && student.homeAddress !== "—"
    ? student.homeAddress
    : "Home";
}

function studentOnVehicle(
  student: EffectiveStudent,
  vehicle: VehicleRosterCard,
  rosterVanId?: string,
): { am: boolean; pm: boolean } {
  if (vehicle.kind === "bus") {
    return {
      am: student.am.busNumber === vehicle.id,
      pm: student.pm.busNumber === vehicle.id,
    };
  }
  const nameKey = vanNameKey(vehicle.name);
  const amNote = vanFromNotes(student.am.notes);
  const pmNote = vanFromNotes(student.pm.notes);
  const amVan = amNote ? vanNameKey(amNote) === nameKey : false;
  const pmVan = pmNote ? vanNameKey(pmNote) === nameKey : false;
  const rosterVan = Boolean(rosterVanId && rosterVanId === vehicle.id);
  return {
    am: amVan || (rosterVan && !student.am.busNumber),
    pm: pmVan || (rosterVan && !student.pm.busNumber),
  };
}

async function detailFromOverview(
  schoolId: string,
  overview: VehicleRosterOverview,
  vehicle: VehicleRosterCard,
  day: string,
): Promise<VehicleRosterDetail> {
  const card =
    [...overview.buses, ...overview.vans].find((row) => row.key === vehicle.key) ||
    vehicle;
  const ids = overview.searchIndex
    .filter((hit) => hit.vehicles.includes(card.key))
    .map((hit) => hit.id);
  if (!ids.length) {
    return { vehicle: card, students: [], date: day };
  }
  const loaded = await loadDeskStudentsHttp(schoolId, {
    studentIds: ids,
    take: ids.length,
  });
  const students = (loaded?.students || [])
    .map((student) => {
      const trips = studentOnVehicle(
        student,
        card,
        loaded?.studentVanId[student.id],
      );
      if (!trips.am && !trips.pm) return null;
      return {
        id: student.id,
        name: student.fullName,
        studentId: student.studentId,
        grade: student.grade || "—",
        teacherName: student.teacherName || "—",
        parentName:
          student.parentName && student.parentName !== "—"
            ? student.parentName
            : "Not on file",
        parentPhone: student.parentPhone === "—" ? "" : student.parentPhone || "",
        parentPhone2: student.parentPhone2 || "",
        homeAddress: student.homeAddress || "—",
        am: trips.am,
        pm: trips.pm,
        amPickup: pickupLabel(student, "AM"),
        pmDropoff: pickupLabel(student, "PM"),
        daycareName: student.daycareName || "",
        daycareSchedule: [student.am.notes, student.pm.notes]
          .filter((note) => /daycare/i.test(note || ""))
          .join(" · "),
        sped: isSpedNotes(student.notes),
      } satisfies VehicleRosterStudent;
    })
    .filter((row): row is VehicleRosterStudent => Boolean(row))
    .sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
    );

  return { vehicle: card, students, date: day };
}

export async function loadVehicleRosterDetailHttp(
  schoolId: string,
  vehicle: VehicleRosterCard,
  day = todayKey(),
): Promise<VehicleRosterDetail | null> {
  const overview = await loadVehicleRosterOverviewHttp(schoolId, day);
  if (!overview) return null;
  return detailFromOverview(schoolId, overview, vehicle, day);
}

export async function loadAllVehicleRosterDetailsHttp(
  schoolId: string,
  day = todayKey(),
): Promise<{ overview: VehicleRosterOverview; details: VehicleRosterDetail[] } | null> {
  const overview = await loadVehicleRosterOverviewHttp(schoolId, day);
  if (!overview) return null;
  const details: VehicleRosterDetail[] = [];
  for (const vehicle of [...overview.buses, ...overview.vans]) {
    details.push(await detailFromOverview(schoolId, overview, vehicle, day));
  }
  return { overview, details };
}

export function parseVehicleKey(raw?: string | null): {
  kind: "bus" | "van";
  id: string;
  key: string;
} | null {
  const value = String(raw || "").trim();
  if (value.startsWith("bus:")) {
    const id = value.slice(4);
    return id ? { kind: "bus", id, key: value } : null;
  }
  if (value.startsWith("van:")) {
    const id = value.slice(4);
    return id ? { kind: "van", id, key: value } : null;
  }
  return null;
}

export function rosterText(detail: VehicleRosterDetail, trip: "AM" | "PM" | "BOTH") {
  const morning = printRowsForTrip(detail.students, "AM");
  const afternoon = printRowsForTrip(detail.students, "PM");
  const rows = trip === "BOTH" ? [...new Map([...morning, ...afternoon].map((row) => [row.id, row])).values()] : trip === "AM" ? morning : afternoon;
  const title =
    trip === "BOTH"
      ? `${detail.vehicle.name} roster`
      : `${detail.vehicle.name} — ${trip === "AM" ? "Morning" : "Afternoon"} roster`;
  const header =
    trip === "AM"
      ? "Student  |  Grade  |  Parent  |  Family phone  |  Pickup"
      : trip === "PM"
        ? "Student  |  Grade  |  Parent  |  Family phone  |  Drop-off  |  Daycare"
        : "Student  |  Grade  |  Parent  |  Family phone  |  Pickup  |  Drop-off  |  Daycare";
  const lines = [
    title,
    `${rows.length} student${rows.length === 1 ? "" : "s"}`,
    "",
    header,
    ...rows.map((row) => {
      const phones = familyPhones(row.parentPhone, row.parentPhone2).join(" / ") || "—";
      if (trip === "AM") {
        return `${row.name}  |  ${row.grade}  |  ${row.parentName}  |  ${phones}  |  ${row.amPickup}`;
      }
      if (trip === "PM") {
        return `${row.name}  |  ${row.grade}  |  ${row.parentName}  |  ${phones}  |  ${row.pmDropoff}  |  ${row.daycareName || "—"}`;
      }
      return `${row.name}  |  ${row.grade}  |  ${row.parentName}  |  ${phones}  |  ${row.amPickup}  |  ${row.pmDropoff}  |  ${row.daycareName || "—"}`;
    }),
  ];
  return { title, rows, text: lines.join("\n") };
}
