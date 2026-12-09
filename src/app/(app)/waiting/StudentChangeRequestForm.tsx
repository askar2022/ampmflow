"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveReceptionChange } from "@/app/actions/reception";
import { bootstrapWaitingForm } from "@/app/actions/waiting-form";
import {
  WEEKDAY_CODES,
  WEEKDAY_LABELS,
  daycareScheduleSummary,
  type WeekdayCode,
} from "@/lib/daycare-days";
import type { DurationType, Trip } from "@/lib/types";

export type RequestStudent = {
  id: string;
  fullName: string;
  parentPhone: string;
  parentPhone2: string;
  parentEmail: string;
  teacherEmail: string;
  homeAddress: string;
  daycareName: string;
  daycareAddress: string;
  daycarePhone: string;
};

function starterFromStudents(
  students: RequestStudent[],
  initialStudentId: string,
) {
  const selected =
    students.find((row) => row.id === initialStudentId) || null;
  if (!selected) {
    return {
      query: "",
      selectedId: "",
      parentPhone: "",
      parentPhone2: "",
      parentEmail: "",
      teacherEmail: "",
      daycareName: "",
      daycareAddress: "",
      daycarePhone: "",
    };
  }
  return {
    query: selected.fullName,
    selectedId: selected.id,
    parentPhone: selected.parentPhone || "",
    parentPhone2: selected.parentPhone2 || "",
    parentEmail: selected.parentEmail || "",
    teacherEmail: selected.teacherEmail || "",
    daycareName: selected.daycareName || "",
    daycareAddress: selected.daycareAddress || "",
    daycarePhone: selected.daycarePhone || "",
  };
}

function fieldClass(bad: boolean) {
  return `mt-1 w-full rounded-xl border px-3 py-2 font-normal ${
    bad ? "border-red bg-red-50" : "border-line bg-paper"
  }`;
}

