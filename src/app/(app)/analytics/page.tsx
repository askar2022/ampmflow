import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import {
  loadAnalyticsHttp,
  loadSchoolNameHttp,
} from "@/lib/desk-http";
import { AnalyticsBoard } from "./AnalyticsBoard";
import { todayKey } from "@/lib/dates";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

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

  const school = await loadSchoolNameHttp(session.schoolId).catch(() => null);
  const data = (await loadAnalyticsHttp(session.schoolId, school?.name).catch(
    () => null,
  )) || {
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
    aimSchool: false,
  };

  return (
    <AnalyticsBoard
      data={data}
      schoolName={school?.name || "School"}
      schoolId={session.schoolId}
      gpsDayKey={todayKey()}
      gpsDays={[]}
      gpsRows={[]}
    />
  );
}
