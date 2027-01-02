import {
  ESPN_LEAGUES,
  readEspnFixtures,
  readEspnStandings,
  readEspnSummaryContext,
  readEspnSummaryOdds,
  type EspnSummaryContext,
} from "./espnData";
import { oddsFromAverages, type Odds } from "./calculationEngine";
import { addDays } from "./footballData";
import type { Fixture } from "./appData";

type CacheEntry = { data: unknown; expires: number };
const responseCache = new Map<string, CacheEntry>();

export function clearEspnCache(): void {
  responseCache.clear();
}

function readCached(url: string, ttlMs: number): Promise<unknown> {
  const hit = responseCache.get(url);
  if (hit && hit.expires > Date.now()) return Promise.resolve(hit.data);
  return fetch(url, {
    signal: AbortSignal.timeout(12000),
    headers: { Accept: "application/json", "User-Agent": "ScoreOracle/1.0" },
  }).then(async (response) => {
    if (!response.ok) throw new Error(`ESPN status ${response.status}`);
    const data: unknown = await response.json();
    if (responseCache.size > 400) {
      const now = Date.now();
      for (const [k, v] of responseCache) if (v.expires <= now) responseCache.delete(k);
    }
    responseCache.set(url, { data, expires: Date.now() + ttlMs });
    return data;
  });
}

const STANDINGS_TTL_MS = 30 * 60 * 1000;
const SCOREBOARD_TTL_MS = 5 * 60 * 1000;
const SUMMARY_TTL_MS = 10 * 60 * 1000;
const MAX_SUMMARY_ENRICH = 84;

const round2 = (n: number) => Math.round(n * 100) / 100;

function blendAvg(
  existing: number | undefined,
  recent: number | undefined,
  existingGames = 0,
): number | undefined {
  if (recent === undefined) return existing;
  if (existing === undefined || existingGames < 6) return recent;
  return round2(existing * 0.6 + recent * 0.4);
}

function applySummaryContext(target: Fixture, ctx: EspnSummaryContext): void {
  if (ctx.homeForm) target.homeForm = ctx.homeForm;
  if (ctx.awayForm) target.awayForm = ctx.awayForm;
  if (ctx.homeRecord) target.homeRecord = ctx.homeRecord;
  if (ctx.awayRecord) target.awayRecord = ctx.awayRecord;
  if (ctx.h2h) target.h2h = ctx.h2h;
  const hadStandingsAvg = target.homeAvgFor !== undefined || target.awayAvgFor !== undefined;
  const hAvgFor = blendAvg(target.homeAvgFor, ctx.homeAvgFor, target.homeRecentGames);
  const hAvgAg = blendAvg(target.homeAvgAgainst, ctx.homeAvgAgainst, target.homeRecentGames);
  const aAvgFor = blendAvg(target.awayAvgFor, ctx.awayAvgFor, target.awayRecentGames);
  const aAvgAg = blendAvg(target.awayAvgAgainst, ctx.awayAvgAgainst, target.awayRecentGames);
  if (hAvgFor !== undefined) target.homeAvgFor = hAvgFor;
  if (hAvgAg !== undefined) target.homeAvgAgainst = hAvgAg;
  if (aAvgFor !== undefined) target.awayAvgFor = aAvgFor;
  if (aAvgAg !== undefined) target.awayAvgAgainst = aAvgAg;
  if (hadStandingsAvg && (ctx.homeAvgFor !== undefined || ctx.awayAvgFor !== undefined)) {
    target.formBlended = true;
  }
  if (ctx.homeRecentGames !== undefined) {
    target.homeRecentGames = Math.max(target.homeRecentGames ?? 0, ctx.homeRecentGames);
  }
  if (ctx.awayRecentGames !== undefined) {
    target.awayRecentGames = Math.max(target.awayRecentGames ?? 0, ctx.awayRecentGames);
  }
  if (ctx.homeRestDays !== undefined) target.homeRestDays = ctx.homeRestDays;
  if (ctx.awayRestDays !== undefined) target.awayRestDays = ctx.awayRestDays;
  if (ctx.homeInjuries !== undefined) target.homeInjuries = ctx.homeInjuries;
  if (ctx.awayInjuries !== undefined) target.awayInjuries = ctx.awayInjuries;
}

function estimateFromRecentForm(ctx: EspnSummaryContext) {
  if (
    ctx.homeAvgFor === undefined ||
    ctx.homeAvgAgainst === undefined ||
    ctx.awayAvgFor === undefined ||
    ctx.awayAvgAgainst === undefined ||
    !ctx.homeRecentGames ||
    !ctx.awayRecentGames
  ) {
    return null;
  }
  return oddsFromAverages({
    homeFor: ctx.homeAvgFor,
    homeAgainst: ctx.homeAvgAgainst,
    awayFor: ctx.awayAvgFor,
    awayAgainst: ctx.awayAvgAgainst,
    homePlayed: ctx.homeRecentGames,
    awayPlayed: ctx.awayRecentGames,
    overall: true,
  });
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const idx = next++;
      const item = items[idx];
      if (item !== undefined) out[idx] = await fn(item);
    }
  });
  await Promise.all(workers);
  return out;
}

