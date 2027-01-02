import {
  COURT_HANDBALL_MIN_DATE,
  addDaysYmd,
  americanToDecimal,
  combineTicketMetrics,
  formatZagrebDate,
  predictBasketballTotalInclOt,
  predictHandballTotalGoals,
  selectTopPicks,
  ymdToCompact,
} from "../model/totalsEngine";
import type {
  DailyCourtHandballResponse,
  DailyHandballStatus,
  RawTotalGame,
  TeamGameScore,
} from "../model/types";

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const DAILY_CACHE = new Map<string, CacheEntry<DailyCourtHandballResponse>>();
const TEAM_SCHED_CACHE = new Map<string, CacheEntry<TeamGameScore[]>>();
const TSDB_SEASON_CACHE = new Map<string, CacheEntry<TsdbEvent[]>>();
const APISPORTS_GAMES_CACHE = new Map<string, CacheEntry<ApiSportsHandballGame[]>>();
const APISPORTS_ODDS_CACHE = new Map<
  string,
  CacheEntry<{
    line: number | null;
    overOdd: number | null;
    underOdd: number | null;
    provider: string | null;
  }>
>();
const BB_SUMMARY_ODDS_CACHE = new Map<
  string,
  CacheEntry<{
    line: number | null;
    openLine: number | null;
    overOdd: number | null;
    underOdd: number | null;
    provider: string | null;
  } | null>
>();

const BASKET_LEAGUES: Array<{ slug: string; name: string; regPeriods: number }> = [
  { slug: "nba", name: "NBA", regPeriods: 4 },
  { slug: "mens-college-basketball", name: "NCAA (M)", regPeriods: 2 },
  { slug: "womens-college-basketball", name: "NCAA (Ž)", regPeriods: 4 },
  { slug: "nbl", name: "NBL", regPeriods: 4 },
  { slug: "nba-development", name: "NBA G League", regPeriods: 4 },
];

const TSDB_HANDBALL_LEAGUES: Array<{ id: string; name: string; season: string }> = [
  { id: "4980", name: "EHF Champions League", season: "2026-2027" },
  { id: "5275", name: "EHF European League", season: "2026-2027" },
  { id: "5135", name: "Herreligaen (Danska)", season: "2026-2027" },
  { id: "4536", name: "StarLigue (Francuska)", season: "2026-2027" },
];

function getCached<T>(map: Map<string, CacheEntry<T>>, key: string): T | null {
  const entry = map.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    map.delete(key);
    return null;
  }
  return entry.value;
}

function setCached<T>(map: Map<string, CacheEntry<T>>, key: string, value: T, ttlMs: number): void {
  if (map.size > 400) {
    const firstKey = map.keys().next().value;
    if (firstKey !== undefined) map.delete(firstKey);
  }
  map.set(key, { value, expiresAt: Date.now() + ttlMs });
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJsonWithTimeout<T>(
  url: string,
  init: RequestInit = {},
  timeoutMs = 7000,
): Promise<{ ok: true; data: T } | { ok: false; status: number }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        ...(init.headers ?? {}),
      },
    });
    if (!res.ok) {
      return { ok: false, status: res.status };
    }
    const data = (await res.json()) as T;
    return { ok: true, data };
  } catch {
    return { ok: false, status: 0 };
  } finally {
    clearTimeout(timer);
  }
}

async function mapLimit<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  let idx = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (idx < items.length) {
      const current = idx;
      idx += 1;
      const item = items[current];
      if (item !== undefined) {
        results[current] = await worker(item);
      }
    }
  });
  await Promise.all(runners);
  return results;
}

function parseOptionalNumber(val: unknown): number | null {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val === "string") {
    const cleaned = val.trim().replace(/^[oOuU]\s*/, "");
    if (!cleaned) return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  }
  if (val && typeof val === "object") {
    const obj = val as Record<string, unknown>;
    if ("value" in obj) return parseOptionalNumber(obj["value"]);
    if ("displayValue" in obj) return parseOptionalNumber(obj["displayValue"]);
  }
  return null;
}

function parseEspnStatus(
  stateRaw: string | undefined,
  nameRaw: string | undefined,
): RawTotalGame["statusKind"] {
  const name = (nameRaw ?? "").toUpperCase();
  const state = (stateRaw ?? "").toLowerCase();
  if (name.includes("CANCEL")) return "canceled";
  if (name.includes("POSTP") || name.includes("DELAY")) return "postponed";
  if (state === "post") return "finished";
  if (state === "in") return "live";
  return "scheduled";
}

// ---------- ESPN BASKETBALL ----------

interface EspnCompetitor {
  homeAway?: string;
  score?: unknown;
  team?: {
    id?: string;
    displayName?: string;
    name?: string;
    shortDisplayName?: string;
  };
  records?: Array<{ summary?: string; type?: string }>;
  statistics?: Array<{ name?: string; displayValue?: string }>;
}

interface EspnOdds {
  overUnder?: number;
  overOdds?: number | string;
  underOdds?: number | string;
  provider?: { name?: string };
  total?: {
    over?: {
      open?: { line?: string; odds?: string };
      close?: { line?: string; odds?: string };
    };
    under?: {
      open?: { line?: string; odds?: string };
      close?: { line?: string; odds?: string };
    };
  };
}

