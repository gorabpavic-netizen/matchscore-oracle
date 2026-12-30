import type { Fixture } from "./appData";

export type DayGroup = {
  dayKey: string;
  fixtures: Fixture[];
};

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Formats a Date or ISO timestamp into YYYY-MM-DD in the given (or local) timezone. */
export function localDayKey(isoOrDate: string | Date, timeZone?: string): string {
  const date = typeof isoOrDate === "string" ? new Date(isoOrDate) : isoOrDate;
  if (!Number.isFinite(date.getTime())) return "";
  if (timeZone) {
    try {
      return new Intl.DateTimeFormat("en-CA", {
        timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(date);
    } catch {
      // Fallback to local clock if timezone identifier is invalid.
    }
  }
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Shifts a YYYY-MM-DD calendar day key by `offset` days without timezone drift. */
export function addDaysToKey(dayKey: string, offset: number): string {
  const parts = dayKey.split("-").map(Number);
  const y = parts[0];
  const m = parts[1];
  const d = parts[2];
  if (!y || !m || !d) return dayKey;
  const utc = Date.UTC(y, m - 1, d) + offset * MS_PER_DAY;
  return new Date(utc).toISOString().slice(0, 10);
}

/** Returns the exact 7-day label used in the day filter bar. */
export function formatDayTabLabel(
  dayKey: string,
  todayKey: string,
  lang: "en" | "hr",
): string {
  if (dayKey === todayKey) return lang === "hr" ? "Danas" : "Today";
  if (dayKey === addDaysToKey(todayKey, 1)) return lang === "hr" ? "Sutra" : "Tomorrow";
  const parts = dayKey.split("-").map(Number);
  const y = parts[0];
  const m = parts[1];
  const d = parts[2];
  if (!y || !m || !d) return dayKey;
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const weekday = new Intl.DateTimeFormat(lang === "hr" ? "hr-HR" : "en-GB", {
    weekday: "short",
    timeZone: "UTC",
  }).format(dt);
  const dd = String(d).padStart(2, "0");
  const mm = String(m).padStart(2, "0");
  return `${weekday.replace(/\.$/, "")} ${dd}.${mm}.`;
}

/** Groups all fixtures chronologically by calendar day with zero truncation. */
export function groupFixturesByDay(fixtures: Fixture[], timeZone?: string): DayGroup[] {
  const buckets = new Map<string, Fixture[]>();
  const sorted = [...fixtures].sort((a, b) => a.kickoff.localeCompare(b.kickoff));
  for (const fixture of sorted) {
    const key = localDayKey(fixture.kickoff, timeZone);
    if (!key) continue;
    const list = buckets.get(key);
    if (list) list.push(fixture);
    else buckets.set(key, [fixture]);
  }
  return [...buckets.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([dayKey, list]) => ({ dayKey, fixtures: list }));
}

/** Collects sorted unique league names present in the loaded 7-day slate. */
export function getUniqueLeagues(fixtures: Fixture[]): string[] {
  const set = new Set<string>();
  for (const f of fixtures) {
    if (f.league) set.add(f.league);
  }
  return [...set].sort((a, b) => a.localeCompare(b));
}

/** Filters fixtures across the 7-day slate without ever truncating results. */
export function filterExactScoreFixtures(
  fixtures: Fixture[],
  opts: {
    selectedDay: string;
    league: string;
    search: string;
    timeZone?: string;
  },
): Fixture[] {
  const q = opts.search.trim().toLowerCase();
  return [...fixtures]
    .filter((f) => {
      if (opts.selectedDay !== "all") {
        const key = localDayKey(f.kickoff, opts.timeZone);
        if (key !== opts.selectedDay) return false;
      }
      if (opts.league !== "all" && f.league !== opts.league) return false;
      if (q) {
        const hay = `${f.home} ${f.away} ${f.league}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => a.kickoff.localeCompare(b.kickoff));
}

/** Formats kickoff date + time compactly for match cards and 7-day slate rows. */
export function formatShortKickoff(iso: string, hr: boolean): string {
  const dt = new Date(iso);
  if (!Number.isFinite(dt.getTime())) return "";
  return dt.toLocaleString(hr ? "hr-HR" : "en-GB", {
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}
