"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Bus,
  CalendarDays,
  CircleCheck,
  Clock,
  Eye,
  FileText,
  MapPin,
  Pencil,
  Search,
  UserMinus,
} from "lucide-react";
import { correctSubmittedRequestAddress } from "@/app/actions/reception";
import type { SchoolOpenRequestView } from "@/lib/school-open-requests";

export type RequestRecordRow = {
  id: string;
  name: string;
  grade: string;
  teacher?: string;
  parent?: string;
  kind?: string;
  detail?: string;
  requestDate?: string;
  request: string;
  company: string;
  waiting: boolean;
  view?: SchoolOpenRequestView;
};

function requestTitle(row: RequestRecordRow) {
  return (row.kind || row.request || "").trim() || "Request";
}

function requestDetail(row: RequestRecordRow) {
  const title = requestTitle(row);
  const detail = (row.detail || "").trim();
  if (detail && detail !== title) return detail;
  return "";
}

function splitDateTime(value?: string) {
  if (!value) return { date: "—", time: "" };
  const [date, time] = value.split(" · ");
  return { date: date || value, time: time || "" };
}

function gradeLabel(grade: string) {
  return grade.replace(/^grade\s+/i, "").trim() || "—";
}

function isDaycareKind(kind?: string) {
  return /daycare/i.test(kind || "");
}

function isDiscontinueKind(kind?: string) {
  return /discontinue|removal/i.test(kind || "");
}

function editableAddress(view: SchoolOpenRequestView) {
  if (/daycare/i.test(view.title || "")) return view.daycareAddress || "";
  return view.customAddress || view.homeAddress || "";
}

