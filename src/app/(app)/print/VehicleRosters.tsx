"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Bus,
  CircleCheck,
  Clock,
  Download,
  Mail,
  Printer,
  Search,
  Users,
  X,
} from "lucide-react";
import { emailDriverList } from "@/app/actions/ridership";
import { familyPhones, printRowsForTrip, studentHasDaycare } from "@/lib/roster-print";
import type {
  VehicleRosterCard,
  VehicleRosterDetail,
  VehicleRosterOverview,
} from "@/lib/vehicle-rosters";
import {
  DEFAULT_PRINT_FIELDS,
  RosterPrintDoc,
  type PrintFields,
} from "./RosterPrintDoc";

type TripFilter = "all" | "AM" | "PM";
type PrintTrip = "AM" | "PM" | "BOTH";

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

function phoneHref(value: string) {
  const digits = value.replace(/[^\d+]/g, "");
  return digits.length >= 7 ? `tel:${digits}` : "";
}

function hrefFor(args: {
  basePath: string;
  extraParams?: Record<string, string>;
  vehicle?: string;
  date: string;
  printAll?: boolean;
}) {
  const params = new URLSearchParams(args.extraParams || {});
  if (args.vehicle) params.set("v", args.vehicle);
  else params.delete("v");
  if (args.date) params.set("date", args.date);
  if (args.printAll) params.set("printAll", "1");
  else params.delete("printAll");
  const query = params.toString();
  return query ? `${args.basePath}?${query}` : args.basePath;
}

const FIELD_LABELS: Array<[keyof PrintFields, string]> = [
  ["name", "Student name"],
  ["grade", "Grade"],
  ["teacher", "Teacher"],
  ["parent", "Parent / guardian"],
  ["phone", "Family phone"],
  ["pickup", "Morning pickup"],
  ["dropoff", "Afternoon drop-off"],
  ["daycare", "Daycare (afternoon)"],
];