interface EspnEvent {
  id?: string;
  date?: string;
  competitions?: Array<{
    competitors?: EspnCompetitor[];
    status?: {
      period?: number;
      type?: { state?: string; name?: string; shortDetail?: string; completed?: boolean };
    };
    odds?: EspnOdds[];
  }>;
}

interface EspnScoreboard {
  events?: EspnEvent[];
}

interface EspnTeamSchedule {
  events?: Array<{
    date?: string;
    competitions?: Array<{
      competitors?: EspnCompetitor[];
      status?: {
        period?: number;
        type?: { completed?: boolean; shortDetail?: string; state?: string };
      };
    }>;
  }>;
}

async function fetchEspnTeamRecent(
  leagueSlug: string,
  teamId: string,
  regPeriods: number,
  beforeDateZagreb: string,
): Promise<TeamGameScore[]> {
  if (!teamId || !/^\d+$/.test(teamId)) return [];
  const cacheKey = `${leagueSlug}:${teamId}:${beforeDateZagreb}`;
  const cached = getCached(TEAM_SCHED_CACHE, cacheKey);
  if (cached) return cached;

  const url = `https://site.api.espn.com/apis/site/v2/sports/basketball/${leagueSlug}/teams/${teamId}/schedule`;
  const res = await fetchJsonWithTimeout<EspnTeamSchedule>(url, {}, 5500);
  if (!res.ok || !Array.isArray(res.data.events)) {
    return [];
  }

  const games: TeamGameScore[] = [];
  for (const ev of res.data.events) {
    const comp = ev.competitions?.[0];
    if (!comp || !comp.status?.type?.completed) continue;
    const dateIso = ev.date ?? "";
    if (!dateIso) continue;
    const gZagreb = formatZagrebDate(dateIso);
    if (gZagreb >= beforeDateZagreb) continue;
    if (gZagreb < "2025-10-01") continue; // Current/recent season only (prefers 2026+)

    const comps = comp.competitors ?? [];
    const me = comps.find((c) => c.team?.id === teamId);
    const opp = comps.find((c) => c.team?.id !== teamId);
    if (!me || !opp) continue;

    const myScore = parseOptionalNumber(me.score);
    const oppScore = parseOptionalNumber(opp.score);
    if (myScore === null || oppScore === null || myScore <= 0 || oppScore <= 0) continue;

    const detailUpper = (comp.status.type.shortDetail ?? "").toUpperCase();
    const period = comp.status.period ?? 0;
    const wentToOt = detailUpper.includes("OT") || period > regPeriods;

    games.push({
      dateIso,
      teamScore: myScore,
      oppScore,
      isHome: me.homeAway === "home",
      wentToOt,
    });
  }

  // Prefer 2026+ games; fall back to latest 15 if season started in late 2025
  const only2026 = games.filter((g) => formatZagrebDate(g.dateIso) >= COURT_HANDBALL_MIN_DATE);
  const chosen = (only2026.length >= 3 ? only2026 : games)
    .sort((a, b) => new Date(b.dateIso).getTime() - new Date(a.dateIso).getTime())
    .slice(0, 15);

  setCached(TEAM_SCHED_CACHE, cacheKey, chosen, 45 * 60 * 1000);
  return chosen;
}

function extractEspnBbOdds(list: Array<EspnOdds | null | undefined> | undefined): {
  line: number | null;
  openLine: number | null;
  overOdd: number | null;
  underOdd: number | null;
  oddsProvider: string | null;
} {
  if (!Array.isArray(list)) {
    return { line: null, openLine: null, overOdd: null, underOdd: null, oddsProvider: null };
  }
  for (const o of list) {
    if (!o) continue;
    const line =
      parseOptionalNumber(o.overUnder) ?? parseOptionalNumber(o.total?.over?.close?.line);
    const openLine = parseOptionalNumber(o.total?.over?.open?.line);
    const overOdd =
      americanToDecimal(o.total?.over?.close?.odds) ??
      americanToDecimal(o.total?.over?.open?.odds) ??
      americanToDecimal(o.overOdds);
    const underOdd =
      americanToDecimal(o.total?.under?.close?.odds) ??
      americanToDecimal(o.total?.under?.open?.odds) ??
      americanToDecimal(o.underOdds);
    if (line !== null || overOdd !== null || underOdd !== null) {
      return {
        line,
        openLine,
        overOdd,
        underOdd,
        oddsProvider: o.provider?.name ?? "ESPN Odds",
      };
    }
  }
  return { line: null, openLine: null, overOdd: null, underOdd: null, oddsProvider: null };
}

async function fetchBasketballSummaryOdds(
  leagueSlug: string,
  eventId: string,
  isFinished: boolean,
): Promise<{
  line: number | null;
  openLine: number | null;
  overOdd: number | null;
  underOdd: number | null;
  provider: string | null;
} | null> {
  const key = `${leagueSlug}:${eventId}`;
  const cached = getCached(BB_SUMMARY_ODDS_CACHE, key);
  if (cached !== null) return cached;

  const res = await fetchJsonWithTimeout<{ pickcenter?: EspnOdds[] }>(
    `https://site.api.espn.com/apis/site/v2/sports/basketball/${leagueSlug}/summary?event=${eventId}`,
    {},
    5000,
  );
  if (!res.ok) {
    setCached(BB_SUMMARY_ODDS_CACHE, key, null, 5 * 60 * 1000);
    return null;
  }
  const p = extractEspnBbOdds(res.data.pickcenter);
  const out =
    p.line !== null || p.overOdd !== null
      ? {
          line: p.line,
          openLine: p.openLine,
          overOdd: p.overOdd,
          underOdd: p.underOdd,
          provider: p.oddsProvider,
        }
      : null;
  setCached(BB_SUMMARY_ODDS_CACHE, key, out, isFinished ? 24 * 60 * 60 * 1000 : 10 * 60 * 1000);
  return out;
}

