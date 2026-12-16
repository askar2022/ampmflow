"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  Bell,
  Bus,
  Check,
  Mail,
  MessageSquare,
  Search,
  Users,
  X,
} from "lucide-react";
import {
  searchWaitingStudents,
  type WaitingRequestStudent,
} from "@/app/actions/waiting-form";
import { formatPhonePlus } from "@/lib/phone-format";

export function RequestWizardFrame({
  title,
  step,
  steps,
  children,
  error,
  message,
  backLabel,
  nextLabel,
  onBack,
  onNext,
  nextDisabled,
}: {
  title: string;
  step: number;
  steps: string[];
  children: React.ReactNode;
  error?: string;
  message?: string;
  backLabel?: string;
  nextLabel?: string;
  onBack: () => void;
  onNext: () => void;
  nextDisabled?: boolean;
}) {
  return (
    <div className="mx-auto w-full max-w-[800px] overflow-hidden rounded-2xl border border-line bg-card shadow-sm">
      <header className="flex items-center justify-between bg-navy px-5 py-3 text-white">
        <div className="flex items-center gap-2">
          <Bus className="h-5 w-5" aria-hidden />
          <h2 className="text-base font-semibold">{title}</h2>
        </div>
        <Link
          href="/waiting"
          className="rounded-full p-1 hover:bg-white/10"
          aria-label="Close"
        >
          <X className="h-5 w-5" />
        </Link>
      </header>
      <nav className="border-b border-line px-5 py-3">
        <ol className="flex items-center gap-2 text-xs font-semibold sm:gap-3">
          {steps.map((label, index) => {
            const n = index + 1;
            const active = step === n;
            const done = step > n;
            return (
              <li key={label} className="flex min-w-0 flex-1 items-center gap-2">
                <span
                  className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${
                    active || done ? "bg-green text-white" : "bg-[#e8ecf0] text-muted"
                  }`}
                >
                  {done ? <Check className="h-4 w-4" /> : n}
                </span>
                <span
                  className={`hidden truncate sm:inline ${
                    active ? "text-navy" : "text-muted"
                  }`}
                >
                  {label}
                </span>
                {index < steps.length - 1 ? (
                  <span className="hidden h-px flex-1 bg-line sm:block" />
                ) : null}
              </li>
            );
          })}
        </ol>
      </nav>
      <div className="min-h-[280px] px-5 py-4">{children}</div>
      {error ? (
        <p className="px-5 pb-2 text-sm font-semibold text-red">{error}</p>
      ) : null}
      {message ? (
        <p className="px-5 pb-2 text-sm font-semibold text-green">{message}</p>
      ) : null}
      <footer className="flex items-center justify-between gap-3 border-t border-line px-5 py-3">
        <button
          type="button"
          onClick={onBack}
          className="rounded-full border border-line px-5 py-2.5 text-sm font-semibold"
        >
          {backLabel || (step === 1 ? "Cancel" : "Back")}
        </button>
        <button
          type="button"
          disabled={nextDisabled}
          onClick={onNext}
          className="rounded-full bg-green px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
        >
          {nextLabel}
        </button>
      </footer>
    </div>
  );
}

export function fieldClass(bad?: boolean) {
  return `mt-1 w-full rounded-xl border px-3 py-2.5 text-base font-medium text-navy ${
    bad ? "border-red bg-red-50" : "border-line bg-paper"
  }`;
}

export function choiceClass(on: boolean) {
  return `relative flex min-h-[64px] flex-col items-center justify-center rounded-2xl border px-3 py-3 text-center text-sm font-semibold transition ${
    on
      ? "border-green bg-green/15 text-navy ring-1 ring-green"
      : "border-line bg-[#f3f5f7] text-navy"
  }`;
}

export function StudentSearch({
  selected,
  onSelect,
  extra,
}: {
  selected: WaitingRequestStudent | null;
  onSelect: (student: WaitingRequestStudent | null) => void;
  extra?: (student: WaitingRequestStudent) => React.ReactNode;
}) {
  const [query, setQuery] = useState(selected?.fullName || "");
  const [matches, setMatches] = useState<WaitingRequestStudent[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const needle = query.trim();
    if (selected && needle === selected.fullName) {
      setMatches([]);
      return;
    }
    if (needle.length < 2) {
      setMatches([]);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const handle = window.setTimeout(() => {
      searchWaitingStudents(needle)
        .then((rows) => {
          if (!cancelled) setMatches(rows);
        })
        .catch(() => {
          if (!cancelled) setMatches([]);
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(handle);
    };
  }, [query, selected]);

  if (selected) {
    return (
      <div className="rounded-2xl border border-green/40 bg-green/10 px-4 py-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="font-extrabold text-navy">{selected.fullName}</p>
            <p className="text-sm text-muted">
              Grade {selected.grade.replace(/^grade\s+/i, "") || "—"}
              {selected.teacherName ? ` · ${selected.teacherName}` : ""}
            </p>
            {extra ? extra(selected) : null}
          </div>
          <button
            type="button"
            onClick={() => {
              onSelect(null);
              setQuery("");
            }}
            className="text-sm font-semibold text-muted underline"
          >
            Change
          </button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <label className="relative block">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search by student name or ID..."
          className="h-11 w-full rounded-full border border-line bg-white pl-9 pr-4 text-sm outline-none focus:border-blue"
        />
      </label>
      <ul className="mt-3 max-h-64 space-y-2 overflow-auto">
        {loading ? (
          <li className="px-1 py-2 text-sm text-muted">Searching…</li>
        ) : null}
        {matches.map((student) => (
          <li key={student.id}>
            <button
              type="button"
              onClick={() => {
                onSelect(student);
                setQuery(student.fullName);
              }}
              className="flex w-full items-center justify-between gap-3 rounded-2xl border border-line bg-white px-4 py-3 text-left hover:border-green"
            >
              <span>
                <span className="block font-extrabold text-navy">
                  {student.fullName}
                </span>
                <span className="text-sm text-muted">
                  Grade {student.grade.replace(/^grade\s+/i, "") || "—"}
                  {student.teacherName ? ` · ${student.teacherName}` : ""}
                </span>
              </span>
              <span className="h-5 w-5 rounded-full border border-line" />
            </button>
          </li>
        ))}
        {!loading && query.trim().length >= 2 && !matches.length ? (
          <li className="px-1 py-2 text-sm text-muted">
            No student matches. Check Front Desk.
          </li>
        ) : null}
        {!loading && query.trim().length < 2 ? (
          <li className="px-1 py-2 text-sm text-muted">
            Type at least two letters to search.
          </li>
        ) : null}
      </ul>
    </div>
  );
}

export type NotifyDraft = {
  parentEmail: string;
  parentPhone: string;
  parentPhone2?: string;
  teacherEmail: string;
  busCompanyEmail: string;
  coordinatorEmail: string;
  frontDeskEmail: string;
};

function looksEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

export type TeacherNotice = {
  id: string;
  studentName: string;
  teacherName: string;
  email: string;
  /** True when this address came from the student record. */
  fromRecord?: boolean;
};

export function NotificationRecipients({
  value,
  onChange,
  teachers,
  onTeacherEmail,
}: {
  value: NotifyDraft;
  onChange: (next: NotifyDraft) => void;
  /** One row per student. Filled from the student record, still editable. */
  teachers?: TeacherNotice[];
  onTeacherEmail?: (studentId: string, email: string) => void;
}) {
  const rows = [
    {
      key: "busCompanyEmail" as const,
      title: "Bus Company",
      hint: "Receives transportation request",
      icon: Bus,
      email: true,
      sms: false,
      required: true,
    },
    {
      key: "parentEmail" as const,
      title: "Parent / Guardian",
      hint: "Phone is required for SMS. Email is optional.",
      icon: Users,
      email: true,
      sms: true,
      required: false,
    },
    {
      key: "teacherEmail" as const,
      title: "Teacher",
      hint: teachers?.length
        ? "Taken from each student’s record. Nothing to type when the teacher email is already on file."
        : "Receives student transportation update",
      icon: Users,
      email: true,
      sms: false,
      required: true,
    },
    {
      key: "coordinatorEmail" as const,
      title: "Family engagement",
      hint: "Saved from the last request. Replace it if this is not the right person.",
      icon: Bell,
      email: true,
      sms: false,
      required: true,
    },
  ];

  return (
    <div className="rounded-2xl border border-line bg-paper p-4">
      <div className="flex items-center gap-2">
        <Bell className="h-4 w-4 text-green" />
        <h3 className="font-semibold text-navy">Notification Recipients</h3>
      </div>
      <p className="mt-1 text-sm text-muted">
        The following recipients will be notified when the request is submitted.
        Edit a contact if it is wrong. Blank means that person is skipped.
      </p>
      <div className="mt-3 space-y-3">
        {rows.map((row) => {
          const email = value[row.key] || "";
          const missing = row.email && email && !looksEmail(email);
          const empty = row.email && row.required && !email.trim();
          return (
            <div
              key={row.key}
              className="rounded-xl border border-line bg-white px-3 py-3"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex items-start gap-2">
                  <row.icon className="mt-0.5 h-4 w-4 text-navy" />
                  <div>
                    <div className="text-sm font-extrabold text-navy">
                      {row.title}
                    </div>
                    <div className="text-xs text-muted">{row.hint}</div>
                  </div>
                </div>
                <div className="flex gap-1.5">
                  {row.sms ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-700">
                      <MessageSquare className="h-3 w-3" />
                      SMS
                    </span>
                  ) : null}
                  {row.email ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#eef6ff] px-2 py-0.5 text-[11px] font-bold text-blue">
                      <Mail className="h-3 w-3" />
                      Email
                    </span>
                  ) : null}
                </div>
              </div>
              {row.key === "teacherEmail" && teachers?.length ? (
                <ul className="mt-2 space-y-2">
                  {teachers.map((teacher) => {
                    const bad =
                      Boolean(teacher.email.trim()) && !looksEmail(teacher.email);
                    return (
                      <li
                        key={teacher.id}
                        className="rounded-xl border border-line bg-paper px-3 py-2"
                      >
                        <div className="text-sm font-semibold text-navy">
                          {teacher.studentName}
                          {teacher.teacherName
                            ? ` · ${teacher.teacherName}`
                            : ""}
                        </div>
                        {teacher.fromRecord && teacher.email.trim() ? (
                          <p className="mt-0.5 text-sm text-navy">{teacher.email}</p>
                        ) : (
                          <input
                            type="email"
                            autoComplete="off"
                            value={teacher.email}
                            onChange={(event) =>
                              onTeacherEmail?.(teacher.id, event.target.value)
                            }
                            placeholder="No teacher email on file"
                            className={`${fieldClass(bad || !teacher.email.trim())} !bg-white`}
                          />
                        )}
                      </li>
                    );
                  })}
                </ul>
              ) : row.key === "parentEmail" ? (
                <>
                  <input
                    type="tel"
                    value={value.parentPhone}
                    onChange={(event) =>
                      onChange({
                        ...value,
                        parentPhone: formatPhonePlus(event.target.value),
                      })
                    }
                    placeholder="308-391-2861"
                    className={fieldClass(!value.parentPhone.trim())}
                  />
                  <p className="mt-1 text-xs text-muted">
                    The plus and country code are added automatically.
                  </p>
                </>
              ) : null}
              {row.key === "teacherEmail" && teachers?.length ? null : (
              <input
                type="email"
                autoComplete="off"
                value={email}
                onChange={(event) =>
                  onChange({ ...value, [row.key]: event.target.value })
                }
                placeholder={
                  row.key === "parentEmail"
                    ? "Parent email (optional)"
                    : row.key === "coordinatorEmail"
                      ? "Family engagement email"
                      : "Email"
                }
                className={`${fieldClass(Boolean(missing || empty))} !bg-white`}
              />
              )}
              {row.key === "teacherEmail" && teachers?.length ? null : missing ? (
                <p className="mt-1 text-xs font-semibold text-red">
                  That email does not look valid.
                </p>
              ) : empty ? (
                <p className="mt-1 text-xs font-semibold text-amber-700">
                  Missing — this recipient will not be notified.
                </p>
              ) : row.key === "parentEmail" && !email.trim() ? (
                <p className="mt-1 text-xs text-muted">
                  No parent email — SMS still sends when a phone is entered.
                </p>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
