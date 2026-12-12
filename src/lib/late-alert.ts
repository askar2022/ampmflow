import { AIM_FLEET_LABELS, isAimSchool } from "./aim-fleet";
import { loadDeskStudentsHttp, loadSchoolNameHttp, loadVehiclesHttp } from "./desk-http";
import { companyFleetForSchool } from "./school-fleet";
import { supabaseAdmin } from "./supabase-admin";
import { parentSmsNumbers } from "./sms";
import type { PlanSnapshot, Trip } from "./types";

export type LateRide = {
  key: string;
  label: string;
  kind: "bus" | "van";
  fill: string;
};

export type LateAlertRecipient = {
  studentId: string;
  studentName: string;
  phones: string[];
};

const DELAY_OPTIONS = [5, 10, 15, 20, 30, 45] as const;
export type LateDelayMinutes = (typeof DELAY_OPTIONS)[number];

export function lateDelayOptions() {
  return DELAY_OPTIONS.map((minutes) => ({
    minutes,
    label: `${minutes} minutes late`,
  }));
}

function normalizeRideLabel(value: string) {
  return value.replace(/\s+/g, " ").trim();
}

function vanLabel(raw: string) {
  const clean = normalizeRideLabel(raw.replace(/^Van\s+/i, ""));
  return clean ? `Van ${clean}` : "Van";
}

function busLabel(raw: string) {
  const clean = normalizeRideLabel(raw.replace(/^Bus\s+/i, ""));
  return clean ? `Bus ${clean}` : "Bus";
}

function aimFleetRide(label: string): LateRide {
  const fill = label.replace(/^Bus\s+/i, "").trim() || label;
  const normalized = /3rd bus/i.test(label) ? "3rd bus" : busLabel(label);
  return {
    key: `bus:${normalized.toLowerCase()}`,
    label: normalized,
    kind: "bus",
    fill,
  };
}

function rideFromPlan(
  plan: PlanSnapshot,
  vehicleName?: string | null,
): LateRide | null {
  if (!plan.type || plan.type === "PARENT" || plan.waitingForAssignment) {
    return null;
  }
  const vanNote = plan.notes.match(/Van\s+[A-Za-z0-9-]+/i)?.[0];
  if (vanNote) {
    const label = vanLabel(vanNote);
    return {
      key: `van:${label.toLowerCase()}`,
      label,
      kind: "van",
      fill: label.replace(/^Van\s+/i, ""),
    };
  }
  if (vehicleName && /van/i.test(vehicleName) && !/3rd bus/i.test(vehicleName)) {
    const label = vanLabel(vehicleName);
    return {
      key: `van:${label.toLowerCase()}`,
      label,
      kind: "van",
      fill: label.replace(/^Van\s+/i, ""),
    };
  }
  if (
    vehicleName &&
    (/^bus\b/i.test(vehicleName.trim()) || /3rd bus/i.test(vehicleName))
  ) {
    return aimFleetRide(vehicleName);
  }
  if (plan.busNumber) {
    const label = busLabel(plan.busNumber);
    return {
      key: `bus:${label.toLowerCase()}`,
      label,
      kind: "bus",
      fill: plan.busNumber,
    };
  }
  return null;
}

function aimLateRidesOnly(): LateRide[] {
  return AIM_FLEET_LABELS.map((label) => aimFleetRide(label));
}

export function lateAlertSms(args: {
  rideLabel: string;
  minutes: number;
}) {
  const english = `AMPM Flow: ${args.rideLabel} is running about ${args.minutes} minutes late. We're sorry for the delay.`;
  const somali = `${args.rideLabel} waxa uu soo daahyaa ${args.minutes} daqiiqo, waxaan ka xunahay daahitaanka.`;
  return `${english}\n${somali}`;
}

async function loadBusNumbersHttp(schoolId: string) {
  const db = supabaseAdmin();
  if (!db) return [] as string[];
  const { data, error } = await db
    .from("BusRoute")
    .select("number")
    .eq("schoolId", schoolId);
  if (error) {
    console.error("Supabase late-alert routes failed", error.message);
    return [];
  }
  return [...new Set((data || []).map((row) => String(row.number || "")).filter(Boolean))];
}

