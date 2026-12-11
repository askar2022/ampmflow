import { randomUUID } from "crypto";
import { notifyCoordinators } from "./audit";
import {
  clockInWindow,
  formatLongDate,
  formatTime,
  isFriday,
  isSchoolWeekday,
  schoolLocalTime,
  schoolNow,
  todayKey,
} from "./dates";
import { sendMail, smtpConfigured } from "./email";
import {
  opsChangesClockLabel,
  opsChangesTimeForToday,
} from "./policy";
import { prisma } from "./prisma";
import { changeList, groupByTeacher, stamp } from "./reports";
import { usableTeacherEmail } from "./teacher-snapshot";
import { skipAutomaticSchoolEmails } from "./school-fleet";
import { loadStudents } from "./transportation";
import type { EffectiveStudent } from "./types";

const WINDOW_MINUTES = 45;

export function usableOpsEmail(email: string) {
  const value = email.trim().toLowerCase();
  if (!value || !value.includes("@") || !value.includes(".")) return "";
  if (
    value.endsWith("@riverside.edu") ||
    value.endsWith("@example.com") ||
    value.endsWith("@school.edu")
  ) {
    return "";
  }
  return value;
}

function parseEmailList(raw: string) {
  return [
    ...new Set(
      raw
        .split(/[\s,;]+/)
        .map((email) => usableOpsEmail(email))
        .filter(Boolean),
    ),
  ];
}

let opsColumnsReady: Promise<void> | null = null;

async function ensureOpsEmailColumn() {
  if (!opsColumnsReady) {
    opsColumnsReady = (async () => {
      try {
        await prisma.$queryRawUnsafe(
          `SELECT "opsChangeEmails", "leadershipEmails", "busCompanyEmail",
                  "coordinatorEmail", "frontDeskEmail"
           FROM "SchoolSettings" LIMIT 0`,
        );
        return;
      } catch {
        // Fall through and add missing columns once.
      }
      await Promise.all([
        prisma.$executeRawUnsafe(
          `ALTER TABLE "SchoolSettings" ADD COLUMN IF NOT EXISTS "opsChangeEmails" TEXT NOT NULL DEFAULT ''`,
        ),
        prisma.$executeRawUnsafe(
          `ALTER TABLE "SchoolSettings" ADD COLUMN IF NOT EXISTS "leadershipEmails" TEXT NOT NULL DEFAULT ''`,
        ),
        prisma.$executeRawUnsafe(
          `ALTER TABLE "SchoolSettings" ADD COLUMN IF NOT EXISTS "busCompanyEmail" TEXT NOT NULL DEFAULT ''`,
        ),
        prisma.$executeRawUnsafe(
          `ALTER TABLE "SchoolSettings" ADD COLUMN IF NOT EXISTS "coordinatorEmail" TEXT NOT NULL DEFAULT ''`,
        ),
        prisma.$executeRawUnsafe(
          `ALTER TABLE "SchoolSettings" ADD COLUMN IF NOT EXISTS "frontDeskEmail" TEXT NOT NULL DEFAULT ''`,
        ),
      ]).catch(() => undefined);
    })();
  }
  await opsColumnsReady;
}

async function ensureSettingsRow(schoolId: string) {
  await ensureOpsEmailColumn();
  const existing = await prisma.schoolSettings.findUnique({
    where: { schoolId },
    select: { id: true },
  });
  if (existing) return existing.id;
  const created = await prisma.schoolSettings.create({
    data: { id: randomUUID(), schoolId },
    select: { id: true },
  });
  return created.id;
}

export async function loadSavedOpsEmails(schoolId: string) {
  try {
    await ensureSettingsRow(schoolId);
    const rows = await prisma.$queryRaw<Array<{ opsChangeEmails: string }>>`
      SELECT "opsChangeEmails" FROM "SchoolSettings" WHERE "schoolId" = ${schoolId}
    `;
    return parseEmailList(rows[0]?.opsChangeEmails || "");
  } catch {
    return [];
  }
}

