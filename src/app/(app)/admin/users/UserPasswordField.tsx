"use client";

import { useState, useTransition } from "react";
import { resetUserPassword } from "@/app/actions/users";

export function UserPasswordField({
  id,
  company,
}: {
  id: string;
  company?: boolean;
}) {
  const [pending, start] = useTransition();
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  return (
    <form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData();
        data.set("id", id);
        data.set("password", password);
        start(async () => {
          const result = await resetUserPassword(data);
          if (!result.ok) {
            setError(result.error || "Could not save the password.");
            setMessage("");
            return;
          }
          setPassword("");
          setError("");
          setMessage(
            result.company || company
              ? "Password saved. They sign in at /buscompany with this email, not the school page."
              : "Password saved. Tell them the new one.",
          );
        });
      }}
    >
      {company ? (
        <p className="text-sm text-muted">
          This is the bus company login. They must use{" "}
          <a href="/buscompany" className="font-medium text-teal hover:text-teal-deep">
            /buscompany
          </a>{" "}
          and this email. Changing a school admin password does not change this
          one.
        </p>
      ) : null}
      <label className="block text-sm font-semibold text-navy">
        Change password
        <input
          type="password"
          value={password}
          onChange={(event) => {
            setPassword(event.target.value);
            setMessage("");
            setError("");
          }}
          required
          minLength={4}
          placeholder="Type a new password"
          className="mt-1 w-full rounded-xl border border-line px-3 py-2.5 text-base font-normal"
        />
      </label>
      <button
        type="submit"
        disabled={pending || password.length < 4}
        className="min-h-11 w-full rounded-xl bg-navy px-4 py-2.5 text-base font-semibold text-white disabled:opacity-50 sm:w-auto"
      >
        {pending ? "Saving…" : "Save new password"}
      </button>
      {message ? <p className="text-sm font-medium text-teal-deep">{message}</p> : null}
      {error ? <p className="text-sm font-medium text-red">{error}</p> : null}
    </form>
  );
}