async function fetchBasketballGamesForZagrebDate(
  targetDateZagreb: string,
): Promise<{ games: RawTotalGame[]; leaguesActive: string[] }> {
  const fetchDates = [
    addDaysYmd(targetDateZagreb, -1),
    targetDateZagreb,
    addDaysYmd(targetDateZagreb, 1),
  ];

  const seenIds = new Set<string>();
  const collected: Array<{ eventId: string; game: RawTotalGame; regPeriods: number }> = [];
  const activeLeagues = new Set<string>();

  const tasks: Array<{ league: (typeof BASKET_LEAGUES)[number]; dateYmd: string }> = [];
  for (const league of BASKET_LEAGUES) {
    for (const dateYmd of fetchDates) {
      tasks.push({ league, dateYmd });
    }
  }

  const responses = await mapLimit(tasks, 6, async ({ league, dateYmd }) => {
    const compact = ymdToCompact(dateYmd);
    const url = `https://site.api.espn.com/apis/site/v2/sports/basketball/${league.slug}/scoreboard?dates=${compact}&limit=100`;
    const res = await fetchJsonWithTimeout<EspnScoreboard>(url, {}, 7500);
    return { league, res };
  });

  for (const { league, res } of responses) {
    if (!res.ok || !Array.isArray(res.data.events)) continue;
    for (const ev of res.data.events) {
      const eventId = ev.id ?? "";
      const kickoffIso = ev.date ?? "";
      if (!eventId || !kickoffIso) continue;

      const gameKey = `${league.slug}:${eventId}`;
      if (seenIds.has(gameKey)) continue;

      const dateZagreb = formatZagrebDate(kickoffIso);
      if (dateZagreb !== targetDateZagreb || dateZagreb < COURT_HANDBALL_MIN_DATE) continue;

      const comp = ev.competitions?.[0];
      const competitors = comp?.competitors ?? [];
      const home = competitors.find((c) => c.homeAway === "home") ?? competitors[0];
      const away = competitors.find((c) => c.homeAway === "away") ?? competitors[1];
      if (!home?.team || !away?.team) continue;

      const homeName = home.team.displayName ?? home.team.shortDisplayName ?? home.team.name ?? "";
      const awayName = away.team.displayName ?? away.team.shortDisplayName ?? away.team.name ?? "";
      if (!homeName || !awayName) continue;

      const statusKind = parseEspnStatus(comp?.status?.type?.state, comp?.status?.type?.name);
      const oddsParsed = extractEspnBbOdds(comp?.odds);

      // Zero leakage: ESPN scoreboard competitor.statistics reports final-game scores on finished/live matches!
      const homeAvgStat =
        statusKind === "scheduled"
          ? home.statistics?.find((s) => s.name === "avgPoints")?.displayValue
          : undefined;
      const awayAvgStat =
        statusKind === "scheduled"
          ? away.statistics?.find((s) => s.name === "avgPoints")?.displayValue
          : undefined;

      const homeScoreRaw =
        statusKind === "finished" || statusKind === "live" ? parseOptionalNumber(home.score) : null;
      const awayScoreRaw =
        statusKind === "finished" || statusKind === "live" ? parseOptionalNumber(away.score) : null;

      seenIds.add(gameKey);
      activeLeagues.add(league.name);
      collected.push({
        eventId,
        regPeriods: league.regPeriods,
        game: {
          id: `espn-${league.slug}-${eventId}`,
          sport: "basketball",
          source: "espn",
          leagueSlug: league.slug,
          leagueName: league.name,
          kickoffIso,
          dateZagreb,
          homeTeamId: home.team.id ?? "",
          homeTeamName: homeName,
          awayTeamId: away.team.id ?? "",
          awayTeamName: awayName,
          statusKind,
          statusDetail: comp?.status?.type?.shortDetail ?? "",
          homeScore: homeScoreRaw,
          awayScore: awayScoreRaw,
          periodsCount: comp?.status?.period ?? null,
          line: oddsParsed.line,
          openLine: oddsParsed.openLine,
          overOdd: oddsParsed.overOdd,
          underOdd: oddsParsed.underOdd,
          oddsProvider: oddsParsed.oddsProvider,
          homeAvgPts: parseOptionalNumber(homeAvgStat),
          awayAvgPts: parseOptionalNumber(awayAvgStat),
          homeRecord: home.records?.[0]?.summary ?? null,
          awayRecord: away.records?.[0]?.summary ?? null,
          homeRecent: [],
          awayRecent: [],
        },
      });
    }
  }

  // Hydrate missing pickcenter odds via /summary?event= for up to 24 prioritized games
  const leagueRank = (slug: string) =>
    slug === "nba"
      ? 4
      : slug === "mens-college-basketball"
        ? 3
        : slug === "womens-college-basketball"
          ? 2
          : 1;

  const missingOdds = [...collected]
    .filter(
      (x) =>
        x.game.statusKind !== "canceled" &&
        x.game.statusKind !== "postponed" &&
        (x.game.line === null || x.game.overOdd === null),
    )
    .sort((a, b) => leagueRank(b.game.leagueSlug) - leagueRank(a.game.leagueSlug))
    .slice(0, 24);

  await mapLimit(missingOdds, 8, async (item) => {
    const fb = await fetchBasketballSummaryOdds(
      item.game.leagueSlug,
      item.eventId,
      item.game.statusKind === "finished",
    );
    if (!fb) return;
    if (item.game.line === null && fb.line !== null) item.game.line = fb.line;
    if (item.game.openLine === null && fb.openLine !== null) item.game.openLine = fb.openLine;
    if (item.game.overOdd === null && fb.overOdd !== null) item.game.overOdd = fb.overOdd;
    if (item.game.underOdd === null && fb.underOdd !== null) item.game.underOdd = fb.underOdd;
    if (item.game.oddsProvider === null && fb.provider !== null)
      item.game.oddsProvider = fb.provider;
  });

  // Hydrate team schedules for top 32 games (prioritizing market lines & NBA/NCAA)
  const prioritized = [...collected]
    .filter((x) => x.game.statusKind !== "canceled" && x.game.statusKind !== "postponed")
    .sort((a, b) => {
      const aSched = a.game.statusKind === "scheduled" || a.game.statusKind === "live" ? 1 : 0;
      const bSched = b.game.statusKind === "scheduled" || b.game.statusKind === "live" ? 1 : 0;
      if (aSched !== bSched) return bSched - aSched;
      const aMkt = a.game.line !== null ? 1 : 0;
      const bMkt = b.game.line !== null ? 1 : 0;
      if (aMkt !== bMkt) return bMkt - aMkt;
      return leagueRank(b.game.leagueSlug) - leagueRank(a.game.leagueSlug);
    })
    .slice(0, 32);

  const uniqueTeams = new Map<string, { leagueSlug: string; teamId: string; regPeriods: number }>();
  for (const item of prioritized) {
    if (item.game.homeTeamId) {
      uniqueTeams.set(`${item.game.leagueSlug}:${item.game.homeTeamId}`, {
        leagueSlug: item.game.leagueSlug,
        teamId: item.game.homeTeamId,
        regPeriods: item.regPeriods,
      });
    }
    if (item.game.awayTeamId) {
      uniqueTeams.set(`${item.game.leagueSlug}:${item.game.awayTeamId}`, {
        leagueSlug: item.game.leagueSlug,
        teamId: item.game.awayTeamId,
        regPeriods: item.regPeriods,
      });
    }
  }

  const teamResults = new Map<string, TeamGameScore[]>();
  const teamEntries = Array.from(uniqueTeams.entries());
  await mapLimit(teamEntries, 8, async ([key, meta]) => {
    const rec = await fetchEspnTeamRecent(
      meta.leagueSlug,
      meta.teamId,
      meta.regPeriods,
      targetDateZagreb,
    );
    teamResults.set(key, rec);
  });

  for (const item of collected) {
    item.game.homeRecent = teamResults.get(`${item.game.leagueSlug}:${item.game.homeTeamId}`) ?? [];
    item.game.awayRecent = teamResults.get(`${item.game.leagueSlug}:${item.game.awayTeamId}`) ?? [];
  }

  return {
    games: collected.map((x) => x.game),
    leaguesActive: Array.from(activeLeagues),
  };
}

