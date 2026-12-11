import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { PageBusy, isNextNavigation } from "@/components/PageBusy";
import { loadCompanySchools } from "@/lib/company-access";
import { loadPrintDriverLists } from "@/lib/ridership";
import { companyFleetForSchool } from "@/lib/school-fleet";
import { DriverLists } from "@/app/(app)/print/DriverLists";
import { CompanyPrintSchoolPicker } from "./CompanyPrintSchoolPicker";

export const dynamic = "force-dynamic";

function PrintShell({
  companyName,
  schools,
  schoolId,
  schoolName,
  children,
}: {
  companyName: string;
  schools: { id: string; name: string; slug: string | null }[];
  schoolId: string;
  schoolName: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-serif text-4xl text-navy">{companyName}</h1>
        <p className="mt-1 text-lg font-semibold text-navy">Print list</p>
        <p className="mt-2 max-w-3xl text-muted">
          View every bus and van for this school. Print or export PDF for
          drivers — view only, no changes and no texts.
        </p>
        <CompanyPrintSchoolPicker
          schools={schools}
          schoolId={schoolId}
          schoolName={schoolName}
        />
      </div>
      {children}
    </div>
  );
}

async function CompanyPrintLists({ schoolId }: { schoolId: string }) {
  const lists = await loadPrintDriverLists(schoolId).catch((error) => {
    console.error("Company print list load failed", error);
    return {
      riders: [],
      buses: [] as string[],
      vans: [] as Awaited<ReturnType<typeof loadPrintDriverLists>>["vans"],
      busDrivers: {} as Record<string, string>,
      aimSchool: false,
    };
  });

  return (
    <DriverLists
      riders={lists.riders}
      buses={lists.buses}
      vans={lists.vans}
      busDrivers={lists.busDrivers}
      aimSchool={lists.aimSchool}
      viewOnly
    />
  );
}

export default async function CompanyPrintPage({
  searchParams,
}: {
  searchParams: Promise<{ school?: string }>;
}) {
  const session = await getSession();
  if (!session) return null;
  if (session.role !== "BUS_COMPANY") redirect("/print");

  const { school: wanted } = await searchParams;
  let schools: Awaited<ReturnType<typeof loadCompanySchools>> = [];
  try {
    schools = await loadCompanySchools(session);
  } catch (error) {
    if (isNextNavigation(error)) throw error;
    return <PageBusy title="Print list is busy" href="/company/print" />;
  }
  const selected =
    schools.find((school) => school.id === wanted || school.slug === wanted) ||
    schools[0];
  const companyName = session.name || "Bus company";

  if (!selected) {
    return (
      <div>
        <h1 className="font-serif text-4xl text-navy">{companyName}</h1>
        <p className="mt-1 text-lg font-semibold text-navy">Print list</p>
        <p className="mt-2 text-muted">
          No school is assigned to this login yet. Ask AMPM Flow to add the
          schools you serve.
        </p>
      </div>
    );
  }

  const fleet = companyFleetForSchool(selected.name);

  return (
    <PrintShell
      companyName={companyName}
      schools={schools}
      schoolId={selected.id}
      schoolName={selected.name}
    >
      <Suspense
        fallback={
          <DriverLists
            riders={[]}
            buses={fleet?.buses || []}
            vans={
              fleet?.vans.map((van) => ({
                id: van.id,
                name: van.name,
                driverName: "",
              })) || []
            }
            aimSchool={Boolean(fleet?.hideVan)}
            viewOnly
          />
        }
      >
        <CompanyPrintLists schoolId={selected.id} />
      </Suspense>
    </PrintShell>
  );
}
