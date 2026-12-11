import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

function rawDatabaseUrl() {
  return (
    process.env.DATABASE_URL ||
    process.env.POSTGRES_PRISMA_URL ||
    process.env.POSTGRES_URL ||
    process.env.POSTGRES_URL_NON_POOLING ||
    ""
  ).trim();
}

function databaseUrl() {
  const url = rawDatabaseUrl();
  if (!url || url.includes("[YOUR-PASSWORD]") || url.startsWith("http")) {
    return "";
  }
  // Transaction pooler (6543) needs this Prisma flag. Append only — do not
  // parse the URI or the database password can be rewritten.
  if (/:6543(\/|\?|$)/.test(url) && !/[?&]pgbouncer=true(?:&|$)/i.test(url)) {
    return url.includes("?") ? `${url}&pgbouncer=true` : `${url}?pgbouncer=true`;
  }
  return url;
}

export function isDatabaseConfigured() {
  return Boolean(databaseUrl());
}

function describeUrl(url: string) {
  try {
    const parsed = new URL(url);
    return {
      host: parsed.hostname,
      port: parsed.port || (parsed.protocol === "postgresql:" ? "5432" : ""),
    };
  } catch {
    return { host: "", port: "" };
  }
}

function getClient() {
  if (globalForPrisma.prisma) return globalForPrisma.prisma;
  const url = databaseUrl();
  if (!url) {
    throw new Error("DATABASE_URL is not set");
  }
  const client = new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
    datasources: { db: { url } },
  });
  globalForPrisma.prisma = client;
  return client;
}

export async function checkDatabase() {
  const raw = rawDatabaseUrl();
  if (!raw) {
    return { ok: false as const, reason: "missing" as const, host: "", port: "", code: "" };
  }
  if (raw.startsWith("http")) {
    return { ok: false as const, reason: "http" as const, host: "", port: "", code: "" };
  }
  if (raw.includes("[YOUR-PASSWORD]")) {
    return { ok: false as const, reason: "placeholder" as const, host: "", port: "", code: "" };
  }

  const { host, port } = describeUrl(raw);
  let code = "";
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await getClient().$queryRaw`SELECT 1`;
      return { ok: true as const, reason: "ok" as const, host, port, code: "" };
    } catch (error) {
      code =
        typeof error === "object" && error && "code" in error
          ? String((error as { code?: string }).code || "")
          : "";
      await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
    }
  }
  return { ok: false as const, reason: "unreachable" as const, host, port, code };
}

/** Created only when a Prisma query actually runs — Front Desk HTTPS never opens it. */
export const prisma = new Proxy({} as PrismaClient, {
  get(_target, prop, _receiver) {
    const client = getClient();
    const value = Reflect.get(client, prop, client);
    return typeof value === "function" ? value.bind(client) : value;
  },
});
