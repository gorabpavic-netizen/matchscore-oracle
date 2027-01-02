import { z } from "zod";
import {
  calculatePrediction,
  type BookOdds,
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
  /** ISO start time; tells when the real result can be fetched. */
  kickoff?: string;
  actual?: string | undefined;
  /** When odds were last reloaded before kick-off. */
  refreshedAt?: string;
  /** The first saved prices, kept after a pre-match refresh replaced them. */
  openingOdds?: Odds;
};
/** Two hours after kick-off covers both halves, the break and added time. */
const MATCH_MS = 2 * 60 * 60 * 1000;
export function awaitingResult(e: Entry, now: number): boolean {
  if (e.actual || !/^\d+$/.test(e.matchId ?? "")) return false;
  return Date.parse(e.kickoff ?? e.time) + MATCH_MS <= now;
}
export type Fixture = {
  id: string;
  home: string;
  away: string;
  league: string;
  kickoff: string;
  odds: Odds | null;
  oddsSource?: "bet365" | "median" | "espn" | "estimated" | undefined;
  leagueId?: number | undefined;
  season?: number | undefined;
  status?: string | undefined;
  /** Odds derived from team averages, not from bookmakers. */
  estimated?: boolean | undefined;
  /** Synthetic display prices, excluded from independent market evidence. */
  estimatedMarkets?: (keyof Odds)[] | undefined;
  estimateBasis?: "season" | "baseline" | undefined;
  /** Already looked up; nobody has prices or statistics for it. */
  checked?: boolean | undefined;
  actual?: string | undefined;
  /** Every bookmaker's prices (Bet365, 888Sport, Betfair…) from API-Football. */
  books?: BookOdds[] | undefined;
  /** Recent form string (e.g. "WWDLW") from ESPN summary when available. */
  homeForm?: string | undefined;
  awayForm?: string | undefined;
  /** Season record summary (e.g. "11-5-1, 38 pts") from ESPN summary when available. */
  homeRecord?: string | undefined;
  awayRecord?: string | undefined;
  /** Recent H2H scores formatted current-home-first (e.g. "2-1, 1-1, 0-2"). */
  h2h?: string | undefined;
  /** Recent goals per game computed from time-decayed last-5 results when available. */
  homeAvgFor?: number | undefined;
  homeAvgAgainst?: number | undefined;
  awayAvgFor?: number | undefined;
  awayAvgAgainst?: number | undefined;
  homeRecentGames?: number | undefined;
  awayRecentGames?: number | undefined;
  /** Days since previous match computed from ESPN schedule/summary timestamps. */
  homeRestDays?: number | undefined;
  awayRestDays?: number | undefined;
  /** Count of Out/Doubtful/Suspended players reported in pre-match summary. */
  homeInjuries?: number | undefined;
  awayInjuries?: number | undefined;
  /** True when homeAvgFor/awayAvgFor already blend season standings with recent form. */
  formBlended?: boolean | undefined;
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
/** League 0 in the match browser and preferences. */
export const ALL_LEAGUES = 0;
export type Preferences = {
  lang: "en" | "hr";
  light: boolean;
  sound: boolean;
  /** Off: the calculator shows only the predicted score. */
  details: boolean;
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
  details: true,
  alternatives: 5,
  heatmap: true,
  comparison: true,
  autoRefresh: false,
  league: ALL_LEAGUES,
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
  const outcome = (e: Entry) => {
    const [home = 0, away = 0] = (e.actual ?? "").split("-").map(Number);
    const { home: h, away: a } = e.result.predictedScore;
    return Math.sign(home - away) === Math.sign(h - a);
  };
  return {
    count: last.length,
    correct: last.filter(correct).length,
    outcomes: last.filter(outcome).length,
    streak,
  };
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
    league: z.string().max(100).optional(),
    estimated: z.boolean().optional(),
    estimatedMarkets: z
      .array(
        z.enum([
          "home",
          "draw",
          "away",
          "bttsYes",
          "bttsNo",
          "over25",
          "under25",
          "over15",
          "under15",
          "over35",
          "under35",
          "homeScores",
          "awayScores",
        ]),
      )
      .optional(),
  }),
  favorite: z.boolean(),
  homeTeam: z.string().max(100).optional(),
  awayTeam: z.string().max(100).optional(),
  league: z.string().max(100).optional(),
  matchId: z.string().max(100).optional(),
  kickoff: z.string().max(40).optional(),
  refreshedAt: z.string().datetime().optional(),
  openingOdds: oddsSchema.optional(),
  actual: z
    .string()
    .regex(/^\d{1,2}-\d{1,2}$/)
    .optional(),
});
export function hydrateEntry(value: unknown): Entry {
  const validated = entrySchema.parse(value);
  const e = JSON.parse(JSON.stringify(validated)) as Omit<Entry, "result">;
  return {
    ...e,
    result: calculatePrediction(e.odds, {
      ...e.options,
      ...((e.options.league ?? e.league) ? { league: e.options.league ?? e.league } : {}),
    }),
  };
}

