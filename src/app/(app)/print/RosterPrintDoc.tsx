import type { VehicleRosterDetail, VehicleRosterOverview } from "@/lib/vehicle-rosters";

export type PrintFields = {
  name: boolean;
  grade: boolean;
  teacher: boolean;
  parent: boolean;
  phone: boolean;
  phone2: boolean;
  pickup: boolean;
  dropoff: boolean;
  daycare: boolean;
  checkbox: boolean;
};

export const DEFAULT_PRINT_FIELDS: PrintFields = {
  name: true,
  grade: true,
  teacher: false,
  parent: true,
  phone: true,
  phone2: true,
  pickup: true,
  dropoff: true,
  daycare: true,
  checkbox: true,
};

function formatServiceDate(day: string) {
  const date = new Date(`${day}T12:00:00`);
  if (Number.isNaN(date.getTime())) return day;
  return date.toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

function columns(fields: PrintFields, showContacts: boolean) {
  const cols: Array<{ key: string; label: string }> = [{ key: "#", label: "#" }];
  if (fields.name) cols.push({ key: "name", label: "Student" });
  if (fields.grade) cols.push({ key: "grade", label: "Grade" });
  if (fields.teacher) cols.push({ key: "teacher", label: "Teacher" });
  if (showContacts && fields.parent) cols.push({ key: "parent", label: "Parent / guardian" });
  if (showContacts && fields.phone) cols.push({ key: "phone", label: "Primary phone" });
  if (showContacts && fields.phone2) cols.push({ key: "phone2", label: "Secondary phone" });
  if (fields.pickup) cols.push({ key: "pickup", label: "Pickup" });
  if (fields.dropoff) cols.push({ key: "dropoff", label: "Drop-off" });
  if (fields.daycare) cols.push({ key: "daycare", label: "Daycare" });
  if (fields.checkbox) cols.push({ key: "check", label: "Check" });
  return cols;
}

export function RosterPrintDoc({
  overview,
  details,
  trip,
  fields,
  showContacts,
  generatedAt,
}: {
  overview: VehicleRosterOverview;
  details: VehicleRosterDetail[];
  trip: "AM" | "PM" | "BOTH";
  fields: PrintFields;
  showContacts: boolean;
  generatedAt: string;
}) {
  const trips = trip === "BOTH" ? (["AM", "PM"] as const) : [trip];
  const cols = columns(fields, showContacts);
  let page = 0;
  const total = details.length * trips.length;

  return (
    <div className="roster-print-root">
      {details.map((detail) =>
        trips.map((item) => {
          const rows = detail.students.filter((row) =>
            item === "AM" ? row.am : row.pm,
          );
          page += 1;
          return (
            <section
              key={`${detail.vehicle.key}-${item}`}
              className="roster-print-page"
            >
              <header className="roster-print-head">
                {overview.schoolLogoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={overview.schoolLogoUrl}
                    alt=""
                    className="roster-print-logo"
                  />
                ) : (
                  <div className="roster-print-mark">
                    {detail.vehicle.kind === "van" ? "VAN" : "BUS"}
                  </div>
                )}
                <div>
                  <div className="roster-print-school">{overview.schoolName}</div>
                  <div className="roster-print-sub">
                    AM/PM Flow · Transportation Services
                  </div>
                  <h1>
                    {detail.vehicle.name.toUpperCase()} —{" "}
                    {item === "AM" ? "MORNING" : "AFTERNOON"} ROSTER
                  </h1>
                </div>
              </header>
              <div className="roster-print-meta">
                <div>
                  Driver: {detail.vehicle.driverName || "__________________"}
                </div>
                <div>Date: {formatServiceDate(detail.date)}</div>
                <div>Total students: {rows.length}</div>
                <div>Company: {overview.companyName}</div>
              </div>
              <table className="roster-print-table">
                <thead>
                  <tr>
                    {cols.map((col) => (
                      <th key={col.key}>{col.label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, index) => (
                    <tr key={row.id}>
                      {cols.map((col) => (
                        <td key={col.key}>
                          {col.key === "#"
                            ? index + 1
                            : col.key === "name"
                              ? row.name
                              : col.key === "grade"
                                ? row.grade
                                : col.key === "teacher"
                                  ? row.teacherName
                                  : col.key === "parent"
                                    ? row.parentName
                                    : col.key === "phone"
                                      ? row.parentPhone || "—"
                                      : col.key === "phone2"
                                        ? row.parentPhone2 || "—"
                                        : col.key === "pickup"
                                          ? row.amPickup
                                          : col.key === "dropoff"
                                            ? row.pmDropoff
                                            : col.key === "daycare"
                                              ? row.daycareName ||
                                                row.daycareSchedule ||
                                                "—"
                                              : "☐"}
                        </td>
                      ))}
                    </tr>
                  ))}
                  {!rows.length ? (
                    <tr>
                      <td colSpan={cols.length}>
                        No students on this {item === "AM" ? "morning" : "afternoon"} roster.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
              <p className="roster-print-alpha">
                Students are listed alphabetically, not in route stop order.
              </p>
              <p className="roster-print-sign">
                Driver signature: __________________________
              </p>
              <footer className="roster-print-foot">
                <div>Confidential — Authorized transportation personnel only.</div>
                <div>
                  Generated by AM/PM Flow · Automation, LLC · {generatedAt} · Page{" "}
                  {page} of {total}
                </div>
              </footer>
            </section>
          );
        }),
      )}
    </div>
  );
}
