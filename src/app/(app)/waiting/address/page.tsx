import { getSession } from "@/lib/auth";
import { StudentChangeRequestForm } from "../StudentChangeRequestForm";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export default async function WaitingAddressPage({
  searchParams,
}: {
  searchParams: Promise<{ student?: string; edit?: string }>;
}) {
  const session = await getSession();
  if (!session) return null;
  const { student: startStudentId = "", edit: editRequestId = "" } =
    await searchParams;

  return (
    <StudentChangeRequestForm
      kind="address"
      initialStudentId={startStudentId}
      editRequestId={editRequestId}
      canPermanent={
        session.role === "ADMINISTRATOR" || session.role === "COORDINATOR"
      }
    />
  );
}
