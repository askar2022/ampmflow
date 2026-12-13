"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { requestDiscontinueTransportation } from "@/app/actions/reception";
import {
  bootstrapWaitingEmails,
  loadWaitingStudent,
  type WaitingRequestStudent,
} from "@/app/actions/waiting-form";
import {
  NotificationRecipients,
  RequestWizardFrame,
  StudentSearch,
  choiceClass,
  fieldClass,
  type NotifyDraft,
} from "@/components/RequestWizard";
import { leavesSchoolReason } from "@/lib/leave-school";
import type { Trip } from "@/lib/types";

const STEPS = ["Select student", "Reason & last service date", "Review & submit"];

const REASONS = [
  "Transferred to another school",
  "Withdrawn from school",
  "Moved out of service area",
  "Transportation no longer needed",
  "Other reason",
] as const;

export function DiscontinueRequestForm({
  initialStudentId = "",
}: {
  initialStudentId?: string;
}) {
  const router = useRouter();
  const submitting = useRef(false);
  const [step, setStep] = useState(1);
  const [selected, setSelected] = useState<WaitingRequestStudent | null>(null);
  const [reason, setReason] = useState<(typeof REASONS)[number]>(REASONS[0]);
  const [lastDay, setLastDay] = useState("");
  const [trips, setTrips] = useState<Trip[]>(["AM", "PM"]);
  const [note, setNote] = useState("");
  const [notify, setNotify] = useState<NotifyDraft>({
    parentEmail: "",
    parentPhone: "",
    parentPhone2: "",
    teacherEmail: "",
    busCompanyEmail: "",
    coordinatorEmail: "",
    frontDeskEmail: "",
  });
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [pending, start] = useTransition();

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
          if (!cancelled && row) {
          choose(row);
          setStep(2);
        }
        })
        .catch(() => undefined);
    }
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialStudentId]);

  function choose(student: WaitingRequestStudent) {
    setSelected(student);
    setNotify((current) => ({
      ...current,
      parentPhone: student.parentPhone || "",
      parentPhone2: student.parentPhone2 || "",
      parentEmail: student.parentEmail || "",
      teacherEmail: student.teacherEmail || "",
    }));
    setError("");
    setMessage("");
  }

  function tripChoice(): "AM" | "PM" | "BOTH" {
    if (trips.includes("AM") && trips.includes("PM")) return "BOTH";
    return trips.includes("AM") ? "AM" : "PM";
  }

  function setTripChoice(value: "AM" | "PM" | "BOTH") {
    setTrips(value === "BOTH" ? ["AM", "PM"] : [value]);
  }

  function validate(current: number) {
    if (current === 1 && !selected) return "Select a student first.";
    if (current === 2) {
      if (!reason) return "Choose a reason.";
      if (!lastDay) return "Choose the last day of transportation service.";
      if (!trips.length) return "Choose morning, afternoon, or both.";
    }
    if (current === 3) {
      if (!notify.parentPhone.trim()) return "Primary 1 phone is required.";
      if (!notify.parentEmail.trim()) return "Parent email is required.";
      if (!notify.teacherEmail.trim()) return "Teacher email is required.";
      if (!notify.busCompanyEmail.trim()) {
        return "Bus company email is required.";
      }
      if (!notify.coordinatorEmail.trim()) {
        return "Coordinator email is required.";
      }
      if (!notify.frontDeskEmail.trim()) {
        return "Front Desk email is required.";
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
    if (step < 3) {
      setStep((value) => value + 1);
      return;
    }
    if (!selected || submitting.current || pending) return;
    submitting.current = true;
    start(async () => {
      const result = await requestDiscontinueTransportation({
        studentId: selected.id,
        reason,
        lastDay,
        trips,
        note,
        parentPhone: notify.parentPhone,
        parentPhone2: notify.parentPhone2,
        parentEmail: notify.parentEmail,
        teacherEmail: notify.teacherEmail,
        busCompanyEmail: notify.busCompanyEmail,
        coordinatorEmail: notify.coordinatorEmail,
        frontDeskEmail: notify.frontDeskEmail,
      });
      submitting.current = false;
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setMessage(result.message);
      router.refresh();
    });
  }

  const tripLabel =
    tripChoice() === "BOTH"
      ? "Morning and afternoon"
      : tripChoice() === "AM"
        ? "Morning"
        : "Afternoon";

  return (
    <div className="space-y-4">
      <div>
        <Link
          href="/waiting"
          className="text-sm font-semibold text-navy underline-offset-2 hover:underline"
        >
          ← All request types
        </Link>
        <h1 className="mt-2 font-serif text-4xl text-navy">
          Discontinue transportation
        </h1>
        <p className="mt-2 max-w-2xl text-muted">
          Request removal from bus or van service. If the student left school,
          they move to Archive (never deleted) and the bus or van comes off
          after the bus company confirms.
        </p>
      </div>

      <RequestWizardFrame
        title="Discontinue Transportation"
        step={step}
        steps={STEPS}
        error={error}
        message={message}
        backLabel={step === 1 ? "Cancel" : "Back"}
        nextLabel={
          pending
            ? "Sending…"
            : step === 3
              ? "Submit request"
              : "Continue"
        }
        nextDisabled={pending}
        onBack={() => {
          setError("");
          if (step === 1) {
            router.push("/waiting");
            return;
          }
          setStep((value) => value - 1);
        }}
        onNext={goNext}
      >
        {step === 1 ? (
          <StudentSearch
            selected={selected}
            onSelect={(student) => {
              if (student) choose(student);
              else setSelected(null);
            }}
            extra={(student) => (
              <p className="mt-2 text-sm text-navy">
                Morning {student.amLabel} · Afternoon {student.pmLabel}
              </p>
            )}
          />
        ) : null}

        {step === 2 ? (
          <div className="space-y-5">
            {selected ? (
              <p className="rounded-xl border border-line bg-paper px-4 py-3 text-sm">
                <span className="font-extrabold text-navy">{selected.fullName}</span>
                <span className="mt-1 block text-navy">
                  Morning {selected.amLabel} · Afternoon {selected.pmLabel}
                </span>
              </p>
            ) : null}
            <div>
              <h4 className="font-semibold text-navy">
                Reason for discontinuing transportation
              </h4>
              <div className="mt-2 grid gap-2">
                {REASONS.map((item) => (
                  <button
                    key={item}
                    type="button"
                    onClick={() => setReason(item)}
                    className={`${choiceClass(reason === item)} !min-h-[48px] !items-start !text-left`}
                  >
                    {item}
                  </button>
                ))}
              </div>
            </div>
            <label className="block text-sm font-semibold">
              Last day of transportation service *
              <input
                type="date"
                value={lastDay}
                onChange={(event) => setLastDay(event.target.value)}
                className={fieldClass()}
              />
            </label>
            <div>
              <h4 className="font-semibold text-navy">
                Transportation to discontinue
              </h4>
              <div className="mt-2 grid grid-cols-3 gap-2">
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
                    onClick={() => setTripChoice(value)}
                    className={choiceClass(tripChoice() === value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <label className="block text-sm font-semibold">
              Additional notes (optional)
              <textarea
                value={note}
                onChange={(event) => setNote(event.target.value)}
                rows={2}
                className={fieldClass()}
              />
            </label>
            <p className="text-sm text-muted">
              {leavesSchoolReason(reason)
                ? "This student will move to Archive now. They are not deleted. Bus or van is removed after the bus company confirms."
                : "The student stays on the school roster. Bus or van is removed after the bus company confirms."}
            </p>
          </div>
        ) : null}

        {step === 3 ? (
          <div className="space-y-4">
            <dl className="grid gap-2 sm:grid-cols-2">
              {(
                [
                  ["Student", selected?.fullName || "—"],
                  ["Current AM", selected?.amLabel || "—"],
                  ["Current PM", selected?.pmLabel || "—"],
                  ["Reason", reason],
                  ["Last service day", lastDay],
                  ["Remove", tripLabel],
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
            <p className="text-sm text-muted">
              {leavesSchoolReason(reason)
                ? `${tripLabel} will be submitted to the bus company. The student goes to Archive and is never deleted.`
                : `${tripLabel} transportation will be submitted to the bus company. The student is not deleted.`}
            </p>
            <NotificationRecipients value={notify} onChange={setNotify} />
          </div>
        ) : null}
      </RequestWizardFrame>
    </div>
  );
}