export async function saveOpsEmails(schoolId: string, emails: string[]) {
  const next = [...new Set(emails.map((email) => usableOpsEmail(email)).filter(Boolean))];
  await ensureSettingsRow(schoolId);
  const value = next.join("\n");
  await prisma.$executeRaw`
    UPDATE "SchoolSettings" SET "opsChangeEmails" = ${value} WHERE "schoolId" = ${schoolId}
  `;
  return next;
}

export async function addOpsEmail(schoolId: string, email: string) {
  const clean = usableOpsEmail(email);
  if (!clean) {
    return { ok: false as const, error: "Enter a real email address.", emails: await loadSavedOpsEmails(schoolId) };
  }
  try {
    const emails = await loadSavedOpsEmails(schoolId);
    if (emails.includes(clean)) {
      return { ok: true as const, emails };
    }
    return { ok: true as const, emails: await saveOpsEmails(schoolId, [...emails, clean]) };
  } catch {
    return {
      ok: false as const,
      error: "Could not save that email. Run SETUP-OPS-CHANGE-EMAILS.sql in the database, then try again.",
      emails: [],
    };
  }
}

export async function loadLeadershipEmails(schoolId: string) {
  try {
    await ensureSettingsRow(schoolId);
    const rows = await prisma.$queryRaw<Array<{ leadershipEmails: string }>>`
      SELECT "leadershipEmails" FROM "SchoolSettings" WHERE "schoolId" = ${schoolId}
    `;
    return parseEmailList(rows[0]?.leadershipEmails || "");
  } catch {
    return [];
  }
}

export async function saveLeadershipEmails(schoolId: string, emails: string[]) {
  const next = [...new Set(emails.map((email) => usableOpsEmail(email)).filter(Boolean))];
  await ensureSettingsRow(schoolId);
  const value = next.join("\n");
  await prisma.$executeRaw`
    UPDATE "SchoolSettings" SET "leadershipEmails" = ${value} WHERE "schoolId" = ${schoolId}
  `;
  return next;
}

export async function addLeadershipEmail(schoolId: string, email: string) {
  const clean = usableOpsEmail(email);
  if (!clean) {
    return {
      ok: false as const,
      error: "Enter a real email address.",
      emails: await loadLeadershipEmails(schoolId),
    };
  }
  const emails = await loadLeadershipEmails(schoolId);
  if (emails.includes(clean)) return { ok: true as const, emails };
  return { ok: true as const, emails: await saveLeadershipEmails(schoolId, [...emails, clean]) };
}

export async function removeLeadershipEmail(schoolId: string, email: string) {
  const emails = await loadLeadershipEmails(schoolId);
  return {
    ok: true as const,
    emails: await saveLeadershipEmails(
      schoolId,
      emails.filter((item) => item !== usableOpsEmail(email)),
    ),
  };
}

export async function removeOpsEmail(schoolId: string, email: string) {
  try {
    const emails = await loadSavedOpsEmails(schoolId);
    return {
      ok: true as const,
      emails: await saveOpsEmails(
        schoolId,
        emails.filter((item) => item !== usableOpsEmail(email)),
      ),
    };
  } catch {
    return { ok: false as const, error: "Could not remove that email.", emails: [] };
  }
}

function changedTrips(student: EffectiveStudent) {
  const trips: Array<"AM" | "PM"> = [];
  if (student.am.source === "TODAY" || student.am.source === "DATE_RANGE") {
    trips.push("AM");
  }
  if (student.pm.source === "TODAY" || student.pm.source === "DATE_RANGE") {
    trips.push("PM");
  }
  return trips;
}

function gradeOnly(grade: string) {
  return String(grade).replace(/^grade\s+/i, "") || "—";
}

