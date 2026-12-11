/**
 * Daily readable AMPM Flow Excel backup.
 * Writes one workbook per school under backups/, then emails them (Resend).
 *
 * Env:
 *   DATABASE_URL (required)
 *   RESEND_API_KEY + DAILY_EXCEL_BACKUP_EMAIL (optional; skip email if missing)
 *   RESEND_FROM / RESEND_FROM_EMAIL / EMAIL_FROM (optional)
 */
import { mkdirSync, writeFileSync } from "fs";
import { join } from "path";
import { PrismaClient } from "@prisma/client";
import * as XLSX from "xlsx";

const prisma = new PrismaClient();

function dateStampChicago() {
  return new Date().toLocaleDateString("en-CA", {
    timeZone: "America/Chicago",
  });
}

function addr(row?: {
  line1?: string | null;
  city?: string | null;
  state?: string | null;
  zip?: string | null;
} | null) {
  if (!row) return "";
  return [row.line1, row.city, row.state, row.zip].filter(Boolean).join(", ");
}

function sheet(
  wb: XLSX.WorkBook,
  name: string,
  rows: Record<string, unknown>[],
) {
  const safe = name.replace(/[:\\/?*[\]]/g, "-").slice(0, 31) || "Sheet";
  const data = rows.length ? rows : [{ Note: "(no rows)" }];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(data), safe);
}

function recipientsFromEnv() {
  return (process.env.DAILY_EXCEL_BACKUP_EMAIL || "")
    .split(/[;,]/)
    .map((email) => email.trim())
    .filter(Boolean);
}

function fromAddress() {
  return (
    process.env.RESEND_FROM ||
    process.env.RESEND_FROM_EMAIL ||
    process.env.EMAIL_FROM ||
    ""
  ).trim();
}

async function sendExcelEmail(args: {
  to: string[];
  subject: string;
  text: string;
  attachments: Array<{ filename: string; content: Buffer }>;
}) {
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    return { sent: false as const, reason: "no_resend" };
  }
  const from = fromAddress();
  if (!from) {
    return {
      sent: false as const,
      reason:
        "RESEND_FROM not set — add a From address on a domain verified in Resend",
    };
  }

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from,
      to: args.to,
      subject: args.subject,
      text: args.text,
      html: `<pre>${args.text}</pre>`,
      attachments: args.attachments.map((file) => ({
        filename: file.filename,
        content: file.content.toString("base64"),
        contentType:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      })),
    }),
  });
  const result = (await response.json().catch(() => ({}))) as {
    message?: string;
    id?: string;
  };
  if (!response.ok) {
    return {
      sent: false as const,
      reason: result.message || "Failed to send Excel backup email",
    };
  }
  return { sent: true as const, id: result.id };
}