export function VehicleRosters({
  overview,
  detail,
  allDetails,
  date,
  selectedKey,
  printAll,
  basePath,
  extraParams,
  showContacts = true,
}: {
  overview: VehicleRosterOverview;
  detail: VehicleRosterDetail | null;
  allDetails: VehicleRosterDetail[];
  date: string;
  selectedKey: string;
  printAll: boolean;
  basePath: string;
  extraParams?: Record<string, string>;
  showContacts?: boolean;
}) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [spedOnly, setSpedOnly] = useState(false);
  const [trip, setTrip] = useState<TripFilter>("all");
  const [grade, setGrade] = useState("");
  const [printTrip, setPrintTrip] = useState<PrintTrip>("BOTH");
  const [fields, setFields] = useState<PrintFields>(DEFAULT_PRINT_FIELDS);
  const [preview, setPreview] = useState(false);
  const [emailOpen, setEmailOpen] = useState(false);
  const [emailTo, setEmailTo] = useState(overview.companyEmail);
  const [emailMessage, setEmailMessage] = useState("");
  const [lastSent, setLastSent] = useState("");
  const [pending, start] = useTransition();

  const vehicles = [...overview.buses, ...overview.vans];
  const vehicleName = (key: string) =>
    vehicles.find((card) => card.key === key)?.name || key;
  const needle = query.trim().toLowerCase();
  const studentHits = useMemo(() => {
    const source = spedOnly
      ? overview.searchIndex.filter((hit) => hit.sped)
      : overview.searchIndex;
    if (spedOnly && !needle) return source;
    if (!needle || needle.startsWith("bus") || needle.startsWith("van")) {
      return spedOnly ? source : [];
    }
    return source.filter((hit) =>
      [hit.name, hit.studentId, hit.grade].join(" ").toLowerCase().includes(needle),
    );
  }, [needle, overview.searchIndex, spedOnly]);
  const hitKeys = new Set(studentHits.flatMap((hit) => hit.vehicles));

  const visibleBuses = overview.buses.filter((card) => {
    if (spedOnly) return hitKeys.has(card.key);
    if (!needle) return true;
    if (hitKeys.has(card.key)) return true;
    return card.name.toLowerCase().includes(needle);
  });
  const visibleVans = overview.vans.filter((card) => {
    if (spedOnly) return hitKeys.has(card.key);
    if (!needle) return true;
    if (hitKeys.has(card.key)) return true;
    return card.name.toLowerCase().includes(needle);
  });

  function go(next: { vehicle?: string; date?: string; printAll?: boolean }) {
    router.push(
      hrefFor({
        basePath,
        extraParams,
        vehicle: next.vehicle,
        date: next.date ?? date,
        printAll: next.printAll,
      }),
    );
  }

  const rows = (detail?.students || []).filter((row) => {
    if (trip === "AM" && !printRowsForTrip([row], "AM").length) return false;
    if (trip === "PM" && !printRowsForTrip([row], "PM").length) return false;
    if (grade && row.grade !== grade) return false;
    return true;
  });
  const grades = [
    ...new Set((detail?.students || []).map((row) => row.grade)),
  ].sort();
  const selectedCount = Object.values(fields).filter(Boolean).length;
  const printDetails =
    printAll && allDetails.length
      ? allDetails
      : detail
        ? [detail]
        : [];

  function printNow() {
    setPreview(false);
    window.setTimeout(() => window.print(), 50);
  }

  return (
    <div className="space-y-6">
      <div className="no-print space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-serif text-4xl text-navy">
              Vehicle Rosters & Printing
            </h1>
            <p className="mt-2 max-w-2xl text-muted">
              View, print, export, and email student transportation rosters by
              bus or van.
            </p>
          </div>
          <label className="text-sm font-semibold text-navy">
            Service date
            <input
              type="date"
              value={date}
              onChange={(event) =>
                go({
                  vehicle: selectedKey || undefined,
                  date: event.target.value,
                  printAll,
                })
              }
              className="mt-1 block min-h-[40px] rounded-lg border border-line px-3 py-2 font-medium"
            />
          </label>
        </div>

        <div
          className={`grid gap-3 sm:grid-cols-2 ${
            overview.aimSchool ? "lg:grid-cols-4" : "lg:grid-cols-3 xl:grid-cols-5"
          }`}
        >
          {[
            {
              label: "Total Vehicles",
              value: vehicles.length,
              icon: Users,
              wrap: "border-blue/20 bg-[#eef6ff]",
              iconWrap: "bg-blue text-white",
              number: "text-blue",
            },
            {
              label: "School Buses",
              value: overview.buses.length,
              icon: Bus,
              wrap: "border-blue/20 bg-[#eef6ff]",
              iconWrap: "bg-blue text-white",
              number: "text-blue",
            },
            ...(!overview.aimSchool
              ? [
                  {
                    label: "School Vans",
                    value: overview.vans.length,
                    icon: VanIcon,
                    wrap: "border-teal/20 bg-teal/10",
                    iconWrap: "bg-teal text-white",
                    number: "text-teal",
                  },
                ]
              : []),
            {
              label: "Assigned Students",
              value: overview.assigned,
              icon: CircleCheck,
              wrap: "border-emerald-200 bg-emerald-50",
              iconWrap: "bg-green text-white",
              number: "text-green",
            },
            {
              label: "Awaiting Transportation",
              value: overview.waiting,
              icon: Clock,
              wrap: "border-amber-200 bg-amber-50",
              iconWrap: "bg-amber-500 text-white",
              number: "text-amber-700",
            },
          ].map((card) => {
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

        <div className="flex flex-wrap items-center gap-2">
          <label className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search a student, bus, or van"
              className="min-h-[44px] w-full rounded-2xl border border-line bg-white py-2 pl-10 pr-4 text-base"
            />
          </label>
          <select
            value={spedOnly ? "sped" : ""}
            onChange={(event) => setSpedOnly(event.target.value === "sped")}
            className="min-h-[44px] rounded-2xl border border-violet-200 bg-violet-50 px-3 text-sm font-semibold text-violet-900"
          >
            <option value="">All students</option>
            <option value="sped">
              SPED students
              {overview.spedCount ? ` (${overview.spedCount})` : ""}
            </option>
          </select>
        </div>
        {spedOnly ? (
          <div className="rounded-2xl border border-violet-200 bg-violet-50 px-4 py-3">
            {studentHits.length ? (
              <ul className="space-y-2 text-sm">
                {studentHits.map((hit) => (
                  <li key={hit.id} className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-navy">{hit.name}</span>
                    {hit.vehicles.length ? (
                      hit.vehicles.map((key) => (
                        <button
                          key={key}
                          type="button"
                          onClick={() => go({ vehicle: key, date })}
                          className="rounded-full border border-violet-200 bg-white px-2.5 py-0.5 text-xs font-bold text-violet-900"
                        >
                          {vehicleName(key)}
                        </button>
                      ))
                    ) : (
                      <span className="text-muted">No ride yet</span>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">
                No SPED students yet. Mark them on Front Desk under View
                Student.
              </p>
            )}
          </div>
        ) : studentHits.length ? (
          <p className="text-sm text-muted">
            {studentHits.slice(0, 3).map((hit) => hit.name).join(", ")}
            {studentHits.length > 3 ? ` and ${studentHits.length - 3} more` : ""} — click
            the highlighted vehicle.
          </p>
        ) : null}

        {printAll ? (
          <p className="rounded-2xl border border-teal/20 bg-teal/10 px-4 py-3 text-sm text-teal-deep">
            All bus and van rosters are loaded. Use Print Roster or Export PDF
            to print each vehicle on its own page.
          </p>
        ) : null}

        {detail ? (
          <SelectedRoster
            overview={overview}
            detail={detail}
            rows={rows}
            trip={trip}
            grade={grade}
            grades={grades}
            showContacts={showContacts}
            onBack={() => go({ date })}
            onTrip={setTrip}
            onGrade={setGrade}
            onEmail={() => {
              setEmailTo(overview.companyEmail);
              setEmailMessage("");
              setEmailOpen(true);
            }}
            onPrint={printNow}
            onPreview={() => setPreview(true)}
          />
        ) : (
          <section className="rounded-2xl border border-line bg-card p-5">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="font-serif text-2xl text-navy">Vehicle Rosters</h2>
                <p className="mt-1 text-sm text-muted">
                  {vehicles.length} vehicle{vehicles.length === 1 ? "" : "s"} · Morning
                  and afternoon rider counts
                </p>
              </div>
              <button
                type="button"
                onClick={() => go({ printAll: true, date })}
                className="rounded-full border border-line bg-white px-4 py-2 text-sm font-semibold text-navy"
              >
                Print all buses & vans
              </button>
            </div>
            <VehicleGrid
              title="School buses"
              kind="bus"
              cards={visibleBuses}
              selectedKey={selectedKey}
              hitKeys={hitKeys}
              onSelect={(card) => go({ vehicle: card.key, date })}
            />
            {overview.aimSchool ? null : (
              <VehicleGrid
                title="School vans"
                kind="van"
                cards={visibleVans}
                selectedKey={selectedKey}
                hitKeys={hitKeys}
                onSelect={(card) => go({ vehicle: card.key, date })}
              />
            )}
            {!visibleBuses.length && !visibleVans.length ? (
              <p className="mt-6 rounded-xl bg-paper px-4 py-6 text-center text-sm text-muted">
                No buses or vans match that search.
              </p>
            ) : null}
          </section>
        )}

        <section className="rounded-2xl border border-line bg-card p-5">
          <h2 className="font-serif text-2xl text-navy">Print Options</h2>
          <p className="mt-1 text-sm text-muted">
            Choose the trip and columns before printing or exporting PDF.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            {(
              [
                ["AM", "Morning"],
                ["PM", "Afternoon"],
                ["BOTH", "Both"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setPrintTrip(value)}
                className={`rounded-full px-3 py-1.5 text-sm font-semibold ${
                  printTrip === value
                    ? "bg-navy text-white"
                    : "border border-line bg-white text-navy"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="mt-4 grid gap-2 sm:grid-cols-2">
            {FIELD_LABELS.map(([key, label]) => (
              <label key={key} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={fields[key]}
                  onChange={() =>
                    setFields((current) => ({ ...current, [key]: !current[key] }))
                  }
                />
                {label}
              </label>
            ))}
          </div>
          <p className="mt-3 text-xs text-muted">
            Morning prints pickup only. Afternoon prints drop-off and daycare.
            {` ${selectedCount} field${selectedCount === 1 ? "" : "s"} selected.`}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setPreview(true)}
              className="rounded-xl border border-line bg-white px-4 py-2 text-sm font-semibold text-navy"
            >
              Print Preview
            </button>
            <button
              type="button"
              onClick={printNow}
              className="inline-flex items-center gap-2 rounded-xl bg-navy px-4 py-2 text-sm font-semibold text-white"
            >
              <Printer className="h-4 w-4" />
              Print Roster
            </button>
            <button
              type="button"
              onClick={printNow}
              className="inline-flex items-center gap-2 rounded-xl bg-teal px-4 py-2 text-sm font-semibold text-white"
            >
              <Download className="h-4 w-4" />
              Export PDF
            </button>
          </div>
        </section>
      </div>

      {preview ? (
        <div className="no-print fixed inset-0 z-50 overflow-auto bg-black/50 p-4">
          <div className="mx-auto max-w-4xl rounded-2xl bg-white p-4">
            <div className="mb-3 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPreview(false)}
                className="rounded-lg border border-line px-3 py-2 text-sm font-semibold"
              >
                Close preview
              </button>
              <button
                type="button"
                onClick={printNow}
                className="rounded-lg bg-navy px-3 py-2 text-sm font-semibold text-white"
              >
                Print
              </button>
            </div>
            {printDetails.length ? (
              <RosterPrintDoc
                overview={overview}
                details={printDetails}
                trip={printTrip}
                fields={fields}
                showContacts={showContacts}
                generatedAt={new Date().toLocaleString()}
              />
            ) : (
              <p className="p-6 text-sm text-muted">
                Select a vehicle first, or choose Print all buses & vans.
              </p>
            )}
          </div>
        </div>
      ) : null}

      <div className="print-only">
        {printDetails.length ? (
          <RosterPrintDoc
            overview={overview}
            details={printDetails}
            trip={printTrip}
            fields={fields}
            showContacts={showContacts}
            generatedAt={new Date().toLocaleString()}
          />
        ) : null}
      </div>

      {emailOpen && detail ? (
        <div className="no-print fixed inset-0 z-50 flex items-start justify-center overflow-auto bg-black/45 p-4">
          <div className="mt-10 w-full max-w-lg rounded-2xl bg-white p-5 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-serif text-2xl text-navy">Email Driver</h2>
                <p className="mt-1 text-sm text-muted">
                  Verify the authorized recipient before sending.
                </p>
              </div>
              <button type="button" onClick={() => setEmailOpen(false)} aria-label="Close">
                <X className="h-5 w-5" />
              </button>
            </div>
            <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
              <div>
                <dt className="text-muted">Vehicle</dt>
                <dd className="font-semibold">{detail.vehicle.name}</dd>
              </div>
              <div>
                <dt className="text-muted">Driver</dt>
                <dd className="font-semibold">
                  {detail.vehicle.driverName || "Not on file"}
                </dd>
              </div>
              <div>
                <dt className="text-muted">Trip</dt>
                <dd className="font-semibold">
                  {printTrip === "BOTH"
                    ? "Morning and afternoon"
                    : printTrip === "AM"
                      ? "Morning"
                      : "Afternoon"}
                </dd>
              </div>
              <div>
                <dt className="text-muted">Students</dt>
                <dd className="font-semibold">{rows.length}</dd>
              </div>
            </dl>
            <label className="mt-4 block text-sm font-semibold text-navy">
              Driver or company email
              <input
                type="email"
                value={emailTo}
                onChange={(event) => setEmailTo(event.target.value)}
                className="mt-1 block min-h-[44px] w-full rounded-lg border border-line px-3"
              />
            </label>
            <p className="mt-3 text-sm text-muted">
              Preview: {rows.slice(0, 4).map((row) => row.name).join(", ") || "No students"}
              {rows.length > 4 ? ` +${rows.length - 4}` : ""}
            </p>
            {emailMessage ? (
              <p className="mt-3 text-sm text-navy">{emailMessage}</p>
            ) : null}
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEmailOpen(false)}
                className="rounded-lg border border-line px-4 py-2 text-sm font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    const stamp = `${detail.vehicle.key}:${printTrip}:${emailTo}:${date}`;
                    if (stamp === lastSent) {
                      setEmailMessage("This roster was already emailed to that address.");
                      return;
                    }
                    const result = await emailDriverList({
                      to: emailTo,
                      bus: detail.vehicle.kind === "bus" ? detail.vehicle.id : undefined,
                      van: detail.vehicle.kind === "van" ? detail.vehicle.id : undefined,
                      trip: printTrip,
                      date,
                      schoolId: extraParams?.school,
                    });
                    setEmailMessage(
                      result.ok
                        ? `Emailed ${result.title} to ${result.recipients.join(", ")}.`
                        : result.error,
                    );
                    if (result.ok) setLastSent(stamp);
                  })
                }
                className="inline-flex items-center gap-2 rounded-lg bg-teal px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              >
                <Mail className="h-4 w-4" />
                {pending ? "Sending…" : "Send roster"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function VehicleGrid({
  title,
  kind,
  cards,
  selectedKey,
  hitKeys,
  onSelect,
}: {
  title: string;
  kind: "bus" | "van";
  cards: VehicleRosterCard[];
  selectedKey: string;
  hitKeys: Set<string>;
  onSelect: (card: VehicleRosterCard) => void;
}) {
  if (!cards.length) return null;
  const Icon = kind === "bus" ? Bus : VanIcon;
  const wrap =
    kind === "bus"
      ? "border-blue/20 bg-[#eef6ff] text-blue"
      : "border-teal/20 bg-teal/10 text-teal";
  const selectedWrap =
    kind === "bus"
      ? "ring-2 ring-blue border-blue/40"
      : "ring-2 ring-teal border-teal/40";
  return (
    <div className="mt-6">
      <h3 className={`text-sm font-semibold ${kind === "bus" ? "text-blue" : "text-teal"}`}>
        {title}
      </h3>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map((card) => (
          <button
            key={card.key}
            type="button"
            onClick={() => onSelect(card)}
            className={`rounded-2xl border p-4 text-left transition ${wrap} ${
              selectedKey === card.key || hitKeys.has(card.key) ? selectedWrap : ""
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 font-semibold">
                <Icon className="h-5 w-5" />
                {card.name}
              </span>
              <span aria-hidden>›</span>
            </div>
            <div className="mt-3 flex justify-between text-sm">
              <span>AM: {card.amCount}</span>
              <span>PM: {card.pmCount}</span>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}

function SelectedRoster({
  overview,
  detail,
  rows,
  trip,
  grade,
  grades,
  showContacts,
  onBack,
  onTrip,
  onGrade,
  onEmail,
  onPrint,
  onPreview,
}: {
  overview: VehicleRosterOverview;
  detail: VehicleRosterDetail;
  rows: VehicleRosterDetail["students"];
  trip: TripFilter;
  grade: string;
  grades: string[];
  showContacts: boolean;
  onBack: () => void;
  onTrip: (value: TripFilter) => void;
  onGrade: (value: string) => void;
  onEmail: () => void;
  onPrint: () => void;
  onPreview: () => void;
}) {
  const Icon = detail.vehicle.kind === "bus" ? Bus : VanIcon;
  return (
    <section className="rounded-2xl border border-line bg-card p-5">
      <button
        type="button"
        onClick={onBack}
        className="text-sm font-semibold text-teal"
      >
        ← All buses & vans
      </button>
      <div className="mt-4 flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <div
            className={`flex h-12 w-12 items-center justify-center rounded-2xl ${
              detail.vehicle.kind === "bus"
                ? "bg-[#eef6ff] text-blue"
                : "bg-teal/10 text-teal"
            }`}
          >
            <Icon className="h-6 w-6" />
          </div>
          <div>
            <h2 className="font-serif text-3xl text-navy">{detail.vehicle.name}</h2>
            <p className="text-sm text-muted">{overview.schoolName}</p>
            <p className="text-sm text-muted">
              Driver {detail.vehicle.driverName || "not on file"}
              {detail.vehicle.driverPhone ? ` · ${detail.vehicle.driverPhone}` : ""}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={onEmail}
            className="inline-flex items-center gap-2 rounded-xl bg-teal px-4 py-2 text-sm font-semibold text-white"
          >
            <Mail className="h-4 w-4" />
            Email Driver
          </button>
          <button
            type="button"
            onClick={onPrint}
            className="inline-flex items-center gap-2 rounded-xl border border-line bg-white px-4 py-2 text-sm font-semibold text-navy"
          >
            <Printer className="h-4 w-4" />
            Print Roster
          </button>
          <button
            type="button"
            onClick={onPreview}
            className="inline-flex items-center gap-2 rounded-xl bg-navy px-4 py-2 text-sm font-semibold text-white"
          >
            <Download className="h-4 w-4" />
            Export PDF
          </button>
        </div>
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        {[
          ["Unique Students", detail.vehicle.uniqueCount],
          ["Morning Riders", detail.vehicle.amCount],
          ["Afternoon Riders", detail.vehicle.pmCount],
        ].map(([label, value]) => (
          <div key={String(label)} className="rounded-2xl bg-paper px-4 py-3">
            <div className="font-serif text-3xl text-navy">{value}</div>
            <div className="text-sm text-muted">{label}</div>
          </div>
        ))}
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        {(
          [
            ["all", "All Students"],
            ["AM", "Morning"],
            ["PM", "Afternoon"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => onTrip(value)}
            className={`rounded-full px-3 py-1.5 text-sm font-semibold ${
              trip === value ? "bg-teal text-white" : "border border-line bg-white text-navy"
            }`}
          >
            {label}
          </button>
        ))}
        <select
          value={grade}
          onChange={(event) => onGrade(event.target.value)}
          className="min-h-[36px] rounded-full border border-line bg-white px-3 text-sm"
        >
          <option value="">All grades</option>
          {grades.map((item) => (
            <option key={item} value={item}>
              Grade {item}
            </option>
          ))}
        </select>
      </div>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[40rem] text-left text-sm">
          <thead>
            <tr className="border-b border-line text-navy">
              <th className="py-2 pr-3 font-bold">Student</th>
              <th className="py-2 pr-3 font-bold">Grade</th>
              <th className="py-2 pr-3 font-bold">Teacher</th>
              {showContacts ? (
                <>
                  <th className="py-2 pr-3 font-bold">Parent / guardian</th>
                  <th className="py-2 pr-3 font-bold">Family phone</th>
                </>
              ) : null}
              <th className="py-2 pr-3 font-bold">AM</th>
              <th className="py-2 pr-3 font-bold">PM</th>
              <th className="py-2 pr-3 font-bold">
                {trip === "PM" ? "Drop-off" : trip === "AM" ? "Pickup" : "Pickup / drop-off"}
              </th>
              <th className="py-2 font-bold">Daycare</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-b border-line last:border-0">
                <td className="py-2 pr-3 font-semibold">
                  <span className="inline-flex flex-wrap items-center gap-2">
                    {row.name}
                    {row.sped ? (
                      <span className="rounded-full border border-violet-200 bg-violet-50 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-violet-800">
                        SPED
                      </span>
                    ) : null}
                  </span>
                </td>
                <td className="py-2 pr-3">{row.grade}</td>
                <td className="py-2 pr-3">{row.teacherName}</td>
                {showContacts ? (
                  <>
                    <td className="py-2 pr-3">{row.parentName}</td>
                    <td className="py-2 pr-3">
                      {familyPhones(row.parentPhone, row.parentPhone2).length
                        ? familyPhones(row.parentPhone, row.parentPhone2).map((phone) => (
                            <a
                              key={phone}
                              href={phoneHref(phone)}
                              className="block font-semibold text-navy underline-offset-2 hover:underline"
                            >
                              {phone}
                            </a>
                          ))
                        : "—"}
                    </td>
                  </>
                ) : null}
                <td className="py-2 pr-3">{row.am ? "✓" : ""}</td>
                <td className="py-2 pr-3">{row.pm ? "✓" : ""}</td>
                <td className="py-2 pr-3 text-muted">
                  {trip === "PM"
                    ? row.pmDropoff
                    : trip === "AM"
                      ? row.amPickup
                      : [row.amPickup, row.pmDropoff]
                          .filter((item, index, list) => item && list.indexOf(item) === index)
                          .join(" · ")}
                </td>
                <td className="py-2 text-muted">
                  {studentHasDaycare(row) ? row.daycareName || "Daycare" : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length ? (
          <p className="mt-4 text-sm text-muted">
            No students on {detail.vehicle.name} for this filter.
          </p>
        ) : (
          <p className="mt-3 text-xs text-muted">
            {rows.length} student{rows.length === 1 ? "" : "s"} · listed alphabetically,
            not in route stop order.
          </p>
        )}
      </div>
    </section>
  );
}
