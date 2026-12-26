import { z } from "zod";
import {
  calculatePrediction,
  type Odds,
  type ModelOptions,
  type Prediction,
} from "./calculationEngine";
export type Entry = {
  id: string;
  time: string;
  odds: Odds;
  result: Prediction;
  favorite: boolean;
  options: ModelOptions;
  homeTeam?: string;
  awayTeam?: string;
  league?: string;
  matchId?: string;
  actual?: string | undefined;
};
export type Fixture = {
  id: string;
  home: string;
  away: string;
  league: string;
  kickoff: string;
  odds: Odds | null;
  homeId?: number | undefined;
  awayId?: number | undefined;
  actual?: string | undefined;
};
export const LEAGUES = [
  { id: 39, name: "Premier League" },
  { id: 140, name: "La Liga" },
  { id: 135, name: "Serie A" },
  { id: 78, name: "Bundesliga" },
  { id: 61, name: "Ligue 1" },
  { id: 2, name: "Champions League" },
  { id: 3, name: "Europa League" },
  { id: 88, name: "Eredivisie" },
  { id: 94, name: "Primeira Liga" },
  { id: 179, name: "Scottish Premiership" },
  { id: 203, name: "Turkish Süper Lig" },
  { id: 144, name: "Belgian Pro League" },
];
export type Preferences = {
  lang: "en" | "hr";
  light: boolean;
  sound: boolean;
  alternatives: number;
  heatmap: boolean;
  comparison: boolean;
  autoRefresh: boolean;
  league: number;
};
export const DEFAULT_PREFERENCES: Preferences = {
  lang: "en",
  light: false,
  sound: false,
  alternatives: 3,
  heatmap: true,
  comparison: true,
  autoRefresh: false,
  league: 39,
};
export function accuracy(entries: Entry[]) {
  const settled = entries.filter((e) => e.actual).sort((a, b) => b.time.localeCompare(a.time));
  const last = settled.slice(0, 10);
  const correct = (e: Entry) =>
    e.actual === `${e.result.predictedScore.home}-${e.result.predictedScore.away}`;
  let streak = 0;
  for (const e of settled) {
    if (!correct(e)) break;
    streak++;
  }
  return { count: last.length, correct: last.filter(correct).length, streak };
}
const oddsSchema = z
  .object({
    home: z.number().min(1.01).max(100),
    draw: z.number().min(1.01).max(100),
    away: z.number().min(1.01).max(100),
  })
  .catchall(z.number().min(1.01).max(100));
const statsSchema = z.object({
  homeXg: z.number().min(0).max(10).optional(),
  awayXg: z.number().min(0).max(10).optional(),
  homeXga: z.number().min(0).max(10).optional(),
  awayXga: z.number().min(0).max(10).optional(),
  homeShots: z.number().min(0).max(40).optional(),
  awayShots: z.number().min(0).max(40).optional(),
  h2h: z.string().max(100).optional(),
});
export const entrySchema = z.object({
  id: z.string().uuid(),
  time: z.string().datetime(),
  odds: oddsSchema,
  options: z.object({
    stats: statsSchema.optional(),
    context: z.record(z.string(), z.boolean()).optional(),
  }),
  favorite: z.boolean(),
  homeTeam: z.string().max(100).optional(),
  awayTeam: z.string().max(100).optional(),
  league: z.string().max(100).optional(),
  matchId: z.string().max(100).optional(),
  actual: z
    .string()
    .regex(/^\d{1,2}-\d{1,2}$/)
    .optional(),
});
export function hydrateEntry(value: unknown): Entry {
  const validated = entrySchema.parse(value);
  const e = JSON.parse(JSON.stringify(validated)) as Omit<Entry, "result">;
  return { ...e, result: calculatePrediction(e.odds, e.options) };
}
function cell(value: string): string {
  return '"' + (/^[=+@\-\t\r]/.test(value) ? "'" + value : value).replaceAll('"', '""') + '"';
}
export function exportCsv(entries: Entry[]): string {
  return (
    "\uFEFFid,time,home,away,league,predicted,confidence,actual,input\r\n" +
    entries
      .map((e) =>
        [
          e.id,
          e.time,
          e.homeTeam ?? "Home",
          e.awayTeam ?? "Away",
          e.league ?? "",
          `${e.result.predictedScore.home}-${e.result.predictedScore.away}`,
          String(e.result.confidence),
          e.actual ?? "",
          JSON.stringify({ ...e, result: undefined }),
        ]
          .map(cell)
          .join(","),
      )
      .join("\r\n")
  );
}
export function importCsv(text: string): Entry[] {
  if (text.length > 5_000_000) throw new Error("CSV too large (5 MB max)");
  const rows: string[][] = [];
  let row: string[] = [],
    field = "",
    quoted = false;
  const input = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (c === '"') {
      if (quoted && input[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = !quoted;
    } else if (c === "," && !quoted) {
      row.push(field);
      field = "";
    } else if ((c === "\n" || c === "\r") && !quoted) {
      if (c === "\r" && input[i + 1] === "\n") i++;
      row.push(field);
      if (row.some(Boolean)) rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (quoted) throw new Error("Invalid CSV quotes");
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  const header = rows.shift();
  const index = header?.indexOf("input") ?? -1;
  if (index < 0) throw new Error("Use a ScoreOracle CSV export");
  if (rows.length > 2000) throw new Error("Maximum 2000 predictions per import");
  return rows.map((r) => hydrateEntry(JSON.parse(r[index] ?? "")));
}
export function mergeEntries(existing: Entry[], incoming: Entry[]): Entry[] {
  return [...new Map([...existing, ...incoming].map((e) => [e.id, e])).values()].sort((a, b) =>
    b.time.localeCompare(a.time),
  );
}
