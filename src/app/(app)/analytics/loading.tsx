export default function AnalyticsLoading() {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-2">
          <div className="h-10 w-72 animate-pulse rounded-xl bg-card" />
          <div className="h-4 w-96 max-w-full animate-pulse rounded-lg bg-card" />
        </div>
        <div className="h-10 w-64 animate-pulse rounded-full bg-card" />
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        {Array.from({ length: 6 }).map((_, index) => (
          <div
            key={index}
            className="h-20 animate-pulse rounded-2xl border border-line bg-card"
          />
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="h-72 animate-pulse rounded-2xl border border-line bg-card" />
        <div className="h-72 animate-pulse rounded-2xl border border-line bg-card" />
      </div>
      <div className="h-56 animate-pulse rounded-2xl border border-line bg-card" />
    </div>
  );
}
