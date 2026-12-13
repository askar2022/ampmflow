export function studentHasDaycare(row: {
  daycareName?: string | null;
  daycareSchedule?: string | null;
  pmDropoff?: string | null;
}) {
  return Boolean(
    row.daycareName?.trim() ||
      /daycare/i.test(row.daycareSchedule || "") ||
      /daycare/i.test(row.pmDropoff || ""),
  );
}

export function printRowsForTrip<
  T extends {
    am: boolean;
    pm: boolean;
    daycareName?: string | null;
    daycareSchedule?: string | null;
    pmDropoff?: string | null;
  },
>(students: T[], trip: "AM" | "PM") {
  if (trip === "AM") {
    return students.filter((row) => row.am && !studentHasDaycare(row));
  }
  return students.filter((row) => row.pm || studentHasDaycare(row));
}

export function familyPhones(phone?: string | null, phone2?: string | null) {
  return [...new Set([phone, phone2].map((item) => (item || "").trim()).filter(Boolean))];
}
