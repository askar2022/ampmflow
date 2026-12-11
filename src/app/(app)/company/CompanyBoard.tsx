"use client";

import { useState } from "react";
import { ChangeRideAssign } from "@/app/(app)/changes/ChangeRideAssign";
import type { CompanySchool } from "@/lib/company-access";
import { daycareScheduleLines } from "@/lib/daycare-days";
import type { Trip } from "@/lib/types";

export type CompanyRequest = {
  id?: string;
  studentId: string;
  name: string;
  grade: string;
  teacher: string;
  parent: string;
  /** Short title for the Request column. */
  requestTitle?: string;
  request: string;
  /** Daycare weekday schedule from the school request, when present. */
  daycareSchedule?: string;
  daycareDays?: Array<"MO" | "TU" | "WE" | "TH" | "FR">;
  sitting?: string;
  requestDate?: string;
  requestDateKey?: string;
  effectiveDate?: string;
  email: { subject: string; body: string };
  trips: Trip[];
  changed: boolean;
  /** Exact emails the school typed on this request (when stored). */
  notifyEmails?: {
    parentEmail: string;
    parentPhone: string;
    parentPhone2: string;
    teacherEmail: string;
    busCompanyEmail: string;
    coordinatorEmail: string;
    frontDeskEmail: string;
  };
};

function requestTitleFor(row: CompanyRequest) {
  if (row.requestTitle) return row.requestTitle;
  const text = row.request || "";
  if (/daycare/i.test(text) || row.daycareDays?.length || row.daycareSchedule) {
    return "Daycare drop-off change";
  }
  if (/new student|new route|request for route/i.test(text)) {
    return "New student transportation";
  }
  if (/address|new address/i.test(text)) {
    return "New address";
  }
  return text.split("·")[0]?.trim() || "Transportation request";
}

function requestDetailLines(row: CompanyRequest) {
  const lines: string[] = [];
  if (row.daycareDays?.length) {
    lines.push(
      ...daycareScheduleLines({
        daycareDays: row.daycareDays,
        currentRide: "same bus or van",
      }),
    );
  } else if (row.daycareSchedule) {
    lines.push(row.daycareSchedule);
  } else if (row.request && row.request !== requestTitleFor(row)) {
    const rest = row.request.replace(requestTitleFor(row), "").replace(/^[\s·\-]+/, "");
    if (rest) lines.push(rest);
  }
  if (row.sitting && !lines.some((line) => line.includes(row.sitting || ""))) {
    lines.push(row.sitting);
  }
  return lines.slice(0, 3);
}

