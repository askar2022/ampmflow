import { isDatabaseConfigured, prisma } from "@/lib/prisma";
import {
  loadSchoolDeskNotifyEmails,
  saveSchoolBusCompanyEmail,
  usableOpsEmail,
} from "@/lib/ops-change-emails";
import { supabaseAdmin } from "@/lib/supabase-admin";
import type { SessionUser } from "@/lib/types";

export type CompanySchool = {
  id: string;
  name: string;
  slug: string | null;
};

function nameKey(name: string) {
  return name.trim().toLowerCase();
}

async function loadAllSchoolsHttp(): Promise<CompanySchool[] | null> {
  const db = supabaseAdmin();
  if (!db) return null;
  const { data, error } = await db.from("School").select("id, name, slug");
  if (error) {
    console.error("Supabase company schools failed", error.message);
    return null;
  }
  return (data || []).map((row) => ({
    id: String(row.id),
    name: String(row.name || ""),
    slug: (row.slug as string | null) || null,
  }));
}

async function loadCompanySchoolsHttp(user: SessionUser): Promise<CompanySchool[] | null> {
  const all = await loadAllSchoolsHttp();
  if (!all) return null;
  const email = usableOpsEmail(user.email);
  const db = supabaseAdmin();
  const emailIds = new Set<string>();
  if (db && email) {
    const { data } = await db
      .from("SchoolSettings")
      .select("schoolId, busCompanyEmail");
    for (const row of data || []) {
      if (usableOpsEmail(String(row.busCompanyEmail || "")) === email) {
        emailIds.add(String(row.schoolId));
      }
    }
  }

  let matched = all.filter((school) => emailIds.has(school.id));
  if (!matched.length) {
    const home = all.find((school) => school.id === user.schoolId);
    if (home) matched = [home];
  }
  const names = new Set(matched.map((school) => nameKey(school.name)));
  const byName = new Map<string, CompanySchool>();
  for (const school of all) {
    const key = nameKey(school.name);
    if (!names.has(key) && !matched.some((row) => row.id === school.id)) {
      continue;
    }
    const existing = byName.get(key);
    if (!existing || emailIds.has(school.id)) byName.set(key, school);
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

let companyColumnsReady: Promise<void> | null = null;

export async function ensureCompanyColumns() {
  if (!companyColumnsReady) {
    companyColumnsReady = (async () => {
      try {
        await prisma.$queryRawUnsafe(
          `SELECT "busCompanyEmail" FROM "SchoolSettings" LIMIT 0`,
        );
        return;
      } catch {
        // Fall through once.
      }
      await prisma
        .$executeRawUnsafe(
          `ALTER TABLE "SchoolSettings" ADD COLUMN IF NOT EXISTS "busCompanyEmail" TEXT NOT NULL DEFAULT ''`,
        )
        .catch(() => undefined);
    })();
  }
  await companyColumnsReady;
}

export async function loadSchoolsByCompanyEmail(email: string) {
  const value = usableOpsEmail(email);
  if (!value) return [] as CompanySchool[];
  await ensureCompanyColumns();
  try {
    return await prisma.$queryRaw<CompanySchool[]>`
      SELECT s."id", s."name", s."slug"
      FROM "School" s
      JOIN "SchoolSettings" st ON st."schoolId" = s."id"
      WHERE lower(st."busCompanyEmail") = ${value}
      ORDER BY s."name"
    `;
  } catch {
    return [];
  }
}

/** Schools that emailed this company on an unfinished request (covers unlinked settings). */
export async function loadSchoolsByPendingRequestEmail(email: string) {
  const value = usableOpsEmail(email);
  if (!value) return [] as CompanySchool[];
  try {
    return await prisma.$queryRaw<CompanySchool[]>`
      SELECT DISTINCT s."id", s."name", s."slug"
      FROM "School" s
      JOIN "ChangeRequest" cr ON cr."schoolId" = s."id"
      WHERE cr."status" IN ('PENDING', 'NEEDS_CLARIFICATION')
        AND position(${value} in lower(cr."details")) > 0
      ORDER BY s."name"
    `;
  } catch {
    return [];
  }
}

/** Every school row that shares this campus name (duplicate Aim rows, etc.). */
export async function companySchoolGroupIds(school: CompanySchool) {
  const all = await loadAllSchoolsHttp().catch(() => null);
  if (all) {
    const key = nameKey(school.name);
    return [
      ...new Set([
        school.id,
        ...all.filter((row) => nameKey(row.name) === key).map((row) => row.id),
      ]),
    ];
  }
  if (!isDatabaseConfigured()) return [school.id];
  const rows = await prisma.school.findMany({
    where: { name: { equals: school.name, mode: "insensitive" } },
    select: { id: true },
  });
  return [...new Set([school.id, ...rows.map((row) => row.id)])];
}

export async function assignCompanySchools(email: string, schoolIds: string[]) {
  const value = usableOpsEmail(email);
  if (!value) return;
  const current = await loadSchoolsByCompanyEmail(value);
  const wanted = new Set(schoolIds);
  for (const schoolId of schoolIds) {
    await saveSchoolBusCompanyEmail(schoolId, value).catch(() => undefined);
  }
  for (const school of current) {
    if (wanted.has(school.id)) continue;
    await prisma
      .$executeRaw`
        UPDATE "SchoolSettings"
        SET "busCompanyEmail" = ${""}
        WHERE "schoolId" = ${school.id}
          AND lower("busCompanyEmail") = ${value}
      `
      .catch(() => undefined);
  }
}

export async function loadCompanySchools(user: SessionUser) {
  const viaHttp = await loadCompanySchoolsHttp(user).catch((error) => {
    console.error("HTTP company schools failed", error);
    return null;
  });
  if (viaHttp) return viaHttp;
  if (supabaseAdmin() || !isDatabaseConfigured()) return [];

  // Prefer linked schools first — skip the heavy pending-request scan when linked.
  const emailMatches = await loadSchoolsByCompanyEmail(user.email);
  const pendingMatches = emailMatches.length
    ? []
    : await loadSchoolsByPendingRequestEmail(user.email);

  const byId = new Map<string, CompanySchool>();
  for (const school of [...emailMatches, ...pendingMatches]) {
    byId.set(school.id, school);
  }

  if (!byId.size) {
    const home = await prisma.school.findUnique({
      where: { id: user.schoolId },
      select: { id: true, name: true, slug: true },
    });
    if (home) byId.set(home.id, home);
  }

  const names = [...new Set([...byId.values()].map((school) => school.name))];
  if (names.length) {
    const siblings = await prisma.school.findMany({
      where: {
        OR: names.map((name) => ({
          name: { equals: name, mode: "insensitive" as const },
        })),
      },
      select: { id: true, name: true, slug: true },
    });
    for (const school of siblings) byId.set(school.id, school);
  }

  // One dropdown row per campus name; prefer the row already linked by email.
  const emailIds = new Set(emailMatches.map((school) => school.id));
  const byName = new Map<string, CompanySchool>();
  for (const school of byId.values()) {
    const key = nameKey(school.name);
    const existing = byName.get(key);
    if (!existing || emailIds.has(school.id)) byName.set(key, school);
  }

  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export async function canCompanyAccessSchool(
  user: SessionUser,
  schoolId: string,
) {
  if (user.role !== "BUS_COMPANY") return false;
  const schools = await loadCompanySchools(user);
  if (schools.some((school) => school.id === schoolId)) return true;
  const all = await loadAllSchoolsHttp().catch(() => null);
  const target = all
    ? all.find((school) => school.id === schoolId)
    : isDatabaseConfigured()
      ? await prisma.school.findUnique({
          where: { id: schoolId },
          select: { name: true },
        })
      : null;
  if (!target) return false;
  const key = nameKey(target.name);
  return schools.some((school) => nameKey(school.name) === key);
}

export async function schoolStaffEmails(schoolId: string) {
  const saved = await loadSchoolDeskNotifyEmails(schoolId);
  const users = await prisma.user.findMany({
    where: {
      schoolId,
      active: true,
      role: { in: ["COORDINATOR", "FRONT_DESK"] },
    },
    select: { email: true },
  });
  return [
    ...new Set(
      [
        saved.coordinatorEmail,
        saved.frontDeskEmail,
        ...users.map((user) => usableOpsEmail(user.email)),
      ].filter(Boolean),
    ),
  ];
}
