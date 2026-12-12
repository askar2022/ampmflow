import { getSession } from "@/lib/auth";
import { DiscontinueRequestForm } from "../DiscontinueRequestForm";

export const dynamic = "force-dynamic";

export default async function WaitingDiscontinuePage({
  searchParams,
}: {
  searchParams: Promise<{ student?: string }>;
}) {
  const session = await getSession();
  if (!session) return null;
  const { student: startStudentId = "" } = await searchParams;
  return <DiscontinueRequestForm initialStudentId={startStudentId} />;
}