const exportedKeysSchema = z.object({
  __type: z.literal("scoreoracle_keys_v1"),
  v: z.literal(1),
  apiFootballKey: z.string().max(300).optional(),
  ai: z
    .object({
      provider: z.enum(["gemini", "openrouter", "groq"]),
      key: z.string().max(400),
      model: z.string().max(150),
      web: z.boolean(),
      remember: z.boolean(),
      active: z.boolean(),
      groqKey: z.string().max(400),
      searchKey: z.string().max(400),
    })
    .optional(),
});

export type ExportedKeysConfig = Omit<z.infer<typeof exportedKeysSchema>, "__type">;

function cell(value: string): string {
  return '"' + (/^[=+@\-\t\r]/.test(value) ? "'" + value : value).replaceAll('"', '""') + '"';
}
export function exportCsv(entries: Entry[], keys?: ExportedKeysConfig): string {
  const rows = entries.map((e) =>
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
  );

  const hasKeys =
    Boolean(keys?.apiFootballKey) ||
    Boolean(keys?.ai?.key) ||
    Boolean(keys?.ai?.groqKey) ||
    Boolean(keys?.ai?.searchKey);

  if (keys && hasKeys) {
    const payload = exportedKeysSchema.parse({ __type: "scoreoracle_keys_v1", ...keys });
    rows.push(
      [
        "__SCOREORACLE_KEYS_V1__",
        new Date().toISOString(),
        "SETTINGS",
        "API_KEYS",
        "",
        "",
        "",
        "",
        JSON.stringify(payload),
      ]
        .map(cell)
        .join(","),
    );
  }

  return "\uFEFFid,time,home,away,league,predicted,confidence,actual,input\r\n" + rows.join("\r\n");
}

function parseCsvRows(text: string): { header: string[] | undefined; rows: string[][] } {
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
  return { header, rows };
}

export function importCsvBundle(text: string): {
  entries: Entry[];
  keys: ExportedKeysConfig | null;
} {
  const { header, rows } = parseCsvRows(text);
  const idIndex = header?.indexOf("id") ?? -1;
  const index = header?.indexOf("input") ?? -1;
  if (index < 0) throw new Error("Use a ScoreOracle CSV export");
  if (rows.length > 2005) throw new Error("Maximum 2000 predictions per import");

  const entries: Entry[] = [];
  let keys: ExportedKeysConfig | null = null;

  for (const r of rows) {
    const rawJson = r[index] ?? "";
    const parsed: unknown = JSON.parse(rawJson);
    const maybeId = idIndex >= 0 ? r[idIndex] : undefined;
    if (
      maybeId === "__SCOREORACLE_KEYS_V1__" ||
      (typeof parsed === "object" &&
        parsed !== null &&
        (parsed as Record<string, unknown>)["__type"] === "scoreoracle_keys_v1")
    ) {
      const { __type: _omit, ...rest } = exportedKeysSchema.parse(parsed);
      keys = rest;
    } else {
      entries.push(hydrateEntry(parsed));
    }
  }

  return { entries, keys };
}

export function importCsv(text: string): Entry[] {
  return importCsvBundle(text).entries;
}
export function mergeEntries(existing: Entry[], incoming: Entry[]): Entry[] {
  return [...new Map([...existing, ...incoming].map((e) => [e.id, e])).values()].sort((a, b) =>
    b.time.localeCompare(a.time),
  );
}
