"use client";

import { useState } from "react";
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

function requestLabel(row: RequestRecordRow) {
  const kind = (row.kind || row.request || "").trim();
  const detail = (row.detail || "").trim();
  if (kind && detail && detail !== kind) return `${kind} · ${detail}`;
  return kind || detail || "—";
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
        className="min-h-[40px] rounded-full border border-navy/25 bg-white px-4 py-2 text-sm font-semibold text-navy"
      >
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
  const colCount =
    4 + (showTeacher ? 1 : 0) + (showParent ? 1 : 0) + (showDate ? 1 : 0);

  return (
    <div className="overflow-hidden rounded-2xl border border-line bg-card">
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="bg-paper text-base font-bold text-navy">
            <tr>
              <th className="px-4 py-3">Student</th>
              <th>Grade</th>
              {showTeacher ? <th>Teacher</th> : null}
              {showParent ? <th>Parent</th> : null}
              {showDate ? <th>Date</th> : null}
              <th>Request</th>
              <th className="px-4">Company update</th>
            </tr>
          </thead>
          <tbody>
            {rows.length ? (
              rows.map((row) => (
                <tr
                  key={row.id}
                  className={`border-t border-line ${
                    row.waiting ? "row-yellow" : "row-green"
                  }`}
                >
                  <td className="px-4 py-3 font-semibold">{row.name}</td>
                  <td>{row.grade.replace(/^grade\s+/i, "") || "—"}</td>
                  {showTeacher ? <td>{row.teacher || "—"}</td> : null}
                  {showParent ? <td>{row.parent || "—"}</td> : null}
                  {showDate ? (
                    <td className="whitespace-nowrap font-semibold text-navy">
                      {row.requestDate || "—"}
                    </td>
                  ) : null}
                  <td className="max-w-[320px] px-0 py-3 align-top">
                    <div className="font-extrabold text-navy">
                      {requestLabel(row)}
                    </div>
                    {row.view ? (
                      <div className="mt-2">
                        <ViewRequestButton
                          studentName={row.name}
                          view={row.view}
                        />
                      </div>
                    ) : null}
                  </td>
                  <td className="px-4 py-3 align-top font-extrabold text-navy">
                    {row.company}
                  </td>
                </tr>
              ))
            ) : (
              <tr className="border-t border-line">
                <td
                  colSpan={colCount}
                  className="px-4 py-6 text-sm text-muted"
                >
                  {empty}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
