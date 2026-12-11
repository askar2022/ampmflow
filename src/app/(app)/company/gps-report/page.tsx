import { after } from "next/server";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { PageBusy, isNextNavigation } from "@/components/PageBusy";
import { loadCompanySchools } from "@/lib/company-access";
import { GpsReportBoard } from "@/components/GpsReportBoard";
import { todayKey } from "@/lib/dates";
import {
  loadGpsArrivalDays,
  loadGpsTripReport,
  recordLiveGpsBuses,
} from "@/lib/gps-log";
import { fetchOneStepLiveBuses } from "@/lib/onestep-gps";

export default async function CompanyGpsReportPage({
  searchParams,
}: {
  searchParams: Promise<{ school?: string }>;
}) {
  const session = await getSession();
  if (!session) return null;
  if (session.role !== "BUS_COMPANY") redirect("/gps-report");

  const { school: wanted } = await searchParams;
  let schools: Awaited<ReturnType<typeof loadCompanySchools>> = [];
  try {
    schools = await loadCompanySchools(session);
  } catch (error) {
    if (isNextNavigation(error)) throw error;
    return <PageBusy title="GPS Report is busy" href="/company/gps-report" />;
  }
  const selected =
    schools.find((school) => school.id === wanted || school.slug === wanted) ||
    schools[0];

  if (!selected) {
    return (
      <div>
        <h1 className="font-serif text-4xl text-navy">GPS Report</h1>
        <p className="mt-2 text-muted">
          No school is assigned to this login yet.
        </p>
      </div>
    );
  }

  const day = todayKey();
  const aimSchool = /aim/i.test(selected.name);

  // Report table first — never block the page on OneStep.
  let rows: Awaited<ReturnType<typeof loadGpsTripReport>> = [];
  let days: Awaited<ReturnType<typeof loadGpsArrivalDays>> = [];
  try {
    [rows, days] = await Promise.all([
      loadGpsTripReport({ schoolId: selected.id, dayKey: day }),
      loadGpsArrivalDays(selected.id),
    ]);
  } catch (error) {
    if (isNextNavigation(error)) throw error;
    return <PageBusy title="GPS Report is busy" href="/company/gps-report" />;
  }

  if (aimSchool) {
    after(() =>
      fetchOneStepLiveBuses(selected.name)
        .then((feed) => {
          if (!feed.live) return;
          return recordLiveGpsBuses({
            schoolId: selected.id,
            company: "Minnehaha",
            buses: feed.buses,
          });
        })
        .catch(() => undefined),
    );
  }

  return (
    <GpsReportBoard
      schoolName={selected.name}
      schoolId={selected.id}
      initialDayKey={day}
      initialDays={days}
      initialRows={rows.map((row) => ({
        ...row,
        firstPickupAt: row.firstPickupAt?.toISOString() || null,
        arrivedSchoolAt: row.arrivedSchoolAt?.toISOString() || null,
        leftSchoolAt: row.leftSchoolAt?.toISOString() || null,
        lastStopAt: row.lastStopAt?.toISOString() || null,
      }))}
    />
  );
}
