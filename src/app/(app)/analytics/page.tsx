import { after } from "next/server";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { loadCoordinatorAnalytics } from "@/lib/analytics";
import { todayKey } from "@/lib/dates";
import { loadSchoolNameHttp } from "@/lib/desk-http";
import {
  loadGpsArrivalDays,
  loadGpsTripReport,
  recordLiveGpsBuses,
} from "@/lib/gps-log";
import { fetchOneStepLiveBuses } from "@/lib/onestep-gps";
import { isDatabaseConfigured, prisma } from "@/lib/prisma";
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
  school = await loadSchoolNameHttp(session.schoolId).catch(() => null);
  if (!school && isDatabaseConfigured()) {
    school = await prisma.school
      .findUnique({
        where: { id: session.schoolId },
        select: { name: true },
      })
      .catch(() => null);
  }
  data = await loadCoordinatorAnalytics(session.schoolId).catch((error) => {
    console.error("Analytics load failed", error);
    return {
      students: 0,
      buses: 0,
      vans: 0,
      busRiders: 0,
      vanRiders: 0,
      busCounts: [],
      vanCounts: [],
      waiting: 0,
      changesWeek: 0,
      changesMonth: 0,
      requestsWeek: 0,
      requestsMonth: 0,
      pendingRequests: 0,
      weekLabel: "",
      monthLabel: "",
      weeks: [],
      aimSchool: Boolean(school?.name && /aim/i.test(school.name)),
    };
  });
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
