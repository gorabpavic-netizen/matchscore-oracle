import { z } from "zod";
import { LEAGUES, type Fixture } from "./appData";
import { oddsFromAverages, type BookOdds, type Odds } from "./calculationEngine";

/** Why API-Football refused, in terms the screens can explain. Empty means it worked. */
export type FootballProblem = "" | "key" | "plan" | "daily" | "rate" | "suspended" | "offline";
export type Quota = { dayLeft: number | null; minuteLeft: number | null };
export type Failure = { problem: FootballProblem; allowed: string };

/** API-Football answers 200 with an `errors` object, so the reason has to be read from it. */
export function readFailure(status: number, body: unknown): Failure | null {
  const parsed = z.object({ errors: z.unknown() }).safeParse(body);
  const raw = parsed.success ? parsed.data.errors : undefined;
  const entries =
    raw && typeof raw === "object"
      ? Object.entries(raw).map(([k, v]) => [k, String(v)] as const)
      : [];
  if (!entries.length) {
    if (status === 401 || status === 403) return { problem: "key", allowed: "" };
    if (status === 429) return { problem: "rate", allowed: "" };
    return status >= 200 && status < 300 ? null : { problem: "offline", allowed: "" };
  }
  const text = entries.map(([k, v]) => `${k}: ${v}`).join(" ");
  const range = /try from (\d{4}(?:-\d{2}-\d{2})?) to (\d{4}(?:-\d{2}-\d{2})?)/i.exec(text);
  const allowed = range ? `${range[1]} – ${range[2]}` : "";
  if (/suspended/i.test(text)) return { problem: "suspended", allowed };
  if (/ratelimit|too many requests|per minute/i.test(text)) return { problem: "rate", allowed };
  if (/request limit|limit for the day|^requests:/i.test(text))
    return { problem: "daily", allowed };
  if (/free plans?|plan:|subscription/i.test(text)) return { problem: "plan", allowed };
  if (/token|application key|api key|invalid key/i.test(text)) return { problem: "key", allowed };
  return { problem: "offline", allowed };
}

const goals = z.object({ home: z.number().nullable(), away: z.number().nullable() });
const fixtureSchema = z.object({
  fixture: z.object({ id: z.number(), date: z.string(), status: z.object({ short: z.string() }) }),
  league: z.object({ id: z.number(), name: z.string(), season: z.number() }),
  teams: z.object({
    home: z.object({ id: z.number(), name: z.string() }),
    away: z.object({ id: z.number(), name: z.string() }),
  }),
  goals,
  score: z.object({ fulltime: goals }).optional(),
});
const FINISHED = ["FT", "AET", "PEN"];
const MIN_SEASON = 2026;
/** One malformed row must not hide the whole list. */
function rows<T>(body: unknown, schema: z.ZodType<T>): T[] {
  const list = z.object({ response: z.array(z.unknown()) }).safeParse(body);
  if (!list.success) return [];
  return list.data.response.flatMap((row) => {
    const parsed = schema.safeParse(row);
    return parsed.success ? [parsed.data] : [];
  });
}
/** Score after 90 minutes: odds and predictions never include extra time or penalties. */
function finalScore(f: z.infer<typeof fixtureSchema>): string | null {
  if (!FINISHED.includes(f.fixture.status.short)) return null;
  const full = f.score?.fulltime;
  const score =
    full && full.home !== null && full.away !== null
      ? full
      : f.fixture.status.short === "FT"
        ? f.goals
        : null;
  return score && score.home !== null && score.away !== null ? `${score.home}-${score.away}` : null;
}
export function readFixtures(body: unknown, leagueId: number): Fixture[] {
  return rows(body, fixtureSchema)
    .filter((f) => f.league.season >= MIN_SEASON && (!leagueId || f.league.id === leagueId))
    .map((f) => {
      const actual = finalScore(f);
      return {
        id: String(f.fixture.id),
        home: f.teams.home.name,
        away: f.teams.away.name,
        league: LEAGUES.find((l) => l.id === f.league.id)?.name ?? f.league.name,
        leagueId: f.league.id,
        season: f.league.season,
        kickoff: f.fixture.date,
        status: f.fixture.status.short,
        odds: null,
        ...(actual ? { actual } : {}),
      };
    })
    .sort((a, b) => a.kickoff.localeCompare(b.kickoff));
}
export function readResults(body: unknown): { id: string; score: string }[] {
  return rows(body, fixtureSchema).flatMap((f) => {
    const score = finalScore(f);
    return score ? [{ id: String(f.fixture.id), score }] : [];
  });
}

