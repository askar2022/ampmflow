import { redirect } from "next/navigation";
import { getSession, isPlatformAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { logoutAction } from "@/app/actions/auth";
import {
  createBusCompanyForDemo,
  createSchoolForDemo,
  resetSchoolLoginPassword,
  updateBusCompanyName,
  updateBusCompanySchools,
} from "@/app/actions/users";
import {
  ensureCompanyColumns,
  loadSchoolsByCompanyEmail,
} from "@/lib/company-access";
import { loadPendingInquiries } from "@/lib/inquiries";
import { roleLabel } from "@/lib/format";
import { APP_NAME, APP_SUBTITLE } from "@/lib/school";
import { schoolLaunchLabel } from "@/lib/school-fleet";
import { APP_ORIGIN, ensureSchoolSlugs, schoolLoginUrl } from "@/lib/school-slug";

export const maxDuration = 60;

function within<T>(work: Promise<T>, empty: T, ms = 12000): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(empty), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(empty);
      },
    );
  });
}

export default async function PlatformSchoolsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string; detail?: string }>;
}) {
  const session = await getSession();
  if (!session) redirect("/");
  if (!(await isPlatformAdmin(session))) redirect("/");

  const { error, saved, detail } = await searchParams;
  await within(ensureSchoolSlugs().catch(() => undefined), undefined);
  await within(ensureCompanyColumns().catch(() => undefined), undefined);
  const [inquiries, schools, companies] = await Promise.all([
    within(loadPendingInquiries(), []),
    within(
      prisma.school
        .findMany({
          orderBy: { name: "asc" },
          select: { id: true, name: true, slug: true },
        })
        .catch(async () => {
          const rows = await prisma.school.findMany({
            orderBy: { name: "asc" },
            select: { id: true, name: true },
          });
          return rows.map((row) => ({ ...row, slug: null as string | null }));
        }),
      [] as { id: string; name: string; slug: string | null }[],
    ),
    within(
      prisma.user.findMany({
        where: { role: "BUS_COMPANY", active: true },
        select: { id: true, name: true, email: true, schoolId: true },
        orderBy: { name: "asc" },
      }),
      [] as {
        id: string;
        name: string;
        email: string;
        schoolId: string;
      }[],
    ),
  ]);
  const staff = await within(
    schools.length
      ? prisma.user.findMany({
          where: {
            schoolId: { in: schools.map((row) => row.id) },
            active: true,
            role: { in: ["ADMINISTRATOR", "COORDINATOR", "FRONT_DESK"] },
          },
          select: { id: true, schoolId: true, name: true, email: true, role: true },
          orderBy: [{ role: "asc" }, { name: "asc" }],
        })
      : Promise.resolve(
          [] as {
            id: string;
            schoolId: string;
            name: string;
            email: string;
            role: string;
          }[],
        ),
    [] as {
      id: string;
      schoolId: string;
      name: string;
      email: string;
      role: string;
    }[],
  );
  const companySchools = await within(
    Promise.all(
      companies.map(async (row) => ({
        id: row.id,
        schools: await loadSchoolsByCompanyEmail(row.email),
      })),
    ),
    [] as { id: string; schools: Awaited<ReturnType<typeof loadSchoolsByCompanyEmail>> }[],
  );
  const companyLogin = `${APP_ORIGIN.replace(/\/$/, "")}/buscompany`;

  return (
    <div className="min-h-dvh bg-[#f3f4f6] px-3 py-4 sm:px-4 sm:py-8">
      <div className="mx-auto w-full max-w-3xl space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="text-[26px] font-semibold tracking-tight text-navy sm:text-[32px]">
              {APP_NAME}
            </h1>
            <p className="mt-1 text-sm text-[#4b5563]">{APP_SUBTITLE}</p>
          </div>
          <form action={logoutAction}>
            <input type="hidden" name="next" value="landing" />
            <button className="rounded-full px-3 py-1.5 text-sm text-navy/70 hover:bg-white hover:text-navy">
              Sign out
            </button>
          </form>
        </div>

        {saved === "companypass" ? (
          <p className="rounded-[16px] bg-white px-4 py-3 text-sm font-medium text-teal-deep shadow-[0_16px_48px_rgba(15,23,42,0.08)]">
            Bus company password saved. Sign in at {companyLogin} with that
            company’s email — not the school email.
          </p>
        ) : saved === "password" ? (
          <p className="rounded-[16px] bg-white px-4 py-3 text-sm font-medium text-teal-deep shadow-[0_16px_48px_rgba(15,23,42,0.08)]">
            School password saved. That person signs in on the school page, not
            the bus company page.
          </p>
        ) : saved === "company" ? (
          <p className="rounded-[16px] bg-white px-4 py-3 text-sm font-medium text-teal-deep shadow-[0_16px_48px_rgba(15,23,42,0.08)]">
            The bus company is saved. It will show under Bus companies below.
          </p>
        ) : error === "password" ? (
          <p className="rounded-[16px] bg-white px-4 py-3 text-sm font-medium text-red shadow-[0_16px_48px_rgba(15,23,42,0.08)]">
            Password was not saved. Use 8 or more characters.
          </p>
        ) : null}

        <section className="rounded-[20px] border border-[#e8e8ea] bg-white p-6 shadow-[0_16px_48px_rgba(15,23,42,0.08)]">
          <h2 className="text-lg font-semibold text-navy">Add a school</h2>
          <p className="mt-2 text-sm leading-6 text-[#4b5563]">
            This page is only for the AMPM Flow administrator. It is not a
            school desk. Nia-Nur is the live production school. Aim Academy
            is set up and waiting for that school to approve going live.
            Automatic emails only go to production.
          </p>
          <form action={createSchoolForDemo} className="mt-5 grid gap-3 sm:grid-cols-2">
            <input
              name="schoolName"
              required
              placeholder="School name"
              className="w-full rounded-xl border border-line px-3 py-2"
            />
            <input
              name="slug"
              placeholder="Private link name (aim-academy)"
              className="w-full rounded-xl border border-line px-3 py-2"
            />
            <input
              name="name"
              required
              placeholder="Admin name"
              className="w-full rounded-xl border border-line px-3 py-2"
            />
            <input
              name="email"
              type="email"
              required
              placeholder="Admin email"
              className="w-full rounded-xl border border-line px-3 py-2"
            />
            <input
              name="password"
              type="password"
              required
              minLength={8}
              placeholder="Temporary password (8+ characters)"
              className="w-full rounded-xl border border-line px-3 py-2 sm:col-span-2"
            />
            <button className="rounded-xl bg-navy px-4 py-2.5 font-semibold text-white sm:col-span-2">
              Create school and first admin
            </button>
          </form>
        </section>

        <section className="rounded-[20px] border border-[#e8e8ea] bg-white p-6 shadow-[0_16px_48px_rgba(15,23,42,0.08)]">
          <h2 className="text-lg font-semibold text-navy">Add a bus company</h2>
          <p className="mt-2 text-sm leading-6 text-[#4b5563]">
            Add the company, then check the schools under it. They all sign
            in at the same page and only see those schools. You can use a
            temporary name now and change it later under Bus companies.
          </p>
          <p className="mt-2 break-all text-sm text-[#4b5563]">{companyLogin}</p>
          {error === "exists" ? (
            <p className="mt-3 text-sm text-red">
              That email is already a school or AMPM Flow login. Use the bus
              company’s own email.
            </p>
          ) : error === "name" ? (
            <p className="mt-3 text-sm text-red">
              Company name, email, and a password with 8 or more characters
              are required.
            </p>
          ) : error === "schools" ? (
            <p className="mt-3 text-sm text-red">
              Add a school first, then add the bus company.
            </p>
          ) : error === "save" ? (
            <p className="mt-3 text-sm text-red">
              Could not save the bus company.
              {detail ? ` ${detail}` : " Try a new company email."}
            </p>
          ) : error === "password" ? (
            <p className="mt-3 text-sm text-red">
              Password was not saved. Use 8 or more characters.
            </p>
          ) : null}
          {schools.length ? (
            <form
              action={createBusCompanyForDemo}
              className="mt-5 grid gap-3 sm:grid-cols-2"
            >
              <input
                name="companyName"
                required
                placeholder="Company name — you can change this later"
                className="w-full rounded-xl border border-line px-3 py-2"
              />
              <input
                name="email"
                type="email"
                required
                placeholder="Company email"
                className="w-full rounded-xl border border-line px-3 py-2"
              />
              <input
                name="password"
                type="password"
                required
                minLength={8}
                placeholder="Temporary password (8+ characters)"
                className="w-full rounded-xl border border-line px-3 py-2 sm:col-span-2"
              />
              <fieldset className="sm:col-span-2">
                <legend className="text-sm font-semibold text-navy">
                  Schools under this company
                </legend>
                <p className="mt-1 text-sm text-[#4b5563]">
                  Check every school this company drives. They will see this
                  list after they sign in.
                </p>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  {schools.map((row) => (
                    <label
                      key={row.id}
                      className="inline-flex items-center gap-2 text-sm text-navy"
                    >
                      <input
                        type="checkbox"
                        name="schoolId"
                        value={row.id}
                        className="size-4 rounded border-[#d8dce2] text-navy focus:ring-2 focus:ring-navy"
                      />
                      {row.name}
                      <span className="text-xs text-[#4b5563]">
                        {" "}
                        · {schoolLaunchLabel(row.name)}
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <button className="rounded-xl bg-navy px-4 py-2.5 font-semibold text-white sm:col-span-2">
                Create bus company
              </button>
            </form>
          ) : (
            <p className="mt-4 text-sm text-red">
              Add a school first, then add the bus company.
            </p>
          )}
        </section>

        {inquiries.length ? (
          <section className="rounded-[20px] border border-[#e8e8ea] bg-white p-6 shadow-[0_16px_48px_rgba(15,23,42,0.08)]">
            <h2 className="text-lg font-semibold text-navy">School requests</h2>
            <p className="mt-2 text-sm text-[#4b5563]">
              These schools contacted AMPM Flow. They are not active until you
              set them up.
            </p>
            <ul className="mt-4 divide-y divide-line">
              {inquiries.map((row) => (
                <li key={row.id} className="py-3 text-sm">
                  <div className="font-medium">{row.schoolName}</div>
                  <div className="text-[#4b5563]">
                    {row.name} · {row.email}
                  </div>
                  {row.note ? <div className="mt-1 text-[#4b5563]">{row.note}</div> : null}
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section className="rounded-[20px] border border-[#e8e8ea] bg-white p-6 shadow-[0_16px_48px_rgba(15,23,42,0.08)]">
          <h2 className="text-lg font-semibold text-navy">
            Bus companies on AMPM Flow
          </h2>
          <p className="mt-2 text-sm text-[#4b5563]">
            They sign in at {companyLogin} and see only the schools under
            them. You can change the company name, schools, or password
            here anytime.
          </p>
          {companies.length ? (
            <ul className="mt-4 divide-y divide-line">
              {companies.map((row) => {
                const assigned =
                  companySchools.find((item) => item.id === row.id)?.schools ||
                  [];
                const assignedIds = new Set(assigned.map((school) => school.id));
                return (
                  <li key={row.id} className="py-4">
                    <div className="font-medium text-navy">{row.name}</div>
                    <div className="mt-0.5 break-all text-sm text-[#4b5563]">
                      {row.email}
                    </div>
                    <form
                      action={updateBusCompanyName}
                      className="mt-3 flex flex-wrap gap-2"
                    >
                      <input type="hidden" name="userId" value={row.id} />
                      <input
                        name="companyName"
                        required
                        defaultValue={row.name}
                        placeholder="Company name"
                        className="min-w-[180px] flex-1 rounded-xl border border-line px-3 py-2 text-sm"
                      />
                      <button className="rounded-xl bg-navy px-3 py-2 text-sm font-semibold text-white">
                        Save company name
                      </button>
                    </form>
                    {assigned.length ? (
                      <div className="mt-2 text-sm text-[#4b5563]">
                        Schools · {assigned.map((school) => school.name).join(", ")}
                      </div>
                    ) : (
                      <p className="mt-2 text-sm text-red">
                        No schools under this company yet.
                      </p>
                    )}
                    <form action={updateBusCompanySchools} className="mt-3">
                      <input type="hidden" name="userId" value={row.id} />
                      <div className="grid gap-2 sm:grid-cols-2">
                        {schools.map((school) => (
                          <label
                            key={school.id}
                            className="inline-flex items-center gap-2 text-sm text-navy"
                          >
                            <input
                              type="checkbox"
                              name="schoolId"
                              value={school.id}
                              defaultChecked={assignedIds.has(school.id)}
                              className="size-4 rounded border-[#d8dce2] text-navy focus:ring-2 focus:ring-navy"
                            />
                            {school.name}
                            <span className="text-xs text-[#4b5563]">
                              {" "}
                              · {schoolLaunchLabel(school.name)}
                            </span>
                          </label>
                        ))}
                      </div>
                      <button className="mt-3 rounded-xl bg-navy px-3 py-2 text-sm font-semibold text-white">
                        Save schools
                      </button>
                    </form>
                    <p className="mt-2 text-sm text-[#4b5563]">
                      Sign in at {companyLogin} with {row.email}. School staff
                      use a different email.
                    </p>
                    <form
                      action={resetSchoolLoginPassword}
                      className="mt-2 flex flex-wrap gap-2"
                    >
                      <input type="hidden" name="userId" value={row.id} />
                      <input
                        name="password"
                        type="password"
                        required
                        minLength={8}
                        placeholder="New bus password (8+ characters)"
                        className="min-w-[180px] flex-1 rounded-xl border border-line px-3 py-2 text-sm"
                      />
                      <button className="rounded-xl bg-navy px-3 py-2 text-sm font-semibold text-white">
                        Set bus password
                      </button>
                    </form>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="mt-4 text-sm text-[#4b5563]">
              No bus company login yet.
            </p>
          )}
        </section>

        <section className="rounded-[20px] border border-[#e8e8ea] bg-white p-6 shadow-[0_16px_48px_rgba(15,23,42,0.08)]">
          <h2 className="text-lg font-semibold text-navy">Schools on AMPM Flow</h2>
          <p className="mt-2 text-sm text-[#4b5563]">
            Production is Nia-Nur. Aim stays waiting for school approval until
            they say they are ready. If you forget a school login, the admin
            email is here. You can also set a new password for that person.
          </p>
          <ul className="mt-4 divide-y divide-line">
            {schools.map((row) => {
              const logins = staff.filter((user) => user.schoolId === row.id);
              return (
                <li key={row.id} className="py-4">
                  <div className="font-medium text-navy">
                    {row.name}
                    <span className="ml-2 text-sm font-normal text-[#4b5563]">
                      {schoolLaunchLabel(row.name)}
                    </span>
                  </div>
                  {row.slug ? (
                    <div className="mt-1 text-sm text-[#4b5563]">
                      {schoolLoginUrl(row.slug)}
                    </div>
                  ) : null}
                  {logins.length ? (
                    <ul className="mt-3 space-y-3">
                      {logins.map((user) => (
                        <li key={user.id} className="rounded-xl bg-[#f7f7f8] px-3 py-3">
                          <div className="text-sm font-medium text-navy">
                            {user.name} · {roleLabel(user.role)}
                          </div>
                          <div className="mt-0.5 break-all text-sm text-[#4b5563]">
                            {user.email}
                          </div>
                          <form
                            action={resetSchoolLoginPassword}
                            className="mt-2 flex flex-wrap gap-2"
                          >
                            <input type="hidden" name="userId" value={user.id} />
                            <input
                              name="password"
                              type="password"
                              required
                              minLength={8}
                              placeholder="New password (8+ characters)"
                              className="min-w-[180px] flex-1 rounded-xl border border-line px-3 py-2 text-sm"
                            />
                            <button className="rounded-xl bg-navy px-3 py-2 text-sm font-semibold text-white">
                              Set new password
                            </button>
                          </form>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-2 text-sm text-red">
                      No active admin login yet for this school.
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </div>
  );
}