// ---------- HANDBALL: API-SPORTS (primary when key exists) ----------

interface ApiSportsHandballGame {
  id: number;
  date: string;
  timestamp: number;
  status?: { short?: string; long?: string };
  league?: { id?: number; name?: string; season?: number };
  teams?: {
    home?: { id?: number; name?: string };
    away?: { id?: number; name?: string };
  };
  scores?: {
    home?: number | null;
    away?: number | null;
  };
}

interface ApiSportsHandballResponse {
  response?: ApiSportsHandballGame[];
}

interface ApiSportsHandballOddsResponse {
  response?: Array<{
    bookmakers?: Array<{
      name?: string;
      bets?: Array<{
        name?: string;
        values?: Array<{ value?: string; odd?: string }>;
      }>;
    }>;
  }>;
}

function resolveApiSportsKey(providedKey?: string): string | null {
  const candidate = (providedKey ?? "").trim();
  if (/^[\w-]{10,200}$/.test(candidate)) return candidate;
  if (typeof process !== "undefined" && process.env) {
    const envKey = (process.env["APISPORTS_KEY"] ?? process.env["API_FOOTBALL_KEY"] ?? "").trim();
    if (/^[\w-]{10,200}$/.test(envKey)) return envKey;
  }
  return null;
}

async function fetchApiSportsOddsForGame(
  apiKey: string,
  gameId: number,
): Promise<{
  line: number | null;
  overOdd: number | null;
  underOdd: number | null;
  provider: string | null;
}> {
  const cacheKey = `as-odds:${gameId}`;
  const cached = getCached(APISPORTS_ODDS_CACHE, cacheKey);
  if (cached) return cached;

  const url = `https://v1.handball.api-sports.io/odds?game=${gameId}`;
  const res = await fetchJsonWithTimeout<ApiSportsHandballOddsResponse>(
    url,
    { headers: { "x-apisports-key": apiKey } },
    5500,
  );
  if (!res.ok) {
    return { line: null, overOdd: null, underOdd: null, provider: null };
  }

  let best: {
    line: number | null;
    overOdd: number | null;
    underOdd: number | null;
    provider: string | null;
  } = {
    line: null,
    overOdd: null,
    underOdd: null,
    provider: null,
  };
  let bestBalance = 999;

  for (const item of res.data.response ?? []) {
    for (const bm of item.bookmakers ?? []) {
      const bet = (bm.bets ?? []).find((b) => (b.name ?? "").toLowerCase().includes("over/under"));
      if (!bet?.values) continue;

      const byLine = new Map<number, { over?: number; under?: number }>();
      for (const v of bet.values) {
        const match = (v.value ?? "").match(/^(Over|Under)\s+(\d+(?:\.\d+)?)$/i);
        if (!match) continue;
        const side = match[1]?.toLowerCase();
        const ln = Number(match[2]);
        const odd = Number(v.odd);
        if (!Number.isFinite(ln) || ln < 35 || !Number.isFinite(odd) || odd <= 1.05) continue;
        const cur = byLine.get(ln) ?? {};
        if (side === "over") cur.over = odd;
        if (side === "under") cur.under = odd;
        byLine.set(ln, cur);
      }

      for (const [ln, pair] of byLine.entries()) {
        if (pair.over && pair.under) {
          const bal = Math.abs(pair.over - pair.under);
          if (bal < bestBalance) {
            bestBalance = bal;
            best = {
              line: ln,
              overOdd: pair.over,
              underOdd: pair.under,
              provider: bm.name ?? "API-Sports",
            };
          }
        }
      }
      if (best.line !== null) break;
    }
    if (best.line !== null) break;
  }

  setCached(APISPORTS_ODDS_CACHE, cacheKey, best, 30 * 60 * 1000);
  return best;
}