export async function loadLateRides(schoolId: string): Promise<LateRide[]> {
  const school = await loadSchoolNameHttp(schoolId).catch(() => null);
  if (!school?.name) return [];

  if (isAimSchool(school.name)) {
    return aimLateRidesOnly();
  }
  const locked = companyFleetForSchool(school.name);
  if (locked?.locked) {
    const busRides: LateRide[] = locked.buses.map((number) => {
      const label = /^3rd/i.test(number) ? "3rd bus" : busLabel(number);
      return {
        key: `bus:${label.toLowerCase()}`,
        label,
        kind: "bus" as const,
        fill: number,
      };
    });
    const vanRides: LateRide[] = [];
    for (const van of locked.vans) {
      const label = vanLabel(van.name);
      const fill = label.replace(/^Van\s+/i, "");
      if (!fill || fill === "0") continue;
      vanRides.push({
        key: `van:${label.toLowerCase()}`,
        label,
        kind: "van",
        fill,
      });
    }
    return [...busRides, ...vanRides].sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === "bus" ? -1 : 1;
      return a.label.localeCompare(b.label, undefined, { numeric: true });
    });
  }

  const [vehicles, routes] = await Promise.all([
    loadVehiclesHttp(schoolId).catch(() => []),
    loadBusNumbersHttp(schoolId),
  ]);

  const rides = new Map<string, LateRide>();
  for (const number of routes) {
    const label = busLabel(number);
    rides.set(`bus:${label.toLowerCase()}`, {
      key: `bus:${label.toLowerCase()}`,
      label,
      kind: "bus",
      fill: number,
    });
  }
  for (const vehicle of vehicles || []) {
    if (
      vehicle.vehicleType.toUpperCase() === "VAN" ||
      /van/i.test(vehicle.name)
    ) {
      const label = vanLabel(vehicle.name);
      rides.set(`van:${label.toLowerCase()}`, {
        key: `van:${label.toLowerCase()}`,
        label,
        kind: "van",
        fill: label.replace(/^Van\s+/i, ""),
      });
    } else if (
      vehicle.vehicleType.toUpperCase() === "BUS" ||
      /^bus\b/i.test(vehicle.name) ||
      /3rd bus/i.test(vehicle.name)
    ) {
      const ride = aimFleetRide(vehicle.name);
      rides.set(ride.key, ride);
    }
  }

  return [...rides.values()].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "bus" ? -1 : 1;
    return a.label.localeCompare(b.label, undefined, { numeric: true });
  });
}

export async function loadLateAlertRecipients(args: {
  schoolId: string;
  rideKey: string;
  trips?: Trip[];
}) {
  const trips = (args.trips || ["PM"]).filter(
    (trip): trip is Trip => trip === "AM" || trip === "PM",
  );
  if (!trips.length) {
    return { ride: null as LateRide | null, recipients: [] as LateAlertRecipient[] };
  }

  const [desk, rides, vehicles] = await Promise.all([
    loadDeskStudentsHttp(args.schoolId, { take: 1000 }).catch(() => null),
    loadLateRides(args.schoolId).catch(() => [] as LateRide[]),
    loadVehiclesHttp(args.schoolId).catch(() => null),
  ]);
  const students = desk?.students || [];
  const ride = rides.find((item) => item.key === args.rideKey) || null;
  if (!ride) {
    return { ride: null, recipients: [] as LateAlertRecipient[] };
  }

  const vehicleById = new Map(
    (vehicles || []).map((row) => [row.id, row.name] as const),
  );
  const vehicleName = new Map(
    Object.entries(desk?.studentVanId || {}).map(([id, vanId]) => [
      id,
      vehicleById.get(vanId) || "",
    ]),
  );

  const recipients: LateAlertRecipient[] = [];
  for (const student of students) {
    const matched = trips.some((trip) => {
      const plan = trip === "AM" ? student.am : student.pm;
      const current = rideFromPlan(plan, vehicleName.get(student.id));
      return current?.key === ride.key;
    });
    if (!matched) continue;
    const phones = parentSmsNumbers(student.parentPhone, student.parentPhone2);
    if (!phones.length) continue;
    recipients.push({
      studentId: student.id,
      studentName: student.fullName,
      phones,
    });
  }

  return { ride, recipients };
}

export function uniqueFamilyPhones(recipients: LateAlertRecipient[]) {
  return [...new Set(recipients.flatMap((row) => row.phones))];
}
