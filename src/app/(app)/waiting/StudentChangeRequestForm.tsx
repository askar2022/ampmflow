"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  reviseReceptionChange,
  saveReceptionChange,
} from "@/app/actions/reception";
import {
  bootstrapWaitingEmails,
  loadEditableRequest,
  loadWaitingSiblings,
  loadWaitingStudent,
  type EditableRequestDraft,
  type WaitingRequestStudent,
} from "@/app/actions/waiting-form";
import {
  NotificationRecipients,
  type TeacherNotice,
  RequestWizardFrame,
  StudentSearch,
  choiceClass,
  fieldClass,
  type NotifyDraft,
} from "@/components/RequestWizard";
import { formatPhonePlus } from "@/lib/phone-format";
import {
  WEEKDAY_CODES,
  WEEKDAY_LABELS,
  WEEKDAY_SHORT,
  daycareScheduleSummary,
  homeDaysFromDaycare,
  type WeekdayCode,
} from "@/lib/daycare-days";
import type { DurationType, Trip } from "@/lib/types";

const DAYCARE_STEPS = [
  "Select student",
  "Daycare information",
  "Days & schedule",
  "Review & submit",
];
const ADDRESS_STEPS = [
  "Select student",
  "New address",
  "Trip & effective date",
  "Review & submit",
];

