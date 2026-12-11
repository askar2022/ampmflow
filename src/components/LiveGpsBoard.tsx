"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import {
  loadGpsArrivalHistory,
  loadLiveGpsFeed,
} from "@/app/actions/gps";
import type { LiveBusPoint, LiveGpsFeed } from "@/lib/onestep-gps";
import { LiveGpsMap, type MapMarker } from "@/components/LiveGpsMap";

type BoardBus = {
  id: string;
  label: string;
  etaMinutes: number | null;
  miles: number | null;
  status: string;
  pending?: boolean;
  lat?: number | null;
  lng?: number | null;
  updatedAt?: string | null;
  map: { left: string; top: string };
};

type ArrivalRow = {
  id: string;
  company: string;
  busLabel: string;
  trip: string;
  dayKey: string;
  stamp: string;
  recordedAt: string;
};

const AIM_PIN = { lat: 44.950661, lng: -93.257431 };
/** Nia-Nur area pin for demo map (Bloomington / south metro). */
const NIA_PIN = { lat: 44.8408, lng: -93.2983 };
/** Sankofa Prep area pin for demo map (north Minneapolis / metro). */
const SANKOFA_PIN = { lat: 45.0125, lng: -93.2915 };

/** Minnehaha: 3 Aim buses. GPS for Bus 4 + Bus 5 now; 3rd unit # later. */
const AIM_SAMPLE: BoardBus[] = [
  {
    id: "4",
    label: "Bus 4",
    etaMinutes: 7,
    miles: 1.3,
    status: "On route",
    lat: AIM_PIN.lat - 0.018,
    lng: AIM_PIN.lng + 0.028,
    map: { left: "34%", top: "58%" },
  },
  {
    id: "5",
    label: "Bus 5",
    etaMinutes: 4,
    miles: 0.8,
    status: "Arriving",
    lat: AIM_PIN.lat + 0.012,
    lng: AIM_PIN.lng - 0.022,
    map: { left: "48%", top: "42%" },
  },
  {
    id: "pending-third",
    label: "3rd bus",
    etaMinutes: null,
    miles: null,
    status: "GPS soon",
    pending: true,
    map: { left: "62%", top: "48%" },
  },
];

/** NIA demo: Bus 1 and Bus 2 only (no Aim fleet). */
const NIA_SAMPLE: BoardBus[] = [
  {
    id: "nia-1",
    label: "Bus 1",
    etaMinutes: 9,
    miles: 1.8,
    status: "On route",
    lat: NIA_PIN.lat - 0.016,
    lng: NIA_PIN.lng + 0.022,
    map: { left: "36%", top: "56%" },
  },
  {
    id: "nia-2",
    label: "Bus 2",
    etaMinutes: 5,
    miles: 0.9,
    status: "Arriving",
    lat: NIA_PIN.lat + 0.01,
    lng: NIA_PIN.lng - 0.018,
    map: { left: "52%", top: "44%" },
  },
];

/** Sankofa Prep demo: three buses. */
const SANKOFA_SAMPLE: BoardBus[] = [
  {
    id: "sankofa-1",
    label: "Bus 1",
    etaMinutes: 8,
    miles: 1.6,
    status: "On route",
    lat: SANKOFA_PIN.lat - 0.015,
    lng: SANKOFA_PIN.lng + 0.02,
    map: { left: "34%", top: "58%" },
  },
  {
    id: "sankofa-2",
    label: "Bus 2",
    etaMinutes: 5,
    miles: 1.0,
    status: "Arriving",
    lat: SANKOFA_PIN.lat + 0.011,
    lng: SANKOFA_PIN.lng - 0.016,
    map: { left: "48%", top: "42%" },
  },
  {
    id: "sankofa-3",
    label: "Bus 3",
    etaMinutes: 12,
    miles: 2.4,
    status: "On route",
    lat: SANKOFA_PIN.lat - 0.008,
    lng: SANKOFA_PIN.lng - 0.024,
    map: { left: "62%", top: "50%" },
  },
];

function isNiaSchool(name: string) {
  return /nia|nur/i.test(name);
}

function isSankofaSchool(name: string) {
  return /sankofa/i.test(name);
}

