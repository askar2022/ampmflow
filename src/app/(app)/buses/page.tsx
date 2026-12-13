import Link from "next/link";
import { getSession } from "@/lib/auth";
import { loadRosterListHttp, loadSchoolNameHttp } from "@/lib/desk-http";
import { isDatabaseConfigured, prisma } from "@/lib/prisma";
import { getSchoolIdentityById } from "@/lib/school";
import { ImportForm } from "../students/import/ImportForm";
import { ClearRoster } from "./ClearRoster";
import { StudentArchive } from "./StudentArchive";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const ROSTER_PAGE_SIZE = 40;

export default async function RosterPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; page?: string }>;
}) {
  const session = await getSession();
  if (!session) return null;
  const { q = "", page: pageRaw = "1" } = await searchParams;
  const query = q.trim();
  const page = Math.max(1, Number.parseInt(pageRaw, 10) || 1);
  const skip = (page - 1) * ROSTER_PAGE_SIZE;

  const canUpload =
    session.role === "ADMINISTRATOR" || session.role === "COORDINATOR";

  const needle = query || undefined;
  const where = {
    schoolId: session.schoolId,
    active: true,
    ...(needle
      ? {
          OR: [
            { firstName: { contains: needle, mode: "insensitive" as const } },
            { lastName: { contains: needle, mode: "insensitive" as const } },
            { studentId: { contains: needle, mode: "insensitive" as const } },
          ],
        }
      : {}),
  };

  const httpList = await loadRosterListHttp(session.schoolId, {
    query: needle,
    take: ROSTER_PAGE_SIZE,
    skip,
  }).catch(() => null);
  const httpHasRows = Boolean(httpList?.rows.length);

  const usePrisma = isDatabaseConfigured();
  const [prismaRows, rosterCount, archived, school] = await Promise.all([
    httpHasRows || !usePrisma
      ? Promise.resolve([])
      : prisma.student
          .findMany({
            where: {
              schoolId: session.schoolId,
              ...(needle
                ? {
                    OR: [
                      { firstName: { contains: needle, mode: "insensitive" as const } },
                      { lastName: { contains: needle, mode: "insensitive" as const } },
                      { studentId: { contains: needle, mode: "insensitive" as const } },
                    ],
                  }
                : {}),
            },
            select: {
              id: true,
              firstName: true,
              lastName: true,
              grade: true,
              classroom: {
                select: {
                  teachers: {
                    select: { name: true },
                    take: 1,
                    orderBy: { name: "asc" },
                  },
                },
              },
            },
            orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
            take: ROSTER_PAGE_SIZE,
            skip,
          })
          .catch(() => []),
    httpHasRows && httpList
      ? Promise.resolve(httpList.total)
      : usePrisma
        ? prisma.student
            .count({ where: { schoolId: session.schoolId } })
            .catch(() => 0)
        : Promise.resolve(0),
    canUpload && usePrisma
      ? prisma.student
          .findMany({
            where: { schoolId: session.schoolId, active: false },
            select: {
              id: true,
              firstName: true,
              lastName: true,
              grade: true,
            },
            orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
            take: 200,
          })
          .catch(() => [])
      : Promise.resolve([]),
    loadSchoolNameHttp(session.schoolId)
      .then((row) => (row ? { name: row.name, logoUrl: null } : null))
      .then(
        async (row) =>
          row || (await getSchoolIdentityById(session.schoolId).catch(() => null)),
      ),
  ]);

  const rosterRows = httpHasRows && httpList
    ? httpList.rows
    : prismaRows.map((row) => ({
        id: row.id,
        firstName: row.firstName,
        lastName: row.lastName,
        grade: row.grade,
        teacherName: row.classroom?.teachers[0]?.name || "—",
      }));
  const rosterTotal = httpHasRows && httpList ? httpList.total : rosterCount;

  let students = needle
    ? await prisma.student
        .count({
          where: { schoolId: session.schoolId, active: true },
        })
        .catch(() => rosterTotal)
    : rosterTotal;
  students = Math.max(students, rosterRows.length, rosterTotal);
  const pages = Math.max(1, Math.ceil(Math.max(rosterTotal, 1) / ROSTER_PAGE_SIZE));
  const safePage = Math.min(page, pages);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-serif text-4xl">Roster</h1>
        <p className="mt-1 max-w-2xl text-muted">
          Upload the school student list here. Students stay saved — this list
          did not delete them. Front Desk also shows these students.
        </p>
        <p className="mt-2 text-sm font-semibold text-navy">
          {students} student{students === 1 ? "" : "s"} on the roster
        </p>
      </div>

      <details
        className="rounded-2xl border border-line bg-card"
        open={Boolean(query) || safePage > 1}
      >
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4">
          <span>
            <span className="font-serif text-2xl">Student list</span>
            <span className="ml-2 text-base text-muted">
              ({rosterTotal || students})
            </span>
          </span>
          <span className="text-sm font-semibold text-navy">Show / hide</span>
        </summary>
        <div className="border-t border-line px-5 pb-5">
          <form className="mt-4 flex flex-wrap gap-2" action="/buses">
            <input
              type="search"
              name="q"
              defaultValue={query}
              placeholder="Search name or student ID"
              className="min-w-[220px] flex-1 rounded-xl border border-line bg-paper px-4 py-2.5 text-sm"
            />
            <button
              type="submit"
              className="rounded-xl bg-navy px-4 py-2.5 text-sm font-semibold text-white"
            >
              Search
            </button>
          </form>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-muted">
                <tr>
                  <th className="py-2 pr-3">Student</th>
                  <th className="py-2 pr-3">Grade</th>
                  <th className="py-2">Teacher</th>
                </tr>
              </thead>
              <tbody>
                {rosterRows.map((row) => (
                  <tr key={row.id} className="border-t border-line">
                    <td className="py-2 pr-3 font-semibold">
                      <Link href={`/students/${row.id}`} className="hover:underline">
                        {row.firstName} {row.lastName}
                      </Link>
                    </td>
                    <td className="py-2 pr-3">{row.grade}</td>
                    <td className="py-2">{row.teacherName || "—"}</td>
                  </tr>
                ))}
                {!rosterRows.length ? (
                  <tr>
                    <td colSpan={3} className="py-4 text-muted">
                      {query
                        ? "No students match this search."
                        : "No students loaded yet. Upload the Excel file below."}
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
          {pages > 1 && rosterTotal > 0 ? (
            <p className="mt-4 flex flex-wrap items-center gap-3 text-sm">
              {safePage > 1 ? (
                <Link
                  href={`/buses?q=${encodeURIComponent(query)}&page=${safePage - 1}`}
                  className="font-semibold text-blue"
                >
                  Previous
                </Link>
              ) : null}
              <span className="text-muted">
                Page {safePage} of {pages}
              </span>
              {safePage < pages ? (
                <Link
                  href={`/buses?q=${encodeURIComponent(query)}&page=${safePage + 1}`}
                  className="font-semibold text-blue"
                >
                  Next
                </Link>
              ) : null}
            </p>
          ) : null}
        </div>
      </details>

      {canUpload ? (
        <div>
          <h2 className="font-serif text-2xl">Upload students</h2>
          <p className="mt-1 text-sm text-muted">
            Upload one Excel file per bus or van ride. Check Update existing when
            you load the next file. Stay on this page until you see Finished.
          </p>
          <div className="mt-4">
            <ImportForm />
          </div>
          <div className="mt-6 space-y-4">
            <ClearRoster
              schoolName={school?.name || "this school"}
              count={students}
            />
            <StudentArchive students={archived} />
          </div>
        </div>
      ) : (
        <p className="rounded-2xl border border-line bg-card px-4 py-6 text-sm text-muted">
          Ask your administrator to upload the student file. Front Desk then
          searches those students. Print each bus list on{" "}
          <Link href="/print" className="font-semibold text-navy underline">
            Vehicle Rosters
          </Link>
          .
        </p>
      )}
    </div>
  );
}
