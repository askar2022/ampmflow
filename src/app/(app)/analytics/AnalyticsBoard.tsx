"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Bus,
  Clock,
  Download,
  Home,
  MapPin,
  UserMinus,
  Users,
} from "lucide-react";
import type {
  AnalyticsRange,
  CoordinatorAnalytics,
  VehicleRiderCount,
} from "@/lib/analytics";
import { GpsReportBoard } from "@/components/GpsReportBoard";

type TripFilter = "all" | "AM" | "PM";

function VanIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M3 16V8a2 2 0 0 1 2-2h7l6 6v4H3z" />
      <circle cx="7.5" cy="17.5" r="1.5" />
      <circle cx="16.5" cy="17.5" r="1.5" />
    </svg>
  );
}

function vehicleLabel(kind: "bus" | "van", name: string, aimSchool: boolean) {
  if (kind === "bus") {
    if (aimSchool) return name;
    return /^bus\b/i.test(name) ? name : `Bus ${name}`;
  }
  return /van/i.test(name) ? name : `Van ${name}`;
}

function formatMinutes(minutes: number | null) {
  if (minutes == null) return "—";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} hr ${rest} min` : `${hours} hr`;
}

function formatHours(hours: number | null) {
  if (hours == null) return "—";
  if (hours < 24) return `${hours} hr`;
  const days = Math.floor(hours / 24);
  const rest = hours % 24;
  const dayLabel = `${days} day${days === 1 ? "" : "s"}`;
  return rest ? `${dayLabel} ${rest} hr` : dayLabel;
}

function csvCell(value: string | number) {
  const text = String(value);
  if (/[",\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function AnalyticsBoard({
  data,
  schoolName,
  schoolId,
  gpsDayKey,
  range,
  from,
  to,
  loadFailed,
}: {
  data: CoordinatorAnalytics;
  schoolName: string;
  schoolId: string;
  gpsDayKey: string;
  range: AnalyticsRange;
  from: string;
  to: string;
  loadFailed: boolean;
}) {
  const router = useRouter();
  const [trip, setTrip] = useState<TripFilter>("all");
  const [customFrom, setCustomFrom] = useState(from);
  const [customTo, setCustomTo] = useState(to);
  const [section, setSection] = useState<"operations" | "gps">("operations");

  function go(next: { range: AnalyticsRange; from?: string; to?: string }) {
    const params = new URLSearchParams();
    params.set("range", next.range);
    if (next.range === "custom") {
      if (next.from) params.set("from", next.from);
      if (next.to) params.set("to", next.to);
    }
    router.push(`/analytics?${params.toString()}`);
  }

  const busRows =
    trip === "AM" ? data.busCountsAm : trip === "PM" ? data.busCountsPm : data.busCounts;
  const vanRows =
    trip === "AM" ? data.vanCountsAm : trip === "PM" ? data.vanCountsPm : data.vanCounts;

  const classified =
    data.busOnly +
    data.vanOnly +
    data.bothRides +
    data.otherRides +
    data.waiting;
  const unclassified = Math.max(0, data.students - classified);
  const slices = [
    { label: "Bus riders", value: data.busOnly, color: "#2b6aa3" },
    ...(data.aimSchool
      ? []
      : [{ label: "Van riders", value: data.vanOnly, color: "#087f6b" }]),
    ...(data.aimSchool || !data.bothRides
      ? []
      : [{ label: "Bus and van", value: data.bothRides, color: "#075e54" }]),
    ...(data.otherRides
      ? [{ label: "Other arrangements", value: data.otherRides, color: "#52606d" }]
      : []),
    { label: "Awaiting assignment", value: data.waiting, color: "#c47b14" },
    ...(unclassified
      ? [{ label: "Needs review", value: unclassified, color: "#b43b32" }]
      : []),
  ].filter((slice) => slice.value > 0 || data.students === 0);

  const sliceTotal = slices.reduce((sum, slice) => sum + slice.value, 0);
  const donutBackground = useMemo(() => {
    if (!sliceTotal) return "#d7e0e7";
    let start = 0;
    const stops: string[] = [];
    for (const slice of slices) {
      const end = start + (slice.value / sliceTotal) * 360;
      stops.push(`${slice.color} ${start}deg ${end}deg`);
      start = end;
    }
    return `conic-gradient(${stops.join(", ")})`;
  }, [slices, sliceTotal]);

  const cards = [
    {
      label: "Total Students",
      value: data.students,
      icon: Users,
      wrap: "border-blue/20 bg-[#eef6ff]",
      iconWrap: "bg-blue text-white",
      number: "text-blue",
    },
    {
      label: "Bus Riders",
      value: data.busRiders,
      icon: Bus,
      wrap: "border-blue/20 bg-[#eef6ff]",
      iconWrap: "bg-blue text-white",
      number: "text-blue",
    },
    ...(!data.aimSchool
      ? [
          {
            label: "Van Riders",
            value: data.vanRiders,
            icon: VanIcon,
            wrap: "border-teal/20 bg-teal/10",
            iconWrap: "bg-teal text-white",
            number: "text-teal",
          },
        ]
      : []),
    {
      label: "Active Buses",
      value: data.buses,
      icon: Bus,
      wrap: "border-blue/20 bg-[#eef6ff]",
      iconWrap: "bg-blue text-white",
      number: "text-blue",
    },
    ...(!data.aimSchool
      ? [
          {
            label: "Active Vans",
            value: data.vans,
            icon: VanIcon,
            wrap: "border-teal/20 bg-teal/10",
            iconWrap: "bg-teal text-white",
            number: "text-teal",
          },
        ]
      : []),
    {
      label: "Awaiting Assignment",
      value: data.waiting,
      icon: Clock,
      wrap: "border-amber-200 bg-amber-50",
      iconWrap: "bg-amber-500 text-white",
      number: "text-amber-700",
    },
  ];

  const requestCards = [
    {
      label: "New Routes",
      value: data.requestKindsRange.route,
      icon: Bus,
      wrap: "border-blue/20 bg-[#eef6ff]",
      number: "text-blue",
    },
    {
      label: "Daycare Changes",
      value: data.requestKindsRange.daycare,
      icon: Home,
      wrap: "border-emerald-200 bg-emerald-50",
      number: "text-green",
    },
    {
      label: "Address Changes",
      value: data.requestKindsRange.address,
      icon: MapPin,
      wrap: "border-violet-200 bg-violet-50",
      number: "text-violet-700",
    },
    {
      label: "Discontinued",
      value: data.requestKindsRange.discontinue,
      icon: UserMinus,
      wrap: "border-amber-200 bg-amber-50",
      number: "text-amber-700",
    },
  ];

  const trendMax = Math.max(
    1,
    ...data.weeks.flatMap((week) => [
      week.route,
      week.daycare,
      week.address,
      week.discontinue,
      week.completed,
    ]),
  );

  function exportReport() {
    const lines = [
      ["Transportation Analytics", schoolName, data.rangeLabel],
      [],
      ["Summary"],
      ["Total students", data.students],
      ["Bus riders", data.busRiders],
      ["Van riders", data.aimSchool ? "n/a" : data.vanRiders],
      ["Active buses", data.buses],
      ["Active vans", data.aimSchool ? "n/a" : data.vans],
      ["Awaiting assignment", data.waiting],
      ["Other arrangements", data.otherRides],
      [],
      ["Riders by vehicle", trip === "all" ? "All trips" : trip],
      ["Vehicle", "Riders"],
      ...busRows.map((row) => [
        vehicleLabel("bus", row.name, data.aimSchool),
        row.riders,
      ]),
      ...(!data.aimSchool
        ? vanRows.map((row) => [
            vehicleLabel("van", row.name, false),
            row.riders,
          ])
        : []),
      [],
      ["Request activity", data.rangeLabel],
      ["New routes", data.requestKindsRange.route],
      ["Daycare changes", data.requestKindsRange.daycare],
      ["Address changes", data.requestKindsRange.address],
      ["Discontinued", data.requestKindsRange.discontinue],
      ["Other / bus changes", data.requestKindsRange.other],
      [],
      ["Bus company performance"],
      ["Total requests submitted", data.totalRequestsRange],
      ["Completed requests", data.completedRange],
      ["Waiting for company", data.pendingRequests],
      ["Completion rate", `${data.completionRate}%`],
      ["Average response time", formatMinutes(data.avgCompletionMinutes)],
      ["Oldest pending request", formatHours(data.oldestPendingHours)],
      [],
      ["Weekly activity"],
      [
        "Week",
        "New routes",
        "Daycare",
        "Address",
        "Discontinued",
        "Completed",
        "Pending",
        "Total",
      ],
      ...data.weeks.map((week) => [
        `${week.start} – ${week.end}`,
        week.route,
        week.daycare,
        week.address,
        week.discontinue,
        week.completed,
        week.pending,
        week.route + week.daycare + week.address + week.discontinue,
      ]),
    ];
    const csv = lines
      .map((row) => row.map((cell) => csvCell(cell)).join(","))
      .join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `transportation-analytics-${gpsDayKey}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-serif text-4xl text-navy">Transportation Analytics</h1>
          <p className="mt-2 max-w-2xl text-muted">
            Monitor student transportation, request activity, bus company
            performance, and GPS reports.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              ["week", "This Week"],
              ["month", "This Month"],
              ["30d", "Last 30 Days"],
              ["custom", "Custom Range"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() =>
                go({
                  range: value,
                  from: customFrom || from,
                  to: customTo || to,
                })
              }
              className={`rounded-full px-3 py-1.5 text-sm font-semibold ${
                range === value
                  ? "bg-navy text-white"
                  : "border border-line bg-white text-navy hover:bg-paper"
              }`}
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            onClick={exportReport}
            className="inline-flex items-center gap-2 rounded-full bg-teal px-3 py-1.5 text-sm font-semibold text-white"
          >
            <Download className="h-4 w-4" />
            Export Report
          </button>
        </div>
      </div>

      {range === "custom" ? (
        <form
          className="flex flex-wrap items-end gap-3 rounded-2xl border border-line bg-card px-4 py-3"
          onSubmit={(event) => {
            event.preventDefault();
            go({ range: "custom", from: customFrom, to: customTo });
          }}
        >
          <label className="text-sm font-semibold text-navy">
            From
            <input
              type="date"
              value={customFrom}
              onChange={(event) => setCustomFrom(event.target.value)}
              className="mt-1 block min-h-[40px] rounded-lg border border-line px-3 py-2 font-medium"
            />
          </label>
          <label className="text-sm font-semibold text-navy">
            To
            <input
              type="date"
              value={customTo}
              onChange={(event) => setCustomTo(event.target.value)}
              className="mt-1 block min-h-[40px] rounded-lg border border-line px-3 py-2 font-medium"
            />
          </label>
          <button
            type="submit"
            className="min-h-[40px] rounded-lg bg-navy px-4 py-2 text-sm font-semibold text-white"
          >
            Apply dates
          </button>
        </form>
      ) : null}

      <div className="inline-flex rounded-full bg-navy-deep p-1 text-white">
        <button
          type="button"
          onClick={() => setSection("operations")}
          className={`rounded-full px-4 py-1.5 text-sm font-medium ${
            section === "operations"
              ? "bg-nav-active text-teal-deep"
              : "hover:bg-white/10"
          }`}
        >
          Operations
        </button>
        <button
          type="button"
          onClick={() => setSection("gps")}
          className={`rounded-full px-4 py-1.5 text-sm font-medium ${
            section === "gps"
              ? "bg-nav-active text-teal-deep"
              : "hover:bg-white/10"
          }`}
        >
          GPS Report
        </button>
      </div>

      {loadFailed ? (
        <p className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
          Analytics could not load from the database. Counts below are not
          school records — refresh the page or try again in a moment.
        </p>
      ) : null}

      {section === "operations" ? (
        <>
          <div
            className={`grid gap-3 sm:grid-cols-2 ${
              data.aimSchool ? "lg:grid-cols-4" : "lg:grid-cols-3 xl:grid-cols-6"
            }`}
          >
            {cards.map((card) => {
              const Icon = card.icon;
              return (
                <div
                  key={card.label}
                  className={`flex items-center gap-3 rounded-2xl border px-4 py-3 ${card.wrap}`}
                >
                  <div
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${card.iconWrap}`}
                  >
                    <Icon className="h-5 w-5" />
                  </div>
                  <div>
                    <div className={`font-serif text-3xl leading-none ${card.number}`}>
                      {card.value}
                    </div>
                    <div className={`mt-1 text-sm font-semibold ${card.number}`}>
                      {card.label}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <section className="rounded-2xl border border-line bg-card p-5">
              <h2 className="font-serif text-2xl text-navy">
                Transportation distribution
              </h2>
              <p className="mt-1 text-sm text-muted">
                Each student is counted once. Bus and van cards above can overlap
                when a student rides both.
              </p>
              {data.students === 0 ? (
                <p className="mt-8 rounded-xl bg-paper px-4 py-6 text-center text-sm text-muted">
                  No active students are in this school roster yet.
                </p>
              ) : unclassified ? (
                <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
                  {unclassified} student
                  {unclassified === 1 ? "" : "s"} are on the roster but not in a
                  transportation category. Counts below use assignment records,
                  not an empty chart.
                </p>
              ) : null}
              {data.students === 0 ? null : (
                <div className="mt-6 flex flex-wrap items-center gap-6">
                  <div
                    className="relative mx-auto h-44 w-44 shrink-0 rounded-full"
                    style={{ background: donutBackground }}
                    aria-hidden
                  >
                    <div className="absolute inset-6 flex flex-col items-center justify-center rounded-full bg-card text-center">
                      <div className="font-serif text-3xl text-navy">
                        {data.students}
                      </div>
                      <div className="text-xs font-semibold uppercase tracking-wide text-muted">
                        Students
                      </div>
                    </div>
                  </div>
                  <ul className="min-w-[12rem] flex-1 space-y-2 text-sm">
                    {slices.map((slice) => (
                      <li
                        key={slice.label}
                        className="flex items-center justify-between gap-3"
                      >
                        <span className="inline-flex items-center gap-2">
                          <span
                            className="h-2.5 w-2.5 rounded-full"
                            style={{ background: slice.color }}
                          />
                          {slice.label}
                        </span>
                        <span className="font-semibold">{slice.value}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>

            <VehicleBars
              aimSchool={data.aimSchool}
              busRows={busRows}
              vanRows={vanRows}
              trip={trip}
              onTrip={setTrip}
            />
          </div>

          <section className="rounded-2xl border border-line bg-card p-5">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="font-serif text-2xl text-navy">Request activity</h2>
                <p className="mt-1 text-sm text-muted">{data.rangeLabel}</p>
              </div>
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {requestCards.map((card) => {
                const Icon = card.icon;
                return (
                  <div
                    key={card.label}
                    className={`rounded-2xl border px-4 py-4 ${card.wrap}`}
                  >
                    <Icon className={`h-5 w-5 ${card.number}`} />
                    <div className={`mt-2 font-serif text-3xl ${card.number}`}>
                      {card.value}
                    </div>
                    <div className={`text-sm font-semibold ${card.number}`}>
                      {card.label}
                    </div>
                  </div>
                );
              })}
            </div>
            {data.requestKindsRange.other ? (
              <p className="mt-3 text-sm text-muted">
                Bus changes and other requests in this range:{" "}
                <span className="font-semibold text-navy">
                  {data.requestKindsRange.other}
                </span>
              </p>
            ) : null}

            <h3 className="mt-6 text-sm font-semibold text-navy">
              Weekly request trends
            </h3>
            {data.weeks.every(
              (week) =>
                week.route + week.daycare + week.address + week.discontinue === 0,
            ) ? (
              <p className="mt-4 rounded-xl bg-paper px-4 py-6 text-center text-sm text-muted">
                No transportation requests in the last four weeks.
              </p>
            ) : (
              <div className="mt-4 flex items-end justify-around gap-2">
                {data.weeks.map((week) => (
                  <div
                    key={week.start}
                    className="flex flex-1 flex-col items-center gap-2"
                  >
                    <div className="flex h-32 items-end justify-center gap-0.5">
                      {(
                        [
                          ["route", week.route, "bg-blue"],
                          ["daycare", week.daycare, "bg-green"],
                          ["address", week.address, "bg-violet-500"],
                          ["discontinue", week.discontinue, "bg-amber-500"],
                          ["completed", week.completed, "bg-navy"],
                        ] as const
                      ).map(([key, value, color]) => (
                        <div
                          key={key}
                          title={`${value} ${key}`}
                          className={`w-2.5 rounded-t-md sm:w-3 ${color} ${
                            value ? "" : "opacity-20"
                          }`}
                          style={{
                            height: value
                              ? `${Math.max(8, (value / trendMax) * 100)}%`
                              : "4px",
                          }}
                        />
                      ))}
                    </div>
                    <div className="text-center text-[11px] text-muted">
                      {week.label}
                    </div>
                  </div>
                ))}
              </div>
            )}
            <div className="mt-4 flex flex-wrap gap-4 text-xs text-muted">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-blue" /> New routes
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-green" /> Daycare
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-violet-500" /> Address
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-amber-500" />{" "}
                Discontinued
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-navy" /> Completed
              </span>
            </div>
            <p className="mt-3 text-xs text-muted">
              This week: {data.requestsWeek} new routes, {data.changesWeek} other
              changes. This month: {data.requestsMonth} new routes,{" "}
              {data.changesMonth} other changes.
            </p>
          </section>

          <section className="rounded-2xl border border-line bg-card p-5">
            <h2 className="font-serif text-2xl text-navy">
              Bus company performance
            </h2>
            <p className="mt-1 text-sm text-muted">
              Completion time uses the request submitted time and the company
              completion timestamp.
            </p>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[28rem] text-left text-sm">
                <tbody>
                  {[
                    ["Total requests submitted", data.totalRequestsRange],
                    ["Completed requests", data.completedRange],
                    ["Waiting for company", data.pendingRequests],
                    ["Completion rate", `${data.completionRate}%`],
                    [
                      "Average response time",
                      formatMinutes(data.avgCompletionMinutes),
                    ],
                    [
                      "Oldest pending request",
                      formatHours(data.oldestPendingHours),
                    ],
                  ].map(([label, value]) => (
                    <tr key={String(label)} className="border-b border-line last:border-0">
                      <th className="py-2.5 pr-4 font-medium text-muted">{label}</th>
                      <td className="py-2.5 font-semibold text-navy">{value}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="rounded-2xl border border-line bg-card p-5">
            <h2 className="font-serif text-2xl text-navy">Weekly reports</h2>
            <p className="mt-1 text-sm text-muted">
              Last four weeks of transportation request activity.
            </p>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[40rem] text-left text-sm">
                <thead>
                  <tr className="border-b border-line text-navy">
                    <th className="py-2 pr-3 font-bold">Week</th>
                    <th className="py-2 pr-3 font-bold">Route</th>
                    <th className="py-2 pr-3 font-bold">Daycare</th>
                    <th className="py-2 pr-3 font-bold">Address</th>
                    <th className="py-2 pr-3 font-bold">Remove</th>
                    <th className="py-2 pr-3 font-bold">Completed</th>
                    <th className="py-2 pr-3 font-bold">Pending</th>
                    <th className="py-2 font-bold">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {data.weeks.map((week) => {
                    const total =
                      week.route +
                      week.daycare +
                      week.address +
                      week.discontinue;
                    return (
                      <tr key={week.start} className="border-b border-line last:border-0">
                        <td className="py-2 pr-3 font-medium">
                          {week.start.slice(5)} – {week.end.slice(5)}
                        </td>
                        <td className="py-2 pr-3">{week.route}</td>
                        <td className="py-2 pr-3">{week.daycare}</td>
                        <td className="py-2 pr-3">{week.address}</td>
                        <td className="py-2 pr-3">{week.discontinue}</td>
                        <td className="py-2 pr-3">{week.completed}</td>
                        <td className="py-2 pr-3">{week.pending}</td>
                        <td className="py-2 font-semibold">{total}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : data.gpsConnected ? (
        <GpsReportBoard
          schoolName={schoolName}
          schoolId={schoolId}
          initialDayKey={gpsDayKey}
          initialDays={[]}
          initialRows={[]}
          embedded
        />
      ) : (
        <section className="rounded-2xl border border-line bg-card px-6 py-12 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-50 text-amber-700">
            <MapPin className="h-6 w-6" />
          </div>
          <h2 className="mt-4 font-serif text-2xl text-navy">GPS Not Connected</h2>
          <p className="mx-auto mt-2 max-w-lg text-sm text-muted">
            Live arrival, departure, and on-time rates are unavailable until this
            school’s bus company connects GPS. Sample or demo times are not shown
            as school performance.
          </p>
        </section>
      )}
    </div>
  );
}

function VehicleBars({
  aimSchool,
  busRows,
  vanRows,
  trip,
  onTrip,
}: {
  aimSchool: boolean;
  busRows: VehicleRiderCount[];
  vanRows: VehicleRiderCount[];
  trip: TripFilter;
  onTrip: (value: TripFilter) => void;
}) {
  const rows = [
    ...busRows.map((row) => ({
      key: `bus-${row.name}`,
      name: vehicleLabel("bus", row.name, aimSchool),
      riders: row.riders,
      color: "bg-blue",
    })),
    ...(aimSchool
      ? []
      : vanRows.map((row) => ({
          key: `van-${row.name}`,
          name: vehicleLabel("van", row.name, false),
          riders: row.riders,
          color: "bg-teal",
        }))),
  ];
  const max = Math.max(1, ...rows.map((row) => row.riders));
  return (
    <section className="rounded-2xl border border-line bg-card p-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-serif text-2xl text-navy">Riders by vehicle</h2>
          <p className="mt-1 text-sm text-muted">
            Unique students on each vehicle for the selected trip.
          </p>
        </div>
        <div className="inline-flex rounded-full bg-paper p-1">
          {(
            [
              ["all", "All"],
              ["AM", "Morning"],
              ["PM", "Afternoon"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => onTrip(value)}
              className={`rounded-full px-3 py-1 text-sm font-semibold ${
                trip === value ? "bg-navy text-white" : "text-navy"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {!rows.length ? (
        <p className="mt-8 rounded-xl bg-paper px-4 py-6 text-center text-sm text-muted">
          No active buses or vans are assigned for this trip.
        </p>
      ) : (
        <div className="mt-5 space-y-2.5">
          {rows.map((row) => (
            <div key={row.key} className="grid grid-cols-[7rem_1fr_2rem] items-center gap-2 text-sm">
              <span className="truncate font-medium">{row.name}</span>
              <div className="h-2.5 overflow-hidden rounded-full bg-line">
                <div
                  className={`h-full rounded-full ${row.riders ? row.color : "bg-line"}`}
                  style={{
                    width: row.riders
                      ? `${Math.max(8, (row.riders / max) * 100)}%`
                      : "0%",
                  }}
                />
              </div>
              <span className="text-right font-semibold">{row.riders}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
