import { after } from "next/server";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { PageBusy, isNextNavigation } from "@/components/PageBusy";
import { loadCoordinatorAnalytics } from "@/lib/analytics";
import { todayKey } from "@/lib/dates";
import {
  loadGpsArrivalDays,
  loadGpsTripReport,
  recordLiveGpsBuses,
} from "@/lib/gps-log";
import { fetchOneStepLiveBuses } from "@/lib/onestep-gps";
import { prisma } from "@/lib/prisma";
import { withRetry } from "@/lib/retry";
import { AnalyticsBoard } from "./AnalyticsBoard";

export default async function AnalyticsPage() {
  const session = await getSession();
  if (!session) return null;
  if (
    session.role !== "ADMINISTRATOR" &&
    session.role !== "COORDINATOR" &&
    session.role !== "FRONT_DESK"
  ) {
    redirect("/dashboard");
  }

  const day = todayKey();
  let school: { name: string } | null = null;
  let data: Awaited<ReturnType<typeof loadCoordinatorAnalytics>>;
  let gpsRows: Awaited<ReturnType<typeof loadGpsTripReport>> = [];
  let gpsDays: Awaited<ReturnType<typeof loadGpsArrivalDays>> = [];
  try {
    school = await withRetry(() =>
      prisma.school.findUnique({
        where: { id: session.schoolId },
        select: { name: true },
      }),
    );
    data = await withRetry(() => loadCoordinatorAnalytics(session.schoolId));
  } catch (error) {
    if (isNextNavigation(error)) throw error;
    return <PageBusy title="Analytics is busy" href="/analytics" />;
  }
  gpsRows = await loadGpsTripReport({
    schoolId: session.schoolId,
    dayKey: day,
  }).catch(() => []);
  gpsDays = await loadGpsArrivalDays(session.schoolId).catch(() => []);

  const aimSchool = Boolean(school?.name && /aim/i.test(school.name));
  // GPS snapshot is optional for Analytics — never block the page on OneStep.
  if (aimSchool) {
    after(() =>
      fetchOneStepLiveBuses(school?.name)
        .then((feed) => {
          if (!feed.live) return;
          return recordLiveGpsBuses({
            schoolId: session.schoolId,
            company: "Minnehaha",
            buses: feed.buses,
          });
        })
        .catch(() => undefined),
    );
  }

  return (
    <AnalyticsBoard
      data={data}
      schoolName={school?.name || "School"}
      schoolId={session.schoolId}
      gpsDayKey={day}
      gpsDays={gpsDays}
      gpsRows={gpsRows.map((row) => ({
        ...row,
        firstPickupAt: row.firstPickupAt?.toISOString() || null,
        arrivedSchoolAt: row.arrivedSchoolAt?.toISOString() || null,
        leftSchoolAt: row.leftSchoolAt?.toISOString() || null,
        lastStopAt: row.lastStopAt?.toISOString() || null,
      }))}
    />
  );
}
