import { after } from "next/server";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { isNextNavigation } from "@/components/PageBusy";
import { loadCompanySchools } from "@/lib/company-access";
import { LiveGpsBoard } from "@/components/LiveGpsBoard";
import { todayKey } from "@/lib/dates";
import {
  formatGpsStamp,
  loadGpsArrivalDays,
  loadGpsArrivals,
  recordLiveGpsBuses,
} from "@/lib/gps-log";
import { fetchOneStepLiveBuses } from "@/lib/onestep-gps";
import { companyFleetForSchool } from "@/lib/school-fleet";

export default async function CompanyLiveGpsPage({
  searchParams,
}: {
  searchParams: Promise<{ school?: string }>;
}) {
  const session = await getSession();
  if (!session) return null;
  if (session.role !== "BUS_COMPANY") redirect("/gps");

  const { school: wanted } = await searchParams;
  let schools: Awaited<ReturnType<typeof loadCompanySchools>> = [];
  try {
    schools = await loadCompanySchools(session);
  } catch (error) {
    if (isNextNavigation(error)) throw error;
    console.error("Company schools failed", error);
    schools = [];
  }
  const selected =
    schools.find((school) => school.id === wanted || school.slug === wanted) ||
    schools[0];

  if (!selected) {
    return (
      <div>
        <h1 className="font-serif text-4xl text-navy">Live GPS</h1>
        <p className="mt-2 text-muted">
          No school is assigned to this login yet.
        </p>
      </div>
    );
  }

  const day = todayKey();
  const fleet = companyFleetForSchool(selected.name);
  let routes: Array<{ number: string }> = [];
  let feed: Awaited<ReturnType<typeof fetchOneStepLiveBuses>>;
  let arrivals: Awaited<ReturnType<typeof loadGpsArrivals>> = [];
  let arrivalDays: Awaited<ReturnType<typeof loadGpsArrivalDays>> = [];
  try {
    [routes, feed, arrivals, arrivalDays] = await Promise.all([
    fleet?.locked
      ? Promise.resolve(fleet.buses.map((number) => ({ number })))
      : Promise.resolve([] as Array<{ number: string }>),
    /nia|nur/i.test(selected.name)
      ? Promise.resolve({
          configured: false,
          live: false,
          school: null,
          buses: [] as Awaited<ReturnType<typeof fetchOneStepLiveBuses>>["buses"],
          fetchedAt: new Date().toISOString(),
        })
      : fetchOneStepLiveBuses(selected.name).catch(() => ({
      configured: false,
      live: false,
      school: null,
      buses: [] as Awaited<ReturnType<typeof fetchOneStepLiveBuses>>["buses"],
      fetchedAt: new Date().toISOString(),
      error: "Live GPS unavailable right now.",
    })),
    loadGpsArrivals({ schoolId: selected.id, dayKey: day }),
    loadGpsArrivalDays(selected.id),
    ]);
  } catch (error) {
    if (isNextNavigation(error)) throw error;
    console.error("Company live GPS failed", error);
    routes = fleet?.buses.map((number) => ({ number })) ?? [];
    feed = {
      configured: false,
      live: false,
      school: null,
      buses: [],
      fetchedAt: new Date().toISOString(),
      error: "Live GPS unavailable right now.",
    };
    arrivals = [];
    arrivalDays = [];
  }

  const aimSchool = /aim/i.test(selected.name);
  if (feed.live && aimSchool) {
    after(() =>
      recordLiveGpsBuses({
        schoolId: selected.id,
        company: "Minnehaha",
        buses: feed.buses,
      }).catch(() => undefined),
    );
  }

  return (
    <LiveGpsBoard
      schoolName={selected.name}
      schoolId={selected.id}
      busLabels={routes.map((route) => route.number)}
      audience="company"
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
