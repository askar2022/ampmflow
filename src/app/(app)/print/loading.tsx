export default function PrintLoading() {
  return (
    <div className="space-y-6">
      <div className="h-10 w-72 animate-pulse rounded-xl bg-card" />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {Array.from({ length: 5 }).map((_, index) => (
          <div
            key={index}
            className="h-20 animate-pulse rounded-2xl border border-line bg-card"
          />
        ))}
      </div>
      <div className="h-64 animate-pulse rounded-2xl border border-line bg-card" />
    </div>
  );
}