const BET365_ID = 8;
const oddsSchema = z.object({
  fixture: z.object({ id: z.number() }),
  bookmakers: z.array(
    z.object({
      id: z.number().optional(),
      name: z.string().optional(),
      bets: z.array(
        z.object({
          name: z.string(),
          values: z.array(
            z.object({
              value: z.union([z.string(), z.number()]).transform(String),
              odd: z.union([z.string(), z.number()]).transform(Number),
            }),
          ),
        }),
      ),
    }),
  ),
});
type Bookmaker = z.infer<typeof oddsSchema>["bookmakers"][number];
const isBet365 = (b: Bookmaker) => b.id === BET365_ID || /bet\s*365/i.test(b.name ?? "");

type MarketSpec = {
  bets: string[];
  picks: { labels: string[]; key: keyof Odds }[];
};
const MARKETS: MarketSpec[] = [
  {
    bets: ["Match Winner"],
    picks: [
      { labels: ["Home"], key: "home" },
      { labels: ["Draw"], key: "draw" },
      { labels: ["Away"], key: "away" },
    ],
  },
  {
    bets: ["Both Teams Score"],
    picks: [
      { labels: ["Yes"], key: "bttsYes" },
      { labels: ["No"], key: "bttsNo" },
    ],
  },
  ...(
    [
      ["1.5", "over15", "under15"],
      ["2.5", "over25", "under25"],
      ["3.5", "over35", "under35"],
    ] as const
  ).map(([line, over, under]) => ({
    bets: ["Goals Over/Under"],
    picks: [
      { labels: [`Over ${line}`], key: over },
      { labels: [`Under ${line}`], key: under },
    ],
  })),
  {
    bets: ["Total - Home", "Home Team Total Goals", "Team To Score - Home"],
    picks: [{ labels: ["Over 0.5", "Yes"], key: "homeScores" }],
  },
  {
    bets: ["Total - Away", "Away Team Total Goals", "Team To Score - Away"],
    picks: [{ labels: ["Over 0.5", "Yes"], key: "awayScores" }],
  },
];
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const value =
    sorted.length % 2
      ? (sorted[middle] ?? 0)
      : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
  return Math.round(value * 100) / 100;
}
function readMarketFromBookmaker(b: Bookmaker, market: MarketSpec): number[] | null {
  for (const betName of market.bets) {
    const bet = b.bets.find((x) => x.name === betName);
    if (!bet) continue;
    const prices = market.picks.map(
      (pick) => bet.values.find((v) => pick.labels.includes(v.value))?.odd ?? Number.NaN,
    );
    if (prices.every((v) => Number.isFinite(v) && v >= 1.01 && v <= 100)) return prices;
  }
  return null;
}

export type OddsWithSource = {
  odds: Odds;
  source: "bet365" | "median";
};

