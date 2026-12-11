"use client";

export default function RootError({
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
    <main className="mx-auto max-w-xl px-4 py-16">
      <h1 className="font-serif text-3xl text-navy">AMPM Flow is busy</h1>
      <p className="mt-2 text-muted">
        The page could not finish loading. Wait about a minute, then try
        again. This is not a password problem.
      </p>
      <button
        type="button"
        onClick={again}
        className="mt-5 inline-flex min-h-11 items-center rounded-[8px] bg-navy px-4 text-sm font-semibold text-white"
      >
        Try again
      </button>
    </main>
  );
}
