import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { RequestRecordTable } from "@/components/RequestRecordTable";
import { loadSchoolOpenRequests } from "@/lib/school-open-requests";

export default async function ChangesPage() {
  const session = await getSession();
  if (!session) return null;
  if (session.role === "BUS_COMPANY") redirect("/company");

  const open = await loadSchoolOpenRequests(session.schoolId).catch((error) => {
    console.error("Open requests load failed", error);
    return [];
  });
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
            Daycare, new address, and new route requests stay here. Waiting
            requests stay on top. Updates from the bus company sit below them.
            Tap View request for the full details.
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
