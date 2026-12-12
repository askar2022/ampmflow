"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  Bus,
  CircleCheck,
  Clock,
  Eye,
  Search,
  Users,
  X,
} from "lucide-react";
import {
  removeReceptionStudent,
  saveReceptionStudentInfo,
  saveStudentSped,
} from "@/app/actions/reception";
import { displayTeacherName, planSummary, planTone } from "@/lib/format";
import type { DeskOverview, DeskViewFilter } from "@/lib/desk-http";
import { isSpedNotes } from "@/lib/sped";
import type { EffectiveStudent } from "@/lib/types";
import { StatusBadge } from "@/components/StatusBadge";

type DeskStudent = EffectiveStudent;
type RideKind = "bus" | "van" | "parent" | "pending";

function phoneHref(value: string) {
  const digits = value.replace(/[^\d+]/g, "");
  return digits ? `tel:${digits}` : "";
}

function gradeOnly(grade: string) {
  return String(grade).replace(/^grade\s+/i, "") || "—";
}

function parentLabel(student: EffectiveStudent) {
  return student.parentName && student.parentName !== "—"
    ? student.parentName
    : "—";
}

function teacherLabel(student: EffectiveStudent) {
  const name = displayTeacherName(student.teacherName);
  return name === "Unassigned" ? "Unassigned" : name;
}

function hasDeskChange(student: EffectiveStudent) {
  return (
    student.am.source === "TODAY" ||
    student.am.source === "DATE_RANGE" ||
    student.pm.source === "TODAY" ||
    student.pm.source === "DATE_RANGE"
  );
}

function vanFromPlan(plan: EffectiveStudent["am"]) {
  return plan.notes?.match(/Van\s+[A-Za-z0-9-]+/i)?.[0] || "";
}

function rideFor(
  plan: EffectiveStudent["am"],
  vanName: string,
): { label: string; kind: RideKind } {
  if (plan.type === "PARENT") return { label: "Parent", kind: "parent" };
  const van = vanFromPlan(plan) || vanName;
  if (plan.busNumber) {
    return {
      label: /^3rd/i.test(plan.busNumber)
        ? "3rd bus"
        : `Bus ${plan.busNumber}`,
      kind: "bus",
    };
  }
  if (van) return { label: van, kind: "van" };
  return { label: "Pending", kind: "pending" };
}

function rideClass(kind: RideKind) {
  if (kind === "bus" || kind === "parent") {
    return "border-blue/20 bg-[#eef6ff] text-blue";
  }
  if (kind === "van") return "border-teal/20 bg-teal/10 text-teal";
  return "border-amber-200 bg-amber-50 text-amber-700";
}

function SpedBadge() {
  return (
    <span className="inline-flex items-center rounded-full border border-violet-200 bg-violet-50 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-violet-800">
      SPED
    </span>
  );
}