/** On-demand lookup is not subject to the list's enrichment limit. */
export async function findEspnMatchOdds(input: { leagueId: number; eventId: string }): Promise<{
  odds: Odds | null;
  oddsSource: Fixture["oddsSource"];
  estimated: boolean;
  context?: EspnSummaryContext | undefined;
}> {
  const slug = ESPN_LEAGUES[input.leagueId];
  if (!slug) return { odds: null, oddsSource: undefined, estimated: false, context: undefined };
  const summary = await readCached(
    `https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/summary?event=${input.eventId}`,
    SUMMARY_TTL_MS,
  ).catch(() => null);
  const prices = readEspnSummaryOdds(summary);
  const ctx = readEspnSummaryContext(summary);
  if (prices) {
    return { odds: prices.odds, oddsSource: prices.source, estimated: false, context: ctx };
  }
  if (ctx.homeId && ctx.awayId) {
    const standings = await readCached(
      `https://site.api.espn.com/apis/v2/sports/soccer/${slug}/standings`,
      STANDINGS_TTL_MS,
    ).catch(() => null);
    const stats = readEspnStandings(standings);
    const home = stats.get(ctx.homeId);
    const away = stats.get(ctx.awayId);
    if (home && away) {
      return {
        odds: oddsFromAverages({
          homeFor: home.scored / home.played,
          homeAgainst: home.conceded / home.played,
          awayFor: away.scored / away.played,
          awayAgainst: away.conceded / away.played,
          homePlayed: home.played,
          awayPlayed: away.played,
          overall: true,
        }),
        oddsSource: "estimated" as const,
        estimated: true,
        context: ctx,
      };
    }
  }
  const formOdds = estimateFromRecentForm(ctx);
  if (formOdds) {
    return { odds: formOdds, oddsSource: "estimated" as const, estimated: true, context: ctx };
  }
  return { odds: null, oddsSource: undefined, estimated: false, context: ctx };
}

/** Only public ESPN data, fixed hosts and allowlisted leagues; no user credentials. */
export async function findEspnMatches(input: {
  leagueId: number;
  date: string;
  days: number;
  timezone: string;
}) {
  const leagues = input.leagueId ? [input.leagueId] : Object.keys(ESPN_LEAGUES).map(Number);
  const fixtures: Fixture[] = [];
  let failed = 0;

  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: input.timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const currentDay = formatter.format(new Date());
  const includeStandings = input.date >= addDays(currentDay, -1);
  const dates = Array.from({ length: input.days + 2 }, (_, i) => addDays(input.date, i - 1));

  // Fetch leagues in parallel (bounded concurrency 4) so "All leagues" loads in ~2s instead of ~12s.
  await mapWithConcurrency(leagues, 4, async (id) => {
    const slug = ESPN_LEAGUES[id];
    if (!slug) {
      failed++;
      return;
    }
    const standingsPromise = includeStandings
      ? readCached(
          `https://site.api.espn.com/apis/v2/sports/soccer/${slug}/standings`,
          STANDINGS_TTL_MS,
        ).catch(() => null)
      : Promise.resolve(null);
    const boardPromises = dates.map((date) =>
      readCached(
        `https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/scoreboard?dates=${date.replaceAll("-", "")}&limit=100`,
        SCOREBOARD_TTL_MS,
      ),
    );
    const [standings, ...boards] = await Promise.all([
      standingsPromise,
      ...boardPromises.map((p) =>
        p.then((value) => ({ ok: true as const, value })).catch(() => ({ ok: false as const })),
      ),
    ]);
    for (const board of boards) {
      if (!board.ok) {
        failed++;
        continue;
      }
      fixtures.push(...readEspnFixtures(board.value, id, standings));
    }
  });

  const end = addDays(input.date, input.days - 1);
  const unique = new Map(
    fixtures
      .filter((f) => {
        const day = formatter.format(new Date(f.kickoff));
        return day >= input.date && day <= end;
      })
      .map((f) => [f.id, f]),
  );
  const list = [...unique.values()].sort((a, b) => a.kickoff.localeCompare(b.kickoff));

  // Enrich upcoming matches (full 7-day slate up to 84 matches, concurrency 8) with ESPN summary
  // for Bet365 odds, recency-weighted form, records, H2H, rest days, and injuries.
  const upcoming = list.filter((f) => f.status === "NS").slice(0, MAX_SUMMARY_ENRICH);
  const summaries = await mapWithConcurrency(upcoming, 8, async (f) => {
    const slug = f.leagueId ? ESPN_LEAGUES[f.leagueId] : undefined;
    const eventId = f.id.replace(/^espn-/, "");
    if (!slug || !/^\d+$/.test(eventId)) return null;
    return readCached(
      `https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/summary?event=${eventId}`,
      SUMMARY_TTL_MS,
    ).catch(() => null);
  });

  summaries.forEach((summary, idx) => {
    if (!summary) return;
    const target = upcoming[idx];
    if (!target) return;
    const ctx = readEspnSummaryContext(summary);
    applySummaryContext(target, ctx);

    const enriched = readEspnSummaryOdds(summary);
    if (enriched) {
      if (enriched.source === "bet365" || !target.odds || target.estimated) {
        target.odds = { ...(target.estimated ? {} : target.odds), ...enriched.odds };
        target.oddsSource = enriched.source;
        target.estimated = false;
      }
    } else if (!target.odds) {
      // Cup / UCL / missing standings fallback: estimate odds from last-5 match goals.
      const formOdds = estimateFromRecentForm(ctx);
      if (formOdds) {
        target.odds = formOdds;
        target.oddsSource = "estimated";
        target.estimated = true;
      }
    }
  });

  return { fixtures: list, failed };
}
