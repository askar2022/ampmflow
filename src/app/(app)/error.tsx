"use client";

export default function AppError({
  reset,
  retry,
}: {
  error: Error & { digest?: string };
  reset: () => void;
  retry?: () => void;
}) {
  function again() {
    if (retry) {
      retry();
      return;
    }
    if (typeof window !== "undefined") {
      window.location.reload();
      return;
    }
    reset();
  }

  return (
    <div className="rounded-2xl border border-line bg-card px-5 py-8">
      <h1 className="font-serif text-3xl text-navy">This page is busy</h1>
      <p className="mt-2 max-w-xl text-muted">
        AMPM Flow could not finish loading this screen. Wait about a minute,
        then try again. Your password is fine — the database is catching up.
      </p>
      <button
        type="button"
        onClick={again}
        className="mt-5 inline-flex min-h-11 items-center rounded-[8px] bg-navy px-4 text-sm font-semibold text-white"
      >
        Try again
      </button>
    </div>
  );
}