async function main() {
  const stamp = dateStampChicago();
  const outDir = join(process.cwd(), "backups");
  mkdirSync(outDir, { recursive: true });

  const schools = await prisma.school.findMany({
    orderBy: { name: "asc" },
    select: { id: true, name: true, slug: true },
  });

  const files: Array<{ path: string; filename: string; content: Buffer }> = [];
  const summary: string[] = [];

  for (const school of schools) {
    const slug =
      (school.slug || school.name)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "") || "school";

    const [students, daycares, routes, vehicles, requests, users] =
      await Promise.all([
        prisma.student.findMany({
          where: { schoolId: school.id, active: true },
          include: {
            classroom: {
              select: {
                name: true,
                grade: true,
                teachers: { select: { name: true }, take: 1 },
              },
            },
            homeAddress: true,
            daycare: { include: { address: true } },
            vehicle: { select: { name: true, vehicleType: true } },
            assignments: {
              include: {
                busRoute: { select: { number: true, trip: true } },
                daycare: { select: { name: true } },
                customAddress: true,
              },
            },
          },
          orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
        }),
        prisma.daycare.findMany({
          where: { schoolId: school.id },
          include: { address: true },
          orderBy: { name: "asc" },
        }),
        prisma.busRoute.findMany({
          where: { schoolId: school.id },
          orderBy: [{ number: "asc" }, { trip: "asc" }],
        }),
        prisma.transportVehicle.findMany({
          where: { schoolId: school.id },
          orderBy: { name: "asc" },
        }),
        prisma.changeRequest.findMany({
          where: {
            schoolId: school.id,
            status: { in: ["PENDING", "NEEDS_CLARIFICATION", "COMPLETED"] },
          },
          include: {
            student: { select: { firstName: true, lastName: true } },
          },
          orderBy: { createdAt: "desc" },
          take: 500,
        }),
        prisma.user.findMany({
          where: { schoolId: school.id, active: true },
          select: {
            name: true,
            email: true,
            role: true,
            assignedBus: true,
          },
          orderBy: { name: "asc" },
        }),
      ]);

    const studentRows = students.map((student) => {
      const am = student.assignments.find((item) => item.trip === "AM");
      const pm = student.assignments.find((item) => item.trip === "PM");
      const plan = (assignment?: (typeof student.assignments)[number]) => {
        if (!assignment) return "";
        if (assignment.waitingForAssignment) return "Waiting for company";
        if (assignment.busRoute?.number) {
          return `Bus ${assignment.busRoute.number}`;
        }
        if (assignment.daycare?.name) return `Daycare · ${assignment.daycare.name}`;
        if (assignment.customAddress) {
          return `Custom · ${addr(assignment.customAddress)}`;
        }
        return assignment.destination || "";
      };
      return {
        School: school.name,
        "Student ID": student.studentId,
        "First name": student.firstName,
        "Last name": student.lastName,
        Grade: student.grade,
        Classroom: student.classroom?.name || "",
        Teacher: student.classroom?.teachers[0]?.name || "",
        Parent: student.parentName,
        "Parent phone": student.parentPhone,
        "Parent phone 2": student.parentPhone2,
        "Parent email": student.parentEmail,
        "Home address": addr(student.homeAddress),
        "Daycare name": student.daycare?.name || "",
        "Daycare phone": student.daycare?.phone || "",
        "Daycare address": addr(student.daycare?.address),
        Vehicle: student.vehicle?.name || "",
        "AM plan": plan(am),
        "AM pickup": am?.pickupTime || "",
        "PM plan": plan(pm),
        "PM pickup": pm?.pickupTime || "",
        Notes: student.notes || "",
      };
    });

    const wb = XLSX.utils.book_new();
    sheet(wb, "Students", studentRows);
    sheet(
      wb,
      "Daycares",
      daycares.map((row) => ({
        Name: row.name,
        Phone: row.phone,
        Address: addr(row.address),
      })),
    );
    sheet(
      wb,
      "Bus routes",
      routes.map((row) => ({
        Number: row.number,
        Trip: row.trip,
        Name: row.name,
        Loading: row.loadingLocation,
        Notes: row.notes,
      })),
    );
    sheet(
      wb,
      "Vehicles",
      vehicles.map((row) => ({
        Name: row.name,
        Type: row.vehicleType,
      })),
    );
    sheet(
      wb,
      "Change requests",
      requests.map((row) => ({
        Created: row.createdAt.toISOString(),
        Student: row.student
          ? `${row.student.firstName} ${row.student.lastName}`
          : "",
        Title: row.title,
        Details: row.details,
        Status: row.status,
        "Bus / van": row.busNumber || "",
        Payload: row.payload,
      })),
    );
    sheet(
      wb,
      "Staff",
      users.map((row) => ({
        Name: row.name,
        Email: row.email,
        Role: row.role,
        "Assigned bus": row.assignedBus || "",
      })),
    );

    const filename = `ampmflow-${slug}-${stamp}.xlsx`;
    const path = join(outDir, filename);
    const content = XLSX.write(wb, {
      type: "buffer",
      bookType: "xlsx",
    }) as Buffer;
    writeFileSync(path, content);
    files.push({ path, filename, content });
    summary.push(
      `${school.name}: ${students.length} students · ${daycares.length} daycares · ${requests.length} requests`,
    );
    console.log(`Wrote ${path}`);
  }

  const to = recipientsFromEnv();
  if (files.length && to.length) {
    try {
      const mail = await sendExcelEmail({
        to,
        subject: `AMPM Flow daily Excel backup · ${stamp}`,
        text: [
          "Daily AMPM Flow Excel backup.",
          "Keep these files so you can verify roster, daycare, and open requests if the app is down.",
          "Full database restore still uses the encrypted SQL dump on Backblaze.",
          "",
          ...summary,
        ].join("\n"),
        attachments: files.map((file) => ({
          filename: file.filename,
          content: file.content,
        })),
      });
      if (mail.sent) {
        console.log(
          `Emailed ${files.length} Excel file(s) to ${to.join(", ")}`,
        );
      } else {
        // Do not fail the job — Backblaze still needs the Excel + SQL upload.
        console.warn(
          `Excel email failed (Backblaze upload will still run): ${mail.reason}`,
        );
        console.warn(
          "Fix: add GitHub secret RESEND_FROM with an address on a domain verified in Resend for this API key.",
        );
      }
    } catch (error) {
      console.warn(
        `Excel email failed (Backblaze upload will still run): ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  } else if (!to.length) {
    console.log(
      "DAILY_EXCEL_BACKUP_EMAIL not set — Excel files written, email skipped.",
    );
  }

  console.log(`EXCEL_COUNT=${files.length}`);
  for (const file of files) {
    console.log(`EXCEL_FILE=${file.filename}`);
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
