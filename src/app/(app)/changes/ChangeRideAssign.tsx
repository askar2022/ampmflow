"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  Bus,
  CalendarDays,
  Check,
  Pencil,
  Sun,
  Sunset,
  X,
} from "lucide-react";
import { nearbyAssignmentSuggestion } from "@/app/actions/nearby-assignment";
import {
  assignRequestedBus,
  sendAssignedBusNotice,
} from "@/app/actions/reception";
import {
  WEEKDAY_CODES,
  WEEKDAY_LABELS,
  WEEKDAY_SHORT,
  homeDaysFromDaycare,
  normalizeWeekdays,
  type WeekdayCode,
} from "@/lib/daycare-days";
import type { NearbyAssignment } from "@/lib/nearby-assignment";
import type { Trip } from "@/lib/types";

type TripChoice = "AM" | "PM" | "BOTH";
type WizardStep = 1 | 2 | 3 | 4;

type NotifyDraft = {
  assigned: string;
  trips: Trip[];
  previous: string;
  next: string;
  when: string;
  note: string;
  amPickup: string;
  pmPickup: string;
  parentEmail: string;
  parentPhone: string;
  parentPhone2: string;
  teacherEmail: string;
  busCompanyEmail: string;
  coordinatorEmail: string;
  frontDeskEmail: string;
  sendParentSms: boolean;
};

type Receipt = {
  assigned: string;
  sent: string[];
  skipped: string[];
  parentEmail: string;
  parentPhone: string;
  parentPhone2?: string;
  teacherEmail: string;
  busCompanyEmail: string;
  coordinatorEmail?: string;
  frontDeskEmail?: string;
};

type NearbyStatus = "idle" | "loading" | "found" | "none" | "dismissed";

const STEPS = [
  { n: 1, label: "Matching" },
  { n: 2, label: "Schedule" },
  { n: 3, label: "Vehicle" },
  { n: 4, label: "Confirm" },
] as const;

function startingTrip(
  defaultTrips: Trip[] | undefined,
  isDaycare: boolean,
): TripChoice {
  if (isDaycare) {
    if (defaultTrips?.includes("AM") && !defaultTrips.includes("PM")) return "AM";
    return "PM";
  }
  const am = defaultTrips?.includes("AM");
  const pm = defaultTrips?.includes("PM");
  if (am && pm) return "BOTH";
  if (am) return "AM";
  return "PM";
}

function statusFor(receipt: Receipt, label: string) {
  const sent = receipt.sent.find((item) =>
    item.toLowerCase().startsWith(label.toLowerCase()),
  );
  const skipped = receipt.skipped.find((item) =>
    item.toLowerCase().includes(label.toLowerCase()),
  );
  if (sent) return "Sent";
  if (skipped) return "Not sent";
  return "—";
}

function choiceClass(on: boolean) {
  return `relative flex min-h-[72px] flex-col items-center justify-center rounded-2xl border px-3 py-3 text-center text-sm font-semibold transition ${
    on
      ? "border-green bg-green/15 text-navy ring-1 ring-green"
      : "border-line bg-[#f3f5f7] text-navy"
  }`;
}

function CheckMark({ on }: { on: boolean }) {
  if (!on) return null;
  return (
    <span className="absolute right-2 top-2 inline-flex h-5 w-5 items-center justify-center rounded-full bg-green text-white">
      <Check className="h-3 w-3" strokeWidth={3} />
    </span>
  );
}

function vehicleLabel(busNumber: string, vanNumber: string, hideVan: boolean) {
  const bus = busNumber.trim();
  const van = hideVan ? "" : vanNumber.trim();
  if (van && !bus) return van.startsWith("Van") ? van : `Van ${van}`;
  if (bus) return /^3rd/i.test(bus) ? "3rd bus" : `Bus ${bus}`;
  return "";
}