async function fetchApiSportsHandballTeamRecent(
  apiKey: string,
  teamId: number,
  beforeDateZagreb: string,
): Promise<TeamGameScore[]> {
  const cacheKey = `as-team:${teamId}:${beforeDateZagreb}`;
  const cached = getCached(TEAM_SCHED_CACHE, cacheKey);
  if (cached) return cached;

  const url = `https://v1.handball.api-sports.io/games?team=${teamId}&last=12`;
  const res = await fetchJsonWithTimeout<ApiSportsHandballResponse>(
    url,
    { headers: { "x-apisports-key": apiKey } },
    5500,
  );
  if (!res.ok || !Array.isArray(res.data.response)) return [];

  const games: TeamGameScore[] = [];
  for (const g of res.data.response) {
    const st = (g.status?.short ?? "").toUpperCase();
    if (!["FT", "AET", "PEN"].includes(st)) continue;
    const gZagreb = formatZagrebDate(g.date);
    if (gZagreb >= beforeDateZagreb || gZagreb < "2025-08-01") continue;
    const hs = g.scores?.home;
    const as = g.scores?.away;
    if (typeof hs !== "number" || typeof as !== "number") continue;
    const isHome = g.teams?.home?.id === teamId;
    games.push({
      dateIso: g.date,
      teamScore: isHome ? hs : as,
      oppScore: isHome ? as : hs,
      isHome,
      wentToOt: st === "AET" || st === "PEN",
    });
  }

  const chosen = games.slice(0, 12);
  setCached(TEAM_SCHED_CACHE, cacheKey, chosen, 60 * 60 * 1000);
  return chosen;
}