function ViewRequestButton({
  studentName,
  email,
}: {
  studentName: string;
  email: { subject: string; body: string };
}) {
  const [open, setOpen] = useState(false);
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
          aria-labelledby={`email-${studentName}`}
          onClick={() => setOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl bg-card p-6 shadow-lg"
            onClick={(event) => event.stopPropagation()}
          >
            <h3
              id={`email-${studentName}`}
              className="font-serif text-3xl text-navy"
            >
              Request from the school
            </h3>
            <p className="mt-2 text-sm font-semibold text-navy">{email.subject}</p>
            <div className="mt-4 max-h-[50vh] overflow-auto rounded-xl border border-line bg-paper px-3 py-3 text-sm font-normal leading-6 text-muted">
              {email.body.split("\n").map((line, index) => (
                <div
                  key={`${index}-${line}`}
                  className={
                    /^(Requested change:|Address:|Daycare address:|AM pickup:|PM pickup:)/.test(
                      line,
                    )
                      ? "font-extrabold text-navy"
                      : "font-normal"
                  }
                >
                  {line || "\u00a0"}
                </div>
              ))}
            </div>
            <p className="mt-3 text-sm text-muted">
              Parent and teacher details stay with the school email. Use Assign
              to set the bus or van.
            </p>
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

export type CompanyDesk = {
  schoolId: string;
  schoolName: string;
  buses: string[];
  vans: { id: string; name: string }[];
  aimSchool?: boolean;
  hideVan?: boolean;
  rows: CompanyRequest[];
};

export function CompanyBoard({
  companyName,
  schools,
  schoolId,
  desks,
}: {
  companyName: string;
  schools: CompanySchool[];
  schoolId: string;
  desks: CompanyDesk[];
}) {
  const [selectedId, setSelectedId] = useState(schoolId);
  const desk =
    desks.find((item) => item.schoolId === selectedId) || desks[0];
  if (!desk) return null;

  function chooseSchool(id: string) {
    if (id === selectedId) return;
    window.location.assign(`/company?school=${id}`);
  }

  const openCount = desk.rows.filter((row) => !row.changed).length;

  return (
    <div className="space-y-6">
      <div>
        <div>
          <h1 className="font-serif text-4xl text-navy">{companyName}</h1>
          <p className="mt-1 text-lg font-semibold text-navy">Open requests</p>
        </div>
        <p className="mt-2 max-w-2xl text-muted">
          What the school asked for — student, request, when it came in, and
          status. Newest on top. Yellow still needs a bus
          {desk.aimSchool ? " (Bus 4, Bus 5, or the 3rd bus)" : ""}
          ; green already has your update.
        </p>
        <label className="mt-4 block max-w-md text-sm font-semibold text-navy">
          School
          <select
            value={desk.schoolId}
            onChange={(event) => chooseSchool(event.target.value)}
            className="mt-2 block min-h-[44px] w-full rounded-[12px] border border-line bg-white px-3"
          >
            {schools.map((school) => (
              <option key={school.id} value={school.id}>
                {school.name}
              </option>
            ))}
          </select>
        </label>
        <p className="mt-3 text-sm font-semibold text-navy">
          {desk.rows.length
            ? `${openCount} still open · ${desk.rows.length} request${desk.rows.length === 1 ? "" : "s"} at ${desk.schoolName}`
            : `No requests yet at ${desk.schoolName}`}
        </p>
      </div>

      {desk.rows.length ? (
        <div className="overflow-hidden rounded-2xl border border-line bg-card">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="bg-paper text-sm font-bold uppercase tracking-wide text-navy">
                <tr>
                  <th className="px-4 py-3">Student</th>
                  <th className="px-4 py-3">Request</th>
                  <th className="px-4 py-3">Submitted</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Action</th>
                </tr>
              </thead>
              <tbody>
                {desk.rows.map((row) => {
                  const title = requestTitleFor(row);
                  const details = requestDetailLines(row);
                  return (
                    <tr
                      key={row.id || `${row.studentId}-${row.requestDate}`}
                      className={`border-t border-line ${
                        row.changed ? "row-green" : "row-yellow"
                      }`}
                    >
                      <td className="px-4 py-4 align-top">
                        <div className="font-bold text-navy">{row.name}</div>
                        <div className="mt-0.5 text-sm text-muted">
                          Grade {row.grade || "—"}
                        </div>
                      </td>
                      <td className="max-w-[340px] px-4 py-4 align-top">
                        <div className="font-extrabold text-navy">{title}</div>
                        {details.map((line) => (
                          <div
                            key={line}
                            className="mt-1 text-sm font-semibold leading-snug text-navy/85"
                          >
                            {line}
                          </div>
                        ))}
                      </td>
                      <td className="whitespace-nowrap px-4 py-4 align-top font-semibold text-navy">
                        {row.requestDate || "—"}
                      </td>
                      <td className="px-4 py-4 align-top">
                        <span
                          className={`inline-flex min-h-[32px] items-center rounded-full px-3 text-sm font-bold ${
                            row.changed
                              ? "bg-green text-white"
                              : "bg-yellow text-white"
                          }`}
                        >
                          {row.changed ? "Changed" : "Needs update"}
                        </span>
                      </td>
                      <td className="px-4 py-4 align-top">
                        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                          <ViewRequestButton
                            studentName={row.name}
                            email={row.email}
                          />
                          <ChangeRideAssign
                            requestId={row.id}
                            studentId={row.studentId}
                            studentName={row.name}
                            grade={row.grade}
                            request={row.request}
                            daycareSchedule={row.daycareSchedule}
                            daycareDays={row.daycareDays}
                            sitting={row.sitting}
                            effectiveDate={row.effectiveDate}
                            buses={desk.buses}
                            vans={desk.vans}
                            hideVan={desk.hideVan ?? desk.aimSchool}
                            companyAssigned={row.changed}
                            defaultTrips={row.trips}
                            parentEmail={row.notifyEmails?.parentEmail}
                            parentPhone={row.notifyEmails?.parentPhone}
                            teacherEmail={row.notifyEmails?.teacherEmail}
                            busCompanyEmail={row.notifyEmails?.busCompanyEmail}
                            coordinatorEmail={
                              row.notifyEmails?.coordinatorEmail
                            }
                            frontDeskEmail={row.notifyEmails?.frontDeskEmail}
                            parentPhone2={row.notifyEmails?.parentPhone2}
                            nearbyEnabled
                          />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="rounded-2xl border border-line bg-card px-4 py-6 text-sm text-muted">
          When {desk.schoolName} sends a route, daycare, or new address request,
          it stays on this list permanently — newest on top.
        </div>
      )}
    </div>
  );
}
