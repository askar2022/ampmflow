import { redirect } from "next/navigation";
import { getSession, homePath, isPlatformAdmin } from "@/lib/auth";
import { LoginFrame } from "@/components/login/LoginFrame";
import { AddSchoolSignIn } from "@/components/landing/AddSchoolSignIn";

export default async function AdminSignInPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const session = await getSession();
  if (session) {
    if (session.role === "ADMINISTRATOR" && (await isPlatformAdmin(session))) {
      redirect("/platform");
    }
    redirect(homePath(session.role));
  }

  const { error } = await searchParams;

  return (
    <LoginFrame homeHref="/">
      <div className="text-left">
        <h2 className="text-lg font-semibold text-navy short-h:text-base">
          AMPM Flow administrator
        </h2>
        <p className="mt-2 text-sm leading-6 text-[#4b5563]">
          This sign-in is only for the AMPM Flow administrator. Schools and
          bus companies use the buttons on the home page.
        </p>
        <AddSchoolSignIn
          error={
            error === "pending"
              ? "This account is waiting for approval."
              : error === "admin"
                ? "This sign-in is only for the AMPM Flow administrator."
                : error === "db"
                  ? "Database is busy or unreachable. Wait one minute, then try again."
                  : error === "1"
                    ? "That email or password is not recognized."
                    : undefined
          }
        />
      </div>
    </LoginFrame>
  );
}
