import Link from "next/link";
import { getSession } from "@/lib/auth";
import { PageBusy, isNextNavigation } from "@/components/PageBusy";
import { prisma } from "@/lib/prisma";
import { withRetry } from "@/lib/retry";
import { getSchoolIdentityById } from "@/lib/school";
import { ImportForm } from "../students/import/ImportForm";
import { ClearRoster } from "./ClearRoster";
import { StudentArchive } from "./StudentArchive";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export default async function RosterPage() {
  const session = await getSession();
  if (!session) return null;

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
  try {
    students = await withRetry(() =>
      prisma.student.count({
        where: { schoolId: session.schoolId, active: true },
      }),
    );
    archived = await prisma.student
      .findMany({
        where: { schoolId: session.schoolId, active: false },
        select: { id: true, firstName: true, lastName: true, grade: true },
        orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
      })
      .catch(() => []);
    school = await getSchoolIdentityById(session.schoolId);
  } catch (error) {
    if (isNextNavigation(error)) throw error;
    return <PageBusy title="Roster is busy" href="/buses" />;
  }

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