function demoSchoolPin(name: string) {
  if (/aim/i.test(name)) return AIM_PIN;
  if (isNiaSchool(name)) return NIA_PIN;
  if (isSankofaSchool(name)) return SANKOFA_PIN;
  return null;
}

function demoBusesForSchool(name: string): BoardBus[] {
  if (/aim/i.test(name)) return AIM_SAMPLE;
  if (isNiaSchool(name)) return NIA_SAMPLE;
  if (isSankofaSchool(name)) return SANKOFA_SAMPLE;
  return [];
}

function formatBusClock(iso?: string | null) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago",
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(d);
}

export function LiveGpsBoard({
  schoolName,
  schoolId,
  audience = "school",
  initialFeed = null,
  initialStamp = "",
  initialDayKey = "",
  initialArrivals = [],
  initialArrivalDays = [],
}: {
  schoolName: string;
  schoolId?: string;
  busLabels?: string[];
  audience?: "school" | "company";
  initialFeed?: LiveGpsFeed | null;
  initialStamp?: string;
  initialDayKey?: string;
  initialArrivals?: ArrivalRow[];
  initialArrivalDays?: Array<{ dayKey: string; count: number }>;
}) {
  const [feed, setFeed] = useState<LiveGpsFeed | null>(initialFeed);
  const [stamp, setStamp] = useState(initialStamp);
  const [arrivals, setArrivals] = useState<ArrivalRow[]>(initialArrivals);
  const [arrivalDays, setArrivalDays] = useState(initialArrivalDays);
  const [historyDay, setHistoryDay] = useState(
    initialDayKey || initialArrivalDays[0]?.dayKey || "",
  );
  const aimSchool = /aim/i.test(schoolName);
  const niaSchool = isNiaSchool(schoolName);
  const sankofaSchool = isSankofaSchool(schoolName);
  const hasDemoLayout = aimSchool || niaSchool || sankofaSchool;
  const [error, setError] = useState(
    // Demo schools hide the “not connected” feed error on first paint.
    hasDemoLayout && !initialFeed?.live ? "" : initialFeed?.error || "",
  );
  const [pending, start] = useTransition();
  const liveBuses =
    feed?.buses.filter((bus) => !bus.pending && bus.lat != null) || [];
  const live = Boolean(aimSchool && feed?.live && liveBuses.length);
  const demoBuses = demoBusesForSchool(schoolName);
  // Nia GPS is demo only. Aim can use the live OneStep feed.
  const buses: Array<BoardBus | LiveBusPoint> =
    live && feed?.buses?.length ? feed.buses : demoBuses;

  const arrivalByBus = useMemo(() => {
    const map = new Map<string, ArrivalRow>();
    for (const row of arrivals) {
      if (!map.has(row.busLabel)) map.set(row.busLabel, row);
    }
    return map;
  }, [arrivals]);

  const mapMarkers = useMemo(() => {
    const markers: MapMarker[] = [];
    const school = feed?.school || demoSchoolPin(schoolName);
    if (school) {
      markers.push({
        id: "school",
        label: "School",
        lat: school.lat,
        lng: school.lng,
        kind: "school",
      });
    }
    for (const bus of buses) {
      if (bus.pending) continue;
      if (bus.lat == null || bus.lng == null) continue;
      markers.push({
        id: bus.id,
        label: bus.label,
        lat: bus.lat,
        lng: bus.lng,
        kind: "bus",
      });
    }
    return markers;
  }, [buses, feed?.school, schoolName]);

  function refresh() {
    start(async () => {
      const result = await loadLiveGpsFeed(schoolId);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setFeed(result.feed);
      setStamp(result.stamp);
      setArrivals(result.arrivals);
      setArrivalDays(result.arrivalDays);
      if (!historyDay) setHistoryDay(result.dayKey);
      setError(
        hasDemoLayout && !result.feed.live ? "" : result.feed.error || "",
      );
    });
  }

  function loadHistory(dayKey: string) {
    setHistoryDay(dayKey);
    start(async () => {
      const result = await loadGpsArrivalHistory({ schoolId, dayKey });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setArrivals(result.arrivals);
    });
  }

  useEffect(() => {
    // Demo layouts do not need constant OneStep polling.
    if (!aimSchool) return;
    // Server already painted initialFeed — refresh in background, then every minute.
    const first = window.setTimeout(refresh, 2500);
    const timer = window.setInterval(refresh, 60000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [schoolId, aimSchool]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-serif text-4xl text-navy">Live GPS</h1>
          <p className="mt-1 text-muted">
            {aimSchool
              ? `${schoolName} · Minnehaha’s 3 Aim buses`
              : niaSchool
                ? `${schoolName} · Demo only · Bus 1 and Bus 2 · not live`
                : sankofaSchool
                  ? `${schoolName} · Bus 1, Bus 2, and Bus 3`
                  : `${schoolName} · this school’s routes only`}
          </p>
          {stamp ? (
            <p className="mt-1 text-sm font-medium text-navy">{stamp}</p>
          ) : null}
        </div>
        {live ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-900">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden />
            Live · OneStep GPS
          </span>
        ) : (
          <span className="rounded-full bg-amber-100 px-3 py-1.5 text-xs font-semibold text-amber-950">
            {aimSchool
              ? feed?.configured
                ? "Connected · waiting for bus positions"
                : "Preview · waiting for bus company API"
              : niaSchool
                ? "DEMO ONLY · not live"
                : sankofaSchool
                  ? "Demo · Bus 1, 2 & 3"
                  : "Not connected for this school yet"}
          </span>
        )}
      </div>

      <p className="rounded-2xl border border-line bg-paper px-4 py-3 text-sm text-muted">
        {aimSchool
          ? "Minnehaha operates three Aim buses. Bus 4 and Bus 5 have GPS units now. The 3rd bus slot stays until they send that unit number. Arrival times are saved automatically when a bus reaches school so you can look them up later."
          : niaSchool
            ? "Demo only — GPS is not live for Nia-Nur. Bus 1 and Bus 2 on this map are sample positions. Vans stay on Front Desk. Live tracking will start only after this school’s bus company connects GPS units."
            : sankofaSchool
              ? "Demo map for Sankofa Prep: Bus 1, Bus 2, and Bus 3. When the bus company connects real GPS units, this page will show live positions for Sankofa only."
              : "Live GPS is separate for each school. When this school’s bus company shares GPS units, arrivals will save on this page only."}
        {pending ? " Updating…" : ""}
      </p>

      {error ? (
        <p className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
          {error}
        </p>
      ) : null}
      {feed?.debug && !live ? (
        <p className="break-all text-xs text-muted">{feed.debug}</p>
      ) : null}

      <section className="overflow-hidden rounded-2xl border border-line bg-card shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
          <h2 className="text-sm font-semibold text-navy">Live bus locations</h2>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden />
            {live ? "LIVE" : niaSchool ? "DEMO" : "LIVE layout"}
          </span>
        </div>

        <div className="grid lg:grid-cols-[1.4fr_0.9fr]">
          <div className="relative border-b border-line lg:border-b-0 lg:border-r">
            {mapMarkers.length ? (
              <LiveGpsMap markers={mapMarkers} />
            ) : (
              <div className="flex min-h-[320px] items-center justify-center bg-[#eef3f7] text-sm text-muted lg:min-h-[420px]">
                Waiting for map points…
              </div>
            )}
            <div className="pointer-events-none absolute bottom-3 left-3 z-[500] rounded-xl bg-white/95 px-3 py-2 text-[11px] text-muted shadow-sm">
              <p>
                <span className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-[#f5c518]" />{" "}
                Bus {live ? "(live)" : "(sample)"}
              </p>
              <p className="mt-1">
                <span className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-red-600" />{" "}
                School
              </p>
            </div>
          </div>

          <div className="flex max-h-[420px] flex-col overflow-auto p-3">
            <p className="px-1 pb-2 text-sm font-extrabold uppercase tracking-wide text-navy">
              Time to school
            </p>
            <ul className="space-y-2">
              {buses.map((bus) => {
                const isPending = Boolean(bus.pending);
                const clock =
                  formatBusClock(bus.updatedAt) ||
                  formatBusClock(feed?.fetchedAt) ||
                  stamp;
                const arrival = arrivalByBus.get(bus.label);
                return (
                  <li
                    key={bus.id}
                    className="rounded-xl border border-navy/15 bg-white px-3 py-3 shadow-[0_6px_18px_rgba(11,41,66,0.08)]"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold text-navy">{bus.label}</p>
                        <p className="mt-0.5 text-sm text-muted">
                          {isPending
                            ? "Waiting for Minnehaha unit number"
                            : bus.miles != null
                              ? `${bus.miles} mi from school`
                              : live
                                ? "Distance needs school GPS pin"
                                : "Sample distance"}
                        </p>
                      </div>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          isPending
                            ? "bg-amber-50 text-amber-900"
                            : live
                              ? "bg-emerald-50 text-emerald-800"
                              : "bg-amber-50 text-amber-900"
                        }`}
                      >
                        {isPending ? "GPS soon" : live ? "Live" : "Sample"}
                      </span>
                    </div>
                    <p className="mt-2 text-sm text-navy">
                      {isPending ? (
                        <>Unit # coming later · {bus.status}</>
                      ) : bus.etaMinutes != null ? (
                        <>
                          <span className="font-extrabold">
                            {bus.etaMinutes} min
                          </span>{" "}
                          to school · {bus.status}
                        </>
                      ) : live ? (
                        <>Waiting for school location · {bus.status}</>
                      ) : (
                        <>Sample ETA · {bus.status}</>
                      )}
                    </p>
                    {!isPending && clock ? (
                      <p className="mt-1.5 text-xs font-medium text-muted">
                        {bus.status === "At school" && arrival
                          ? `Arrived ${arrival.stamp}`
                          : `As of ${clock}`}
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
            <p className="mt-3 px-1 text-xs italic text-muted">
              {aimSchool
                ? "Three Aim buses only. Add the 3rd GPS unit when Minnehaha shares it."
                : niaSchool
                  ? "Demo shows Bus 1 and Bus 2 only. Real GPS will replace this when connected."
                  : sankofaSchool
                    ? "Demo shows Bus 1, Bus 2, and Bus 3. Real GPS will replace this when connected."
                    : "No live buses for this school yet. Roster Bus / Van lists stay on Front Desk."}
            </p>
          </div>
        </div>
      </section>

      <section className="rounded-2xl border border-line bg-card p-4 shadow-sm">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-sm font-extrabold uppercase tracking-wide text-navy">
              Arrival log
            </h2>
            <p className="mt-1 text-sm text-muted">
              Saved when a bus reaches school (AM and PM). Use the day dropdown
              to go back. Full pickup / drop-off history is on GPS Report.
            </p>
          </div>
          <label className="text-sm font-semibold text-navy">
            History day
            <select
              className="ml-2 min-h-[40px] rounded-lg border border-line bg-white px-3 py-2 font-medium"
              value={historyDay || arrivalDays[0]?.dayKey || ""}
              onChange={(e) => loadHistory(e.target.value)}
            >
              {[
                ...new Map(
                  [
                    ...(historyDay ? [{ dayKey: historyDay, count: 0 }] : []),
                    ...arrivalDays,
                  ].map((d) => [d.dayKey, d]),
                ).values(),
              ]
                .sort((a, b) => b.dayKey.localeCompare(a.dayKey))
                .map((day) => (
                  <option key={day.dayKey} value={day.dayKey}>
                    {day.dayKey}
                    {day.count ? ` · ${day.count}` : ""}
                  </option>
                ))}
            </select>
          </label>
        </div>

        {arrivals.length ? (
          <ul className="mt-3 divide-y divide-line rounded-xl border border-line bg-white">
            {arrivals.map((row) => (
              <li
                key={row.id}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-sm"
              >
                <span className="font-semibold text-navy">
                  {row.company} · {row.busLabel} · {row.trip}
                </span>
                <span className="text-muted">{row.stamp}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 rounded-xl border border-dashed border-line bg-paper px-3 py-4 text-sm text-muted">
            No arrivals saved for this day yet. When a live bus reaches school,
            the time is stored here automatically.
          </p>
        )}
        <p className="mt-2 text-xs text-muted">
          {audience === "company"
            ? "Use this log when the school asks what time each bus arrived."
            : "Use this log when you need to show the bus company arrival times."}
        </p>
      </section>
    </div>
  );
}