export function StudentChangeRequestForm({
  kind,
  students: initialStudents,
  initialStudentId = "",
  busCompanyEmail = "",
  coordinatorEmail = "",
  frontDeskEmail = "",
  canPermanent = false,
  loadRemote = false,
}: {
  kind: "daycare" | "address";
  students: RequestStudent[];
  initialStudentId?: string;
  busCompanyEmail?: string;
  coordinatorEmail?: string;
  frontDeskEmail?: string;
  canPermanent?: boolean;
  /** When true, paint the form first and load roster/emails after. */
  loadRemote?: boolean;
}) {
  const router = useRouter();
  const errorRef = useRef<HTMLParagraphElement>(null);
  const addressRef = useRef<HTMLInputElement>(null);
  const parentEmailRef = useRef<HTMLInputElement>(null);
  const starter = starterFromStudents(initialStudents, initialStudentId);
  const [students, setStudents] = useState(initialStudents);
  const [rosterLoading, setRosterLoading] = useState(
    loadRemote && !initialStudents.length,
  );
  const [query, setQuery] = useState(starter.query);
  const [selectedId, setSelectedId] = useState(starter.selectedId);
  const [trips, setTrips] = useState<Trip[]>(["PM"]);
  const [duration, setDuration] = useState<DurationType>("TODAY");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [confirmPermanent, setConfirmPermanent] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [daycareName, setDaycareName] = useState(starter.daycareName);
  const [daycareAddress, setDaycareAddress] = useState(starter.daycareAddress);
  const [daycarePhone, setDaycarePhone] = useState(starter.daycarePhone);
  const [daycareDays, setDaycareDays] = useState<WeekdayCode[]>([
    "MO",
    "TU",
    "WE",
    "TH",
  ]);
  const [customAddress, setCustomAddress] = useState("");
  const [parentPhone, setParentPhone] = useState(starter.parentPhone);
  const [parentPhone2, setParentPhone2] = useState(starter.parentPhone2);
  const [parentEmail, setParentEmail] = useState(starter.parentEmail);
  const [teacherEmail, setTeacherEmail] = useState(starter.teacherEmail);
  const [companyEmail, setCompanyEmail] = useState(busCompanyEmail);
  const [coordEmail, setCoordEmail] = useState(coordinatorEmail);
  const [deskEmail, setDeskEmail] = useState(frontDeskEmail);
  const [note, setNote] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [tried, setTried] = useState(false);
  const [pending, start] = useTransition();

  useEffect(() => {
    if (!loadRemote) return;
    let cancelled = false;
    setRosterLoading(true);
    bootstrapWaitingForm()
      .then((data) => {
        if (cancelled) return;
        setStudents(data.students);
        setCompanyEmail((current) => current || data.busCompanyEmail);
        setCoordEmail((current) => current || data.coordinatorEmail);
        setDeskEmail((current) => current || data.frontDeskEmail);
        if (initialStudentId) {
          const picked = data.students.find((row) => row.id === initialStudentId);
          if (picked) {
            setSelectedId(picked.id);
            setQuery(picked.fullName);
            setParentPhone(picked.parentPhone || "");
            setParentPhone2(picked.parentPhone2 || "");
            setParentEmail(picked.parentEmail || "");
            setTeacherEmail(picked.teacherEmail || "");
            setDaycareName(picked.daycareName || "");
            setDaycareAddress(picked.daycareAddress || "");
            setDaycarePhone(picked.daycarePhone || "");
          }
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setRosterLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [loadRemote, initialStudentId]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return students.slice(0, 8);
    return students
      .filter((row) => {
        const hay = `${row.fullName} ${row.parentPhone} ${row.homeAddress}`.toLowerCase();
        return hay.includes(q);
      })
      .slice(0, 12);
  }, [query, students]);

  const selected = students.find((row) => row.id === selectedId) || null;

  function choose(student: RequestStudent) {
    setSelectedId(student.id);
    setQuery(student.fullName);
    setParentPhone(student.parentPhone || "");
    setParentPhone2(student.parentPhone2 || "");
    setParentEmail(student.parentEmail || "");
    setTeacherEmail(student.teacherEmail || "");
    setDaycareName(student.daycareName || "");
    setDaycareAddress(student.daycareAddress || "");
    setDaycarePhone(student.daycarePhone || "");
    setCustomAddress("");
    setError("");
    setMessage("");
    setConfirmReplace(false);
    setTried(false);
    window.setTimeout(() => {
      if (kind === "address") addressRef.current?.focus();
    }, 50);
  }

  function toggleTrip(trip: Trip) {
    setTrips((current) => {
      if (current.includes(trip)) {
        return current.filter((item) => item !== trip);
      }
      return [...current, trip];
    });
  }

  function showError(text: string, focus?: HTMLInputElement | null) {
    setError(text);
    window.setTimeout(() => {
      errorRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      focus?.focus();
    }, 30);
  }

  function submitRequest() {
    setTried(true);
    setMessage("");

    if (!selected) {
      showError("Tap Select → next to the student name first.");
      return;
    }
    if (!trips.length) {
      showError("Choose morning, afternoon, or both.");
      return;
    }
    if (kind === "address" && !customAddress.trim()) {
      showError("Enter the new drop-off address.", addressRef.current);
      return;
    }
    if (kind === "daycare" && !daycareName.trim()) {
      showError("Enter the daycare name.");
      return;
    }
    if (kind === "daycare" && !daycareDays.length) {
      showError(
        "Choose which days go to daycare. Other days stay on the current bus or van.",
      );
      return;
    }
    if (!parentPhone.trim()) {
      showError("Primary 1 phone is required.");
      return;
    }
    if (!parentEmail.trim()) {
      showError("Parent email is required.", parentEmailRef.current);
      return;
    }
    if (!teacherEmail.trim()) {
      showError("Teacher email is required.");
      return;
    }
    if (!companyEmail.trim()) {
      showError("Bus company email is required.");
      return;
    }
    if (!coordEmail.trim()) {
      showError("Coordinator email is required.");
      return;
    }
    if (!deskEmail.trim()) {
      showError("Front Desk email is required.");
      return;
    }
    if (duration === "DATE_RANGE" && (!startDate || !endDate)) {
      showError("Choose a start and end date.");
      return;
    }
    if (duration === "PERMANENT" && !confirmPermanent) {
      showError("Check the box to confirm a permanent change.");
      return;
    }

    setError("");
    start(async () => {
      try {
        const result = await Promise.race([
          saveReceptionChange({
            studentId: selected.id,
            destination: kind === "daycare" ? "DAYCARE" : "CUSTOM",
            trips,
            duration,
            startDate,
            endDate,
            customAddress: kind === "address" ? customAddress : "",
            daycareName: kind === "daycare" ? daycareName : "",
            daycareAddress: kind === "daycare" ? daycareAddress : "",
            daycarePhone: kind === "daycare" ? daycarePhone : "",
            daycareDays: kind === "daycare" ? daycareDays : [],
            parentPhone,
            parentPhone2,
            parentEmail,
            teacherEmail,
            busCompanyEmail: companyEmail,
            coordinatorEmail: coordEmail,
            frontDeskEmail: deskEmail,
            note,
            confirmPermanent,
            confirmReplaceChange: confirmReplace,
          }),
          new Promise<never>((_, reject) =>
            window.setTimeout(
              () => reject(new Error("timeout")),
              20000,
            ),
          ),
        ]);
        if (!result.ok) {
          if ("needsConfirm" in result && result.needsConfirm) {
            setConfirmReplace(true);
            showError(result.error);
            return;
          }
          showError(result.error);
          return;
        }
        setMessage(result.message);
        setConfirmReplace(false);
        setTried(false);
        router.refresh();
      } catch (err) {
        showError(
          err instanceof Error && err.message === "timeout"
            ? "That took too long. Check Open requests — it may still have saved — then try again if needed."
            : "Could not send the request. Try again.",
        );
      }
    });
  }

  const title =
    kind === "daycare" ? "Daycare add or change" : "New address";
  const blurb =
    kind === "daycare"
      ? "Select the student, daycare details, and which school days go to daycare. Other days stay on the current bus or van."
      : "Select the student, enter the new drop-off address and parent email, then tap Submit.";

  const missingAddress = tried && kind === "address" && !customAddress.trim();
  const missingParentEmail = tried && !parentEmail.trim();

  return (
    <div className="space-y-4 pb-28">
      <div>
        <Link
          href="/waiting"
          className="text-sm font-semibold text-navy underline-offset-2 hover:underline"
        >
          ← All request types
        </Link>
        <h1 className="mt-2 font-serif text-4xl text-navy">{title}</h1>
        <p className="mt-2 max-w-2xl text-muted">{blurb}</p>
      </div>

      <div className="space-y-4 rounded-2xl border border-line bg-card p-5">
        <label className="block text-sm font-semibold">
          Find student
          <input
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setSelectedId("");
              setError("");
            }}
            placeholder="Name or phone"
            className="mt-1 w-full rounded-xl border border-line bg-paper px-3 py-2 font-normal"
          />
        </label>

        {!selectedId ? (
          <div className="space-y-2">
            <p className="text-sm font-semibold text-amber-900">
              Tap Select → on a student name before Submit will work.
            </p>
            <ul className="max-h-56 overflow-auto rounded-xl border border-line">
              {matches.map((student) => (
                <li key={student.id}>
                  <button
                    type="button"
                    onClick={() => choose(student)}
                    className="flex w-full items-center justify-between gap-3 border-b border-line px-4 py-3 text-left last:border-0 hover:bg-paper"
                  >
                    <span>
                      <span className="block font-semibold text-navy">
                        {student.fullName}
                      </span>
                      <span className="text-sm text-muted">
                        {student.parentPhone || "No phone"} ·{" "}
                        {student.homeAddress || "No address"}
                      </span>
                    </span>
                    <span className="shrink-0 rounded-full bg-navy px-3 py-1.5 text-sm font-semibold text-white">
                      Select →
                    </span>
                  </button>
                </li>
              ))}
              {rosterLoading ? (
                <li className="px-4 py-3 text-sm text-muted">
                  Loading roster…
                </li>
              ) : !matches.length ? (
                <li className="px-4 py-3 text-sm text-muted">
                  No student matches. Check Front Desk roster.
                </li>
              ) : null}
            </ul>
          </div>
        ) : (
          <p className="rounded-xl bg-green-50 px-4 py-3 text-sm font-semibold text-green-900">
            Selected · {selected?.fullName}
            <button
              type="button"
              className="ml-3 font-semibold text-muted underline"
              onClick={() => {
                setSelectedId("");
                setQuery("");
              }}
            >
              Change
            </button>
          </p>
        )}

        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold">Trip</legend>
          <div className="flex flex-wrap gap-2">
            {(["AM", "PM"] as const).map((trip) => (
              <button
                key={trip}
                type="button"
                onClick={() => toggleTrip(trip)}
                className={`rounded-full px-4 py-2 text-sm font-semibold ${
                  trips.includes(trip)
                    ? "bg-navy text-white"
                    : "border border-line bg-paper"
                }`}
              >
                {trip === "AM" ? "Morning" : "Afternoon"}
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold">When</legend>
          <div className="flex flex-wrap gap-2">
            {(
              [
                ["TODAY", "Today"],
                ["DATE_RANGE", "Date range"],
                ...(canPermanent
                  ? ([["PERMANENT", "Permanent"]] as const)
                  : []),
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setDuration(value)}
                className={`rounded-full px-4 py-2 text-sm font-semibold ${
                  duration === value
                    ? "bg-navy text-white"
                    : "border border-line bg-paper"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          {duration === "DATE_RANGE" ? (
            <div className="flex flex-wrap gap-3 pt-1">
              <input
                type="date"
                value={startDate}
                onChange={(event) => setStartDate(event.target.value)}
                className="rounded-xl border border-line bg-paper px-3 py-2"
              />
              <input
                type="date"
                value={endDate}
                onChange={(event) => setEndDate(event.target.value)}
                className="rounded-xl border border-line bg-paper px-3 py-2"
              />
            </div>
          ) : null}
          {duration === "PERMANENT" ? (
            <label className="flex items-center gap-2 pt-1 text-sm">
              <input
                type="checkbox"
                checked={confirmPermanent}
                onChange={(event) => setConfirmPermanent(event.target.checked)}
              />
              Confirm this is the new regular plan
            </label>
          ) : null}
        </fieldset>

        {kind === "daycare" ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm font-semibold">
              Daycare name
              <input
                value={daycareName}
                onChange={(event) => setDaycareName(event.target.value)}
                className={fieldClass(tried && !daycareName.trim())}
              />
            </label>
            <label className="block text-sm font-semibold">
              Daycare phone
              <input
                value={daycarePhone}
                onChange={(event) => setDaycarePhone(event.target.value)}
                className="mt-1 w-full rounded-xl border border-line bg-paper px-3 py-2 font-normal"
              />
            </label>
            <label className="block text-sm font-semibold sm:col-span-2">
              Daycare address
              <input
                value={daycareAddress}
                onChange={(event) => setDaycareAddress(event.target.value)}
                className="mt-1 w-full rounded-xl border border-line bg-paper px-3 py-2 font-normal"
              />
            </label>
            <fieldset className="sm:col-span-2">
              <legend className="text-sm font-semibold">
                Select daycare days
              </legend>
              <p className="mt-1 text-sm text-muted">
                Check each day the student goes to daycare. Days left unchecked
                stay on their current bus or van (home).
              </p>
              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {WEEKDAY_CODES.map((day) => {
                  const on = daycareDays.includes(day);
                  return (
                    <label
                      key={day}
                      className={`flex min-h-[48px] cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 text-sm font-semibold ${
                        on
                          ? "border-navy bg-navy text-white"
                          : "border-line bg-paper text-navy"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={() =>
                          setDaycareDays((current) =>
                            on
                              ? current.filter((item) => item !== day)
                              : [...current, day],
                          )
                        }
                        className="h-4 w-4 accent-teal"
                      />
                      {WEEKDAY_LABELS[day]}
                    </label>
                  );
                })}
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setDaycareDays(["MO", "TU", "WE", "TH", "FR"])
                  }
                  className="rounded-full border border-line px-3 py-1.5 text-xs font-semibold"
                >
                  All school days
                </button>
                <button
                  type="button"
                  onClick={() => setDaycareDays(["MO", "TU", "WE", "TH"])}
                  className="rounded-full border border-line px-3 py-1.5 text-xs font-semibold"
                >
                  Mon–Thu only
                </button>
                <button
                  type="button"
                  onClick={() => setDaycareDays([])}
                  className="rounded-full border border-line px-3 py-1.5 text-xs font-semibold"
                >
                  Clear
                </button>
              </div>
              {tried && !daycareDays.length ? (
                <p className="mt-2 text-sm text-red">
                  Choose at least one daycare day.
                </p>
              ) : null}
              {daycareDays.length ? (
                <p className="mt-2 text-sm font-semibold text-navy">
                  {daycareScheduleSummary({
                    daycareDays,
                    daycareName: daycareName || "Daycare",
                    currentRide: "current bus/van",
                  })}
                </p>
              ) : null}
            </fieldset>
          </div>
        ) : (
          <label className="block text-sm font-semibold">
            New address
            <input
              ref={addressRef}
              value={customAddress}
              onChange={(event) => setCustomAddress(event.target.value)}
              placeholder="Street, city, state, zip"
              className={fieldClass(missingAddress)}
            />
            {missingAddress ? (
              <span className="mt-1 block text-sm text-red">
                Required — type the new drop-off address.
              </span>
            ) : null}
          </label>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm font-semibold">
            Primary 1 phone
            <input
              value={parentPhone}
              onChange={(event) => setParentPhone(event.target.value)}
              className={fieldClass(tried && !parentPhone.trim())}
            />
          </label>
          <label className="block text-sm font-semibold">
            Parent email
            <input
              ref={parentEmailRef}
              type="email"
              value={parentEmail}
              onChange={(event) => setParentEmail(event.target.value)}
              className={fieldClass(missingParentEmail)}
            />
            {missingParentEmail ? (
              <span className="mt-1 block text-sm text-red">
                Required — enter parent email.
              </span>
            ) : null}
          </label>
          <label className="block text-sm font-semibold">
            Teacher email
            <input
              type="email"
              value={teacherEmail}
              onChange={(event) => setTeacherEmail(event.target.value)}
              className={fieldClass(tried && !teacherEmail.trim())}
            />
          </label>
          <label className="block text-sm font-semibold">
            Bus company email
            <input
              type="email"
              value={companyEmail}
              onChange={(event) => setCompanyEmail(event.target.value)}
              className="mt-1 w-full rounded-xl border border-line bg-paper px-3 py-2 font-normal"
            />
          </label>
          <label className="block text-sm font-semibold">
            Coordinator email
            <input
              type="email"
              value={coordEmail}
              onChange={(event) => setCoordEmail(event.target.value)}
              className="mt-1 w-full rounded-xl border border-line bg-paper px-3 py-2 font-normal"
            />
          </label>
          <label className="block text-sm font-semibold">
            Front Desk email
            <input
              type="email"
              value={deskEmail}
              onChange={(event) => setDeskEmail(event.target.value)}
              className="mt-1 w-full rounded-xl border border-line bg-paper px-3 py-2 font-normal"
            />
          </label>
          <label className="block text-sm font-semibold sm:col-span-2">
            Note (optional)
            <input
              value={note}
              onChange={(event) => setNote(event.target.value)}
              className="mt-1 w-full rounded-xl border border-line bg-paper px-3 py-2 font-normal"
            />
          </label>
        </div>

        {confirmReplace ? (
          <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
            This student already has a change. Submit again to replace it, or
            cancel.
          </p>
        ) : null}
        {error ? (
          <p
            ref={errorRef}
            className="rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red"
          >
            {error}
          </p>
        ) : null}
        {message ? (
          <p className="rounded-xl bg-green-50 px-3 py-2 text-sm text-green-900">
            {message}
          </p>
        ) : null}
      </div>

      {/* Sticky bar so Submit is always tappable above the phone home area */}
      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-card/95 px-4 py-3 backdrop-blur sm:px-6">
        <div className="mx-auto flex max-w-[1100px] flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={submitRequest}
            disabled={pending}
            className="min-h-[48px] min-w-[160px] rounded-full bg-navy px-6 text-base font-semibold text-white disabled:opacity-60"
          >
            {pending
              ? "Sending…"
              : confirmReplace
                ? "Yes, replace change"
                : "Submit request"}
          </button>
          {!selectedId ? (
            <span className="text-sm font-semibold text-amber-900">
              Select a student first
            </span>
          ) : missingAddress || missingParentEmail ? (
            <span className="text-sm font-semibold text-red">
              Fill the red fields, then tap Submit again
            </span>
          ) : (
            <span className="text-sm text-muted">
              Ready for {selected?.fullName}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