function reminderRide(student: EffectiveStudent) {
  return changedTrips(student)
    .map((trip) => {
      const plan = trip === "AM" ? student.am : student.pm;
      const van = plan.notes.match(/Van\s+[A-Za-z0-9-]+/i)?.[0];
      if (van) return `${trip} · ${van}`;
      if (plan.type === "PARENT") {
        return trip === "AM" ? `${trip} · Parent drop-off` : `${trip} · Parent pickup`;
      }
      if (plan.busNumber) return `${trip} · Bus ${plan.busNumber}`;
      return `${trip} · Waiting for bus or van`;
    })
    .join(" · ");
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function classroomGroups(students: EffectiveStudent[]) {
  return groupByTeacher(changeList(students)).filter(([, rows]) => rows.length);
}

export function opsChangesText(args: {
  generated: string;
  students: EffectiveStudent[];
  intro?: string;
}) {
  const when = opsChangesClockLabel();
  const intro =
    args.intro ||
    "These students changed transportation today. This list shows only the student, grade, teacher, and bus or van.";
  if (!args.students.length) {
    return [
      "AMPM Flow",
      `${when} — today’s dismissal changes`,
      args.generated,
      "",
      "No dismissal changes today.",
    ].join("\n");
  }

  return [
    "AMPM Flow",
    `${when} — today’s dismissal changes`,
    args.generated,
    "",
    intro,
    "",
    ...args.students.map(
      (student) =>
        `${student.fullName} · Grade ${gradeOnly(student.grade)} · ${student.teacherName} · ${reminderRide(student)}`,
    ),
  ].join("\n");
}

export function opsChangesHtml(args: {
  generated: string;
  students: EffectiveStudent[];
  intro?: string;
}) {
  const when = opsChangesClockLabel();
  const intro =
    args.intro ||
    "These students changed transportation today. This list shows only the student, grade, teacher, and bus or van.";
  const rows = args.students
    .map(
      (student) => `<tr>
        <td style="padding:10px 12px;border-top:1px solid #e6e0d4;">${escapeHtml(student.fullName)}</td>
        <td style="padding:10px 12px;border-top:1px solid #e6e0d4;">${escapeHtml(gradeOnly(student.grade))}</td>
        <td style="padding:10px 12px;border-top:1px solid #e6e0d4;">${escapeHtml(student.teacherName)}</td>
        <td style="padding:10px 12px;border-top:1px solid #e6e0d4;font-weight:700;">${escapeHtml(reminderRide(student))}</td>
      </tr>`,
    )
    .join("");
  const table = args.students.length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-family:Arial,sans-serif;font-size:14px;">
        <tr>
          <th align="left" style="padding:8px 12px;background:#f4f1ea;color:#5c6570;font-size:12px;">Student</th>
          <th align="left" style="padding:8px 12px;background:#f4f1ea;color:#5c6570;font-size:12px;">Grade</th>
          <th align="left" style="padding:8px 12px;background:#f4f1ea;color:#5c6570;font-size:12px;">Teacher</th>
          <th align="left" style="padding:8px 12px;background:#f4f1ea;color:#5c6570;font-size:12px;">Bus or van</th>
        </tr>
        ${rows}
      </table>`
    : `<p style="margin:16px 0 0;font-size:15px;">No dismissal changes today.</p>`;

  return `<!DOCTYPE html>
<html>
<body style="margin:0;background:#f4f1ea;font-family:Georgia,serif;color:#0e2438;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f1ea;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="640" cellpadding="0" cellspacing="0" style="max-width:640px;background:#ffffff;border:1px solid #e6e0d4;">
          <tr>
            <td style="background:#0e2438;color:#ffffff;padding:18px 22px;">
              <div style="font-size:20px;font-weight:700;">AMPM Flow</div>
              <div style="font-size:12px;letter-spacing:0.12em;text-transform:uppercase;color:#c9d6c4;margin-top:4px;">Dismissal reminder</div>
            </td>
          </tr>
          <tr>
            <td style="padding:22px;">
              <h1 style="margin:0 0 8px;font-size:24px;">${escapeHtml(when)} — today’s changes</h1>
              <p style="margin:0 0 16px;font-size:13px;color:#5c6570;">${escapeHtml(args.generated)}</p>
              <p style="margin:0 0 16px;font-size:15px;line-height:1.5;">${escapeHtml(intro)}${isFriday() ? " Friday school closes at 12." : ""}</p>
              ${table}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

async function alreadySent(schoolId: string, dateKey: string) {
  const recent = await prisma.auditLog.findMany({
    where: { schoolId, action: "EMAIL_OPS_CHANGES" },
    orderBy: { createdAt: "desc" },
    take: 8,
  });
  return recent.some((log) => {
    try {
      const payload = JSON.parse(log.newPlan) as { dateKey?: string };
      if (payload.dateKey) return payload.dateKey === dateKey;
    } catch {
      /* use created time */
    }
    return todayKey(log.createdAt) === dateKey;
  });
}

export async function digestRecipients(
  schoolId: string,
  changed: EffectiveStudent[],
) {
  const [saved, users, company, desk] = await Promise.all([
    loadSavedOpsEmails(schoolId),
    prisma.user.findMany({
      where: {
        schoolId,
        active: true,
        role: { in: ["BUS_COMPANY", "COORDINATOR", "FRONT_DESK"] },
      },
      select: { email: true },
    }),
    defaultBusCompanyEmail(schoolId),
    loadSchoolDeskNotifyEmails(schoolId),
  ]);
  return parseEmailList(
    [
      ...saved,
      company,
      process.env.BUS_COMPANY_EMAIL || "",
      desk.coordinatorEmail,
      desk.frontDeskEmail,
      ...users.map((user) => user.email),
      ...changed.map((student) => usableTeacherEmail(student.teacherEmail)),
      ...changed.map((student) => usableOpsEmail(student.parentEmail)),
    ].join("\n"),
  );
}

async function staffDigestRecipients(schoolId: string) {
  const [saved, users, company, desk] = await Promise.all([
    loadSavedOpsEmails(schoolId),
    prisma.user.findMany({
      where: {
        schoolId,
        active: true,
        role: { in: ["BUS_COMPANY", "COORDINATOR", "FRONT_DESK"] },
      },
      select: { email: true },
    }),
    defaultBusCompanyEmail(schoolId),
    loadSchoolDeskNotifyEmails(schoolId),
  ]);
  return parseEmailList(
    [
      ...saved,
      company,
      process.env.BUS_COMPANY_EMAIL || "",
      desk.coordinatorEmail,
      desk.frontDeskEmail,
      ...users.map((user) => user.email),
    ].join("\n"),
  );
}

export async function loadSchoolBusCompanyEmail(schoolId: string) {
  try {
    await ensureSettingsRow(schoolId);
    const rows = await prisma.$queryRaw<Array<{ busCompanyEmail: string }>>`
      SELECT "busCompanyEmail" FROM "SchoolSettings" WHERE "schoolId" = ${schoolId}
    `;
    return usableOpsEmail(rows[0]?.busCompanyEmail || "");
  } catch {
    return "";
  }
}

export async function saveSchoolBusCompanyEmail(schoolId: string, email: string) {
  const clean = usableOpsEmail(email);
  if (!clean) return "";
  await ensureSettingsRow(schoolId);
  await prisma.$executeRaw`
    UPDATE "SchoolSettings" SET "busCompanyEmail" = ${clean} WHERE "schoolId" = ${schoolId}
  `;
  return clean;
}

export async function loadSchoolDeskNotifyEmails(schoolId: string) {
  try {
    await ensureSettingsRow(schoolId);
    const rows = await prisma.$queryRaw<
      Array<{ coordinatorEmail: string; frontDeskEmail: string }>
    >`
      SELECT "coordinatorEmail", "frontDeskEmail"
      FROM "SchoolSettings"
      WHERE "schoolId" = ${schoolId}
    `;
    let coordinatorEmail = usableOpsEmail(rows[0]?.coordinatorEmail || "");
    let frontDeskEmail = usableOpsEmail(rows[0]?.frontDeskEmail || "");
    if (!coordinatorEmail || !frontDeskEmail) {
      const users = await prisma.user.findMany({
        where: {
          schoolId,
          active: true,
          role: { in: ["COORDINATOR", "FRONT_DESK"] },
        },
        select: { role: true, email: true },
      });
      if (!coordinatorEmail) {
        coordinatorEmail = usableOpsEmail(
          users.find((user) => user.role === "COORDINATOR")?.email || "",
        );
      }
      if (!frontDeskEmail) {
        frontDeskEmail = usableOpsEmail(
          users.find((user) => user.role === "FRONT_DESK")?.email || "",
        );
      }
    }
    return { coordinatorEmail, frontDeskEmail };
  } catch {
    return { coordinatorEmail: "", frontDeskEmail: "" };
  }
}

export async function saveSchoolDeskNotifyEmails(
  schoolId: string,
  emails: { coordinatorEmail?: string; frontDeskEmail?: string },
) {
  const coordinatorEmail = usableOpsEmail(emails.coordinatorEmail || "");
  const frontDeskEmail = usableOpsEmail(emails.frontDeskEmail || "");
  if (!coordinatorEmail && !frontDeskEmail) return;
  await ensureSettingsRow(schoolId);
  if (coordinatorEmail) {
    await prisma.$executeRaw`
      UPDATE "SchoolSettings"
      SET "coordinatorEmail" = ${coordinatorEmail}
      WHERE "schoolId" = ${schoolId}
    `;
  }
  if (frontDeskEmail) {
    await prisma.$executeRaw`
      UPDATE "SchoolSettings"
      SET "frontDeskEmail" = ${frontDeskEmail}
      WHERE "schoolId" = ${schoolId}
    `;
  }
}

export async function defaultBusCompanyEmail(schoolId: string) {
  const savedForSchool = await loadSchoolBusCompanyEmail(schoolId);
  if (savedForSchool) return savedForSchool;
  const users = await prisma.user.findMany({
    where: { schoolId, active: true, role: "BUS_COMPANY" },
    select: { email: true },
  });
  const fromUsers = users.map((user) => usableOpsEmail(user.email)).find(Boolean);
  if (fromUsers) return fromUsers;
  const saved = await loadSavedOpsEmails(schoolId);
  return saved[0] || "";
}

export async function lastOpsChangeEmail(schoolId: string) {
  return prisma.auditLog.findFirst({
    where: { schoolId, action: { in: ["EMAIL_OPS_CHANGES", "EMAIL_OPS_CHANGES_NOW"] } },
    orderBy: { createdAt: "desc" },
  });
}

export type OpsDigestResult =
  | {
      ok: true;
      sent: number;
      recipients: string[];
      alreadySent?: boolean;
      skippedEmpty?: boolean;
    }
  | { ok: false; sent: number; recipients: string[]; error: string };

export async function sendOpsChangeDigest(args: {
  schoolId: string;
  actorId: string;
  automatic?: boolean;
}): Promise<OpsDigestResult> {
  if (args.automatic && !isSchoolWeekday()) {
    return { ok: true, sent: 0, recipients: [], skippedEmpty: true };
  }
  const dateKey = schoolLocalTime().dateKey;
  if (args.automatic && (await alreadySent(args.schoolId, dateKey))) {
    return { ok: true, sent: 0, alreadySent: true, recipients: [] };
  }

  const students = await loadStudents(args.schoolId);
  const groups = classroomGroups(students);
  const changed = groups.flatMap(([, rows]) => rows);
  if (!changed.length) {
    return { ok: true, sent: 0, recipients: [], skippedEmpty: true };
  }
  const staffPreview = await staffDigestRecipients(args.schoolId);
  const hasParentOrTeacher = changed.some(
    (student) =>
      Boolean(usableTeacherEmail(student.teacherEmail)) ||
      Boolean(usableOpsEmail(student.parentEmail)),
  );
  if (!staffPreview.length && !hasParentOrTeacher) {
    return {
      ok: false,
      sent: 0,
      recipients: [],
      error: "No parent, teacher, bus company, or coordinator email on today’s changes.",
    };
  }

  if (!smtpConfigured()) {
    return {
      ok: false,
      sent: 0,
      recipients: staffPreview,
      error: "Email is not configured yet. Add RESEND_API_KEY.",
    };
  }

  const header = stamp();
  const when = opsChangesClockLabel();
  const subject = `${when} dismissal changes — ${formatLongDate(schoolNow())}`;
  const sorted = [...changed].sort((a, b) => {
    const teacher = a.teacherName.localeCompare(b.teacherName);
    return teacher || a.fullName.localeCompare(b.fullName);
  });
  const staff = await staffDigestRecipients(args.schoolId);
  const sentTo = new Set<string>();
  const recipients: string[] = [];
  let sentCount = 0;
  let lastError = "";

  async function sendList(
    to: string[],
    students: EffectiveStudent[],
    intro: string,
  ) {
    const emails = to.filter((email) => email && !sentTo.has(email));
    if (!emails.length || !students.length) return;
    const result = await sendMail({
      to: emails,
      subject,
      text: opsChangesText({
        generated: header.generated,
        students,
        intro,
      }),
      html: opsChangesHtml({
        generated: header.generated,
        students,
        intro,
      }),
    });
    if (result.sent) {
      sentCount += emails.length;
      for (const email of emails) {
        sentTo.add(email);
        recipients.push(email);
      }
    } else {
      lastError = result.reason || "Could not send the email.";
    }
  }

  await sendList(
    staff,
    sorted,
    "These students changed transportation today. This list shows only the student, grade, teacher, and bus or van.",
  );

  for (const [, rows] of groups) {
    const teacherEmails = [
      ...new Set(rows.map((student) => usableTeacherEmail(student.teacherEmail)).filter(Boolean)),
    ];
    await sendList(
      teacherEmails,
      rows,
      "These students in your class changed transportation today. This list shows only the student, grade, teacher, and bus or van.",
    );
  }

  for (const student of sorted) {
    const parent = usableOpsEmail(student.parentEmail);
    if (!parent) continue;
    await sendList(
      [parent],
      [student],
      `This is the ${when} reminder for ${student.fullName}. It shows only the student, grade, teacher, and bus or van.`,
    );
  }

  if (!recipients.length) {
    return {
      ok: false,
      sent: 0,
      recipients,
      error: lastError || "Could not send the email.",
    };
  }

  await prisma.auditLog.create({
    data: {
      schoolId: args.schoolId,
      actorId: args.actorId,
      approvedById: args.actorId,
      action: args.automatic ? "EMAIL_OPS_CHANGES" : "EMAIL_OPS_CHANGES_NOW",
      newPlan: JSON.stringify({
        dateKey,
        sent: recipients.length,
        classes: groups.length,
        changes: groups.reduce((sum, [, rows]) => sum + rows.length, 0),
        automatic: Boolean(args.automatic),
        at: formatTime(schoolNow()),
      }),
    },
  });

  if (args.automatic) {
    await notifyCoordinators(
      args.schoolId,
      `${when} change list sent`,
      `Emailed today’s changes to ${recipients.length} people.`,
    );
  }

  return { ok: true, sent: sentCount, recipients };
}

export function isOpsChangesWindow() {
  const clock = schoolLocalTime();
  return (
    isSchoolWeekday() &&
    clockInWindow(clock.hhmm, opsChangesTimeForToday(), WINDOW_MINUTES)
  );
}

export async function runScheduledOpsChangeDigests() {
  if (!isSchoolWeekday()) {
    return { ran: false as const, reason: "weekend", schools: 0 };
  }
  const clock = schoolLocalTime();
  if (!isOpsChangesWindow()) {
    return { ran: false as const, reason: "outside-window", schools: 0 };
  }

  const schools = await prisma.school.findMany({
    select: { id: true, name: true },
  });
  const results: Array<{ schoolId: string; sent: number; skipped?: string }> = [];

  for (const school of schools) {
    if (skipAutomaticSchoolEmails(school.name)) {
      results.push({ schoolId: school.id, sent: 0, skipped: "not-live" });
      continue;
    }
    const actor = await prisma.user.findFirst({
      where: {
        schoolId: school.id,
        active: true,
        role: { in: ["COORDINATOR", "ADMINISTRATOR"] },
      },
      orderBy: { role: "asc" },
    });
    if (!actor) {
      results.push({ schoolId: school.id, sent: 0, skipped: "no-sender" });
      continue;
    }
    const result = await sendOpsChangeDigest({
      schoolId: school.id,
      actorId: actor.id,
      automatic: true,
    });
    results.push({
      schoolId: school.id,
      sent: result.sent,
      skipped: result.ok
        ? result.alreadySent
          ? "already-sent"
          : undefined
        : result.error,
    });
  }

  return { ran: true as const, reason: "ok", schools: schools.length, results };
}
