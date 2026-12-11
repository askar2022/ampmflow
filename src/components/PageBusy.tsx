export function isNextNavigation(error: unknown) {
  const digest =
    typeof error === "object" && error && "digest" in error
      ? String((error as { digest?: string }).digest || "")
      : "";
  return (
    digest.startsWith("NEXT_REDIRECT") ||
    digest.startsWith("NEXT_NOT_FOUND") ||
    digest.startsWith("NEXT_HTTP_ERROR_FALLBACK")
  );
}

export function PageBusy({
  title = "This page is busy",
  href,
}: {
  title?: string;
  href: string;
}) {
  return (
    <div className="rounded-2xl border border-line bg-card px-5 py-8">
      <h1 className="font-serif text-3xl text-navy">{title}</h1>
      <p className="mt-2 max-w-xl text-muted">
        AMPM Flow could not finish loading this screen. Wait about a minute,
        then try again. Your password is fine — the database is catching up.
      </p>
      <a
        href={href}
        className="mt-5 inline-flex min-h-11 items-center rounded-[8px] bg-navy px-4 text-sm font-semibold text-white"
      >
        Try again
      </a>
    </div>
  );
}
