import Link from "next/link";
import { getSession } from "@/lib/auth";
import { PageBusy, isNextNavigation } from "@/components/PageBusy";
import { prisma } from "@/lib/prisma";
import { todayKey } from "@/lib/dates";
import { getSchoolIdentityById } from "@/lib/school";
import { countDeskStudents, loadDeskStudents } from "@/lib/transportation";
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

  const canUpload =
    session.role === "ADMINISTRATOR" || session.role === "COORDINATOR";
  let students = 0;
  let archived: Array<{
    id: string;
    firstName: string;
    lastName: string;
    grade: string;
  }> = [];
  let school: Awaited<ReturnType<typeof getSchoolIdentityById>> = null;
  let rosterRows: Awaited<ReturnType<typeof loadDeskStudents>>["students"] = [];
  let rosterTotal = 0;
  try {
    const skip = (page - 1) * ROSTER_PAGE_SIZE;
    const [desk, archivedRows, schoolRow] = await Promise.all([
      loadDeskStudents(session.schoolId, todayKey(), {
        query: query || undefined,
        take: ROSTER_PAGE_SIZE,
        skip,
      }),
      prisma.student
        .findMany({
          where: { schoolId: session.schoolId, active: false },
          select: { id: true, firstName: true, lastName: true, grade: true },
          orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
          take: 200,
        })
        .catch(() => []),
      getSchoolIdentityById(session.schoolId),
    ]);
    rosterRows = desk.students;
    rosterTotal = desk.total;
    if (!rosterRows.length && skip > 0) {
      rosterTotal = await countDeskStudents(session.schoolId, {
        query: query || undefined,
      });
      const pages = Math.max(1, Math.ceil(rosterTotal / ROSTER_PAGE_SIZE));
      const safePage = Math.min(page, pages);
      rosterRows = (
        await loadDeskStudents(session.schoolId, todayKey(), {
          query: query || undefined,
          take: ROSTER_PAGE_SIZE,
          skip: (safePage - 1) * ROSTER_PAGE_SIZE,
        })
      ).students;
    }
    students = query
      ? await prisma.student
          .count({
            where: { schoolId: session.schoolId, active: true },
          })
          .catch(() => rosterTotal)
      : rosterTotal;
    archived = archivedRows;
    school = schoolRow;
  } catch (error) {
    if (isNextNavigation(error)) throw error;
    console.error("Roster load failed", error);
    return <PageBusy title="Roster is busy" href="/buses" />;
  }

  const pages = Math.max(1, Math.ceil(rosterTotal / ROSTER_PAGE_SIZE));
  const safePage = Math.min(page, pages);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-serif text-4xl">Roster</h1>
        <p className="mt-1 max-w-2xl text-muted">
          Upload the school student list here. After a student is assigned a
          bus, print that driver list on Print list. Full numbers are on
          Analytics.
        </p>
        <p className="mt-2 text-sm font-semibold text-navy">
          {students} student{students === 1 ? "" : "s"} on the roster
        </p>
      </div>

      <section className="rounded-2xl border border-line bg-card p-5">
        <h2 className="font-serif text-2xl">Student list</h2>
        <p className="mt-1 text-sm text-muted">
          Search and page through the roster without loading every student at
          once.
        </p>
        <form className="mt-4 flex flex-wrap gap-2" action="/buses">
          <input
            type="search"
            name="q"
            defaultValue={query}
            placeholder="Search name, student ID, or parent"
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
                <th className="py-2 pr-3">Teacher</th>
                <th className="py-2">Bus</th>
              </tr>
            </thead>
            <tbody>
              {rosterRows.map((row) => (
                <tr key={row.id} className="border-t border-line">
                  <td className="py-2 pr-3 font-semibold">
                    <Link href={`/students/${row.id}`} className="hover:underline">
                      {row.fullName}
                    </Link>
                  </td>
                  <td className="py-2 pr-3">{row.grade}</td>
                  <td className="py-2 pr-3">{row.teacherName}</td>
                  <td className="py-2">
                    {[row.am.busNumber, row.pm.busNumber]
                      .filter(Boolean)
                      .filter((value, index, all) => all.indexOf(value) === index)
                      .map((bus) => `Bus ${bus}`)
                      .join(" · ") || "—"}
                  </td>
                </tr>
              ))}
              {!rosterRows.length ? (
                <tr>
                  <td colSpan={4} className="py-4 text-muted">
                    No students match this search.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        {pages > 1 ? (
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
      </section>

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
            Print list
          </Link>
          .
        </p>
      )}
    </div>
  );
}
