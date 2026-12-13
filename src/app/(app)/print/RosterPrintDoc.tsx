import type { VehicleRosterDetail, VehicleRosterOverview } from "@/lib/vehicle-rosters";
import { familyPhones, printRowsForTrip } from "@/lib/roster-print";

export type PrintFields = {
  name: boolean;
  grade: boolean;
  teacher: boolean;
  parent: boolean;
  phone: boolean;
  pickup: boolean;
  dropoff: boolean;
  daycare: boolean;
};

export const DEFAULT_PRINT_FIELDS: PrintFields = {
  name: true,
  grade: true,
  teacher: false,
  parent: true,
  phone: true,
  pickup: true,
  dropoff: true,
  daycare: true,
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

function columns(fields: PrintFields, showContacts: boolean, trip: "AM" | "PM") {
  const cols: Array<{ key: string; label: string }> = [{ key: "#", label: "#" }];
  if (fields.name) cols.push({ key: "name", label: "Student" });
  if (fields.grade) cols.push({ key: "grade", label: "Grade" });
  if (fields.teacher) cols.push({ key: "teacher", label: "Teacher" });
  if (showContacts && fields.parent) {
    cols.push({ key: "parent", label: "Parent / guardian" });
  }
  if (showContacts && fields.phone) {
    cols.push({ key: "phone", label: "Family phone" });
  }
  if (trip === "AM" && fields.pickup) cols.push({ key: "pickup", label: "Pickup" });
  if (trip === "PM" && fields.dropoff) cols.push({ key: "dropoff", label: "Drop-off" });
  if (trip === "PM" && fields.daycare) cols.push({ key: "daycare", label: "Daycare" });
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
  let page = 0;
  const pages = details.flatMap((detail) =>
    trips.map((item) => ({
      detail,
      trip: item,
      rows: printRowsForTrip(detail.students, item),
      cols: columns(fields, showContacts, item),
    })),
  );
  const total = pages.length;

  return (
    <div className="roster-print-root">
      {pages.map(({ detail, trip: item, rows, cols }) => {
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
                                    ? familyPhones(row.parentPhone, row.parentPhone2).join(
                                        "\n",
                                      ) || "—"
                                    : col.key === "pickup"
                                      ? row.amPickup
                                      : col.key === "dropoff"
                                        ? row.pmDropoff
                                        : row.daycareName ||
                                          row.daycareSchedule ||
                                          "—"}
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
              {item === "AM"
                ? "Morning pickup list. Daycare students print on the afternoon roster."
                : "Afternoon drop-off list. Daycare students are listed here."}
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
      })}
    </div>
  );
}