export function ChangeRideAssign({
  requestId,
  studentId,
  studentName,
  studentNames = [],
  grade,
  request,
  daycareSchedule = "",
  daycareDays: daycareDaysProp = [],
  sitting = "",
  effectiveDate = "",
  buses = [],
  vans = [],
  hideVan = false,
  defaultTrips,
  companyAssigned = false,
  assignedVehicle = "",
  savedAmPickup = "",
  savedPmPickup = "",
  parentEmail = "",
  parentPhone = "",
  parentPhone2 = "",
  teacherEmail = "",
  busCompanyEmail = "",
  coordinatorEmail = "",
  frontDeskEmail = "",
  nearbyEnabled = false,
  onCompleted,
}: {
  requestId?: string;
  studentId: string;
  studentName: string;
  studentNames?: string[];
  grade: string;
  request?: string;
  daycareSchedule?: string;
  daycareDays?: WeekdayCode[];
  sitting?: string;
  effectiveDate?: string;
  buses?: string[];
  vans?: { id: string; name: string }[];
  hideVan?: boolean;
  defaultTrips?: Trip[];
  companyAssigned?: boolean;
  assignedVehicle?: string;
  savedAmPickup?: string;
  savedPmPickup?: string;
  parentEmail?: string;
  parentPhone?: string;
  parentPhone2?: string;
  teacherEmail?: string;
  busCompanyEmail?: string;
  coordinatorEmail?: string;
  frontDeskEmail?: string;
  nearbyEnabled?: boolean;
  onCompleted?: () => void;
}) {
  const router = useRouter();
  const isDaycareRequest = Boolean(
    daycareSchedule ||
      daycareDaysProp.length ||
      /daycare/i.test(request || ""),
  );
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<WizardStep>(1);
  const [review, setReview] = useState(false);
  const [done, setDone] = useState(companyAssigned);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [draft, setDraft] = useState<NotifyDraft | null>(null);
  const [trip, setTrip] = useState<TripChoice>(() =>
    startingTrip(defaultTrips, isDaycareRequest),
  );
  const [busNumber, setBusNumber] = useState("");
  const [vanNumber, setVanNumber] = useState("");
  const [typedVehicle, setTypedVehicle] = useState("");
  const [amPickup, setAmPickup] = useState("");
  const [pmPickup, setPmPickup] = useState("");
  const [daycareDays, setDaycareDays] = useState<WeekdayCode[]>(() => {
    const fromSchool = normalizeWeekdays(daycareDaysProp);
    if (fromSchool.length) return fromSchool;
    return isDaycareRequest ? ["MO", "TU", "WE", "TH"] : [];
  });
  const [address, setAddress] = useState(sitting);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const [assignSaving, setAssignSaving] = useState(false);
  const [nearbyStatus, setNearbyStatus] = useState<NearbyStatus>("idle");
  const [nearby, setNearby] = useState<NearbyAssignment | null>(null);
  const nearbyDismissed = useRef(false);
  const submittingRef = useRef(false);

  function applySavedAssignment() {
    const label = assignedVehicle.trim();
    if (!label) return;
    if (/van/i.test(label)) {
      const name = /^van/i.test(label)
        ? label.replace(/^van/i, "Van")
        : `Van ${label}`;
      setVanNumber(name);
      setBusNumber("");
      setTypedVehicle(name);
    } else if (/3rd/i.test(label)) {
      setBusNumber(label);
      setVanNumber("");
      setTypedVehicle(label);
    } else {
      setBusNumber(label.replace(/^bus\s+/i, "").trim());
      setVanNumber("");
      setTypedVehicle("");
    }
    setAmPickup(savedAmPickup);
    setPmPickup(savedPmPickup);
  }

  function resetForm() {
    const fromSchool = normalizeWeekdays(daycareDaysProp);
    setStep(1);
    setReview(false);
    setDraft(null);
    setReceipt(null);
    setError("");
    setTrip(startingTrip(defaultTrips, isDaycareRequest));
    setBusNumber("");
    setVanNumber("");
    setTypedVehicle("");
    setAmPickup("");
    setPmPickup("");
    setAddress(sitting);
    setDaycareDays(
      fromSchool.length
        ? fromSchool
        : isDaycareRequest
          ? ["MO", "TU", "WE", "TH"]
          : [],
    );
    setNearbyStatus("idle");
    setNearby(null);
    nearbyDismissed.current = false;
  }

  function close() {
    if (pending || assignSaving) return;
    setOpen(false);
    setReview(false);
    setDraft(null);
    setError("");
    void Promise.resolve().then(() => router.refresh());
  }

  function patchDraft(patch: Partial<NotifyDraft>) {
    setDraft((current) => (current ? { ...current, ...patch } : current));
  }

  useEffect(() => {
    if (!open || review || step !== 1 || !nearbyEnabled || nearbyDismissed.current)
      return;
    let cancelled = false;
    const trips: Trip[] = trip === "BOTH" ? ["AM", "PM"] : [trip];
    setNearbyStatus("loading");
    nearbyAssignmentSuggestion({ studentId, trips })
      .then((result) => {
        if (cancelled || nearbyDismissed.current) return;
        if (result.ok && result.found) {
          setNearby({
            address: result.address,
            trip: result.trip,
            ride: result.ride,
            vehicle: result.vehicle,
            fill: result.fill,
            miles: result.miles,
          });
          setNearbyStatus("found");
          return;
        }
        setNearby(null);
        setNearbyStatus("none");
      })
      .catch(() => {
        if (cancelled || nearbyDismissed.current) return;
        setNearby(null);
        setNearbyStatus("none");
      });
    return () => {
      cancelled = true;
    };
  }, [open, review, nearbyEnabled, studentId, trip, step]);

  function applyNearby() {
    if (!nearby) return;
    if (nearby.vehicle === "van") {
      const match = vans.find(
        (van) =>
          van.name.toLowerCase() === nearby.fill.toLowerCase() ||
          van.name.toLowerCase() === `van ${nearby.fill}`.toLowerCase() ||
          nearby.fill.toLowerCase() ===
            van.name.replace(/^van\s+/i, "").toLowerCase(),
      );
      setVanNumber(match?.name || nearby.fill);
      setBusNumber("");
    } else {
      setBusNumber(nearby.fill);
      setVanNumber("");
    }
    nearbyDismissed.current = true;
    setNearbyStatus("dismissed");
  }

  function assignedNow() {
    return vehicleLabel(busNumber, vanNumber, hideVan);
  }

  function canContinue(forSave = false): string {
    if (forSave || step === 2) {
      if ((trip === "AM" || trip === "BOTH") && !amPickup.trim()) {
        return "Type the AM pickup time.";
      }
      if ((trip === "PM" || trip === "BOTH") && !pmPickup.trim()) {
        return "Type the PM pickup time.";
      }
    }
    if ((forSave || step === 3) && !assignedNow()) {
      return hideVan
        ? "Choose Bus 4, Bus 5, or the 3rd bus."
        : "Choose a bus or a van.";
    }
    return "";
  }

  function goNext() {
    const problem = canContinue();
    if (problem) {
      setError(problem);
      return;
    }
    setError("");
    setStep((current) => (current < 4 ? ((current + 1) as WizardStep) : current));
  }

  function assign() {
    if (submittingRef.current || pending || assignSaving) return;
    const problem = canContinue(true);
    if (problem) {
      setError(problem);
      return;
    }
    const bus = busNumber.trim();
    const van = hideVan ? "" : vanNumber.trim();
    if (bus && van) {
      setError("Choose a bus or a van — not both.");
      return;
    }
    if (van && (/^0$|^van\s*0$/i.test(van) || van.replace(/^van\s+/i, "") === "0")) {
      setError("Van 0 is not valid. Choose Van 1–Van 9.");
      return;
    }
    const trips: Trip[] = trip === "BOTH" ? ["AM", "PM"] : [trip];
    const label = assignedNow();
    if (!label) return;

    setError("");
    setAssignSaving(true);
    submittingRef.current = true;
    start(async () => {
      const result = await assignRequestedBus({
        requestId,
        studentId,
        busNumber: bus || van,
        vehicle: van && !bus ? "van" : "bus",
        trips,
        amPickupTime: amPickup.trim(),
        pmPickupTime: pmPickup.trim(),
        daycareDays,
        address: address.trim(),
      });
      submittingRef.current = false;
      setAssignSaving(false);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setDone(true);
      onCompleted?.();
      setReview(true);
      setDraft({
        assigned: result.assigned,
        trips: result.trips,
        previous: result.previous,
        next: result.next,
        when: result.when,
        note: result.note,
        amPickup: result.amPickup,
        pmPickup: result.pmPickup,
        parentEmail: result.parentEmail || parentEmail || "",
        parentPhone: result.parentPhone || parentPhone || "",
        parentPhone2: result.parentPhone2 || parentPhone2 || "",
        teacherEmail: result.teacherEmail || teacherEmail || "",
        busCompanyEmail: result.busCompanyEmail || busCompanyEmail || "",
        coordinatorEmail: result.coordinatorEmail || coordinatorEmail || "",
        frontDeskEmail: result.frontDeskEmail || frontDeskEmail || "",
        sendParentSms: Boolean(
          (result.parentPhone || parentPhone || "").trim() ||
            (result.parentPhone2 || parentPhone2 || "").trim(),
        ),
      });
    });
  }

  function sendNotice() {
    if (!draft) return;
    setError("");
    start(async () => {
      const result = await sendAssignedBusNotice({
        studentId,
        trips: draft.trips,
        previous: draft.previous,
        next: draft.next,
        when: draft.when,
        note: draft.note,
        amPickup: draft.amPickup,
        pmPickup: draft.pmPickup,
        parentEmail: draft.parentEmail,
        parentPhone: draft.parentPhone,
        parentPhone2: draft.parentPhone2,
        teacherEmail: draft.teacherEmail,
        busCompanyEmail: draft.busCompanyEmail,
        coordinatorEmail: draft.coordinatorEmail,
        frontDeskEmail: draft.frontDeskEmail,
        sendParentSms: draft.sendParentSms,
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setReceipt({
        assigned: draft.assigned,
        sent: result.sent,
        skipped: result.skipped,
        parentEmail: result.parentEmail,
        parentPhone: result.parentPhone,
        parentPhone2: result.parentPhone2,
        teacherEmail: result.teacherEmail,
        busCompanyEmail: result.busCompanyEmail,
        coordinatorEmail: result.coordinatorEmail,
        frontDeskEmail: result.frontDeskEmail,
      });
      setDraft(null);
    });
  }

  function skipNotice() {
    if (!draft) {
      close();
      return;
    }
    setReceipt({
      assigned: draft.assigned,
      sent: [],
      skipped: [
        "parent (not sent — skipped)",
        "teacher (not sent — skipped)",
        "bus company (not sent — skipped)",
        "school (not sent — skipped)",
        "parent text (not sent — skipped)",
      ],
      parentEmail: draft.parentEmail,
      parentPhone: draft.parentPhone,
      parentPhone2: draft.parentPhone2,
      teacherEmail: draft.teacherEmail,
      busCompanyEmail: draft.busCompanyEmail,
      coordinatorEmail: draft.coordinatorEmail,
      frontDeskEmail: draft.frontDeskEmail,
    });
    setDraft(null);
  }

  const changed = done || companyAssigned;
  const homeDays = homeDaysFromDaycare(daycareDays);
  const submittedNames = (
    studentNames.length
      ? studentNames
      : studentName.split(",")
  )
    .map((name) => name.trim())
    .filter(Boolean);
  const initials = (submittedNames[0] || studentName)
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || "")
    .join("");

  function applyTypedVehicle() {
    const raw = typedVehicle.trim();
    if (!raw) return;
    if (/^van/i.test(raw)) {
      const name = /^van\s+/i.test(raw)
        ? raw.replace(/^van\s+/i, "Van ")
        : "Van 1";
      setVanNumber(name);
      setBusNumber("");
      return;
    }
    setBusNumber(raw.replace(/^bus\s+/i, ""));
    setVanNumber("");
  }

  const requestType = /daycare/i.test(request || "") || isDaycareRequest
    ? "Daycare drop-off change"
    : request || "Transportation request";
  const destinationName =
    daycareSchedule.match(/Daycare \(([^)]+)\)/i)?.[1] ||
    sitting ||
    request ||
    "—";

  return (
    <>
      <button
        type="button"
        onClick={() => {
          resetForm();
          if (companyAssigned) applySavedAssignment();
          setOpen(true);
          setDone(false);
        }}
        className={`inline-flex h-10 w-full items-center justify-center gap-2 rounded-[8px] px-3 text-sm font-semibold whitespace-nowrap ${
          changed
            ? "border border-navy/25 bg-white text-navy"
            : "bg-yellow text-white"
        }`}
      >
        <Pencil className="h-4 w-4 shrink-0" aria-hidden="true" />
        {changed ? "Edit assignment" : "Update Request"}
      </button>

      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-stretch justify-center bg-navy/50 p-0 sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby={`company-update-${studentId}`}
        >
          <div
            className="flex h-full w-full max-w-[800px] flex-col overflow-hidden bg-card shadow-xl sm:h-auto sm:max-h-[90vh] sm:rounded-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <header className="flex items-center justify-between bg-navy px-5 py-3 text-white">
              <div className="flex items-center gap-2">
                <Bus className="h-5 w-5" aria-hidden />
                <h3
                  id={`company-update-${studentId}`}
                  className="text-base font-semibold"
                >
                  {companyAssigned ? "Edit assignment" : "Transportation Request"}
                </h3>
              </div>
              <button
                type="button"
                onClick={close}
                className="rounded-full p-1 hover:bg-white/10"
                aria-label="Close"
              >
                <X className="h-5 w-5" />
              </button>
            </header>

            {review && draft ? (
              <div className="min-h-0 flex-1 overflow-y-auto p-5">
                <p className="font-semibold text-navy">
                  {draft.assigned} saved — review who gets the update
                </p>
                <p className="mt-1 text-sm text-muted">
                  These are the emails the school typed on this request. Clear a
                  row to skip it.
                </p>
                <div className="mt-4 space-y-3">
                  {(
                    [
                      ["parentEmail", "Parent email"],
                      ["teacherEmail", "Teacher email"],
                      ["busCompanyEmail", "Bus company email"],
                      ["coordinatorEmail", "Family engagement email"],
                    ] as const
                  ).map(([key, label]) => (
                    <label key={key} className="block text-sm font-semibold">
                      {label}
                      <div className="mt-1 flex gap-2">
                        <input
                          type="email"
                          value={draft[key]}
                          onChange={(event) =>
                            patchDraft({ [key]: event.target.value })
                          }
                          placeholder="Leave blank to skip"
                          className="min-w-0 flex-1 rounded-xl border border-line bg-paper px-3 py-2 text-base font-medium text-navy"
                        />
                        <button
                          type="button"
                          onClick={() => patchDraft({ [key]: "" })}
                          className="shrink-0 rounded-xl border border-line px-3 py-2 text-sm font-semibold"
                        >
                          Remove
                        </button>
                      </div>
                    </label>
                  ))}
                  <label className="flex items-center gap-2 text-sm font-semibold">
                    <input
                      type="checkbox"
                      checked={draft.sendParentSms}
                      onChange={(event) =>
                        patchDraft({ sendParentSms: event.target.checked })
                      }
                    />
                    Also send parent text
                  </label>
                </div>
                {error ? <p className="mt-3 text-sm text-red">{error}</p> : null}
                <div className="mt-5 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={pending}
                    onClick={sendNotice}
                    className="rounded-full bg-navy px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
                  >
                    {pending ? "Sending…" : "Send update"}
                  </button>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={skipNotice}
                    className="rounded-full border border-line px-5 py-2.5 text-sm font-semibold"
                  >
                    Done without sending
                  </button>
                </div>
              </div>
            ) : review && receipt ? (
              <div className="min-h-0 flex-1 overflow-y-auto p-5">
                <p className="font-semibold text-navy">
                  {receipt.assigned} assigned
                </p>
                <ul className="mt-3 space-y-2 text-sm">
                  <li className="flex justify-between gap-2 rounded-xl border border-line bg-paper px-3 py-2">
                    <span>Parent text · {receipt.parentPhone || "—"}</span>
                    <span className="font-semibold">
                      {statusFor(receipt, "parent text")}
                    </span>
                  </li>
                  <li className="flex justify-between gap-2 rounded-xl border border-line bg-paper px-3 py-2">
                    <span>Parent email · {receipt.parentEmail || "—"}</span>
                    <span className="font-semibold">
                      {statusFor(receipt, "parent:")}
                    </span>
                  </li>
                  <li className="flex justify-between gap-2 rounded-xl border border-line bg-paper px-3 py-2">
                    <span>Teacher · {receipt.teacherEmail || "—"}</span>
                    <span className="font-semibold">
                      {statusFor(receipt, "teacher")}
                    </span>
                  </li>
                </ul>
                <div className="mt-5 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={close}
                    className="rounded-full bg-navy px-5 py-2.5 text-sm font-semibold text-white"
                  >
                    Done
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      resetForm();
                      setDone(companyAssigned);
                    }}
                    className="rounded-full border border-line px-5 py-2.5 text-sm font-semibold"
                  >
                    Update again
                  </button>
                  <Link
                    href={`/dashboard?student=${studentId}`}
                    className="rounded-full px-5 py-2.5 text-sm font-semibold text-muted underline"
                  >
                    Fix contacts
                  </Link>
                </div>
              </div>
            ) : (
              <>
                <nav className="border-b border-line px-5 py-3">
                  <ol className="flex items-center gap-2 text-xs font-semibold sm:gap-3">
                    {STEPS.map((item, index) => {
                      const active = step === item.n;
                      const doneStep = step > item.n;
                      return (
                        <li
                          key={item.n}
                          className="flex min-w-0 flex-1 items-center gap-2"
                        >
                          <span
                            className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${
                              active || doneStep
                                ? "bg-green text-white"
                                : "bg-[#e8ecf0] text-muted"
                            }`}
                          >
                            {doneStep ? <Check className="h-4 w-4" /> : item.n}
                          </span>
                          <span
                            className={`hidden truncate sm:inline ${
                              active ? "text-navy" : "text-muted"
                            }`}
                          >
                            {item.label}
                          </span>
                          {index < STEPS.length - 1 ? (
                            <span className="hidden h-px flex-1 bg-line sm:block" />
                          ) : null}
                        </li>
                      );
                    })}
                  </ol>
                </nav>

                <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
                  {step === 1 ? (
                    <div className="space-y-4">
                      {companyAssigned ? (
                        <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
                          This request is already assigned
                          {assignedVehicle.trim()
                            ? ` (${assignedVehicle.trim()})`
                            : ""}
                          . Change the bus or van if it was wrong, then confirm.
                          A new request is not created.
                        </p>
                      ) : null}
                      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-paper px-4 py-3">
                        <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-green/20 text-sm font-bold text-navy">
                          {initials || "ST"}
                        </span>
                        <div>
                          <p className="font-semibold text-navy">
                            {submittedNames.join(", ")}
                          </p>
                          <p className="text-sm text-muted">Grade {grade}</p>
                          {submittedNames.length > 1 ? (
                            <ul className="mt-2 space-y-1">
                              {submittedNames.map((name) => (
                                <li
                                  key={name}
                                  className="text-sm font-semibold text-navy"
                                >
                                  {name}
                                </li>
                              ))}
                            </ul>
                          ) : null}
                        </div>
                      </div>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="rounded-2xl border border-line px-4 py-3">
                          <p className="text-xs font-semibold uppercase tracking-wide text-muted">
                            Request
                          </p>
                          <p className="mt-1 font-semibold text-navy">
                            {requestType}
                          </p>
                          {destinationName && destinationName !== sitting ? (
                            <p className="mt-1 text-sm font-medium text-navy">
                              {destinationName}
                            </p>
                          ) : null}
                          <label className="mt-2 block text-sm font-semibold text-navy">
                            Address
                            <span className="mt-0.5 block text-xs font-normal text-muted">
                              Correct it here if the school typed the wrong
                              address. No new request is needed.
                            </span>
                            <textarea
                              value={address}
                              onChange={(event) => setAddress(event.target.value)}
                              rows={2}
                              placeholder="Daycare street address"
                              className="mt-1 w-full rounded-xl border border-line bg-white px-3 py-2 text-sm font-medium text-navy"
                            />
                          </label>
                        </div>
                        <div className="rounded-2xl border border-line px-4 py-3">
                          <p className="text-xs font-semibold uppercase tracking-wide text-muted">
                            Effective
                          </p>
                          <p className="mt-1 flex items-center gap-1.5 font-semibold text-navy">
                            <CalendarDays className="h-4 w-4" />
                            {effectiveDate || "As requested"}
                          </p>
                        </div>
                      </div>
                      {nearbyEnabled && nearbyStatus === "loading" ? (
                        <p className="rounded-xl border border-line bg-paper px-4 py-3 text-sm text-muted">
                          Checking nearby vehicles…
                        </p>
                      ) : null}
                      {nearbyEnabled && nearbyStatus === "found" && nearby ? (
                        <div className="rounded-2xl border border-green/40 bg-green/10 px-4 py-3">
                          <p className="text-sm font-semibold text-navy">
                            Nearby match
                          </p>
                          <p className="mt-1 text-sm text-navy">
                            {nearby.ride}
                            {nearby.miles != null
                              ? ` · ${nearby.miles.toFixed(1)} mi`
                              : ""}
                          </p>
                          <p className="mt-1 text-xs text-muted">
                            {nearby.address}
                          </p>
                          <button
                            type="button"
                            onClick={applyNearby}
                            className="mt-3 rounded-full bg-green px-4 py-2 text-sm font-semibold text-white"
                          >
                            Use {nearby.ride}
                          </button>
                        </div>
                      ) : null}
                      {nearbyEnabled && nearbyStatus === "none" ? (
                        <p className="rounded-xl border border-line bg-paper px-4 py-3 text-sm text-muted">
                          No nearby match. Continue to manual assignment.
                        </p>
                      ) : null}
                      {assignedNow() ? (
                        <p className="text-sm font-semibold text-navy">
                          Selected so far: {assignedNow()}
                        </p>
                      ) : null}
                    </div>
                  ) : null}

                  {step === 2 ? (
                    <div className="space-y-5">
                      <div>
                        <h4 className="font-semibold text-navy">
                          Transportation schedule
                        </h4>
                        <p className="mt-1 text-sm text-muted">
                          Daycare days go to the new drop-off. Other days stay
                          on the current bus or van.
                        </p>
                        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
                          {WEEKDAY_CODES.map((day) => {
                            const daycare = daycareDays.includes(day);
                            return (
                              <button
                                key={day}
                                type="button"
                                onClick={() =>
                                  setDaycareDays((current) =>
                                    daycare
                                      ? current.filter((item) => item !== day)
                                      : [...current, day],
                                  )
                                }
                                className={choiceClass(daycare)}
                              >
                                <CheckMark on={daycare} />
                                <span>{WEEKDAY_SHORT[day]}</span>
                                <span className="mt-1 text-xs font-medium text-muted">
                                  {daycare ? "Daycare" : "Home"}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                      <div>
                        <h4 className="font-semibold text-navy">Select trip</h4>
                        <p className="mt-1 text-sm text-muted">
                          {isDaycareRequest
                            ? "Afternoon is suggested for daycare drop-off. Change it if this request is also for the morning."
                            : "Choose morning, afternoon, or both."}
                        </p>
                        <div className="mt-3 grid grid-cols-3 gap-2">
                          {(
                            [
                              ["AM", "Morning", Sun],
                              ["PM", "Afternoon", Sunset],
                              ["BOTH", "Both", Bus],
                            ] as const
                          ).map(([value, label, Icon]) => (
                            <button
                              key={value}
                              type="button"
                              onClick={() => setTrip(value)}
                              className={choiceClass(trip === value)}
                            >
                              <CheckMark on={trip === value} />
                              <Icon className="mb-1 h-5 w-5" />
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="grid gap-3 sm:grid-cols-2">
                        {trip === "PM" ? null : (
                          <label className="block text-sm font-semibold">
                            AM pickup time
                            <input
                              type="text"
                              value={amPickup}
                              onChange={(event) => setAmPickup(event.target.value)}
                              className="mt-1 w-full rounded-xl border border-line bg-paper px-3 py-2.5 text-base font-medium text-navy"
                            />
                          </label>
                        )}
                        {trip === "AM" ? null : (
                          <label className="block text-sm font-semibold">
                            PM pickup time
                            <input
                              type="text"
                              value={pmPickup}
                              onChange={(event) => setPmPickup(event.target.value)}
                              className="mt-1 w-full rounded-xl border border-line bg-paper px-3 py-2.5 text-base font-medium text-navy"
                            />
                          </label>
                        )}
                      </div>
                      {homeDays.length ? (
                        <p className="text-sm text-muted">
                          {homeDays.map((day) => WEEKDAY_LABELS[day]).join(", ")}{" "}
                          stay on the current transportation assignment.
                        </p>
                      ) : null}
                    </div>
                  ) : null}

                  {step === 3 ? (
                    <div className="space-y-5">
                      <h4 className="font-semibold text-navy">
                        Select transportation
                      </h4>
                      {buses.length ? (
                        <div>
                          <p className="text-sm font-semibold text-muted">
                            Available buses
                          </p>
                          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
                            {buses.map((number) => {
                              const label = /^3rd/i.test(number)
                                ? "3rd bus"
                                : `Bus ${number}`;
                              const on = busNumber.trim() === number;
                              return (
                                <button
                                  key={number}
                                  type="button"
                                  onClick={() => {
                                    setBusNumber(number);
                                    setVanNumber("");
                                  }}
                                  className={choiceClass(on)}
                                >
                                  <CheckMark on={on} />
                                  <Bus className="mb-1 h-5 w-5" />
                                  {label}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ) : null}
                      {!hideVan && vans.length ? (
                        <div>
                          <p className="text-sm font-semibold text-muted">
                            Available vans
                          </p>
                          <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-3">
                            {vans.map((van) => {
                              const on =
                                vanNumber.trim().toLowerCase() ===
                                  van.name.toLowerCase() ||
                                vanNumber.trim() ===
                                  van.name.replace(/^Van\s+/i, "");
                              return (
                                <button
                                  key={van.id}
                                  type="button"
                                  onClick={() => {
                                    setVanNumber(van.name);
                                    setBusNumber("");
                                  }}
                                  className={choiceClass(on)}
                                >
                                  <CheckMark on={on} />
                                  {van.name}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ) : null}
                      <label className="block text-sm font-semibold">
                        Or type a number
                        <span className="ml-2 font-normal text-muted">
                          only if it is not in the list
                        </span>
                        <div className="mt-1 flex gap-2">
                          <input
                            value={typedVehicle}
                            onChange={(event) =>
                              setTypedVehicle(event.target.value)
                            }
                            onBlur={applyTypedVehicle}
                            onKeyDown={(event) => {
                              if (event.key === "Enter") {
                                event.preventDefault();
                                applyTypedVehicle();
                              }
                            }}
                            placeholder={hideVan ? "4, 5, or 3rd bus" : "Van 9"}
                            className="min-w-0 flex-1 rounded-xl border border-line bg-paper px-3 py-2 text-base font-medium text-navy"
                          />
                        </div>
                      </label>
                    </div>
                  ) : null}

                  {step === 4 ? (
                    <div className="space-y-4">
                      <h4 className="font-semibold text-navy">
                        {companyAssigned
                          ? "Assignment already saved"
                          : "Review assignment"}
                      </h4>
                      {companyAssigned ? (
                        <div className="rounded-2xl border border-green/40 bg-green/10 px-4 py-3">
                          <p className="text-xs font-semibold uppercase tracking-wide text-muted">
                            Students on this assignment
                          </p>
                          <ul className="mt-2 space-y-1">
                            {submittedNames.map((name) => (
                              <li key={name} className="font-semibold text-navy">
                                {name}
                              </li>
                            ))}
                          </ul>
                          <p className="mt-2 text-sm text-navy">
                            {assignedNow() || assignedVehicle.trim() || "No vehicle yet"}
                            {amPickup.trim() || pmPickup.trim()
                              ? ` · ${[
                                  amPickup.trim() ? `AM ${amPickup.trim()}` : "",
                                  pmPickup.trim() ? `PM ${pmPickup.trim()}` : "",
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}`
                              : ""}
                          </p>
                          <p className="mt-1 text-sm text-muted">
                            Pick a different bus or van if this one was wrong,
                            then save.
                          </p>
                        </div>
                      ) : null}
                      {companyAssigned ? (
                        <div className="space-y-4">
                          {buses.length ? (
                            <div>
                              <p className="text-sm font-semibold text-navy">
                                Bus
                              </p>
                              <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
                                {buses.map((number) => {
                                  const label = /^3rd/i.test(number)
                                    ? "3rd bus"
                                    : `Bus ${number}`;
                                  const on = busNumber.trim() === number;
                                  return (
                                    <button
                                      key={number}
                                      type="button"
                                      onClick={() => {
                                        setBusNumber(number);
                                        setVanNumber("");
                                      }}
                                      className={choiceClass(on)}
                                    >
                                      <CheckMark on={on} />
                                      {label}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          ) : null}
                          {!hideVan && vans.length ? (
                            <div>
                              <p className="text-sm font-semibold text-navy">
                                Van
                              </p>
                              <div className="mt-2 grid grid-cols-3 gap-2">
                                {vans.map((van) => {
                                  const on =
                                    vanNumber.trim().toLowerCase() ===
                                      van.name.toLowerCase() ||
                                    vanNumber.trim() ===
                                      van.name.replace(/^Van\s+/i, "");
                                  return (
                                    <button
                                      key={van.id}
                                      type="button"
                                      onClick={() => {
                                        setVanNumber(van.name);
                                        setBusNumber("");
                                      }}
                                      className={choiceClass(on)}
                                    >
                                      <CheckMark on={on} />
                                      {van.name}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          ) : null}
                          <div className="grid gap-3 sm:grid-cols-2">
                            {trip === "PM" ? null : (
                              <label className="block text-sm font-semibold">
                                AM pickup time
                                <input
                                  type="text"
                                  value={amPickup}
                                  onChange={(event) =>
                                    setAmPickup(event.target.value)
                                  }
                                  className="mt-1 w-full rounded-xl border border-line bg-paper px-3 py-2.5 text-base font-medium text-navy"
                                />
                              </label>
                            )}
                            {trip === "AM" ? null : (
                              <label className="block text-sm font-semibold">
                                PM pickup time
                                <input
                                  type="text"
                                  value={pmPickup}
                                  onChange={(event) =>
                                    setPmPickup(event.target.value)
                                  }
                                  className="mt-1 w-full rounded-xl border border-line bg-paper px-3 py-2.5 text-base font-medium text-navy"
                                />
                              </label>
                            )}
                          </div>
                        </div>
                      ) : null}
                      <dl className="grid gap-2 sm:grid-cols-2">
                        {(
                          [
                            ["Student", submittedNames.join(", ")],
                            ["Grade", grade],
                            ["Request", requestType],
                            ["Destination", destinationName],
                            ["Address", address.trim() || "—"],
                            [
                              "Daycare days",
                              daycareDays.length
                                ? daycareDays
                                    .map((day) => WEEKDAY_SHORT[day])
                                    .join(", ")
                                : "None",
                            ],
                            [
                              "Trip",
                              trip === "BOTH"
                                ? "Both"
                                : trip === "AM"
                                  ? "Morning"
                                  : "Afternoon",
                            ],
                            ["Assigned vehicle", assignedNow() || "—"],
                            [
                              "Pickup",
                              [
                                trip !== "PM" && amPickup.trim()
                                  ? `AM ${amPickup.trim()}`
                                  : "",
                                trip !== "AM" && pmPickup.trim()
                                  ? `PM ${pmPickup.trim()}`
                                  : "",
                              ]
                                .filter(Boolean)
                                .join(" · ") || "—",
                            ],
                            ["Effective", effectiveDate || "As requested"],
                          ] as const
                        ).map(([label, value]) => (
                          <div
                            key={label}
                            className="rounded-xl border border-line bg-paper px-4 py-3"
                          >
                            <dt className="text-xs font-semibold uppercase tracking-wide text-muted">
                              {label}
                            </dt>
                            <dd className="mt-1 font-semibold text-navy">
                              {value}
                            </dd>
                          </div>
                        ))}
                      </dl>
                      {homeDays.length ? (
                        <p className="text-sm text-muted">
                          {homeDays.map((day) => WEEKDAY_LABELS[day]).join(", ")}{" "}
                          will remain on the current transportation assignment.
                        </p>
                      ) : null}
                    </div>
                  ) : null}

                  {error ? (
                    <p className="mt-4 text-sm font-semibold text-red">{error}</p>
                  ) : null}
                </div>

                <footer className="flex items-center justify-between gap-3 border-t border-line px-5 py-3">
                  <button
                    type="button"
                    disabled={step === 1 || pending || assignSaving}
                    onClick={() => {
                      setError("");
                      setStep((current) =>
                        current > 1 ? ((current - 1) as WizardStep) : current,
                      );
                    }}
                    className="rounded-full border border-line px-5 py-2.5 text-sm font-semibold disabled:opacity-40"
                  >
                    Back
                  </button>
                  {step < 4 ? (
                    <button
                      type="button"
                      onClick={goNext}
                      className="rounded-full bg-green px-5 py-2.5 text-sm font-semibold text-white"
                    >
                    {step === 1
                      ? "Next: Select Days"
                      : step === 2
                        ? "Next: Assign Vehicle"
                        : "Next: Review"}
                  </button>
                  ) : (
                    <button
                      type="button"
                      disabled={pending || assignSaving}
                      onClick={assign}
                      className="rounded-full bg-green px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
                    >
                      {assignSaving
                        ? "Saving…"
                        : companyAssigned
                          ? "Save correction"
                          : "Confirm Assignment"}
                    </button>
                  )}
                </footer>
              </>
            )}
          </div>
        </div>
      ) : null}
    </>
  );
}