function RideBadge({
  plan,
  vanName,
}: {
  plan: EffectiveStudent["am"];
  vanName: string;
}) {
  const ride = rideFor(plan, vanName);
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-bold ${rideClass(ride.kind)}`}
    >
      {ride.kind === "van" ? (
        <VanIcon className="h-3.5 w-3.5" />
      ) : ride.kind === "pending" ? (
        <Clock className="h-3.5 w-3.5" strokeWidth={2.2} />
      ) : (
        <Bus className="h-3.5 w-3.5" strokeWidth={2.2} />
      )}
      {ride.label}
    </span>
  );
}

function studentUnassigned(
  student: EffectiveStudent,
  vanName: string,
) {
  const am = rideFor(student.am, vanName);
  const pm = rideFor(student.pm, vanName);
  return am.kind === "pending" && pm.kind === "pending";
}

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || "")
    .join("");
}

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

function Field({
  label,
  value,
  href,
}: {
  label: string;
  value?: string | null;
  href?: string;
}) {
  if (!value) return null;
  return (
    <div>
      <div className="text-xs font-semibold uppercase tracking-wider text-muted">
        {label}
      </div>
      {href ? (
        <a href={href} className="mt-0.5 block font-medium text-navy underline">
          {value}
        </a>
      ) : (
        <div className="mt-0.5 font-medium">{value}</div>
      )}
    </div>
  );
}

function leaveContactsFromStudent(student: DeskStudent | undefined) {
  return {
    parentPhone:
      student?.parentPhone && student.parentPhone !== "—"
        ? student.parentPhone
        : "",
    parentPhone2: student?.parentPhone2 || "",
    parentEmail: student?.parentEmail || "",
    teacherEmail: student?.teacherEmail || "",
  };
}

function deskHref(args: {
  q?: string;
  grade?: string;
  teacher?: string;
  ride?: string;
  view?: string;
  page?: number;
  student?: string;
}) {
  const params = new URLSearchParams();
  if (args.q?.trim()) params.set("q", args.q.trim());
  if (args.grade) params.set("grade", args.grade);
  if (args.teacher) params.set("teacher", args.teacher);
  if (args.ride) params.set("ride", args.ride);
  if (args.view && args.view !== "all") params.set("view", args.view);
  if (args.page && args.page > 1) params.set("page", String(args.page));
  if (args.student) params.set("student", args.student);
  const query = params.toString();
  return query ? `/dashboard?${query}` : "/dashboard";
}

function pageList(current: number, total: number) {
  if (total <= 7) {
    return Array.from({ length: total }, (_, index) => index + 1);
  }
  const items = new Set([1, total, current, current - 1, current + 1]);
  return [...items]
    .filter((page) => page >= 1 && page <= total)
    .sort((a, b) => a - b);
}

export function ReceptionDesk({
  students,
  vans = [],
  aimSchool = false,
  studentVanId = {},
  canSeeEmergency,
  initialStudentId = "",
  profileStudent = null,
  busCompanyEmail: startingBusCompanyEmail = "",
  serverQuery = "",
  serverGrade = "",
  serverTeacher = "",
  serverRide = "",
  serverView = "all",
  page = 1,
  pageSize = 20,
  matchTotal = 0,
  overview,
}: {
  students: DeskStudent[];
  buses?: string[];
  vans?: { id: string; name: string }[];
  aimSchool?: boolean;
  studentVanId?: Record<string, string>;
  canPermanent?: boolean;
  canSeeEmergency: boolean;
  initialStudentId?: string;
  profileStudent?: DeskStudent | null;
  busCompanyEmail?: string;
  coordinatorEmail?: string;
  frontDeskEmail?: string;
  serverQuery?: string;
  serverGrade?: string;
  serverTeacher?: string;
  serverRide?: string;
  serverView?: DeskViewFilter;
  page?: number;
  pageSize?: number;
  matchTotal?: number;
  overview: DeskOverview;
}) {
  const router = useRouter();
  const startingStudent =
    students.find((row) => row.id === initialStudentId) || profileStudent;
  const initial = leaveContactsFromStudent(startingStudent || undefined);
  const [query, setQuery] = useState(serverQuery);
  const [selectedId, setSelectedId] = useState(initialStudentId);
  const [openLeave, setOpenLeave] = useState(false);
  const [leaveReason, setLeaveReason] = useState(
    "Transferred to another school",
  );
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [parentPhone, setParentPhone] = useState(initial.parentPhone);
  const [parentPhone2, setParentPhone2] = useState(initial.parentPhone2);
  const [parentEmail, setParentEmail] = useState(initial.parentEmail);
  const [teacherEmail, setTeacherEmail] = useState(initial.teacherEmail);
  const [busCompanyEmail, setBusCompanyEmail] = useState(
    startingBusCompanyEmail,
  );
  const [note, setNote] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const [infoGrade, setInfoGrade] = useState("");
  const [infoParentName, setInfoParentName] = useState("");
  const [infoTeacherName, setInfoTeacherName] = useState("");
  const [infoTeacherEmail, setInfoTeacherEmail] = useState("");
  const [infoParentPhone, setInfoParentPhone] = useState("");
  const [openInfo, setOpenInfo] = useState(false);
  const [spedOn, setSpedOn] = useState(
    isSpedNotes(startingStudent?.notes),
  );

  useEffect(() => {
    setQuery(serverQuery);
  }, [serverQuery]);

  useEffect(() => {
    if (startingStudent) setSpedOn(isSpedNotes(startingStudent.notes));
  }, [startingStudent?.id, startingStudent?.notes]);

  useEffect(() => {
    const next = query.trim();
    if (next === serverQuery) return;
    if (next.length === 1) return;
    const handle = window.setTimeout(() => {
      router.replace(
        deskHref({
          q: next,
          grade: serverGrade,
          teacher: serverTeacher,
          ride: serverRide,
          view: serverView,
          student: selectedId,
        }),
      );
    }, 400);
    return () => window.clearTimeout(handle);
  }, [
    query,
    router,
    selectedId,
    serverGrade,
    serverQuery,
    serverRide,
    serverTeacher,
    serverView,
  ]);

  const selected =
    students.find((student) => student.id === selectedId) ||
    (profileStudent?.id === selectedId ? profileStudent : null);
  const familyByPhone = useMemo(() => {
    if (!selected) return [] as DeskStudent[];
    const phone = selected.parentPhone?.replace(/\D/g, "") || "";
    if (phone.length < 10) return [selected];
    const tail = phone.slice(-10);
    return students.filter((student) => {
      const other = student.parentPhone?.replace(/\D/g, "") || "";
      return other.slice(-10) === tail;
    });
  }, [selected, students]);

  function vanNameFor(student: DeskStudent) {
    const vanId = studentVanId[student.id];
    if (!vanId) return "";
    return vans.find((row) => row.id === vanId)?.name || "";
  }

  function choose(student: DeskStudent) {
    setSelectedId(student.id);
    setOpenLeave(false);
    setConfirmLeave(false);
    setLeaveReason("Transferred to another school");
    setMessage("");
    setError("");
    const next = leaveContactsFromStudent(student);
    setParentPhone(next.parentPhone);
    setParentPhone2(next.parentPhone2);
    setParentEmail(next.parentEmail);
    setTeacherEmail(next.teacherEmail);
    setNote("");
    setInfoGrade(student.grade === "—" ? "" : student.grade);
    setInfoParentName(
      student.parentName && student.parentName !== "—"
        ? student.parentName
        : "",
    );
    setInfoTeacherName(
      student.teacherName && student.teacherName !== "Unassigned"
        ? student.teacherName
        : "",
    );
    setInfoTeacherEmail(student.teacherEmail || "");
    setInfoParentPhone(
      student.parentPhone && student.parentPhone !== "—"
        ? student.parentPhone
        : "",
    );
    setOpenInfo(false);
    setSpedOn(isSpedNotes(student.notes));
    router.replace(
      deskHref({
        q: serverQuery,
        grade: serverGrade,
        teacher: serverTeacher,
        ride: serverRide,
        view: serverView,
        page,
        student: student.id,
      }),
      { scroll: false },
    );
  }

  function closeProfile() {
    setSelectedId("");
    setOpenLeave(false);
    setOpenInfo(false);
    router.replace(
      deskHref({
        q: serverQuery,
        grade: serverGrade,
        teacher: serverTeacher,
        ride: serverRide,
        view: serverView,
        page,
      }),
      { scroll: false },
    );
  }

  function go(next: {
    grade?: string;
    teacher?: string;
    ride?: string;
    view?: string;
    page?: number;
  }) {
    router.replace(
      deskHref({
        q: query,
        grade: next.grade ?? serverGrade,
        teacher: next.teacher ?? serverTeacher,
        ride: next.ride ?? serverRide,
        view: next.view ?? serverView,
        page: next.page ?? 1,
        student: selectedId,
      }),
    );
  }

  function removeStudent() {
    if (!selected) return;
    if (!confirmLeave) {
      setError("Check the box to confirm this student is leaving.");
      return;
    }
    if (!parentPhone.trim()) {
      setError("Primary 1 phone is required so we can text the parent.");
      return;
    }
    if (!parentEmail.trim()) {
      setError("Parent email is required.");
      return;
    }
    if (!teacherEmail.trim()) {
      setError("Teacher email is required.");
      return;
    }
    if (!busCompanyEmail.trim()) {
      setError("Bus company email is required.");
      return;
    }
    setError("");
    setMessage("");
    startTransition(async () => {
      const result = await removeReceptionStudent({
        studentId: selected.id,
        reason: leaveReason,
        note,
        parentPhone,
        parentPhone2,
        parentEmail,
        teacherEmail,
        busCompanyEmail,
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setMessage(result.message);
      setOpenLeave(false);
      setSelectedId("");
      router.replace(
        deskHref({
          q: serverQuery,
          grade: serverGrade,
          teacher: serverTeacher,
          ride: serverRide,
          view: serverView,
          page,
        }),
      );
      router.refresh();
    });
  }

  function toggleSped(next: boolean) {
    if (!selected) return;
    setSpedOn(next);
    setError("");
    setMessage("");
    startTransition(async () => {
      const result = await saveStudentSped({
        studentId: selected.id,
        sped: next,
      });
      if (!result.ok) {
        setSpedOn(!next);
        setError(result.error);
        return;
      }
      setMessage(result.message);
      router.refresh();
    });
  }

  const filtersOn = Boolean(
    query.trim() ||
      serverGrade ||
      serverTeacher ||
      serverRide ||
      serverView !== "all",
  );
  const totalPages = Math.max(1, Math.ceil((matchTotal || 0) / pageSize));
  const from = matchTotal ? (page - 1) * pageSize + 1 : 0;
  const to = Math.min(page * pageSize, matchTotal);
  const pages = pageList(page, totalPages);

  const cards = [
    {
      key: "all" as const,
      label: "Total Students",
      value: overview.totalStudents,
      icon: Users,
      wrap: "border-blue/20 bg-[#eef6ff]",
      iconWrap: "bg-blue text-white",
      number: "text-blue",
    },
    {
      key: "buses" as const,
      label: "Active Buses",
      value: overview.activeBuses,
      icon: Bus,
      wrap: "border-blue/20 bg-[#eef6ff]",
      iconWrap: "bg-blue text-white",
      number: "text-blue",
    },
    {
      key: "vans" as const,
      label: "Active Vans",
      value: overview.activeVans,
      icon: VanIcon,
      wrap: "border-teal/20 bg-teal/10",
      iconWrap: "bg-teal text-white",
      number: "text-teal",
    },
    {
      key: "assigned" as const,
      label: "Assigned Students",
      value: overview.assigned,
      icon: CircleCheck,
      wrap: "border-emerald-200 bg-emerald-50",
      iconWrap: "bg-green text-white",
      number: "text-green",
    },
    {
      key: "unassigned" as const,
      label: "Unassigned Students",
      value: overview.unassigned,
      icon: Clock,
      wrap: "border-amber-200 bg-amber-50",
      iconWrap: "bg-amber-500 text-white",
      number: "text-amber-700",
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-serif text-4xl text-navy">Front Desk</h1>
        <p className="mt-2 max-w-2xl text-muted">
          Search students, view transportation assignments, and manage student
          transportation information.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {cards.map((card) => {
          if (aimSchool && card.key === "vans") return null;
          const active =
            (card.key === "all" && serverView === "all") ||
            serverView === card.key;
          const Icon = card.icon;
          return (
            <button
              key={card.key}
              type="button"
              onClick={() =>
                go({
                  view: card.key === "all" ? "all" : card.key,
                  page: 1,
                })
              }
              className={`flex items-center gap-3 rounded-2xl border px-4 py-3 text-left transition ${card.wrap} ${
                active ? "ring-2 ring-navy/20" : ""
              }`}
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
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
          <input
            id="student-search"
            type="search"
            autoFocus
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setMessage("");
            }}
            placeholder="Search by student name or ID"
            className="h-10 w-full rounded-full border border-line bg-white pl-9 pr-4 text-sm outline-none focus:border-blue"
          />
        </label>
        <select
          value={serverGrade}
          onChange={(event) => go({ grade: event.target.value, page: 1 })}
          className="h-10 rounded-full border border-line bg-white px-3 text-sm font-semibold text-navy"
        >
          <option value="">All Grades</option>
          {overview.grades.map((item) => (
            <option key={item} value={item}>
              {gradeOnly(item)}
            </option>
          ))}
        </select>
        <select
          value={serverTeacher}
          onChange={(event) => go({ teacher: event.target.value, page: 1 })}
          className="h-10 rounded-full border border-line bg-white px-3 text-sm font-semibold text-navy"
        >
          <option value="">All Teachers</option>
          {overview.teachers.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </select>
        <select
          value={serverRide === "sped" ? "sped" : ""}
          onChange={(event) => go({ ride: event.target.value, page: 1 })}
          className="h-10 rounded-full border border-violet-200 bg-violet-50 px-3 text-sm font-semibold text-violet-900"
        >
          <option value="">All students</option>
          <option value="sped">
            SPED students
            {overview.spedCount ? ` (${overview.spedCount})` : ""}
          </option>
        </select>
        <select
          value={serverRide === "sped" ? "" : serverRide}
          onChange={(event) => go({ ride: event.target.value, page: 1 })}
          className="h-10 rounded-full border border-line bg-white px-3 text-sm font-semibold text-navy"
        >
          <option value="">
            {aimSchool ? "All Buses" : "All Buses and Vans"}
          </option>
          <option value="none">{aimSchool ? "No bus" : "No bus or van"}</option>
          <option value="waiting">Request for route</option>
          {overview.rides
            .filter((item) => (aimSchool ? !item.value.includes("van") : true))
            .map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
        </select>
        {filtersOn ? (
          <button
            type="button"
            onClick={() => {
              setQuery("");
              setSelectedId("");
              router.replace("/dashboard");
            }}
            className="inline-flex h-10 items-center rounded-full border border-line bg-white px-3 text-sm font-semibold text-navy"
          >
            Clear Filters
          </button>
        ) : null}
      </div>

      <div className="overflow-hidden rounded-2xl border border-line bg-card">
        <div className="space-y-3 p-3 md:hidden">
          {students.map((student) => {
            const vanName = vanNameFor(student);
            const pendingRide = studentUnassigned(student, vanName);
            return (
              <div
                key={student.id}
                className={`rounded-2xl border border-line px-4 py-3 ${
                  pendingRide ? "bg-amber-50/80" : "bg-white"
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="font-extrabold text-navy">
                        {student.fullName}
                      </div>
                      {isSpedNotes(student.notes) ? <SpedBadge /> : null}
                    </div>
                    <div className="mt-0.5 text-sm text-muted">
                      Grade {gradeOnly(student.grade)} · {teacherLabel(student)}
                    </div>
                    <div className="text-sm text-muted">
                      {parentLabel(student)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => choose(student)}
                    className="inline-flex h-10 shrink-0 items-center gap-2 rounded-[8px] border border-navy/25 bg-white px-3 text-sm font-semibold text-navy"
                  >
                    <Eye className="h-4 w-4" aria-hidden />
                    View
                  </button>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <RideBadge plan={student.am} vanName={vanName} />
                  <RideBadge plan={student.pm} vanName={vanName} />
                </div>
              </div>
            );
          })}
          {!students.length ? (
            <p className="px-1 py-4 text-sm text-muted">
              {serverRide === "sped"
                ? "No SPED students yet. Open a student and check SPED student."
                : filtersOn
                  ? "No student matches those filters."
                  : "No students on the roster yet. Load them on Roster."}
            </p>
          ) : null}
        </div>
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full text-left text-sm">
            <thead className="bg-[#eef6ff] text-sm font-bold text-navy">
              <tr>
                <th className="px-4 py-3">Student</th>
                <th className="py-3 pr-3">Grade</th>
                <th className="py-3 pr-3">Teacher</th>
                <th className="py-3 pr-3">Parent</th>
                <th className="py-3 pr-3">AM Transportation</th>
                <th className="py-3 pr-3">PM Transportation</th>
                <th className="px-4 py-3">Action</th>
              </tr>
            </thead>
            <tbody>
              {students.map((student) => {
                const vanName = vanNameFor(student);
                const pendingRide = studentUnassigned(student, vanName);
                return (
                  <tr
                    key={student.id}
                    className={`border-t border-line ${
                      pendingRide ? "bg-amber-50/80" : "bg-white"
                    }`}
                  >
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-blue/10 text-xs font-bold text-blue">
                          {initials(student.fullName) || "ST"}
                        </span>
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <div className="font-extrabold text-navy">
                              {student.fullName}
                            </div>
                            {isSpedNotes(student.notes) ? <SpedBadge /> : null}
                          </div>
                          {hasDeskChange(student) ? (
                            <div className="text-[11px] font-semibold text-amber-800">
                              Changed today
                            </div>
                          ) : null}
                        </div>
                      </div>
                    </td>
                    <td className="py-3 pr-3 font-semibold text-navy">
                      {gradeOnly(student.grade)}
                    </td>
                    <td className="py-3 pr-3 font-semibold text-navy">
                      {teacherLabel(student)}
                    </td>
                    <td className="py-3 pr-3 font-semibold text-muted">
                      {parentLabel(student)}
                    </td>
                    <td className="py-3 pr-3">
                      <RideBadge plan={student.am} vanName={vanName} />
                    </td>
                    <td className="py-3 pr-3">
                      <RideBadge plan={student.pm} vanName={vanName} />
                    </td>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => choose(student)}
                        className="inline-flex h-10 items-center gap-2 rounded-[8px] border border-navy/25 bg-white px-3 text-sm font-semibold text-navy"
                      >
                        <Eye className="h-4 w-4" aria-hidden />
                        View Student
                      </button>
                    </td>
                  </tr>
                );
              })}
              {!students.length ? (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-sm text-muted">
                    {serverRide === "sped"
                      ? "No SPED students yet. Open a student and check SPED student."
                      : filtersOn
                        ? "No student matches those filters."
                        : "No students on the roster yet. Load them on Roster."}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3">
          <p className="text-sm text-muted">
            {matchTotal
              ? `Showing ${from}–${to} of ${matchTotal} students`
              : "No students to show"}
          </p>
          {totalPages > 1 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <Link
                href={deskHref({
                  q: serverQuery,
                  grade: serverGrade,
                  teacher: serverTeacher,
                  ride: serverRide,
                  view: serverView,
                  page: Math.max(1, page - 1),
                })}
                className={`inline-flex h-9 min-w-9 items-center justify-center rounded-full border px-3 text-sm font-semibold ${
                  page <= 1
                    ? "pointer-events-none border-line text-muted"
                    : "border-line bg-white text-navy"
                }`}
              >
                ‹
              </Link>
              {pages.map((item, index) => {
                const prev = pages[index - 1];
                return (
                  <span key={item} className="contents">
                    {prev && item - prev > 1 ? (
                      <span className="px-1 text-muted">…</span>
                    ) : null}
                    <Link
                      href={deskHref({
                        q: serverQuery,
                        grade: serverGrade,
                        teacher: serverTeacher,
                        ride: serverRide,
                        view: serverView,
                        page: item,
                      })}
                      className={`inline-flex h-9 min-w-9 items-center justify-center rounded-full px-3 text-sm font-semibold ${
                        item === page
                          ? "bg-green text-white"
                          : "border border-line bg-white text-navy"
                      }`}
                    >
                      {item}
                    </Link>
                  </span>
                );
              })}
              <Link
                href={deskHref({
                  q: serverQuery,
                  grade: serverGrade,
                  teacher: serverTeacher,
                  ride: serverRide,
                  view: serverView,
                  page: Math.min(totalPages, page + 1),
                })}
                className={`inline-flex h-9 min-w-9 items-center justify-center rounded-full border px-3 text-sm font-semibold ${
                  page >= totalPages
                    ? "pointer-events-none border-line text-muted"
                    : "border-line bg-white text-navy"
                }`}
              >
                ›
              </Link>
            </div>
          ) : null}
        </div>
      </div>

      {selected ? (
        <div
          className="fixed inset-0 z-50 flex items-stretch justify-center bg-navy/50 p-0 sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby={`desk-student-${selected.id}`}
          onClick={closeProfile}
        >
          <div
            className="flex h-full w-full max-w-3xl flex-col overflow-hidden bg-card shadow-xl sm:h-auto sm:max-h-[90vh] sm:rounded-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
              <div>
                <h2
                  id={`desk-student-${selected.id}`}
                  className="flex flex-wrap items-center gap-2 font-serif text-3xl text-navy"
                >
                  {selected.fullName}
                  {spedOn ? <SpedBadge /> : null}
                </h2>
                <p className="mt-1 text-muted">
                  {selected.studentId} · Grade {selected.grade}
                  {selected.teacherName ? ` · ${selected.teacherName}` : ""}
                  {selected.parentName && selected.parentName !== "—"
                    ? ` · Parent ${selected.parentName}`
                    : ""}
                </p>
                {hasDeskChange(selected) ? (
                  <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-950">
                    Already changed today
                    {selected.lastUpdatedBy
                      ? ` by ${selected.lastUpdatedBy}`
                      : ""}
                    . Use Submit new request if that needs another update.
                  </p>
                ) : null}
              </div>
              <button
                type="button"
                onClick={closeProfile}
                className="rounded-full p-1 text-muted hover:bg-paper"
                aria-label="Close"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
              <div className="flex flex-wrap gap-2">
                {!openLeave ? (
                  <>
                    <Link
                      href="/waiting"
                      className="rounded-full bg-navy px-5 py-2.5 text-sm font-semibold text-white"
                    >
                      Submit new request
                    </Link>
                    <button
                      type="button"
                      onClick={() => {
                        setOpenLeave(false);
                        setOpenInfo((value) => !value);
                        setError("");
                      }}
                      className="rounded-full border border-line px-5 py-2.5 text-sm font-semibold"
                    >
                      {openInfo ? "Hide grade / parent" : "Add grade / parent"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setOpenInfo(false);
                        setOpenLeave(true);
                        setConfirmLeave(false);
                        setError("");
                      }}
                      className="rounded-full border border-line px-5 py-2.5 text-sm font-semibold text-red"
                    >
                      Student left school
                    </button>
                  </>
                ) : null}
              </div>

              {openInfo ? (
                <form
                  className="mt-5 rounded-xl border border-line bg-paper p-4"
                  onSubmit={(event) => {
                    event.preventDefault();
                    setError("");
                    setMessage("");
                    startTransition(async () => {
                      const result = await saveReceptionStudentInfo({
                        studentId: selected.id,
                        grade: infoGrade,
                        parentName: infoParentName,
                        teacherName: infoTeacherName,
                        teacherEmail: infoTeacherEmail,
                        parentPhone: infoParentPhone,
                      });
                      if (!result.ok) {
                        setError(result.error);
                        return;
                      }
                      setMessage(result.message);
                      setOpenInfo(false);
                      router.refresh();
                    });
                  }}
                >
                  <h3 className="font-serif text-2xl text-navy">
                    Grade, parent, and family phone
                  </h3>
                  <p className="mt-1 text-sm text-muted">
                    Optional school info for Front Desk. Not required for
                    daycare or bus changes, and not shown on the driver print
                    list. Same phone groups siblings as one family.
                  </p>
                  <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    <label className="block text-sm font-semibold">
                      Grade
                      <input
                        value={infoGrade}
                        onChange={(event) => setInfoGrade(event.target.value)}
                        placeholder="K or 1"
                        className="mt-1 w-full rounded-xl border border-line bg-card px-3 py-2 font-normal"
                      />
                    </label>
                    <label className="block text-sm font-semibold">
                      Parent name
                      <input
                        value={infoParentName}
                        onChange={(event) =>
                          setInfoParentName(event.target.value)
                        }
                        placeholder="Parent full name"
                        className="mt-1 w-full rounded-xl border border-line bg-card px-3 py-2 font-normal"
                      />
                    </label>
                    <label className="block text-sm font-semibold">
                      Teacher
                      <input
                        value={infoTeacherName}
                        onChange={(event) =>
                          setInfoTeacherName(event.target.value)
                        }
                        placeholder="Teacher name"
                        className="mt-1 w-full rounded-xl border border-line bg-card px-3 py-2 font-normal"
                      />
                    </label>
                    <label className="block text-sm font-semibold">
                      Teacher email
                      <input
                        type="email"
                        value={infoTeacherEmail}
                        onChange={(event) =>
                          setInfoTeacherEmail(event.target.value)
                        }
                        placeholder="teacher@school.org"
                        className="mt-1 w-full rounded-xl border border-line bg-card px-3 py-2 font-normal"
                      />
                    </label>
                    <label className="block text-sm font-semibold">
                      Primary 1 phone
                      <input
                        value={infoParentPhone}
                        onChange={(event) =>
                          setInfoParentPhone(event.target.value)
                        }
                        placeholder="(612) 555-0100"
                        className="mt-1 w-full rounded-xl border border-line bg-card px-3 py-2 font-normal"
                      />
                    </label>
                  </div>
                  {familyByPhone.length > 1 ? (
                    <p className="mt-3 text-sm font-semibold text-navy">
                      Same phone family ·{" "}
                      {familyByPhone.map((row) => row.fullName).join(", ")}
                    </p>
                  ) : (
                    <p className="mt-3 text-sm text-muted">
                      Students with this phone will group as one family after
                      you save.
                    </p>
                  )}
                  <div className="mt-4 flex flex-wrap gap-2">
                    <button
                      type="submit"
                      disabled={pending}
                      className="rounded-full bg-navy px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
                    >
                      {pending ? "Saving…" : "Save student info"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setOpenInfo(false)}
                      className="rounded-full border border-line px-5 py-2.5 text-sm font-semibold"
                    >
                      Close
                    </button>
                  </div>
                </form>
              ) : null}

              <div className="mt-5 grid gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-line bg-paper p-4">
                  <div className="text-xs font-semibold uppercase tracking-wider text-muted">
                    Morning
                  </div>
                  <div className="mt-2">
                    <StatusBadge tone={planTone(selected.am)}>
                      {planSummary(selected.am, "AM")}
                    </StatusBadge>
                  </div>
                  <p className="mt-2 text-sm">{selected.am.location}</p>
                  {selected.am.pickupTime ? (
                    <p className="mt-1 text-sm font-semibold text-navy">
                      Pickup {selected.am.pickupTime}
                    </p>
                  ) : null}
                </div>
                <div className="rounded-xl border border-line bg-paper p-4">
                  <div className="text-xs font-semibold uppercase tracking-wider text-muted">
                    Afternoon
                  </div>
                  <div className="mt-2">
                    <StatusBadge tone={planTone(selected.pm)}>
                      {planSummary(selected.pm, "PM")}
                    </StatusBadge>
                  </div>
                  <p className="mt-2 text-sm">{selected.pm.location}</p>
                  {selected.pm.pickupTime ? (
                    <p className="mt-1 text-sm font-semibold text-navy">
                      Pickup {selected.pm.pickupTime}
                    </p>
                  ) : null}
                </div>
              </div>

              <label className="mt-5 flex cursor-pointer items-start gap-3 rounded-xl border border-violet-200 bg-violet-50 px-4 py-3">
                <input
                  type="checkbox"
                  checked={spedOn}
                  disabled={pending}
                  onChange={(event) => toggleSped(event.target.checked)}
                  className="mt-1 h-4 w-4"
                />
                <span>
                  <span className="font-semibold text-navy">SPED student</span>
                  <span className="mt-0.5 block text-sm text-muted">
                    Mark this student so Front Desk can filter SPED riders and
                    see which van or bus they ride.
                  </span>
                </span>
              </label>

              <div className="mt-5 grid gap-4 sm:grid-cols-2">
                <Field
                  label="Parent"
                  value={
                    selected.parentName && selected.parentName !== "—"
                      ? selected.parentName
                      : "Not on file"
                  }
                />
                <Field
                  label="Primary 1 phone"
                  value={selected.parentPhone}
                  href={phoneHref(selected.parentPhone)}
                />
                <Field
                  label="Primary 2 phone"
                  value={selected.parentPhone2}
                  href={
                    selected.parentPhone2
                      ? phoneHref(selected.parentPhone2)
                      : undefined
                  }
                />
                <Field
                  label="Parent email"
                  value={selected.parentEmail || "Not on file"}
                />
                <Field label="Home address" value={selected.homeAddress} />
                {selected.daycareName ? (
                  <>
                    <Field label="Daycare" value={selected.daycareName} />
                    <Field
                      label="Daycare address"
                      value={selected.daycareAddress}
                    />
                    <Field
                      label="Daycare phone"
                      value={selected.daycarePhone}
                      href={
                        selected.daycarePhone
                          ? phoneHref(selected.daycarePhone)
                          : undefined
                      }
                    />
                  </>
                ) : null}
                <Field
                  label="Teacher"
                  value={
                    selected.teacherEmail
                      ? `${selected.teacherName} · ${selected.teacherEmail}`
                      : selected.teacherName
                  }
                />
                {canSeeEmergency ? (
                  <>
                    <Field
                      label="Emergency contact"
                      value={
                        selected.emergencyName || selected.emergencyPhone
                          ? [selected.emergencyName, selected.emergencyPhone]
                              .filter(Boolean)
                              .join(" · ")
                          : selected.notes || "See student notes"
                      }
                    />
                    {selected.notes &&
                    (selected.emergencyName || selected.emergencyPhone) ? (
                      <Field label="Notes" value={selected.notes} />
                    ) : null}
                  </>
                ) : null}
              </div>

              {openLeave ? (
                <form
                  className="mt-6 space-y-4 rounded-2xl border border-gold bg-paper p-4"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (!event.currentTarget.reportValidity()) return;
                    removeStudent();
                  }}
                >
                  <h3 className="font-serif text-2xl">Student left school</h3>
                  <p className="text-sm text-muted">
                    Use this when a student transfers or enrolls at another
                    school. They leave Front Desk, Reports, and the bus list.
                    Parent, teacher, and the bus company get the same notice as
                    a transportation change. You can put them back from Roster
                    Archive.
                  </p>

                  <fieldset className="space-y-2">
                    <legend className="text-sm font-semibold">
                      Why they left
                    </legend>
                    <div className="flex flex-wrap gap-2">
                      {(
                        [
                          "Transferred to another school",
                          "Enrolled at another school",
                          "No longer needs transportation",
                        ] as const
                      ).map((value) => (
                        <button
                          key={value}
                          type="button"
                          onClick={() => setLeaveReason(value)}
                          className={`rounded-full px-4 py-2 text-sm font-semibold ${
                            leaveReason === value
                              ? "bg-navy text-white"
                              : "border border-line bg-card"
                          }`}
                        >
                          {value}
                        </button>
                      ))}
                    </div>
                  </fieldset>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block text-sm font-semibold">
                      Primary 1 phone (required)
                      <input
                        type="tel"
                        required
                        value={parentPhone}
                        onChange={(event) => setParentPhone(event.target.value)}
                        placeholder="Required"
                        className="mt-1 w-full rounded-xl border border-line bg-card px-3 py-2 font-normal"
                      />
                    </label>
                    <label className="block text-sm font-semibold">
                      Primary 2 phone (optional)
                      <input
                        type="tel"
                        value={parentPhone2}
                        onChange={(event) =>
                          setParentPhone2(event.target.value)
                        }
                        placeholder="Optional"
                        className="mt-1 w-full rounded-xl border border-line bg-card px-3 py-2 font-normal"
                      />
                    </label>
                    <label className="block text-sm font-semibold">
                      Parent email (required)
                      <input
                        type="email"
                        required
                        value={parentEmail}
                        onChange={(event) => setParentEmail(event.target.value)}
                        placeholder="Required"
                        className="mt-1 w-full rounded-xl border border-line bg-card px-3 py-2 font-normal"
                      />
                    </label>
                    <label className="block text-sm font-semibold">
                      Teacher email (required)
                      <input
                        type="email"
                        required
                        value={teacherEmail}
                        onChange={(event) =>
                          setTeacherEmail(event.target.value)
                        }
                        placeholder="Required"
                        className="mt-1 w-full rounded-xl border border-line bg-card px-3 py-2 font-normal"
                      />
                    </label>
                    <label className="block text-sm font-semibold sm:col-span-2">
                      Bus company email (required)
                      <input
                        type="email"
                        required
                        value={busCompanyEmail}
                        onChange={(event) =>
                          setBusCompanyEmail(event.target.value)
                        }
                        placeholder="Required"
                        className="mt-1 w-full rounded-xl border border-line bg-card px-3 py-2 font-normal"
                      />
                    </label>
                  </div>

                  <label className="block text-sm font-semibold">
                    Note (optional new school name)
                    <textarea
                      value={note}
                      onChange={(event) => setNote(event.target.value)}
                      rows={2}
                      className="mt-1 w-full rounded-xl border border-line bg-card px-3 py-2 font-normal"
                    />
                  </label>

                  <label className="flex items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={confirmLeave}
                      onChange={(event) =>
                        setConfirmLeave(event.target.checked)
                      }
                    />
                    <span>
                      I confirm this student is leaving. Notify parent,
                      teacher, and the bus company, then take them off the list.
                    </span>
                  </label>

                  {error ? <p className="text-sm text-red">{error}</p> : null}

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="submit"
                      disabled={pending || !confirmLeave}
                      className="rounded-full bg-navy px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
                    >
                      {pending ? "Removing…" : "Remove and notify"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setOpenLeave(false);
                        setConfirmLeave(false);
                        setError("");
                      }}
                      className="rounded-full border border-line px-5 py-2.5 text-sm font-semibold"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              ) : null}

              {message ? (
                <p className="mt-4 rounded-xl bg-green-50 px-4 py-3 text-sm text-green-900">
                  {message}
                </p>
              ) : null}
              {error && !openLeave ? (
                <p className="mt-4 text-sm text-red">{error}</p>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
