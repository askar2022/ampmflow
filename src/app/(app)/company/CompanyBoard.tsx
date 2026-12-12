"use client";

import { useState, useTransition } from "react";
import { Eye } from "lucide-react";
import { ChangeRideAssign } from "@/app/(app)/changes/ChangeRideAssign";
import { confirmDiscontinueTransportation } from "@/app/actions/reception";
import type { CompanySchool } from "@/lib/company-access";
import { daycareScheduleLines } from "@/lib/daycare-days";
import type { Trip } from "@/lib/types";

const ACTION_BTN =
  "inline-flex h-10 w-full items-center justify-center gap-2 rounded-[8px] px-3 text-sm font-semibold whitespace-nowrap";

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
  removal?: boolean;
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
  if (/discontinue/i.test(text) || row.removal) {
    return "Discontinue transportation";
  }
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
        className={`${ACTION_BTN} border border-navy/25 bg-white text-navy`}
      >
        <Eye className="h-4 w-4 shrink-0" aria-hidden="true" />
        View Request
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

function ConfirmRemovalButton({ row }: { row: CompanyRequest }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const [done, setDone] = useState(row.changed);
  if (done) {
    return (
      <span className="inline-flex h-10 w-full items-center justify-center rounded-[8px] bg-green px-3 text-sm font-semibold text-white">
        Removed
      </span>
    );
  }
  return (
    <div className="space-y-1">
      <button
        type="button"
        disabled={pending || !row.id}
        onClick={() => {
          if (!row.id) return;
          setError("");
          start(async () => {
            const result = await confirmDiscontinueTransportation({
              requestId: row.id as string,
              studentId: row.studentId,
            });
            if (!result.ok) {
              setError(result.error);
              return;
            }
            setDone(true);
          });
        }}
        className={`${ACTION_BTN} bg-amber-500 text-white disabled:opacity-60`}
      >
        {pending ? "Saving…" : "Confirm Removal"}
      </button>
      {error ? <p className="text-xs font-semibold text-red">{error}</p> : null}
    </div>
  );
}

function RequestActions({
  row,
  desk,
}: {
  row: CompanyRequest;
  desk: CompanyDesk;
}) {
  return (
    <div className="flex w-full flex-col gap-2 md:max-w-[13.5rem]">
      <ViewRequestButton studentName={row.name} email={row.email} />
      {row.removal ? <ConfirmRemovalButton row={row} /> : null}
      {row.removal ? null : (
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
        coordinatorEmail={row.notifyEmails?.coordinatorEmail}
        frontDeskEmail={row.notifyEmails?.frontDeskEmail}
        parentPhone2={row.notifyEmails?.parentPhone2}
        nearbyEnabled
      />
      )}
    </div>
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
  const completedCount = desk.rows.length - openCount;

  return (
    <div className="space-y-6">
      <div>
        <div>
          <h1 className="font-serif text-4xl text-navy">{companyName}</h1>
          <p className="mt-1 text-lg font-semibold text-navy">Open requests</p>
        </div>
        <p className="mt-2 max-w-2xl text-muted">
          What the school asked for — student, request, when it came in, and
          the action to take. Newest on top. Yellow still needs a bus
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
        {desk.rows.length ? (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm font-semibold">
            <span className="text-navy">
              {desk.rows.length} request{desk.rows.length === 1 ? "" : "s"}
            </span>
            <span className="rounded-full bg-[#fff3c4] px-2.5 py-0.5 text-[#8a5a00]">
              {openCount} pending
            </span>
            <span className="rounded-full bg-[#d9f3e6] px-2.5 py-0.5 text-green">
              {completedCount} completed
            </span>
            <span className="text-muted">at {desk.schoolName}</span>
          </div>
        ) : (
          <p className="mt-3 text-sm font-semibold text-navy">
            No requests yet at {desk.schoolName}
          </p>
        )}
      </div>

      {desk.rows.length ? (
        <div className="overflow-hidden rounded-2xl border border-line bg-card">
          <div className="hidden bg-paper text-sm font-bold uppercase tracking-wide text-navy md:grid md:grid-cols-[minmax(8rem,1.1fr)_minmax(10rem,1.6fr)_minmax(8.5rem,auto)_13.5rem]">
            <div className="px-4 py-3">Student</div>
            <div className="px-4 py-3">Request</div>
            <div className="px-4 py-3">Submitted</div>
            <div className="px-4 py-3">Action</div>
          </div>
          {desk.rows.map((row) => {
            const title = requestTitleFor(row);
            const details = requestDetailLines(row);
            return (
              <div
                key={row.id || `${row.studentId}-${row.requestDate}`}
                className={`grid grid-cols-1 gap-3 border-t border-line px-4 py-4 md:grid-cols-[minmax(8rem,1.1fr)_minmax(10rem,1.6fr)_minmax(8.5rem,auto)_13.5rem] md:items-start md:gap-0 ${
                  row.changed ? "row-green" : "row-yellow"
                }`}
              >
                <div className="md:px-4 md:py-1">
                  <div className="font-bold text-navy">{row.name}</div>
                  <div className="mt-0.5 text-sm text-muted">
                    Grade {row.grade || "—"}
                  </div>
                </div>
                <div className="min-w-0 md:px-4 md:py-1">
                  <div className="font-extrabold text-navy">{title}</div>
                  {details.map((line) => (
                    <div
                      key={line}
                      className="mt-1 text-sm font-semibold leading-snug text-navy/85"
                    >
                      {line}
                    </div>
                  ))}
                </div>
                <div className="whitespace-nowrap text-sm font-semibold text-navy md:px-4 md:py-1">
                  <span className="md:hidden">Submitted </span>
                  {row.requestDate || "—"}
                </div>
                <div className="md:px-4 md:py-1">
                  <RequestActions row={row} desk={desk} />
                </div>
              </div>
            );
          })}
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
