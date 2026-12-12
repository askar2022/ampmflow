import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { EMPTY_ANALYTICS, type AnalyticsRange } from "@/lib/analytics";
import { todayKey } from "@/lib/dates";
import { loadAnalyticsHttp, loadSchoolNameHttp } from "@/lib/desk-http";
import { AnalyticsBoard } from "./AnalyticsBoard";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

function asRange(value?: string): AnalyticsRange {
  if (value === "week" || value === "month" || value === "30d" || value === "custom") {
    return value;
  }
  return "month";
}

export default async function AnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string; from?: string; to?: string }>;
}) {
  const session = await getSession();
  if (!session) return null;
  if (
    session.role !== "ADMINISTRATOR" &&
    session.role !== "COORDINATOR" &&
    session.role !== "FRONT_DESK"
  ) {
    redirect("/dashboard");
  }

  const { range: rangeRaw, from, to } = await searchParams;
  const range = asRange(rangeRaw);
  const school = await loadSchoolNameHttp(session.schoolId).catch(() => null);
  const loaded = await loadAnalyticsHttp(session.schoolId, school?.name, {
    range,
    from,
    to,
  }).catch((error) => {
    console.error("Analytics load failed", error);
    return null;
  });
  const loadFailed = !loaded;
  const data = loaded || EMPTY_ANALYTICS;

  return (
    <AnalyticsBoard
      data={data}
      schoolName={school?.name || "School"}
      schoolId={session.schoolId}
      gpsDayKey={todayKey()}
      range={range}
      from={from || ""}
      to={to || ""}
      loadFailed={loadFailed}
    />
  );
}