function EditAddressButton({
  requestId,
  studentName,
  current,
}: {
  requestId: string;
  studentName: string;
  current: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(current);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [pending, start] = useTransition();

  function save() {
    setError("");
    setSaved("");
    start(async () => {
      const result = await correctSubmittedRequestAddress({
        requestId,
        address: value,
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setSaved("Address saved. The bus company will see the correction.");
      router.refresh();
    });
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setValue(current);
          setError("");
          setSaved("");
          setOpen(true);
        }}
        className="mt-1.5 ml-1.5 inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-2.5 py-1 text-xs font-semibold text-navy shadow-sm hover:bg-paper"
      >
        <Pencil className="h-3.5 w-3.5 text-muted" strokeWidth={2.2} />
        Edit address
      </button>
      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-navy/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby={`edit-address-${requestId}`}
          onClick={() => setOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl bg-card p-6 shadow-lg"
            onClick={(event) => event.stopPropagation()}
          >
            <h3
              id={`edit-address-${requestId}`}
              className="font-serif text-3xl text-navy"
            >
              Edit address
            </h3>
            <p className="mt-2 text-sm text-muted">
              {studentName}. Save the address the family gave you. A new
              request is not required.
            </p>
            <textarea
              value={value}
              onChange={(event) => setValue(event.target.value)}
              rows={3}
              className="mt-4 w-full rounded-xl border border-line bg-paper px-3 py-2 text-sm font-medium text-navy"
            />
            {error ? (
              <p className="mt-2 text-sm font-semibold text-red">{error}</p>
            ) : null}
            {saved ? (
              <p className="mt-2 text-sm font-semibold text-emerald-700">
                {saved}
              </p>
            ) : null}
            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={pending}
                onClick={save}
                className="min-h-[44px] rounded-full bg-navy px-5 text-sm font-semibold text-white disabled:opacity-60"
              >
                {pending ? "Saving…" : "Save address"}
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="min-h-[44px] rounded-full border border-line px-5 text-sm font-semibold"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

function ViewRequestButton({
  studentName,
  view,
}: {
  studentName: string;
  view: SchoolOpenRequestView;
}) {
  const [open, setOpen] = useState(false);
  const lines: Array<{ label: string; value: string }> = [];
  if (view.daycareName) {
    lines.push({ label: "Daycare name", value: view.daycareName });
  }
  if (view.daycareAddress) {
    lines.push({ label: "Daycare address", value: view.daycareAddress });
  }
  if (view.daycarePhone) {
    lines.push({ label: "Daycare phone", value: view.daycarePhone });
  }
  if (view.scheduleLines?.length) {
    lines.push({
      label: "Days requested",
      value: view.scheduleLines.join("\n"),
    });
  } else if (view.daycareSchedule) {
    lines.push({ label: "Days requested", value: view.daycareSchedule });
  }
  if (view.customAddress) {
    lines.push({ label: "New address", value: view.customAddress });
  }
  if (view.trips) {
    lines.push({ label: "Trip", value: view.trips });
  }
  if (view.when) {
    lines.push({ label: "When", value: view.when });
  }
  if (view.note) {
    lines.push({ label: "Note", value: view.note });
  }
  if (!lines.length && view.details) {
    lines.push({ label: "Details", value: view.details });
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mt-1.5 inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-2.5 py-1 text-xs font-semibold text-navy shadow-sm hover:bg-paper"
      >
        <Eye className="h-3.5 w-3.5 text-muted" strokeWidth={2.2} />
        View request
      </button>
      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-navy/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby={`school-request-${studentName}`}
          onClick={() => setOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl bg-card p-6 shadow-lg"
            onClick={(event) => event.stopPropagation()}
          >
            <h3
              id={`school-request-${studentName}`}
              className="font-serif text-3xl text-navy"
            >
              {view.title || "Request details"}
            </h3>
            <p className="mt-2 text-sm font-semibold text-navy">{studentName}</p>
            <div className="mt-4 max-h-[55vh] space-y-3 overflow-auto rounded-xl border border-line bg-paper px-4 py-3">
              {lines.length ? (
                lines.map((line) => (
                  <div key={line.label}>
                    <div className="text-xs font-bold uppercase tracking-wide text-muted">
                      {line.label}
                    </div>
                    <div className="mt-1 whitespace-pre-line text-sm font-extrabold leading-snug text-navy">
                      {line.value}
                    </div>
                  </div>
                ))
              ) : (
                <p className="text-sm text-muted">
                  No extra daycare details were saved on this request.
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="mt-4 min-h-[44px] rounded-full bg-navy px-5 text-sm font-semibold text-white"
            >
              Close
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}

export function RequestRecordTable({
  rows,
  showTeacher = false,
  showParent = false,
  showDate = false,
  empty = "No requests yet.",
}: {
  rows: RequestRecordRow[];
  showTeacher?: boolean;
  showParent?: boolean;
  showDate?: boolean;
  empty?: string;
}) {
  const [query, setQuery] = useState("");
  const [gradeFilter, setGradeFilter] = useState("all");
  const [kindFilter, setKindFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "waiting" | "updated">(
    "all",
  );

  const waitingCount = rows.filter((row) => row.waiting).length;
  const updatedCount = rows.length - waitingCount;
  const grades = useMemo(
    () =>
      Array.from(new Set(rows.map((row) => gradeLabel(row.grade)))).sort(
        (a, b) => a.localeCompare(b, undefined, { numeric: true }),
      ),
    [rows],
  );
  const kinds = useMemo(
    () =>
      Array.from(
        new Set(rows.map((row) => requestTitle(row)).filter(Boolean)),
      ).sort(),
    [rows],
  );

  const visible = rows.filter((row) => {
    if (gradeFilter !== "all" && gradeLabel(row.grade) !== gradeFilter) {
      return false;
    }
    if (kindFilter !== "all" && requestTitle(row) !== kindFilter) return false;
    if (statusFilter === "waiting" && !row.waiting) return false;
    if (statusFilter === "updated" && row.waiting) return false;
    const needle = query.trim().toLowerCase();
    if (!needle) return true;
    const haystack = [
      row.name,
      row.teacher,
      row.parent,
      requestTitle(row),
      requestDetail(row),
      row.company,
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(needle);
  });

  const colCount =
    4 + (showTeacher ? 1 : 0) + (showParent ? 1 : 0) + (showDate ? 1 : 0);

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="flex items-center gap-3 rounded-2xl border border-blue/20 bg-[#eef6ff] px-4 py-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue text-white">
            <FileText className="h-5 w-5" strokeWidth={2.2} />
          </div>
          <div>
            <div className="font-serif text-3xl leading-none text-blue">
              {rows.length}
            </div>
            <div className="mt-1 text-sm font-semibold text-blue">
              Total Requests
            </div>
          </div>
        </div>
        <div className="flex items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-100 text-amber-600">
            <Clock className="h-5 w-5" strokeWidth={2.2} />
          </div>
          <div>
            <div className="font-serif text-3xl leading-none text-amber-600">
              {waitingCount}
            </div>
            <div className="mt-1 text-sm font-semibold text-amber-700">
              Waiting for Company
            </div>
          </div>
        </div>
        <div className="flex items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-100 text-emerald-600">
            <CircleCheck className="h-5 w-5" strokeWidth={2.2} />
          </div>
          <div>
            <div className="font-serif text-3xl leading-none text-emerald-600">
              {updatedCount}
            </div>
            <div className="mt-1 text-sm font-semibold text-emerald-700">
              Updated by Company
            </div>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search student, teacher, or parent..."
            className="h-10 w-full rounded-full border border-line bg-white pl-9 pr-4 text-sm outline-none focus:border-blue"
          />
        </label>
        <select
          value={gradeFilter}
          onChange={(event) => setGradeFilter(event.target.value)}
          className="h-10 rounded-full border border-line bg-white px-3 text-sm font-semibold text-navy"
        >
          <option value="all">All Grades</option>
          {grades.map((grade) => (
            <option key={grade} value={grade}>
              {grade}
            </option>
          ))}
        </select>
        <select
          value={kindFilter}
          onChange={(event) => setKindFilter(event.target.value)}
          className="h-10 rounded-full border border-line bg-white px-3 text-sm font-semibold text-navy"
        >
          <option value="all">All Request Types</option>
          {kinds.map((kind) => (
            <option key={kind} value={kind}>
              {kind}
            </option>
          ))}
        </select>
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              ["all", `All (${rows.length})`],
              ["waiting", `Waiting (${waitingCount})`],
              ["updated", `Updated (${updatedCount})`],
            ] as const
          ).map(([value, label]) => {
            const active = statusFilter === value;
            return (
              <button
                key={value}
                type="button"
                onClick={() => setStatusFilter(value)}
                className={`inline-flex h-10 items-center gap-1.5 rounded-full px-3 text-sm font-semibold ${
                  active && value === "all"
                    ? "bg-emerald-600 text-white"
                    : active && value === "waiting"
                      ? "bg-amber-500 text-white"
                      : active && value === "updated"
                        ? "bg-emerald-600 text-white"
                        : value === "waiting"
                          ? "border border-amber-200 bg-white text-amber-700"
                          : value === "updated"
                            ? "border border-emerald-200 bg-white text-emerald-700"
                            : "border border-line bg-white text-navy"
                }`}
              >
                {value === "waiting" ? (
                  <Clock className="h-3.5 w-3.5" strokeWidth={2.2} />
                ) : null}
                {value === "updated" ? (
                  <CircleCheck className="h-3.5 w-3.5" strokeWidth={2.2} />
                ) : null}
                {label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-line bg-card">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-[#eef6ff] text-sm font-bold text-navy">
              <tr>
                <th className="px-4 py-3">Student</th>
                <th>Grade</th>
                {showTeacher ? <th>Teacher</th> : null}
                {showParent ? <th>Parent</th> : null}
                {showDate ? (
                  <th className="whitespace-nowrap">Date &amp; Time</th>
                ) : null}
                <th>Request</th>
                <th className="px-4">Company Update</th>
              </tr>
            </thead>
            <tbody>
              {visible.length ? (
                visible.map((row) => {
                  const { date, time } = splitDateTime(row.requestDate);
                  const daycare = isDaycareKind(row.kind || row.request);
                  const discontinue = isDiscontinueKind(row.kind || row.request);
                  const detail = requestDetail(row);
                  return (
                    <tr
                      key={row.id}
                      className={`border-t border-line border-l-4 ${
                        row.waiting
                          ? "row-yellow border-l-amber-400"
                          : "row-green border-l-emerald-500"
                      }`}
                    >
                      <td className="px-4 py-3 font-extrabold text-navy">
                        {row.name}
                      </td>
                      <td className="font-semibold text-navy">
                        {gradeLabel(row.grade)}
                      </td>
                      {showTeacher ? (
                        <td className="font-semibold text-navy">
                          {row.teacher || "—"}
                        </td>
                      ) : null}
                      {showParent ? (
                        <td className="font-semibold text-muted">
                          {row.parent || "—"}
                        </td>
                      ) : null}
                      {showDate ? (
                        <td className="whitespace-nowrap py-3 pr-4 align-top">
                          <div className="flex items-start gap-1.5">
                            <CalendarDays className="mt-0.5 h-4 w-4 text-blue" />
                            <div>
                              <div className="font-extrabold text-navy">
                                {date}
                              </div>
                              {time ? (
                                <div className="text-xs font-semibold text-muted">
                                  {time}
                                </div>
                              ) : null}
                            </div>
                          </div>
                        </td>
                      ) : null}
                      <td className="max-w-[360px] py-3 pr-4 align-top">
                        <div className="flex items-start gap-2">
                          <span
                            className={`mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${
                              discontinue
                                ? "bg-amber-100 text-amber-700"
                                : daycare
                                  ? "bg-emerald-100 text-emerald-600"
                                  : "bg-amber-100 text-amber-600"
                            }`}
                          >
                            {discontinue ? (
                              <UserMinus className="h-3.5 w-3.5" strokeWidth={2.2} />
                            ) : daycare ? (
                              <Bus className="h-3.5 w-3.5" strokeWidth={2.2} />
                            ) : (
                              <MapPin
                                className="h-3.5 w-3.5"
                                strokeWidth={2.2}
                              />
                            )}
                          </span>
                          <div>
                            <div
                              className={`font-extrabold leading-snug ${
                                daycare ? "text-emerald-700" : "text-navy"
                              }`}
                            >
                              {requestTitle(row)}
                              {detail && !daycare ? (
                                <span className="font-extrabold">
                                  {" "}
                                  · {detail}
                                </span>
                              ) : null}
                            </div>
                            {detail && daycare ? (
                              <div className="text-xs font-semibold text-muted">
                                {detail}
                              </div>
                            ) : null}
                            {row.view ? (
                              <span className="inline-flex flex-wrap">
                                <ViewRequestButton
                                  studentName={row.name}
                                  view={row.view}
                                />
                                {discontinue ? null : (
                                  <EditAddressButton
                                    requestId={row.id}
                                    studentName={row.name}
                                    current={editableAddress(row.view)}
                                  />
                                )}
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 align-top">
                        {row.waiting ? (
                          <span className="inline-flex items-center gap-1.5 font-extrabold text-amber-600">
                            <Clock className="h-4 w-4" strokeWidth={2.2} />
                            Waiting for company
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 font-extrabold text-emerald-600">
                            <CircleCheck className="h-4 w-4" strokeWidth={2.2} />
                            {row.company}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr className="border-t border-line">
                  <td
                    colSpan={colCount}
                    className="px-4 py-6 text-sm text-muted"
                  >
                    {rows.length ? "No requests match these filters." : empty}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
