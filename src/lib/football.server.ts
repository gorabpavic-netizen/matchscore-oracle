import {
  addDays,
  readEstimate,
  readFailure,
  readFixtures,
  readBookOdds,
  readOdds,
  readPages,
  readResults,
  seasonOf,
  type Failure,
  type Quota,
} from "./footballData";
import type { Fixture } from "./appData";
import type { BookOdds, Odds } from "./calculationEngine";

const NO_FAILURE: Failure = { problem: "", allowed: "" };
type Answer = { body: unknown; failure: Failure | null; quota: Quota };

function quotaFailure(quota: Quota, minMinute = 1): Failure | null {
  if (quota.dayLeft !== null && quota.dayLeft < 1) return { problem: "daily", allowed: "" };
  if (quota.minuteLeft !== null && quota.minuteLeft < minMinute)
    return { problem: "rate", allowed: "" };
  return null;
}

/** Never throws: every outcome comes back as data. The key is only forwarded, never logged. */
async function ask(
  endpoint: string,
  params: Record<string, string>,
  apiKey: string,
): Promise<Answer> {
  const url = new URL(`https://v3.football.api-sports.io/${endpoint}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  try {
    const response = await fetch(url, {
      headers: { "x-apisports-key": apiKey },
      signal: AbortSignal.timeout(12000),
    });
    const left = (name: string) => {
      const value = response.headers.get(name);
      return value === null || !Number.isFinite(Number(value)) ? null : Number(value);
    };
    const body: unknown = await response.json().catch(() => null);
    const failure = readFailure(response.status, body);
    if (failure) console.warn("API-Football refused", endpoint, response.status, failure.problem);
    return {
      body,
      failure,
      quota: {
        dayLeft: left("x-ratelimit-requests-remaining"),
        minuteLeft: left("x-ratelimit-remaining"),
      },
    };
  } catch (error) {
    console.error("API-Football unreachable", endpoint, error instanceof Error ? error.name : "");
    return {
      body: null,
      failure: { problem: "offline", allowed: "" },
      quota: { dayLeft: null, minuteLeft: null },
    };
  }
}

export async function checkConnection(apiKey: string) {
  const { body, failure } = await ask("status", {}, apiKey);
  if (failure) return { ...failure, used: 0, limit: 0 };
  const requests = (
    body as { response?: { requests?: { current?: number; limit_day?: number } } } | null
  )?.response?.requests;
  if (!requests) return { problem: "key" as const, allowed: "", used: 0, limit: 0 };
  return { ...NO_FAILURE, used: requests.current ?? 0, limit: requests.limit_day ?? 0 };
}

export async function findMatches(input: {
  apiKey: string;
  leagueId: number;
  date: string;
  days: number;
  timezone: string;
}) {
  const { apiKey, leagueId, date, timezone } = input;
  let shortened = false;
  if (leagueId && input.days > 1) {
    const week = await ask(
      "fixtures",
      {
        league: String(leagueId),
        season: String(seasonOf(date)),
        from: date,
        to: addDays(date, input.days - 1),
        timezone,
      },
      apiKey,
    );
    if (week.failure?.problem !== "plan")
      return {
        fixtures: week.failure ? [] : readFixtures(week.body, leagueId),
        ...(week.failure ?? NO_FAILURE),
        quota: week.quota,
        shortened,
      };
    shortened = true;
  }
  // A plain date works on every plan; league and season filters need a paid one.
  const day = await ask("fixtures", { date, timezone }, apiKey);
  return {
    fixtures: day.failure ? ([] as Fixture[]) : readFixtures(day.body, leagueId),
    ...(day.failure ?? NO_FAILURE),
    quota: day.quota,
    shortened,
  };
}

const MAX_ODDS_PAGES = 4;
export async function findLeagueOdds(input: {
  apiKey: string;
  leagueId: number;
  season: number;
  date: string | null;
  timezone: string;
}) {
  const odds: Record<string, Odds> = {};
  const books: Record<string, BookOdds[]> = {};
  let answer: Answer | null = null;
  for (let page = 1; page <= MAX_ODDS_PAGES; page++) {
    answer = await ask(
      "odds",
      {
        league: String(input.leagueId),
        season: String(input.season),
        ...(input.date ? { date: input.date, timezone: input.timezone } : {}),
        ...(page > 1 ? { page: String(page) } : {}),
      },
      input.apiKey,
    );
    if (answer.failure) break;
    Object.assign(odds, readOdds(answer.body));
    Object.assign(books, readBookOdds(answer.body));
    if (page >= readPages(answer.body)) break;
    // Stop paging early instead of hitting a 429 on the very next request.
    if (quotaFailure(answer.quota, 2)) break;
  }
  return {
    odds,
    books,
    ...(answer?.failure ?? NO_FAILURE),
    quota: answer?.quota ?? { dayLeft: null, minuteLeft: null },
  };
}

export async function findMatchOdds(apiKey: string, fixtureId: number) {
  const market = await ask("odds", { fixture: String(fixtureId) }, apiKey);
  const odds = market.failure ? null : (readOdds(market.body)[String(fixtureId)] ?? null);
  const books = market.failure ? [] : (readBookOdds(market.body)[String(fixtureId)] ?? []);
  if (odds || (market.failure && market.failure.problem !== "plan"))
    return {
      odds,
      books,
      estimated: false,
      ...(market.failure ?? NO_FAILURE),
      quota: market.quota,
    };
  // Avoid firing a second request when the minute or daily quota is already empty.
  const limit = quotaFailure(market.quota, 1);
  if (limit)
    return {
      odds: null,
      books: [] as BookOdds[],
      estimated: false,
      ...limit,
      quota: market.quota,
    };
  const form = await ask("predictions", { fixture: String(fixtureId) }, apiKey);
  return {
    odds: form.failure ? null : readEstimate(form.body),
    books: [] as BookOdds[],
    estimated: true,
    ...(form.failure ?? NO_FAILURE),
    quota: form.quota,
  };
}

const MAX_SINGLE_RESULTS = 8;
export async function findResults(apiKey: string, ids: number[]) {
  const all = await ask("fixtures", { ids: ids.join("-") }, apiKey);
  if (all.failure?.problem !== "plan")
    return {
      results: all.failure ? [] : readResults(all.body),
      ...(all.failure ?? NO_FAILURE),
      quota: all.quota,
      checked: all.failure ? 0 : ids.length,
    };
  // Free plans cannot ask for several matches at once.
  const results: { id: string; score: string }[] = [];
  let last = all;
  let checked = 0;
  for (const id of ids.slice(0, MAX_SINGLE_RESULTS)) {
    const limit = quotaFailure(last.quota, checked === 0 ? 1 : 2);
    if (limit) {
      last = { ...last, failure: limit };
      break;
    }
    last = await ask("fixtures", { id: String(id) }, apiKey);
    if (last.failure) break;
    checked++;
    results.push(...readResults(last.body));
  }
  return { results, ...(last.failure ?? NO_FAILURE), quota: last.quota, checked };
}
