/** School-week days for partial daycare (home on the other days). */
export const WEEKDAY_CODES = ["MO", "TU", "WE", "TH", "FR"] as const;
export type WeekdayCode = (typeof WEEKDAY_CODES)[number];

export const WEEKDAY_LABELS: Record<WeekdayCode, string> = {
  MO: "Monday",
  TU: "Tuesday",
  WE: "Wednesday",
  TH: "Thursday",
  FR: "Friday",
};

export const WEEKDAY_SHORT: Record<WeekdayCode, string> = {
  MO: "Mon",
  TU: "Tue",
  WE: "Wed",
  TH: "Thu",
  FR: "Fri",
};

export function normalizeWeekdays(raw: unknown): WeekdayCode[] {
  if (!Array.isArray(raw)) return [];
  const allowed = new Set<string>(WEEKDAY_CODES);
  return [
    ...new Set(
      raw
        .map((item) => String(item || "").trim().toUpperCase().slice(0, 2))
        .filter((item): item is WeekdayCode => allowed.has(item)),
    ),
  ].sort(
    (a, b) => WEEKDAY_CODES.indexOf(a) - WEEKDAY_CODES.indexOf(b),
  );
}

/** Compact range when consecutive (Mon–Thu), otherwise comma list. */
export function formatDaycareDaysLabel(days: WeekdayCode[]) {
  const clean = normalizeWeekdays(days);
  if (!clean.length) return "";
  const indexes = clean.map((day) => WEEKDAY_CODES.indexOf(day));
  const consecutive = indexes.every(
    (value, i) => i === 0 || value === indexes[i - 1] + 1,
  );
  if (consecutive && clean.length > 1) {
    return `${WEEKDAY_SHORT[clean[0]]}–${WEEKDAY_SHORT[clean[clean.length - 1]]}`;
  }
  return clean.map((day) => WEEKDAY_SHORT[day]).join(", ");
}

export function homeDaysFromDaycare(days: WeekdayCode[]) {
  const daycare = new Set(normalizeWeekdays(days));
  return WEEKDAY_CODES.filter((day) => !daycare.has(day));
}

export function daycareScheduleSummary(args: {
  daycareDays: WeekdayCode[];
  daycareName?: string;
  currentRide?: string;
}) {
  const daycareDays = normalizeWeekdays(args.daycareDays);
  if (!daycareDays.length) return "";
  const homeDays = homeDaysFromDaycare(daycareDays);
  const daycareLabel = args.daycareName?.trim() || "Daycare";
  const daycarePart = `Daycare (${daycareLabel}) ${formatDaycareDaysLabel(daycareDays)}`;
  if (!homeDays.length) {
    return `${daycarePart} · every school day`;
  }
  const ride = args.currentRide?.trim() || "current bus/van";
  return `${daycarePart} · Home on ${formatDaycareDaysLabel(homeDays)} stays on ${ride}`;
}

/** Short lines for company Open requests Request column. */
export function daycareScheduleLines(args: {
  daycareDays: WeekdayCode[];
  daycareName?: string;
  currentRide?: string;
}) {
  const daycareDays = normalizeWeekdays(args.daycareDays);
  if (!daycareDays.length) return [] as string[];
  const homeDays = homeDaysFromDaycare(daycareDays);
  const ride = args.currentRide?.trim() || "same bus or van";
  const lines = [
    `${formatDaycareDaysLabel(daycareDays)}: daycare${
      args.daycareName?.trim() ? ` · ${args.daycareName.trim()}` : ""
    }`,
  ];
  if (homeDays.length) {
    lines.push(
      `${formatDaycareDaysLabel(homeDays)}: home, ${ride}`,
    );
  } else {
    lines.push("Every school day: daycare");
  }
  return lines;
}