export function StudentChangeRequestForm({
  kind,
  initialStudentId = "",
  editRequestId = "",
  canPermanent = false,
}: {
  kind: "daycare" | "address";
  students?: WaitingRequestStudent[];
  initialStudentId?: string;
  editRequestId?: string;
  busCompanyEmail?: string;
  coordinatorEmail?: string;
  frontDeskEmail?: string;
  canPermanent?: boolean;
  loadRemote?: boolean;
}) {
  const router = useRouter();
  const submitting = useRef(false);
  const steps = kind === "daycare" ? DAYCARE_STEPS : ADDRESS_STEPS;
  const [step, setStep] = useState(1);
  const [selected, setSelected] = useState<WaitingRequestStudent | null>(null);
  const [siblings, setSiblings] = useState<WaitingRequestStudent[]>([]);
  const [includedIds, setIncludedIds] = useState<string[]>([]);
  const [trips, setTrips] = useState<Trip[]>(kind === "daycare" ? ["PM"] : ["PM"]);
  const [duration, setDuration] = useState<DurationType>(
    kind === "daycare" ? "PERMANENT" : "TODAY",
  );
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [confirmPermanent, setConfirmPermanent] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [daycareName, setDaycareName] = useState("");
  const [daycareAddress, setDaycareAddress] = useState("");
  const [daycarePhone, setDaycarePhone] = useState("");
  const [daycareDays, setDaycareDays] = useState<WeekdayCode[]>([
    "MO",
    "TU",
    "WE",
    "TH",
  ]);
  const [customAddress, setCustomAddress] = useState("");
  const [teacherEdits, setTeacherEdits] = useState<Record<string, string>>({});
  const [notify, setNotify] = useState<NotifyDraft>({
    parentEmail: "",
    parentPhone: "",
    parentPhone2: "",
    teacherEmail: "",
    busCompanyEmail: "",
    coordinatorEmail: "",
    frontDeskEmail: "",
  });
  const [note, setNote] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const [editReady, setEditReady] = useState(!editRequestId);
  const editing = Boolean(editRequestId);

  useEffect(() => {
    let cancelled = false;
    bootstrapWaitingEmails()
      .then((emails) => {
        if (cancelled) return;
        setNotify((current) => ({
          ...current,
          busCompanyEmail: current.busCompanyEmail || emails.busCompanyEmail,
          coordinatorEmail: current.coordinatorEmail || emails.coordinatorEmail,
          frontDeskEmail: current.frontDeskEmail || emails.frontDeskEmail,
        }));
      })
      .catch(() => undefined);
    if (initialStudentId) {
      loadWaitingStudent(initialStudentId)
        .then((row) => {
          if (!cancelled && row) choose(row);
        })
        .catch(() => undefined);
    }
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialStudentId]);

  useEffect(() => {
    if (!editRequestId) return;
    let cancelled = false;
    loadEditableRequest(editRequestId)
      .then(async (draft) => {
        if (cancelled) return;
        if (draft && "closed" in draft) {
          setError(
            "The bus company already assigned this request. It can no longer be edited.",
          );
          setEditReady(true);
          return;
        }
        if (!draft || draft.kind !== kind) {
          setError(
            "This request could not be opened. Go back and try Edit request again.",
          );
          setEditReady(true);
          return;
        }
        const loaded = draft.studentId
          ? await loadWaitingStudent(draft.studentId).catch(() => null)
          : null;
        if (cancelled) return;
        const student = studentFromDraft(draft, loaded);
        const family = student.id
          ? await loadWaitingSiblings(student.id).catch(() => [student])
          : [student];
        const extra: WaitingRequestStudent[] = [];
        for (const id of draft.siblingIds) {
          if (!id || id === student.id || family.some((row) => row.id === id)) {
            continue;
          }
          const row = await loadWaitingStudent(id).catch(() => null);
          if (row) extra.push(row);
        }
        if (cancelled) return;
        const shown = family.some((row) => row.id === student.id)
          ? family
          : [student, ...family];
        setSelected(student);
        setSiblings([...shown, ...extra]);
        setIncludedIds(
          [draft.studentId, ...draft.siblingIds].filter(Boolean),
        );
        setTrips(draft.trips.length ? draft.trips : ["PM"]);
        setDuration(draft.duration);
        setStartDate(draft.startDate);
        setEndDate(draft.endDate);
        setConfirmPermanent(draft.duration === "PERMANENT");
        setDaycareName(draft.daycareName);
        setDaycareAddress(draft.daycareAddress);
        setDaycarePhone(draft.daycarePhone);
        setDaycareDays(draft.daycareDays.length ? draft.daycareDays : []);
        setCustomAddress(draft.customAddress);
        setNote(draft.note);
        if (draft.teacherEmail && draft.studentId) {
          setTeacherEdits({ [draft.studentId]: draft.teacherEmail });
        }
        setNotify((current) => ({
          ...current,
          parentEmail: draft.parentEmail || current.parentEmail,
          parentPhone: formatPhonePlus(draft.parentPhone || current.parentPhone),
          parentPhone2: formatPhonePlus(
            draft.parentPhone2 || current.parentPhone2 || "",
          ),
          teacherEmail: draft.teacherEmail || current.teacherEmail,
          busCompanyEmail: draft.busCompanyEmail || current.busCompanyEmail,
          coordinatorEmail: draft.coordinatorEmail || current.coordinatorEmail,
          frontDeskEmail: draft.frontDeskEmail || current.frontDeskEmail,
        }));
        setEditReady(true);
      })
      .catch(() => {
        if (!cancelled) {
          setError(
            "This request can no longer be edited. The bus company already assigned it.",
          );
          setEditReady(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [editRequestId, kind]);

  function studentFromDraft(
  draft: EditableRequestDraft,
  loaded: WaitingRequestStudent | null,
): WaitingRequestStudent {
  if (loaded) return loaded;
  const fullName = `${draft.firstName} ${draft.lastName}`.trim() || "Student";
  return {
    id: draft.studentId,
    fullName,
    grade: draft.grade || "—",
    teacherName: draft.teacherName,
    parentPhone: draft.parentPhone,
    parentPhone2: draft.parentPhone2,
    parentEmail: draft.parentEmail,
    teacherEmail: draft.teacherEmail,
    homeAddress: draft.address || draft.customAddress || "",
    daycareName: draft.daycareName,
    daycareAddress: draft.daycareAddress,
    daycarePhone: draft.daycarePhone,
    amLabel: "—",
    pmLabel: "—",
  };
}

function choose(student: WaitingRequestStudent) {
    setSelected(student);
    setSiblings([]);
    setIncludedIds([student.id]);
    setTeacherEdits({});
    if (kind === "daycare") {
      loadWaitingSiblings(student.id)
        .then((rows) => {
          const family = rows.length ? rows : [student];
          setSiblings(family);
          setIncludedIds(family.map((row) => row.id));
        })
        .catch(() => {
          setSiblings([student]);
          setIncludedIds([student.id]);
        });
    }
    setNotify((current) => ({
      ...current,
      parentPhone: formatPhonePlus(student.parentPhone || ""),
      parentPhone2: formatPhonePlus(student.parentPhone2 || ""),
      parentEmail: student.parentEmail || "",
      teacherEmail: student.teacherEmail || "",
    }));
    setDaycareName(student.daycareName || "");
    setDaycareAddress(student.daycareAddress || "");
    setDaycarePhone(student.daycarePhone || "");
    setCustomAddress("");
    setError("");
    setMessage("");
    setConfirmReplace(false);
  }

  function teacherRows(): TeacherNotice[] {
    const pool = siblings.length ? siblings : selected ? [selected] : [];
    const wanted = new Set(
      includedIds.length ? includedIds : selected ? [selected.id] : [],
    );
    const rows = pool.filter((row) => wanted.has(row.id));
    const students = rows.length ? rows : selected ? [selected] : [];
    return students.map((row) => ({
      id: row.id,
      studentName: row.fullName,
      teacherName: row.teacherName || "",
      email:
        teacherEdits[row.id] !== undefined
          ? teacherEdits[row.id]
          : row.teacherEmail || "",
      fromRecord:
        teacherEdits[row.id] === undefined && Boolean(row.teacherEmail?.trim()),
    }));
  }

  function toggleTrip(trip: Trip) {
    setTrips((current) => {
      if (current.includes(trip)) {
        return current.filter((item) => item !== trip);
      }
      return [...current, trip];
    });
  }

  function validate(current: number) {
    if (current === 1 && !selected) return "Select a student first.";
    if (current === 1 && kind === "daycare" && !includedIds.length) {
      return "Choose at least one student for this daycare request.";
    }
    if (current === 2 && kind === "daycare" && !daycareName.trim()) {
      return "Enter the daycare name.";
    }
    if (current === 2 && kind === "daycare" && !daycareAddress.trim()) {
      return "Enter the daycare address.";
    }
    if (current === 2 && kind === "address" && !customAddress.trim()) {
      return "Enter the new drop-off address.";
    }
    if (current === 3) {
      if (!trips.length) return "Choose morning, afternoon, or both.";
      if (kind === "daycare" && !daycareDays.length) {
        return "Choose which days go to daycare.";
      }
      if (duration === "DATE_RANGE" && (!startDate || !endDate)) {
        return "Choose a start and end date.";
      }
      if (duration === "PERMANENT" && !confirmPermanent) {
        return "Check the box to confirm a permanent change.";
      }
    }
    if (current === 4) {
      if (!notify.parentPhone.trim()) return "Primary 1 phone is required.";
      if (kind === "daycare") {
        const missingTeacher = teacherRows().find((row) => !row.email.trim());
        if (missingTeacher) {
          return `Add a teacher email for ${missingTeacher.studentName}.`;
        }
      } else if (!notify.teacherEmail.trim()) {
        return "Teacher email is required.";
      }
      if (!notify.busCompanyEmail.trim()) {
        return "Bus company email is required.";
      }
      if (!notify.coordinatorEmail.trim()) {
        return "Family engagement email is required.";
      }
    }
    return "";
  }

  function goNext() {
    const problem = validate(step);
    if (problem) {
      setError(problem);
      return;
    }
    setError("");
    if (step < 4) {
      setStep((value) => value + 1);
      return;
    }
    if (!selected || submitting.current || pending) return;
    submitting.current = true;
    start(async () => {
      try {
        const requestInput = {
            studentId: selected.id,
            siblingIds:
              kind === "daycare"
                ? includedIds.filter((id) => id !== selected.id)
                : undefined,
            destination: kind === "daycare" ? "DAYCARE" as const : "CUSTOM" as const,
            trips,
            duration,
            startDate,
            endDate,
            customAddress: kind === "address" ? customAddress : "",
            daycareName: kind === "daycare" ? daycareName : "",
            daycareAddress: kind === "daycare" ? daycareAddress : "",
            daycarePhone: kind === "daycare" ? daycarePhone : "",
            daycareDays: kind === "daycare" ? daycareDays : [],
            parentPhone: notify.parentPhone,
            parentPhone2: notify.parentPhone2,
            parentEmail: notify.parentEmail,
            teacherEmail:
              kind === "daycare"
                ? teacherRows().find((row) => row.id === selected.id)?.email ||
                  notify.teacherEmail
                : notify.teacherEmail,
            teacherByStudent:
              kind === "daycare"
                ? Object.fromEntries(
                    teacherRows().map((row) => [row.id, row.email]),
                  )
                : undefined,
            busCompanyEmail: notify.busCompanyEmail,
            coordinatorEmail: notify.coordinatorEmail,
            frontDeskEmail: notify.frontDeskEmail,
            note,
            confirmPermanent,
            confirmReplaceChange: confirmReplace,
          };
        const result = await Promise.race([
          editRequestId
            ? reviseReceptionChange({ ...requestInput, requestId: editRequestId })
            : saveReceptionChange(requestInput),
          new Promise<never>((_, reject) =>
            window.setTimeout(
              () => reject(new Error("timeout")),
              Math.min(120000, Math.max(20000, includedIds.length * 20000)),
            ),
          ),
        ]);
        submitting.current = false;
        if (!result.ok) {
          if ("needsConfirm" in result && result.needsConfirm) {
            setConfirmReplace(true);
            setError(result.error);
            return;
          }
          setError(result.error);
          return;
        }
        setMessage(result.message);
        setConfirmReplace(false);
        if (editRequestId) {
          router.push("/changes");
          return;
        }
        router.refresh();
      } catch (err) {
        submitting.current = false;
        setError(
          err instanceof Error && err.message === "timeout"
            ? "That took too long. Check Open requests — it may still have saved — then try again if needed."
            : "Could not send the request. Try again.",
        );
      }
    });
  }

  const homeDays = homeDaysFromDaycare(daycareDays);
  const title = kind === "daycare" ? "Daycare add or change" : "New address";

  return (
    <div className="space-y-4">
      <div>
        <Link
          href={editing ? "/changes" : "/waiting"}
          className="text-sm font-semibold text-navy underline-offset-2 hover:underline"
        >
          {editing ? "← Open requests" : "← All request types"}
        </Link>
        <h1 className="mt-2 font-serif text-4xl text-navy">{title}</h1>
        {editing ? (
          <p className="mt-2 max-w-2xl text-muted">
            Correct any step, then submit. This updates the request already
            sent. A new request is not created.
          </p>
        ) : null}
      </div>

      <RequestWizardFrame
        title={title}
        step={step}
        steps={steps}
        error={error}
        message={message}
        backLabel={step === 1 ? "Cancel" : "Back"}
        nextLabel={
          pending
            ? "Saving…"
            : !editReady
              ? "Loading…"
            : confirmReplace && step === 4
              ? "Yes, replace change"
              : step === 4
                ? editing
                  ? "Save request"
                  : "Submit request"
                : "Continue"
        }
        nextDisabled={pending || !editReady}
        onBack={() => {
          setError("");
          if (step === 1) {
            router.push(editing ? "/changes" : "/waiting");
            return;
          }
          setStep((value) => value - 1);
        }}
        onNext={goNext}
      >
        {step === 1 ? (
          <>
          <StudentSearch
            selected={selected}
            onSelect={(student) => {
              if (student) {
                const keepDaycare = editing
                  ? {
                      daycareName,
                      daycareAddress,
                      daycarePhone,
                      daycareDays,
                      customAddress,
                      trips,
                      duration,
                      notify,
                    }
                  : null;
                choose(student);
                if (keepDaycare) {
                  setDaycareName(keepDaycare.daycareName);
                  setDaycareAddress(keepDaycare.daycareAddress);
                  setDaycarePhone(keepDaycare.daycarePhone);
                  setDaycareDays(keepDaycare.daycareDays);
                  setCustomAddress(keepDaycare.customAddress);
                  setTrips(keepDaycare.trips);
                  setDuration(keepDaycare.duration);
                  setNotify(keepDaycare.notify);
                }
              } else {
                setSelected(null);
                setSiblings([]);
                setIncludedIds([]);
              }
            }}
            extra={(student) => (
              <p className="mt-1 text-sm text-navy">
                AM {student.amLabel} · PM {student.pmLabel}
              </p>
            )}
          />
          {kind === "daycare" && selected && siblings.length > 1 ? (
            <div className="mt-4 rounded-2xl border border-line bg-paper px-4 py-3">
              <p className="font-semibold text-navy">
                This family has {siblings.length} students
              </p>
              <p className="mt-1 text-sm text-muted">
                Check every student who needs this daycare. One request covers
                the family.
              </p>
              <ul className="mt-3 space-y-2">
                {siblings.map((row) => {
                  const on = includedIds.includes(row.id);
                  return (
                    <li key={row.id}>
                      <label className="flex cursor-pointer items-start gap-2 text-sm">
                        <input
                          type="checkbox"
                          checked={on}
                          onChange={() =>
                            setIncludedIds((current) =>
                              on
                                ? current.filter((id) => id !== row.id)
                                : [...current, row.id],
                            )
                          }
                          className="mt-1"
                        />
                        <span>
                          <span className="font-semibold text-navy">
                            {row.fullName}
                          </span>
                          <span className="block text-muted">
                            Grade {row.grade.replace(/^grade\s+/i, "") || "—"}
                            {row.teacherName ? ` · ${row.teacherName}` : ""}
                            {` · AM ${row.amLabel} · PM ${row.pmLabel}`}
                          </span>
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}
          </>
        ) : null}

        {step === 2 && kind === "daycare" ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm font-semibold">
              Daycare name *
              <input
                value={daycareName}
                onChange={(event) => setDaycareName(event.target.value)}
                className={fieldClass()}
              />
            </label>
            <label className="text-sm font-semibold">
              Daycare phone
              <input
                value={daycarePhone}
                onChange={(event) => setDaycarePhone(event.target.value)}
                className={fieldClass()}
              />
            </label>
            <label className="text-sm font-semibold sm:col-span-2">
              Daycare address *
              <input
                value={daycareAddress}
                onChange={(event) => setDaycareAddress(event.target.value)}
                className={fieldClass()}
              />
            </label>
          </div>
        ) : null}

        {step === 2 && kind === "address" ? (
          <div className="space-y-3">
            {selected?.homeAddress ? (
              <p className="rounded-xl border border-line bg-paper px-4 py-3 text-sm">
                Current address · {selected.homeAddress}
              </p>
            ) : null}
            <label className="block text-sm font-semibold">
              New address *
              <input
                value={customAddress}
                onChange={(event) => setCustomAddress(event.target.value)}
                placeholder="Street, city, state, zip"
                className={fieldClass()}
              />
            </label>
          </div>
        ) : null}

        {step === 3 ? (
          <div className="space-y-5">
            <div>
              <h4 className="font-semibold text-navy">Select trip</h4>
              <div className="mt-2 grid grid-cols-2 gap-2">
                {(["AM", "PM"] as const).map((trip) => (
                  <button
                    key={trip}
                    type="button"
                    onClick={() => toggleTrip(trip)}
                    className={choiceClass(trips.includes(trip))}
                  >
                    {trip === "AM" ? "Morning" : "Afternoon"}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <h4 className="font-semibold text-navy">When</h4>
              <div
                className={`mt-2 grid gap-2 ${
                  kind === "daycare" ? "grid-cols-2" : "grid-cols-3"
                }`}
              >
                {(kind === "daycare"
                  ? ([
                      ["PERMANENT", "Permanent"],
                      ["DATE_RANGE", "Date range"],
                    ] as const)
                  : ([
                      ["TODAY", "Today"],
                      ["DATE_RANGE", "Date range"],
                      ...(canPermanent
                        ? ([["PERMANENT", "Permanent"]] as const)
                        : []),
                    ] as const)
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setDuration(value)}
                    className={choiceClass(duration === value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {duration === "DATE_RANGE" ? (
                <div className="mt-3 flex flex-wrap gap-3">
                  <input
                    type="date"
                    value={startDate}
                    onChange={(event) => setStartDate(event.target.value)}
                    className={fieldClass()}
                  />
                  <input
                    type="date"
                    value={endDate}
                    onChange={(event) => setEndDate(event.target.value)}
                    className={fieldClass()}
                  />
                </div>
              ) : null}
              {duration === "PERMANENT" ? (
                <label className="mt-3 flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={confirmPermanent}
                    onChange={(event) =>
                      setConfirmPermanent(event.target.checked)
                    }
                  />
                  Confirm this is the new regular plan
                </label>
              ) : null}
            </div>
            {kind === "daycare" ? (
              <div>
                <h4 className="font-semibold text-navy">Daycare days</h4>
                <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-5">
                  {WEEKDAY_CODES.map((day) => {
                    const on = daycareDays.includes(day);
                    return (
                      <button
                        key={day}
                        type="button"
                        onClick={() =>
                          setDaycareDays((current) =>
                            on
                              ? current.filter((item) => item !== day)
                              : [...current, day],
                          )
                        }
                        className={choiceClass(on)}
                      >
                        <span>{WEEKDAY_SHORT[day]}</span>
                        <span className="mt-1 text-xs font-medium text-muted">
                          {on ? "Daycare" : "Home"}
                        </span>
                      </button>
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
                {daycareDays.length ? (
                  <p className="mt-2 text-sm font-semibold text-navy">
                    {daycareScheduleSummary({
                      daycareDays,
                      daycareName: daycareName || "Daycare",
                      currentRide: "current bus/van",
                    })}
                  </p>
                ) : null}
                {homeDays.length ? (
                  <p className="mt-1 text-sm text-muted">
                    {homeDays.map((day) => WEEKDAY_LABELS[day]).join(", ")} stay
                    on the current bus or van.
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        {step === 4 ? (
          <div className="space-y-4">
            {confirmReplace ? (
              <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
                This student already has a change. Submit again to replace it.
              </p>
            ) : null}
            <dl className="grid gap-2 sm:grid-cols-2">
              {(
                [
                  [
                    "Student",
                    kind === "daycare" && includedIds.length > 1
                      ? siblings
                          .filter((row) => includedIds.includes(row.id))
                          .map((row) => row.fullName)
                          .join(", ") || selected?.fullName || "—"
                      : selected?.fullName || "—",
                  ],
                  [
                    "Trip",
                    trips
                      .map((trip) => (trip === "AM" ? "Morning" : "Afternoon"))
                      .join(" · "),
                  ],
                  ["When", duration === "TODAY" ? "Today" : duration === "PERMANENT" ? "Permanent" : `${startDate} – ${endDate}`],
                  kind === "daycare"
                    ? ["Daycare", daycareName]
                    : ["New address", customAddress],
                ] as const
              ).map(([label, value]) => (
                <div
                  key={label}
                  className="rounded-xl border border-line bg-paper px-4 py-3"
                >
                  <dt className="text-xs font-semibold uppercase tracking-wide text-muted">
                    {label}
                  </dt>
                  <dd className="mt-1 font-semibold text-navy">{value}</dd>
                </div>
              ))}
            </dl>
            <label className="block text-sm font-semibold">
              Note (optional)
              <input
                value={note}
                onChange={(event) => setNote(event.target.value)}
                className={fieldClass()}
              />
            </label>
            <NotificationRecipients
              value={notify}
              onChange={setNotify}
              teachers={kind === "daycare" ? teacherRows() : undefined}
              onTeacherEmail={(studentId, email) =>
                setTeacherEdits((current) => ({
                  ...current,
                  [studentId]: email,
                }))
              }
            />
          </div>
        ) : null}
      </RequestWizardFrame>
    </div>
  );
}
