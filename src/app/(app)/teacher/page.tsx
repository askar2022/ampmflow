import { getSession } from "@/lib/auth";
import { PageBusy, isNextNavigation } from "@/components/PageBusy";
import { prisma } from "@/lib/prisma";
import { loadDeskStudents } from "@/lib/transportation";
import { loadChangeEvents } from "@/lib/operations";
import { eventPlanLabel } from "@/lib/operations";
import { formatTime } from "@/lib/dates";
import { LiveRefresh } from "@/components/LiveRefresh";
import { TeacherBoard } from "./TeacherBoard";

export default async function TeacherPage() {
  const session = await getSession();
  if (!session) return null;

  let students: Awaited<ReturnType<typeof loadDeskStudents>>["students"] = [];
  let heading = "School dismissal list";
  let events: Awaited<ReturnType<typeof loadChangeEvents>> = [];
  try {
    if (session.teacherId) {
      const teacher = await prisma.teacher.findUnique({
        where: { id: session.teacherId },
        include: { classroom: true },
      });
      if (teacher) {
        students = (
          await loadDeskStudents(session.schoolId, undefined, {
            classroomId: teacher.classroomId,
          })
        ).students;
        heading = `${teacher.name} · ${teacher.classroom.name}`;
      } else {
        students = (await loadDeskStudents(session.schoolId)).students;
      }
    } else {
      students = (await loadDeskStudents(session.schoolId)).students;
    }
    events = await loadChangeEvents(session.schoolId);
  } catch (error) {
    if (isNextNavigation(error)) throw error;
    return <PageBusy title="Classroom is busy" href="/teacher" />;
  }
  const pending = events
    .filter((event) =>
      event.acknowledgments.some(
        (ack) => ack.userId === session.id && !ack.acknowledgedAt,
      ),
    )
    .map((event) => ({
      id: event.id,
      studentName: `${event.student.firstName} ${event.student.lastName}`,
      at: formatTime(event.createdAt),
      by: event.createdBy.name,
      from: eventPlanLabel(event.previousPlan),
      to: eventPlanLabel(event.newPlan),
    }));

  return (
    <div className="space-y-3">
      <LiveRefresh />
      <a
        href="/print/export?kind=teacher"
        className="inline-block rounded-xl border border-line bg-card px-4 py-2 text-sm font-semibold"
      >
        Download Excel
      </a>
      <TeacherBoard heading={heading} students={students} pending={pending} />
    </div>
  );
}
