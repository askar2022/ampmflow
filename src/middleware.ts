import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { jwtVerify } from "jose";

const secret = new TextEncoder().encode(
  process.env.SESSION_SECRET || "dev-only-change-me",
);

const PUBLIC_EXACT = ["/", "/admin"];
const PUBLIC_PREFIX = [
  "/login",
  "/schools",
  "/contact",
  "/s",
  "/buscompany",
  "/buscampny",
];

function isPublicPath(pathname: string) {
  if (PUBLIC_EXACT.includes(pathname)) return true;
  return PUBLIC_PREFIX.some(
    (path) => pathname === path || pathname.startsWith(`${path}/`),
  );
}

/** Sign-in pages stay open so a bus company session cannot block a school login. */
function isSignInPath(pathname: string) {
  return (
    pathname === "/login" ||
    pathname.startsWith("/login/") ||
    pathname === "/buscompany" ||
    pathname === "/admin" ||
    pathname === "/s" ||
    pathname.startsWith("/s/")
  );
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (
    pathname.startsWith("/_next") ||
    pathname.startsWith("/favicon") ||
    pathname.startsWith("/api/cron") ||
    pathname.includes(".")
  ) {
    return NextResponse.next();
  }

  const token = request.cookies.get("bdt_session")?.value;
  let role: string | null = null;
  if (token) {
    try {
      const { payload } = await jwtVerify(token, secret);
      role = String(payload.role);
    } catch {
      role = null;
    }
  }

  if (isPublicPath(pathname)) {
    if (role && pathname !== "/" && !isSignInPath(pathname)) {
      const url = request.nextUrl.clone();
      url.pathname =
        role === "TEACHER"
          ? "/teacher"
          : role === "BUS_COMPANY"
            ? "/company"
            : role === "BUS_ASSISTANT"
              ? "/checkin"
              : "/dashboard";
      return NextResponse.redirect(url);
    }
    return NextResponse.next();
  }

  if (!role) {
    const url = request.nextUrl.clone();
    url.pathname = pathname.startsWith("/platform")
      ? "/admin"
      : pathname.startsWith("/company")
        ? "/buscompany"
        : "/login";
    return NextResponse.redirect(url);
  }

  // Signed-in staff only — not public to people outside the school.
  if (pathname.startsWith("/privacy") || pathname.startsWith("/terms")) {
    return NextResponse.next();
  }

  if (role === "TEACHER" && !["/teacher", "/print"].some((p) => pathname.startsWith(p))) {
    if (pathname.startsWith("/api")) return NextResponse.next();
    const url = request.nextUrl.clone();
    url.pathname = "/teacher";
    return NextResponse.redirect(url);
  }

  if (role === "BUS_ASSISTANT" && !pathname.startsWith("/checkin")) {
    const url = request.nextUrl.clone();
    url.pathname = "/checkin";
    return NextResponse.redirect(url);
  }

  if (
    pathname.startsWith("/admin") &&
    role !== "ADMINISTRATOR"
  ) {
    const url = request.nextUrl.clone();
    url.pathname = "/dashboard";
    return NextResponse.redirect(url);
  }

  if (role === "BUS_COMPANY" && !pathname.startsWith("/company")) {
    if (pathname.startsWith("/api") || pathname.startsWith("/print")) {
      return NextResponse.next();
    }
    const url = request.nextUrl.clone();
    url.pathname = "/company";
    return NextResponse.redirect(url);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
