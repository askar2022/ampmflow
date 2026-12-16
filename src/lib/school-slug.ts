import { prisma } from "./prisma";
import { supabaseAdmin } from "./supabase-admin";

export const APP_ORIGIN =
  process.env.NEXT_PUBLIC_APP_URL || "https://www.ampmflow.com";

export function schoolSlugFromName(name: string) {
  const slug = name
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return slug || "school";
}

export function schoolLoginPath(slug: string) {
  return `/s/${slug}`;
}

export function schoolLoginUrl(slug: string) {
  return `${APP_ORIGIN.replace(/\/$/, "")}${schoolLoginPath(slug)}`;
}

let slugColumnReady: Promise<void> | null = null;
let slugsReady: Promise<void> | null = null;

export async function ensureSchoolSlugColumn() {
  if (!slugColumnReady) {
    slugColumnReady = Promise.all([
      prisma
        .$executeRawUnsafe(
          `ALTER TABLE "School" ADD COLUMN IF NOT EXISTS "slug" TEXT`,
        )
        .catch(() => undefined),
      prisma
        .$executeRawUnsafe(
          `CREATE UNIQUE INDEX IF NOT EXISTS "School_slug_key" ON "School" ("slug")`,
        )
        .catch(() => undefined),
    ]).then(() => undefined);
  }
  await slugColumnReady;
}

type SchoolSlugRow = {
  id: string;
  name: string;
  slug: string | null;
  logoUrl: string | null;
};

function schoolSlugRow(row: {
  id?: string;
  name?: string;
  slug?: string | null;
  logoUrl?: string | null;
}): SchoolSlugRow | null {
  if (!row.id || !row.name) return null;
  return {
    id: String(row.id),
    name: String(row.name),
    slug: row.slug ? String(row.slug) : null,
    logoUrl: row.logoUrl ? String(row.logoUrl) : null,
  };
}

/** found, confirmed missing, or the HTTPS lookup itself failed. */
async function findSchoolBySlugHttp(
  slug: string,
): Promise<SchoolSlugRow | null | "down"> {
  const sb = supabaseAdmin();
  if (!sb) return "down";
  const withLogo = await sb
    .from("School")
    .select("id, name, slug, logoUrl")
    .eq("slug", slug)
    .maybeSingle();
  if (!withLogo.error) return schoolSlugRow(withLogo.data || {});
  const named = await sb
    .from("School")
    .select("id, name, slug")
    .eq("slug", slug)
    .maybeSingle();
  if (named.error) return "down";
  return schoolSlugRow(named.data || {});
}

export async function findSchoolBySlug(slug: string) {
  const wanted = schoolSlugFromName(slug);
  if (!wanted) return null;
  const viaHttp = await findSchoolBySlugHttp(wanted).catch(() => "down" as const);
  if (viaHttp !== "down") return viaHttp;
  const rows = await Promise.race([
    prisma.$queryRaw<SchoolSlugRow[]>`
      SELECT "id", "name", "slug", "logoUrl" FROM "School" WHERE "slug" = ${wanted}
    `,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("school-lookup-timeout")), 4000),
    ),
  ]);
  return rows[0] || null;
}

export async function schoolSlugForId(schoolId: string) {
  await ensureSchoolSlugColumn();
  try {
    const rows = await prisma.$queryRaw<Array<{ slug: string | null }>>`
      SELECT "slug" FROM "School" WHERE "id" = ${schoolId}
    `;
    return rows[0]?.slug || "";
  } catch {
    return "";
  }
}

export async function assignUniqueSlug(schoolId: string, name: string, requested = "") {
  await ensureSchoolSlugColumn();
  const base = schoolSlugFromName(requested || name);
  let slug = base;
  let n = 2;
  while (true) {
    const rows = await prisma.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "School" WHERE "slug" = ${slug} AND "id" <> ${schoolId}
    `;
    if (!rows[0]) break;
    slug = `${base}-${n}`;
    n += 1;
    if (n > 50) break;
  }
  await prisma.$executeRaw`
    UPDATE "School" SET "slug" = ${slug} WHERE "id" = ${schoolId}
  `;
  return slug;
}

export async function ensureSchoolSlugs() {
  if (!slugsReady) {
    slugsReady = (async () => {
      await ensureSchoolSlugColumn();
      const schools = await prisma.school.findMany({
        select: { id: true, name: true },
        orderBy: { createdAt: "asc" },
      });
      for (const school of schools) {
        const current = await schoolSlugForId(school.id);
        if (!current) {
          await assignUniqueSlug(school.id, school.name);
        }
      }
    })();
  }
  await slugsReady;
}