async function fetchHandballViaApiSports(
  apiKey: string,
  targetDateZagreb: string,
  windowMode: "day" | "week",
): Promise<{ games: RawTotalGame[]; rateLimited: boolean }> {
  const queryDates =
    windowMode === "week"
      ? [0, 1, 2, 3].map((d) => addDaysYmd(targetDateZagreb, d))
      : [targetDateZagreb];
  const maxDate = addDaysYmd(targetDateZagreb, windowMode === "week" ? 6 : 0);

  const rawList: ApiSportsHandballGame[] = [];
  const seen = new Set<number>();
  let rateLimited = false;

  for (const d of queryDates) {
    const cacheKey = `as-day:${d}`;
    let dayGames = getCached(APISPORTS_GAMES_CACHE, cacheKey);
    if (!dayGames) {
      const url = `https://v1.handball.api-sports.io/games?date=${d}`;
      const res = await fetchJsonWithTimeout<ApiSportsHandballResponse>(
        url,
        { headers: { "x-apisports-key": apiKey } },
        7000,
      );
      if (!res.ok) {
        if (res.status === 429) rateLimited = true;
        continue;
      }
      dayGames = Array.isArray(res.data.response) ? res.data.response : [];
      setCached(APISPORTS_GAMES_CACHE, cacheKey, dayGames, 20 * 60 * 1000);
    }
    for (const g of dayGames) {
      if (seen.has(g.id)) continue;
      const gZagreb = formatZagrebDate(g.date);
      if (gZagreb < COURT_HANDBALL_MIN_DATE || gZagreb < targetDateZagreb || gZagreb > maxDate) {
        continue;
      }
      seen.add(g.id);
      rawList.push(g);
    }
  }

  if (rawList.length === 0) return { games: [], rateLimited };

  // Focus on up to 8 games for hydration to conserve API-Sports free quota
  const topSlice = rawList
    .filter((g) => !["CANC", "PST"].includes((g.status?.short ?? "").toUpperCase()))
    .slice(0, 8);

  const hydrated: RawTotalGame[] = [];
  for (const g of topSlice) {
    const homeId = g.teams?.home?.id ?? 0;
    const awayId = g.teams?.away?.id ?? 0;
    const [homeRecent, awayRecent, odds] = await Promise.all([
      homeId > 0
        ? fetchApiSportsHandballTeamRecent(apiKey, homeId, formatZagrebDate(g.date))
        : Promise.resolve([]),
      awayId > 0
        ? fetchApiSportsHandballTeamRecent(apiKey, awayId, formatZagrebDate(g.date))
        : Promise.resolve([]),
      fetchApiSportsOddsForGame(apiKey, g.id),
    ]);

    const short = (g.status?.short ?? "").toUpperCase();
    const statusKind: RawTotalGame["statusKind"] =
      short === "FT" || short === "AET" || short === "PEN"
        ? "finished"
        : short === "1H" || short === "2H" || short === "HT" || short === "ET"
          ? "live"
          : short === "CANC"
            ? "canceled"
            : short === "PST"
              ? "postponed"
              : "scheduled";

    hydrated.push({
      id: `apisports-hb-${g.id}`,
      sport: "handball",
      source: "api-sports",
      leagueSlug: String(g.league?.id ?? "handball"),
      leagueName: g.league?.name ?? "Rukomet",
      kickoffIso: g.date,
      dateZagreb: formatZagrebDate(g.date),
      homeTeamId: String(homeId),
      homeTeamName: g.teams?.home?.name ?? "Domaćin",
      awayTeamId: String(awayId),
      awayTeamName: g.teams?.away?.name ?? "Gost",
      statusKind,
      statusDetail: g.status?.long ?? g.status?.short ?? "",
      homeScore: typeof g.scores?.home === "number" ? g.scores.home : null,
      awayScore: typeof g.scores?.away === "number" ? g.scores.away : null,
      periodsCount: 2,
      line: odds.line,
      openLine: null,
      overOdd: odds.overOdd,
      underOdd: odds.underOdd,
      oddsProvider: odds.provider,
      homeAvgPts: null,
      awayAvgPts: null,
      homeRecord: null,
      awayRecord: null,
      homeRecent,
      awayRecent,
    });
  }

  return { games: hydrated, rateLimited };
}

// ---------- HANDBALL: TheSportsDB Free Public API (sequential & strictly cached) ----------

interface TsdbEvent {
  idEvent?: string;
  strEvent?: string;
  strLeague?: string;
  idLeague?: string;
  dateEvent?: string;
  strTime?: string;
  strTimestamp?: string;
  idHomeTeam?: string;
  idAwayTeam?: string;
  strHomeTeam?: string;
  strAwayTeam?: string;
  intHomeScore?: string | null;
  intAwayScore?: string | null;
  strStatus?: string | null;
}

interface TsdbResponse {
  events?: TsdbEvent[] | null;
}

function parseTsdbIso(ev: TsdbEvent): string {
  if (ev.strTimestamp && ev.strTimestamp.includes("T")) {
    return ev.strTimestamp.endsWith("Z") ? ev.strTimestamp : `${ev.strTimestamp}Z`;
  }
  const datePart = ev.dateEvent ?? "2026-01-01";
  const timePart = (ev.strTime ?? "18:00:00").slice(0, 8);
  return `${datePart}T${timePart}Z`;
}

