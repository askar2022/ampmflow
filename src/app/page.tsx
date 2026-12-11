import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession, homePath, isPlatformAdmin } from "@/lib/auth";
import { APP_NAME, APP_SUBTITLE } from "@/lib/school";

export default async function Home() {
  const session = await getSession();
  if (session) {
    if (session.role === "ADMINISTRATOR" && (await isPlatformAdmin(session))) {
      redirect("/platform");
    }
    redirect(homePath(session.role));
  }

  return (
    <div className="min-h-dvh bg-[#f3f4f6] px-3 py-4 sm:px-4 sm:py-8">
      <div className="mx-auto w-full max-w-5xl">
        <div className="overflow-hidden rounded-2xl border border-[#e8e8ea] bg-white shadow-[0_16px_48px_rgba(15,23,42,0.08)] sm:rounded-[24px]">
          <img
            src="/landingimage.png"
            alt=""
            className="h-44 w-full object-cover object-[70%_center] sm:h-72 sm:object-center md:h-96"
          />
        </div>

        <div className="mx-auto mt-6 max-w-3xl">
          <div className="flex items-center justify-center gap-3">
            <h1 className="text-[26px] font-semibold leading-none tracking-tight text-navy sm:text-[32px]">
              {APP_NAME}
            </h1>
            <Link
              href="/admin"
              className="rounded-full border border-navy/20 bg-white px-3 py-1 text-xs font-semibold text-navy hover:bg-navy hover:text-white"
            >
              Admin
            </Link>
          </div>
          <p className="mt-2 text-center text-sm font-medium text-[#4b5563]">
            {APP_SUBTITLE}
          </p>
        </div>

        <div className="mx-auto mt-6 grid max-w-3xl gap-4 sm:grid-cols-2">
          <section className="rounded-[20px] border border-[#e8e8ea] bg-white p-6 shadow-[0_16px_48px_rgba(15,23,42,0.08)]">
            <h2 className="text-lg font-semibold text-navy">Already at a school</h2>
            <p className="mt-2 text-sm leading-6 text-[#4b5563]">
              Use the private sign-in link your school gave you, or sign in
              here. Ask your school administrator if you need an account.
            </p>
            <Link
              href="/login"
              className="mt-5 inline-flex min-h-11 w-full items-center justify-center rounded-[8px] bg-navy px-4 py-2.5 text-[16px] font-semibold text-white hover:bg-navy-deep"
            >
              Sign in
            </Link>
          </section>

          <section className="rounded-[20px] border border-[#e8e8ea] bg-white p-6 shadow-[0_16px_48px_rgba(15,23,42,0.08)]">
            <h2 className="text-lg font-semibold text-navy">Bus company</h2>
            <p className="mt-2 text-sm leading-6 text-[#4b5563]">
              See today’s changes for the schools you drive. Assign a bus or
              van.
            </p>
            <Link
              href="/buscompany"
              className="mt-5 inline-flex min-h-11 w-full items-center justify-center rounded-[8px] bg-navy px-4 py-2.5 text-[16px] font-semibold text-white hover:bg-navy-deep"
            >
              Bus company sign in
            </Link>
          </section>

          <section className="rounded-[20px] border border-[#e8e8ea] bg-white p-6 shadow-[0_16px_48px_rgba(15,23,42,0.08)] sm:col-span-2">
            <h2 className="text-lg font-semibold text-navy">Talk to AMPM Flow</h2>
            <p className="mt-2 text-sm leading-6 text-[#4b5563]">
              Send a message to the AMPM Flow administrator. Schools cannot
              add themselves.
            </p>
            <Link
              href="/contact"
              className="mt-5 inline-flex min-h-11 w-full items-center justify-center rounded-[8px] border border-navy px-4 py-2.5 text-[16px] font-semibold text-navy hover:bg-navy hover:text-white sm:w-auto sm:min-w-48"
            >
              Contact us
            </Link>
          </section>
        </div>
      </div>
    </div>
  );
}
