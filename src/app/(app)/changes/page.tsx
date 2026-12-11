import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { PageBusy, isNextNavigation } from "@/components/PageBusy";
import { RequestRecordTable } from "@/components/RequestRecordTable";
import { withRetry } from "@/lib/retry";
import { loadSchoolOpenRequests } from "@/lib/school-open-requests";

export default async function ChangesPage() {
  const session = await getSession();
  if (!session) return null;
  if (session.role === "BUS_COMPANY") redirect("/company");

  let open: Awaited<ReturnType<typeof loadSchoolOpenRequests>> = [];
  try {
    open = await withRetry(() => loadSchoolOpenRequests(session.schoolId));
  } catch (error) {
    if (isNextNavigation(error)) throw error;
    return <PageBusy title="Open requests are busy" href="/changes" />;
  }
  const rows = open.map((row) => ({
    id: row.id,
    name: row.name,
    grade: row.grade,
    teacher: row.teacher,
    parent: row.parent,
    kind: row.kind,
    detail: row.detail,
    requestDate: row.requestDate,
    request: row.kind,
    company: row.company,
    waiting: row.waiting,
    view: row.view,
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-serif text-4xl text-navy">Open requests</h1>
          <p className="mt-2 max-w-2xl text-muted">
            Every request sent to the bus company stays here permanently —
            daycare, new address, and new route. Newest on top. Yellow still
            needs a company update; green already has one. Tap View request to
            check the daycare name, address, and days you sent.
          </p>
        </div>
        {rows.length ? (
          <a
            href="/print/export?kind=changes"
            className="text-sm font-semibold text-blue"
          >
            Download Excel
          </a>
        ) : null}
      </div>

      <RequestRecordTable
        rows={rows}
        showTeacher
        showParent
        showDate
        empty="No open requests yet."
      />
    </div>
  );
}