/** Prefers Bet365 for every market; falls back to the median of other bookmakers when missing. */
export function readOddsWithSource(body: unknown): Record<string, OddsWithSource> {
  const result: Record<string, OddsWithSource> = {};
  for (const row of rows(body, oddsSchema)) {
    const odds: Partial<Odds> = {};
    const bet365 = row.bookmakers.filter(isBet365);
    const others = row.bookmakers.filter((b) => !isBet365(b));
    let usedBet365 = false;

    for (const market of MARKETS) {
      const preferred = bet365
        .map((b) => readMarketFromBookmaker(b, market))
        .find((q): q is number[] => q !== null);
      if (preferred) {
        usedBet365 = true;
        market.picks.forEach((pick, i) => {
          odds[pick.key] = Math.round((preferred[i] ?? 0) * 100) / 100;
        });
        continue;
      }
      const quotes = others.flatMap((b) => {
        const prices = readMarketFromBookmaker(b, market);
        return prices ? [prices] : [];
      });
      if (quotes.length)
        market.picks.forEach((pick, i) => {
          odds[pick.key] = median(quotes.map((q) => q[i] ?? 0));
        });
    }
    const { home, draw, away } = odds;
    if (home && draw && away)
      result[String(row.fixture.id)] = {
        odds: { ...odds, home, draw, away },
        source: usedBet365 ? "bet365" : "median",
      };
  }
  return result;
}

const MAX_BOOKS = 12;
/** Each bookmaker's own prices per match, Bet365 first, then by name. */
export function readBookOdds(body: unknown): Record<string, BookOdds[]> {
  const result: Record<string, BookOdds[]> = {};
  for (const row of rows(body, oddsSchema)) {
    const books: BookOdds[] = [];
    for (const b of row.bookmakers) {
      const odds: Partial<Odds> = {};
      for (const market of MARKETS) {
        const prices = readMarketFromBookmaker(b, market);
        if (prices)
          market.picks.forEach((pick, i) => {
            odds[pick.key] = Math.round((prices[i] ?? 0) * 100) / 100;
          });
      }
      const name = (b.name ?? "").trim();
      if (name && Object.keys(odds).length && !books.some((x) => x.name === name))
        books.push({ name, odds });
    }
    books.sort(
      (a, b) =>
        Number(/bet\s*365/i.test(b.name)) - Number(/bet\s*365/i.test(a.name)) ||
        a.name.localeCompare(b.name),
    );
    if (books.length) result[String(row.fixture.id)] = books.slice(0, MAX_BOOKS);
  }
  return result;
}

export function readOdds(body: unknown): Record<string, Odds> {
  return Object.fromEntries(
    Object.entries(readOddsWithSource(body)).map(([id, value]) => [id, value.odds]),
  );
}

export function readPages(body: unknown): number {
  const parsed = z.object({ paging: z.object({ total: z.number() }) }).safeParse(body);
  return parsed.success ? parsed.data.paging.total : 1;
}

const average = z.union([z.string(), z.number()]).transform(Number);
const played = z.number().nullish();
const teamSchema = z.object({
  league: z.object({
    fixtures: z.object({ played: z.object({ home: played, away: played }) }),
    goals: z.object({
      for: z.object({ average: z.object({ home: average, away: average }) }),
      against: z.object({ average: z.object({ home: average, away: average }) }),
    }),
  }),
});
/** Home team's home record against the away team's away record. Null when neither has played. */
export function readEstimate(body: unknown): Odds | null {
  const row = rows(body, z.object({ teams: z.object({ home: teamSchema, away: teamSchema }) }))[0];
  if (!row) return null;
  const home = row.teams.home.league,
    away = row.teams.away.league;
  const homePlayed = home.fixtures.played.home ?? 0,
    awayPlayed = away.fixtures.played.away ?? 0;
  const values = [
    home.goals.for.average.home,
    home.goals.against.average.home,
    away.goals.for.average.away,
    away.goals.against.average.away,
  ];
  if (!homePlayed || !awayPlayed || !values.every(Number.isFinite)) return null;
  const [homeFor = 0, homeAgainst = 0, awayFor = 0, awayAgainst = 0] = values;
  return oddsFromAverages({ homeFor, homeAgainst, awayFor, awayAgainst, homePlayed, awayPlayed });
}
/** European leagues start in July or August; from January to June the season began last year. */
export function seasonOf(date: string): number {
  const year = Number(date.slice(0, 4));
  return Number(date.slice(5, 7)) >= 7 ? year : year - 1;
}
export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
}
