import { after } from "next/server";
import { getSession } from "@/lib/auth";
import { LiveGpsBoard } from "@/components/LiveGpsBoard";
import { todayKey } from "@/lib/dates";
import { loadSchoolNameHttp } from "@/lib/desk-http";
import {
  formatGpsStamp,
  loadGpsArrivalDays,
  loadGpsArrivals,
  recordLiveGpsBuses,
} from "@/lib/gps-log";
import { fetchOneStepLiveBuses } from "@/lib/onestep-gps";
import { isDatabaseConfigured, prisma } from "@/lib/prisma";
import { companyFleetForSchool } from "@/lib/school-fleet";

export default async function LiveGpsPage() {
  const session = await getSession();
  if (!session) return null;

  const day = todayKey();
  let school: { name: string } | null = null;
  let routes: Array<{ number: string }> = [];
  let arrivals: Awaited<ReturnType<typeof loadGpsArrivals>> = [];
  let arrivalDays: Awaited<ReturnType<typeof loadGpsArrivalDays>> = [];
  school = await loadSchoolNameHttp(session.schoolId).catch(() => null);
  if (!school && isDatabaseConfigured()) {
    school = await prisma.school
      .findUnique({
        where: { id: session.schoolId },
        select: { name: true },
      })
      .catch(() => null);
  }
  const fleet = companyFleetForSchool(school?.name);
  routes = fleet?.buses.map((number) => ({ number })) || [];
  if (!routes.length && isDatabaseConfigured()) {
    routes = await prisma.busRoute
      .findMany({
        where: { schoolId: session.schoolId },
        select: { number: true },
        orderBy: { number: "asc" },
      })
      .catch(() => []);
  }
  arrivals = await loadGpsArrivals({
    schoolId: session.schoolId,
    dayKey: day,
  }).catch(() => []);
  arrivalDays = await loadGpsArrivalDays(session.schoolId).catch(() => []);

  const feed = /nia|nur/i.test(school?.name || "")
    ? {
        configured: false,
        live: false,
        school: null,
        buses: [] as Awaited<ReturnType<typeof fetchOneStepLiveBuses>>["buses"],
        fetchedAt: new Date().toISOString(),
      }
    : await fetchOneStepLiveBuses(school?.name).catch(() => ({
        configured: false,
        live: false,
        school: null,
        buses: [] as Awaited<ReturnType<typeof fetchOneStepLiveBuses>>["buses"],
        fetchedAt: new Date().toISOString(),
        error: "Live GPS unavailable right now.",
      }));

  const aimSchool = Boolean(school?.name && /aim/i.test(school.name));
  if (feed.live && aimSchool) {
    after(() =>
      recordLiveGpsBuses({
        schoolId: session.schoolId,
        company: "Minnehaha",
        buses: feed.buses,
      }).catch(() => undefined),
    );
  }

  return (
    <LiveGpsBoard
      schoolName={school?.name || "School"}
      schoolId={session.schoolId}
      busLabels={routes.map((route) => route.number)}
      audience="school"
      initialFeed={feed}
      initialStamp={formatGpsStamp()}
      initialDayKey={day}
      initialArrivals={arrivals.map((row) => ({
        ...row,
        recordedAt: row.recordedAt.toISOString(),
        stamp: formatGpsStamp(row.recordedAt),
      }))}
      initialArrivalDays={arrivalDays}
    />
  );
}
