"use client";

export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          fontFamily:
            "Inter, ui-sans-serif, system-ui, -apple-system, sans-serif",
          background: "#f6f8fa",
          color: "#0b2942",
        }}
      >
        <main style={{ maxWidth: 40 * 16, margin: "0 auto", padding: "3rem 1rem" }}>
          <h1 style={{ fontSize: "1.75rem", margin: 0 }}>AMPM Flow is busy</h1>
          <p style={{ marginTop: 12, color: "#52606d", lineHeight: 1.5 }}>
            The page could not load from the server. Wait about a minute, then
            reload. This is not a password problem.
          </p>
          <button
            type="button"
            onClick={() => {
              if (typeof window !== "undefined") {
                window.location.reload();
                return;
              }
              reset();
            }}
            style={{
              marginTop: 20,
              minHeight: 44,
              padding: "0 16px",
              border: 0,
              borderRadius: 8,
              background: "#0b2942",
              color: "#fff",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Reload
          </button>
        </main>
      </body>
    </html>
  );
}
