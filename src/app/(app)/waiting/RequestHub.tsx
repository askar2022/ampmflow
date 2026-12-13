"use client";

import Link from "next/link";
import { Bus, Home, MapPin, UserMinus } from "lucide-react";

const CHOICES = [
  {
    href: "/waiting/route",
    title: "New Route Request",
    blurb: "Student is new to the school and needs a bus or van.",
    action: "Create Request",
    wrap: "border-blue/20 bg-[#eef6ff]",
    iconWrap: "bg-blue text-white",
    icon: Bus,
  },
  {
    href: "/waiting/daycare",
    title: "Daycare Add or Change",
    blurb: "Send an existing student to daycare or update daycare details and days.",
    action: "Create Request",
    wrap: "border-emerald-200 bg-emerald-50",
    iconWrap: "bg-green text-white",
    icon: Home,
  },
  {
    href: "/waiting/address",
    title: "New Address",
    blurb: "Temporary or permanent drop-off at a different address.",
    action: "Create Request",
    wrap: "border-violet-200 bg-violet-50",
    iconWrap: "bg-violet-600 text-white",
    icon: MapPin,
  },
  {
    href: "/waiting/discontinue",
    title: "Discontinue Transportation",
    blurb:
      "Student left school or stopped riding. They go to Archive, never deleted. Bus or van comes off after the company confirms.",
    action: "Create Request",
    wrap: "border-amber-200 bg-amber-50",
    iconWrap: "bg-amber-500 text-white",
    icon: UserMinus,
  },
] as const;

export function RequestHub() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-serif text-4xl text-navy">Submit new Request</h1>
        <p className="mt-2 max-w-2xl text-muted">
          Choose the request type. Each request notifies the bus company,
          parent, teacher, and school staff after you confirm on the last step.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {CHOICES.map((choice) => {
          const Icon = choice.icon;
          return (
            <Link
              key={choice.href}
              href={choice.href}
              prefetch={false}
              className={`flex h-full flex-col rounded-2xl border p-5 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md ${choice.wrap}`}
            >
              <span
                className={`inline-flex h-12 w-12 items-center justify-center rounded-2xl ${choice.iconWrap}`}
              >
                <Icon className="h-6 w-6" />
              </span>
              <h2 className="mt-4 font-serif text-2xl text-navy">
                {choice.title}
              </h2>
              <p className="mt-2 flex-1 text-sm text-muted">{choice.blurb}</p>
              <span className="mt-4 inline-flex items-center text-sm font-semibold text-navy">
                {choice.action} →
              </span>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
