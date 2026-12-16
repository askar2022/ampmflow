import { getSession } from "@/lib/auth";
import { RouteRequestForm } from "../RouteRequestForm";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Paint the form immediately — bus company email loads in the client. */
export default async function WaitingRoutePage({
  searchParams,
}: {
  searchParams: Promise<{ edit?: string }>;
}) {
  const session = await getSession();
  if (!session) return null;
  const { edit: editRequestId = "" } = await searchParams;
  return <RouteRequestForm editRequestId={editRequestId} />;
}
