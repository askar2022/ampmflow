import Link from "next/link";
import { checkDatabase, isDatabaseConfigured, prisma } from "@/lib/prisma";
import { supabaseConfigured } from "@/lib/supabase-admin";
import { LoginFrame } from "@/components/login/LoginFrame";
import { SignInForm } from "@/components/login/SignInForm";
import { SetupForm } from "@/components/login/SetupForm";

export const dynamic = "force-dynamic";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; requested?: string; reset?: string }>;
}) {
  const { error, requested, reset } = await searchParams;
  const httpsReady = supabaseConfigured();
  const postgresReady = isDatabaseConfigured();

  let needsSetup = false;
  if (!httpsReady && postgresReady) {
    const db = await Promise.race([
      checkDatabase(),
      new Promise<Awaited<ReturnType<typeof checkDatabase>>>((resolve) =>
        setTimeout(
          () =>
            resolve({
              ok: false,
              reason: "unreachable",
              host: "",
              port: "",
              code: "timeout",
            }),
          4000,
        ),
      ),
    ]);
    if (db.ok) {
      try {
        const userCount = await Promise.race([
          prisma.user.count(),
          new Promise<number>((_, reject) =>
            setTimeout(() => reject(new Error("count-timeout")), 3000),
          ),
        ]);
        needsSetup = userCount === 0;
      } catch {
        needsSetup = false;
      }
    }
  }

  const showConnectHelp = !httpsReady && !postgresReady;
  const showSetup = needsSetup;

  return (
    <LoginFrame variant={showSetup ? "signup" : "signin"}>
      {showConnectHelp ? (
        <div className="text-left">
          <h2 className="text-lg font-semibold text-navy short-h:text-base">
            Connect Supabase
          </h2>
          <p className="mt-2 text-sm text-red">
            Vercel needs the same two HTTPS keys your other school apps use.
            You do not need DATABASE_URL or DIRECT_URL.
          </p>
          <ol className="mt-4 list-decimal space-y-2 pl-5 text-sm text-ink">
            <li>Open Supabase → Project Settings → API.</li>
            <li>
              Copy the Project URL into{" "}
              <strong>NEXT_PUBLIC_SUPABASE_URL</strong>.
            </li>
            <li>
              Copy the <strong>service_role</strong> key into{" "}
              <strong>SUPABASE_SERVICE_ROLE_KEY</strong>.
            </li>
            <li>Save those two on Vercel for Production, then redeploy.</li>
          </ol>
        </div>
      ) : showSetup ? (
        <div>
          <h2 className="text-lg font-semibold text-navy short-h:text-base">
            Create account
          </h2>
          <p className="mt-0.5 text-sm text-[#7b8490]">
            Create your AMPM Flow administrator account.
          </p>
          <div className="mt-3 short-h:mt-2.5">
            <SetupForm
              error={
                error === "setup"
                  ? "School name, your name, email, and password are required."
                  : undefined
              }
            />
          </div>
        </div>
      ) : (
        <div>
          <h2
            id="login-heading"
            className="text-lg font-semibold text-navy short-h:text-base"
          >
            Welcome back
          </h2>
          <p className="mt-0.5 text-sm text-[#7b8490]">
            Sign in with the account your school administrator created. Ask
            them if you need an account.
          </p>
          <div className="mt-3 short-h:mt-2.5">
            <SignInForm
              authError={
                error === "pending"
                  ? "Your account is waiting for an administrator to approve it."
                  : error === "db"
                    ? "Sign-in is busy. Wait one minute, then try again."
                    : error === "1"
                      ? "That email or password is not recognized."
                      : undefined
              }
              notice={
                reset === "1"
                  ? "Your password is updated. Sign in with the new one."
                  : requested === "school"
                    ? "We received your message. You will get a private sign-in link after AMPM Flow sets up the school."
                    : undefined
              }
            />
            <p className="mt-3 text-center text-sm">
              <Link
                href="/"
                className="font-medium text-teal hover:text-teal-deep"
              >
                AMPM Flow administrator
              </Link>
              {" · "}
              <Link
                href="/buscompany"
                className="font-medium text-teal hover:text-teal-deep"
              >
                Bus company sign in
              </Link>
            </p>
          </div>
        </div>
      )}
    </LoginFrame>
  );
}