async function fetchHandballViaTheSportsDb(
  targetDateZagreb: string,
  windowMode: "day" | "week",
): Promise<{ games: RawTotalGame[]; rateLimited: boolean; fetchedCount: number }> {
  const maxDate = addDaysYmd(targetDateZagreb, windowMode === "week" ? 6 : 0);
  const allLeagueEvents: Array<{ leagueId: string; leagueName: string; ev: TsdbEvent }> = [];
  let rateLimited = false;

  for (let i = 0; i < TSDB_HANDBALL_LEAGUES.length; i += 1) {
    const lg = TSDB_HANDBALL_LEAGUES[i];
    if (!lg) continue;
    const cacheKey = `tsdb:${lg.id}:${lg.season}`;
    let events = getCached(TSDB_SEASON_CACHE, cacheKey);
    if (!events) {
      if (i > 0) await delay(280);
      const url = `https://www.thesportsdb.com/api/v1/json/123/eventsseason.php?id=${lg.id}&s=${lg.season}`;
      const res = await fetchJsonWithTimeout<TsdbResponse>(url, {}, 7500);
      if (!res.ok) {
        if (res.status === 429) {
          rateLimited = true;
          break;
        }
        continue;
      }
      events = Array.isArray(res.data.events) ? res.data.events : [];
      setCached(TSDB_SEASON_CACHE, cacheKey, events, 60 * 60 * 1000);
    }

    for (const ev of events) {
      allLeagueEvents.push({ leagueId: lg.id, leagueName: lg.name, ev });
    }
  }

  // Build real team score histories from completed events in cached season data
  const teamScoresMap = new Map<string, TeamGameScore[]>();
  for (const { ev } of allLeagueEvents) {
    const hs = parseOptionalNumber(ev.intHomeScore);
    const as = parseOptionalNumber(ev.intAwayScore);
    if (hs === null || as === null) continue;
    const dateIso = parseTsdbIso(ev);
    const gZagreb = formatZagrebDate(dateIso);
    if (gZagreb >= targetDateZagreb || gZagreb < "2025-08-01") continue;

    if (ev.idHomeTeam) {
      const list = teamScoresMap.get(ev.idHomeTeam) ?? [];
      list.push({ dateIso, teamScore: hs, oppScore: as, isHome: true, wentToOt: false });
      teamScoresMap.set(ev.idHomeTeam, list);
    }
    if (ev.idAwayTeam) {
      const list = teamScoresMap.get(ev.idAwayTeam) ?? [];
      list.push({ dateIso, teamScore: as, oppScore: hs, isHome: false, wentToOt: false });
      teamScoresMap.set(ev.idAwayTeam, list);
    }
  }

  const matchedGames: RawTotalGame[] = [];
  const seen = new Set<string>();

  for (const { leagueId, leagueName, ev } of allLeagueEvents) {
    const id = ev.idEvent ?? "";
    if (!id || seen.has(id)) continue;
    const kickoffIso = parseTsdbIso(ev);
    const dateZagreb = formatZagrebDate(kickoffIso);
    if (dateZagreb < COURT_HANDBALL_MIN_DATE) continue;
    if (dateZagreb < targetDateZagreb || dateZagreb > maxDate) continue;

    const statusUpper = (ev.strStatus ?? "").toUpperCase();
    const hs = parseOptionalNumber(ev.intHomeScore);
    const as = parseOptionalNumber(ev.intAwayScore);
    const statusKind: RawTotalGame["statusKind"] = statusUpper.includes("CANC")
      ? "canceled"
      : statusUpper.includes("POST")
        ? "postponed"
        : statusUpper.includes("FT") || (hs !== null && as !== null)
          ? "finished"
          : "scheduled";

    const homeId = ev.idHomeTeam ?? "";
    const awayId = ev.idAwayTeam ?? "";
    const homeHist = (teamScoresMap.get(homeId) ?? [])
      .sort((a, b) => new Date(b.dateIso).getTime() - new Date(a.dateIso).getTime())
      .slice(0, 12);
    const awayHist = (teamScoresMap.get(awayId) ?? [])
      .sort((a, b) => new Date(b.dateIso).getTime() - new Date(a.dateIso).getTime())
      .slice(0, 12);

    seen.add(id);
    matchedGames.push({
      id: `tsdb-hb-${id}`,
      sport: "handball",
      source: "thesportsdb",
      leagueSlug: leagueId,
      leagueName,
      kickoffIso,
      dateZagreb,
      homeTeamId: homeId,
      homeTeamName: ev.strHomeTeam ?? "Domaćin",
      awayTeamId: awayId,
      awayTeamName: ev.strAwayTeam ?? "Gost",
      statusKind,
      statusDetail: ev.strStatus ?? (statusKind === "scheduled" ? "Najavljeno" : ""),
      homeScore: hs,
      awayScore: as,
      periodsCount: 2,
      line: null,
      openLine: null,
      overOdd: null,
      underOdd: null,
      oddsProvider: null,
      homeAvgPts: null,
      awayAvgPts: null,
      homeRecord: null,
      awayRecord: null,
      homeRecent: homeHist,
      awayRecent: awayHist,
    });
  }

  return { games: matchedGames, rateLimited, fetchedCount: allLeagueEvents.length };
}

// ---------- PUBLIC SERVICE ----------

export interface DailyCourtHandballParams {
  dateZagreb?: string | undefined;
  handballWindowMode?: "day" | "week" | undefined;
  handballApiKey?: string | undefined;
  forceRefresh?: boolean | undefined;
}

