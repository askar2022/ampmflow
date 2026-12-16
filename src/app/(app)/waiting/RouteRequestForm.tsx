"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { requestRoute, reviseRouteRequest } from "@/app/actions/reception";
import {
  bootstrapWaitingEmails,
  loadEditableRequest,
} from "@/app/actions/waiting-form";
import {
  NotificationRecipients,
  RequestWizardFrame,
  fieldClass,
  type NotifyDraft,
} from "@/components/RequestWizard";
import { formatPhonePlus } from "@/lib/phone-format";

const GRADES = ["K", "1", "2", "3", "4", "5", "6", "7", "8"];
const STEPS = ["Student information", "Contact & address", "Review & submit"];

export function RouteRequestForm({
  editRequestId = "",
}: {
  editRequestId?: string;
}) {
  const router = useRouter();
  const submitting = useRef(false);
  const editing = Boolean(editRequestId);
  const [step, setStep] = useState(1);
  const [editReady, setEditReady] = useState(!editRequestId);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [grade, setGrade] = useState("");
  const [teacherName, setTeacherName] = useState("");
  const [sped, setSped] = useState(false);
  const [address, setAddress] = useState("");
  const [emergencyContact, setEmergencyContact] = useState("");
  const [notify, setNotify] = useState<NotifyDraft>({
    parentEmail: "",
    parentPhone: "",
    teacherEmail: "",
    busCompanyEmail: "",
    coordinatorEmail: "",
    frontDeskEmail: "",
  });
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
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
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!editRequestId) return;
    let cancelled = false;
    loadEditableRequest(editRequestId)
      .then((draft) => {
        if (cancelled) return;
        if (draft && "closed" in draft) {
          setError(
            "The bus company already assigned this request. It can no longer be edited.",
          );
          setEditReady(true);
          return;
        }
        if (!draft || draft.kind !== "route") {
          setError(
            "This request could not be opened. Go back and try Edit request again.",
          );
          setEditReady(true);
          return;
        }
        setFirstName(draft.firstName);
        setLastName(draft.lastName);
        setGrade(draft.grade);
        setTeacherName(draft.teacherName);
        setSped(draft.sped);
        setAddress(draft.address);
        setEmergencyContact(draft.emergencyContact);
        setNotify((current) => ({
          ...current,
          parentEmail: draft.parentEmail || current.parentEmail,
          parentPhone: formatPhonePlus(draft.parentPhone || current.parentPhone),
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
  }, [editRequestId]);

  function validate(current: number) {
    if (current === 1) {
      if (!firstName.trim() || !lastName.trim()) {
        return "Enter the student’s first and last name.";
      }
      if (!grade.trim()) return "Enter the grade.";
    }
    if (current === 2) {
      if (!notify.parentPhone.trim()) return "Enter the Primary 1 phone.";
      if (!address.trim()) return "Enter the student address.";
      if (!notify.busCompanyEmail.trim()) {
        return "Enter the bus company email.";
      }
      if (!notify.coordinatorEmail.trim()) {
        return "Enter the family engagement email.";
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
    if (submitting.current || pending) return;
    submitting.current = true;
    start(async () => {
      const requestInput = {
        firstName,
        lastName,
        grade,
        teacherName,
        parentPhone: notify.parentPhone,
        parentEmail: notify.parentEmail,
        busCompanyEmail: notify.busCompanyEmail,
        teacherEmail: notify.teacherEmail,
        coordinatorEmail: notify.coordinatorEmail,
        frontDeskEmail: notify.frontDeskEmail,
        address,
        emergencyContact,
        sped,
      };
      const result = editRequestId
        ? await reviseRouteRequest({ ...requestInput, requestId: editRequestId })
        : await requestRoute(requestInput);
      submitting.current = false;
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setMessage(result.message);
      if (editRequestId) {
        router.push("/changes");
        return;
      }
      router.refresh();
    });
  }

  return (
    <div className="space-y-4">
      <div>
        <Link
          href={editing ? "/changes" : "/waiting"}
          className="text-sm font-semibold text-navy underline-offset-2 hover:underline"
        >
          {editing ? "← Open requests" : "← All request types"}
        </Link>
        <h1 className="mt-2 font-serif text-4xl text-navy">New route request</h1>
        <p className="mt-2 max-w-2xl text-muted">
          {editing
            ? "Correct any step, then submit. This updates the request already sent."
            : "For students who are new to the school and need a bus or van."}
        </p>
      </div>

      <RequestWizardFrame
        title="New Route Request"
        step={step}
        steps={STEPS}
        error={error}
        message={message}
        backLabel={step === 1 ? "Cancel" : "Back"}
        nextLabel={
          pending
            ? "Saving…"
            : !editReady
              ? "Loading…"
            : step === 3
              ? editing
                ? "Save request"
                : "Submit request"
              : step === 1
                ? "Next: Contact & Address"
                : "Next: Review"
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
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm font-semibold">
              First name *
              <input
                required
                autoFocus
                value={firstName}
                onChange={(event) => setFirstName(event.target.value)}
                className={fieldClass()}
              />
            </label>
            <label className="text-sm font-semibold">
              Last name *
              <input
                required
                value={lastName}
                onChange={(event) => setLastName(event.target.value)}
                className={fieldClass()}
              />
            </label>
            <label className="text-sm font-semibold">
              Grade *
              <select
                value={grade}
                onChange={(event) => setGrade(event.target.value)}
                className={fieldClass()}
              >
                <option value="">Select grade</option>
                {GRADES.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm font-semibold">
              Teacher
              <input
                value={teacherName}
                onChange={(event) => setTeacherName(event.target.value)}
                className={fieldClass()}
              />
            </label>
            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-violet-200 bg-violet-50 px-4 py-3 sm:col-span-2">
              <input
                type="checkbox"
                checked={sped}
                onChange={(event) => setSped(event.target.checked)}
                className="mt-1 h-4 w-4"
              />
              <span>
                <span className="font-semibold text-navy">SPED student</span>
                <span className="mt-0.5 block text-sm font-normal text-muted">
                  This student will show in the Front Desk SPED list with their
                  van or bus once a ride is assigned.
                </span>
              </span>
            </label>
          </div>
        ) : null}

        {step === 2 ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm font-semibold">
              Primary parent phone *
              <input
                value={notify.parentPhone}
                onChange={(event) =>
                  setNotify({
                    ...notify,
                    parentPhone: formatPhonePlus(event.target.value),
                  })
                }
                placeholder="308-391-2861"
                className={fieldClass()}
              />
              <span className="mt-1 block text-xs font-normal text-muted">
                The plus and country code are added automatically.
              </span>
            </label>
            <label className="text-sm font-semibold">
              Parent email (optional)
              <input
                type="email"
                value={notify.parentEmail}
                onChange={(event) =>
                  setNotify({ ...notify, parentEmail: event.target.value })
                }
                className={fieldClass()}
              />
            </label>
            <label className="text-sm font-semibold sm:col-span-2">
              Student address *
              <input
                value={address}
                onChange={(event) => setAddress(event.target.value)}
                className={fieldClass()}
              />
            </label>
            <label className="text-sm font-semibold sm:col-span-2">
              Emergency contact
              <input
                value={emergencyContact}
                onChange={(event) => setEmergencyContact(event.target.value)}
                className={fieldClass()}
              />
            </label>
            <label className="text-sm font-semibold sm:col-span-2">
              Teacher email
              <input
                type="email"
                value={notify.teacherEmail}
                onChange={(event) =>
                  setNotify({ ...notify, teacherEmail: event.target.value })
                }
                className={fieldClass()}
              />
            </label>
          </div>
        ) : null}

        {step === 3 ? (
          <div className="space-y-4">
            <dl className="grid gap-2 sm:grid-cols-2">
              {(
                [
                  ["Student", `${firstName} ${lastName}`.trim()],
                  ["Grade", grade],
                  ["Teacher", teacherName || "—"],
                  ["SPED", sped ? "Yes" : "No"],
                  ["Address", address],
                  ["Emergency", emergencyContact || "—"],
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
            <NotificationRecipients value={notify} onChange={setNotify} />
          </div>
        ) : null}
      </RequestWizardFrame>
    </div>
  );
}