export async function getDailyCourtHandballTickets(
  params: DailyCourtHandballParams = {},
): Promise<DailyCourtHandballResponse> {
  const todayZagreb = formatZagrebDate(new Date());
  const rawDate = (params.dateZagreb ?? todayZagreb).trim();
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : todayZagreb;
  const targetDateZagreb =
    validDate < COURT_HANDBALL_MIN_DATE ? COURT_HANDBALL_MIN_DATE : validDate;
  const handballWindowMode = params.handballWindowMode === "week" ? "week" : "day";
  const resolvedApiSportsKey = resolveApiSportsKey(params.handballApiKey);

  const cacheKey = `${targetDateZagreb}:${handballWindowMode}:${resolvedApiSportsKey ? "key" : "nokey"}`;
  if (!params.forceRefresh) {
    const cached = getCached(DAILY_CACHE, cacheKey);
    if (cached) return cached;
  }

  const basketResult = await fetchBasketballGamesForZagrebDate(targetDateZagreb);
  const basketPreds = basketResult.games.map((g) => predictBasketballTotalInclOt(g));
  const basketballPicks = selectTopPicks(basketPreds, 5);

  let handballGames: RawTotalGame[] = [];
  let handballStatus: DailyHandballStatus = {
    sourceUsed: "none",
    availableCount: 0,
    noteHr:
      "ESPN API ne podržava rukomet. Unesite besplatni API-Sports ključ (100 req/dan) ili pokušajte ponovno za besplatni TheSportsDB izvor (EHF CL/EL, Herreligaen, StarLigue).",
    noteEn:
      "ESPN API does not support handball. Add a free API-Sports key (100 req/day) or retry the cached TheSportsDB feed.",
    espnSupported: false,
    needsApiKey: !resolvedApiSportsKey,
    rateLimited: false,
  };

  if (resolvedApiSportsKey) {
    const asRes = await fetchHandballViaApiSports(
      resolvedApiSportsKey,
      targetDateZagreb,
      handballWindowMode,
    );
    if (asRes.games.length > 0) {
      handballGames = asRes.games;
      handballStatus = {
        sourceUsed: "api-sports",
        availableCount: asRes.games.length,
        noteHr: `Pravi rukometni podaci učitani putem API-Sports Handball (${asRes.games.length} utakmica). ESPN API ne pokriva rukomet.`,
        noteEn: `Real handball data loaded via API-Sports Handball (${asRes.games.length} matches).`,
        espnSupported: false,
        needsApiKey: false,
        rateLimited: asRes.rateLimited,
      };
    } else if (asRes.rateLimited) {
      handballStatus = {
        sourceUsed: "none",
        availableCount: 0,
        noteHr:
          "API-Sports rukomet je dosegnuo dnevni limit (429). Pokušava se rezervni TheSportsDB izvor (EHF/Herreligaen/StarLigue).",
        noteEn: "API-Sports handball rate limit reached (429). Trying TheSportsDB fallback.",
        espnSupported: false,
        needsApiKey: false,
        rateLimited: true,
      };
    }
  }

  if (handballGames.length === 0) {
    const tsdbRes = await fetchHandballViaTheSportsDb(targetDateZagreb, handballWindowMode);
    if (tsdbRes.games.length > 0) {
      handballGames = tsdbRes.games;
      handballStatus = {
        sourceUsed: "thesportsdb",
        availableCount: tsdbRes.games.length,
        noteHr:
          handballWindowMode === "week"
            ? `Učitano ${tsdbRes.games.length} stvarnih rukometnih utakmica u idućih 7 dana (TheSportsDB: EHF CL/EL, Herreligaen, StarLigue). Za sve lige i kladioničarske linije unesite API-Sports ključ.`
            : `Učitano ${tsdbRes.games.length} stvarnih rukometnih utakmica za ${targetDateZagreb} (TheSportsDB). ESPN ne podržava rukomet.`,
        noteEn: `Loaded ${tsdbRes.games.length} real handball matches via TheSportsDB (ESPN has no handball endpoint).`,
        espnSupported: false,
        needsApiKey: !resolvedApiSportsKey,
        rateLimited: tsdbRes.rateLimited,
      };
    } else {
      handballStatus = {
        sourceUsed: "none",
        availableCount: 0,
        noteHr: tsdbRes.rateLimited
          ? "ESPN ne podržava rukomet, a javni TheSportsDB izvor trenutno ograničava zahtjeve (HTTP 429). Unesite svoj besplatni API-Sports ključ iznad ili osvježite za nekoliko minuta."
          : handballWindowMode === "week"
            ? `ESPN ne podržava rukomet, a u rasponu ${targetDateZagreb} (+7 dana) nema zakazanih utakmica u besplatnom TheSportsDB popisu (zimska pauza / EHF CL nastavlja u veljači). Unesite API-Sports ključ za sve svjetske i reprezentativne rukometne lige.`
            : `ESPN ne podržava rukomet, a za ${targetDateZagreb} nema zakazanih utakmica u besplatnom TheSportsDB popisu (EHF CL/EL, Herreligaen, StarLigue). Uključite "Najbližih 7 dana" ili unesite API-Sports ključ za sve svjetske rukometne lige.`,
        noteEn: tsdbRes.rateLimited
          ? "ESPN has no handball API and TheSportsDB public feed is temporarily rate-limited (429). Provide a free API-Sports key above."
          : `No handball fixtures found on ${targetDateZagreb}${handballWindowMode === "week" ? " (+7 days)" : ""} via TheSportsDB. Enter an API-Sports key for full global coverage.`,
        espnSupported: false,
        needsApiKey: !resolvedApiSportsKey,
        rateLimited: tsdbRes.rateLimited,
      };
    }
  }

  const handballPreds = handballGames.map((g) => predictHandballTotalGoals(g));
  const handballPicks = selectTopPicks(handballPreds, 5);

  const combined = combineTicketMetrics([...basketballPicks, ...handballPicks]);

  const response: DailyCourtHandballResponse = {
    targetDateZagreb,
    todayZagreb,
    minDate: COURT_HANDBALL_MIN_DATE,
    handballWindowMode,
    generatedAtIso: new Date().toISOString(),
    basketballPicks,
    basketballPoolCount: basketResult.games.length,
    basketballLeagues: basketResult.leaguesActive,
    handballPicks,
    handballPoolCount: handballGames.length,
    handballStatus,
    combinedProb: combined.combinedProb,
    combinedFairOdd: combined.combinedFairOdd,
    combinedBookOdd: combined.combinedBookOdd,
    errorNote: null,
  };

  // Cache shorter when handball hit 429 so user can retry cleanly
  const ttlMs = handballStatus.rateLimited ? 2 * 60 * 1000 : 10 * 60 * 1000;
  setCached(DAILY_CACHE, cacheKey, response, ttlMs);
  return response;
}
