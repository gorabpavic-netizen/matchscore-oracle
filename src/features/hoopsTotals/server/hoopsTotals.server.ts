import {
  HOOPS_TOTALS_MIN_DATE,
  addDaysYmd,
  americanToDecimal,
  clamp,
  computeHoopsTotals,
  computePossessionsFromBox,
  estimateOtProbFromSpread,
  formatZagrebDate,
  ymdToCompact,
} from "../model/hoopsTotalsEngine";
import type {
  BasketballFormat,
  EspnBasketballDailyGame,
  HoopsTotalsDailyResponse,
  HoopsTotalsInput,
} from "../model/types";

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

interface LeagueBaseline {
  slug: string;
  name: string;
  format: BasketballFormat;
  minReg: 40 | 48;
  paceLeague: number;
  ortgLeague: number;
  sd: number;
  rank: number;
}

interface TeamMetrics {
  pace: number | null;
  ptsFor: number | null;
  ptsAgainst: number | null;
  recordSummary: string | null;
  source: "espn-team-box" | "espn-record" | "league-baseline";
}

const DAILY_CACHE = new Map<string, CacheEntry<HoopsTotalsDailyResponse>>();
const TEAM_METRICS_CACHE = new Map<string, CacheEntry<TeamMetrics>>();

const BASKETBALL_LEAGUES: LeagueBaseline[] = [
  {
    slug: "nba",
    name: "NBA",
    format: "nba48",
    minReg: 48,
    paceLeague: 99.2,
    ortgLeague: 114.8,
    sd: 18.0,
    rank: 5,
  },
  {
    slug: "nba-development",
    name: "NBA G League",
    format: "nba48",
    minReg: 48,
    paceLeague: 102.0,
    ortgLeague: 113.0,
    sd: 18.5,
    rank: 2,
  },
  {
    slug: "mens-college-basketball",
    name: "NCAA (M)",
    format: "fiba40",
    minReg: 40,
    paceLeague: 68.5,
    ortgLeague: 106.5,
    sd: 15.0,
    rank: 4,
  },
  {
    slug: "womens-college-basketball",
    name: "NCAA (Ž)",
    format: "fiba40",
    minReg: 40,
    paceLeague: 69.5,
    ortgLeague: 96.5,
    sd: 15.0,
    rank: 3,
  },
  {
    slug: "nbl",
    name: "NBL (FIBA 40m)",
    format: "fiba40",
    minReg: 40,
    paceLeague: 74.5,
    ortgLeague: 109.5,
    sd: 15.0,
    rank: 3,
  },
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

async function fetchJsonWithTimeout<T>(
  url: string,
  timeoutMs = 7000,
): Promise<{ ok: true; data: T } | { ok: false; status: number }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return { ok: false, status: res.status };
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
      const cur = idx;
      idx += 1;
      const item = items[cur];
      if (item !== undefined) {
        results[cur] = await worker(item);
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

interface EspnStatEntry {
  name?: string;
  value?: unknown;
  displayValue?: string;
}

interface EspnStatsCategory {
  name?: string;
  stats?: EspnStatEntry[];
}

interface EspnTeamStatsResponse {
  results?: { stats?: { categories?: EspnStatsCategory[] } };
  splits?: { categories?: EspnStatsCategory[] };
}

interface EspnTeamProfileResponse {
  team?: {
    record?: {
      items?: Array<{
        summary?: string;
        stats?: EspnStatEntry[];
      }>;
    };
  };
}

interface EspnCompetitor {
  homeAway?: string;
  score?: unknown;
  team?: {
    id?: string;
    displayName?: string;
    shortDisplayName?: string;
    name?: string;
  };
  records?: Array<{ summary?: string }>;
  statistics?: Array<{ name?: string; displayValue?: string }>;
}

interface EspnOdds {
  overUnder?: number;
  spread?: number;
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

interface EspnScoreboardEvent {
  id?: string;
  date?: string;
  competitions?: Array<{
    competitors?: EspnCompetitor[];
    status?: {
      type?: { state?: string; name?: string; shortDetail?: string };
    };
    odds?: EspnOdds[];
  }>;
}

interface EspnScoreboardResponse {
  events?: EspnScoreboardEvent[];
}

function findStatValue(categories: EspnStatsCategory[], statName: string): number | null {
  for (const cat of categories) {
    for (const st of cat.stats ?? []) {
      if (st.name === statName) {
        const val = parseOptionalNumber(st.value ?? st.displayValue);
        if (val !== null) return val;
      }
    }
  }
  return null;
}

async function fetchTeamMetrics(
  leagueSlug: string,
  teamId: string,
  fallbackAvgPts: number | null,
  fallbackRecord: string | null,
): Promise<TeamMetrics> {
  if (!teamId || !/^\d+$/.test(teamId)) {
    return {
      pace: null,
      ptsFor: fallbackAvgPts,
      ptsAgainst: null,
      recordSummary: fallbackRecord,
      source: fallbackAvgPts !== null ? "espn-record" : "league-baseline",
    };
  }

  const cacheKey = `${leagueSlug}:${teamId}`;
  const cached = getCached(TEAM_METRICS_CACHE, cacheKey);
  if (cached) return cached;

  const statsUrl = `https://site.api.espn.com/apis/site/v2/sports/basketball/${leagueSlug}/teams/${teamId}/statistics`;
  const teamUrl = `https://site.api.espn.com/apis/site/v2/sports/basketball/${leagueSlug}/teams/${teamId}`;

  const [statsRes, teamRes] = await Promise.all([
    fetchJsonWithTimeout<EspnTeamStatsResponse>(statsUrl, 5500),
    fetchJsonWithTimeout<EspnTeamProfileResponse>(teamUrl, 5500),
  ]);

  const categories = statsRes.ok
    ? (statsRes.data.results?.stats?.categories ?? statsRes.data.splits?.categories ?? [])
    : [];

  const fga = findStatValue(categories, "avgFieldGoalsAttempted");
  const orb = findStatValue(categories, "avgOffensiveRebounds");
  const tov = findStatValue(categories, "avgTurnovers");
  const fta = findStatValue(categories, "avgFreeThrowsAttempted");
  const boxAvgPts = findStatValue(categories, "avgPoints");

  const recItem = teamRes.ok ? teamRes.data.team?.record?.items?.[0] : undefined;
  const recStats = recItem?.stats ?? [];
  const ptsForStat = recStats.find((s) => s.name === "avgPointsFor");
  const ptsAgainstStat = recStats.find((s) => s.name === "avgPointsAgainst");

  const ptsFor =
    parseOptionalNumber(ptsForStat?.value ?? ptsForStat?.displayValue) ??
    boxAvgPts ??
    fallbackAvgPts;
  const ptsAgainst = parseOptionalNumber(ptsAgainstStat?.value ?? ptsAgainstStat?.displayValue);
  const recordSummary = recItem?.summary ?? fallbackRecord;

  const boxPoss = computePossessionsFromBox({ fga, orb, tov, fta });

  let source: TeamMetrics["source"] = "league-baseline";
  if (boxPoss !== null) {
    source = "espn-team-box";
  } else if (ptsFor !== null) {
    source = "espn-record";
  }

  const metrics: TeamMetrics = {
    pace: boxPoss,
    ptsFor,
    ptsAgainst,
    recordSummary,
    source,
  };

  setCached(TEAM_METRICS_CACHE, cacheKey, metrics, 45 * 60 * 1000);
  return metrics;
}

function resolveTeamRatings(
  metrics: TeamMetrics | undefined,
  league: LeagueBaseline,
): { pace: number; ortg: number; drtg: number; source: TeamMetrics["source"] } {
  if (!metrics) {
    return {
      pace: league.paceLeague,
      ortg: league.ortgLeague,
      drtg: league.ortgLeague,
      source: "league-baseline",
    };
  }

  const paceFromPts =
    metrics.ptsFor !== null
      ? clamp(
          (metrics.ptsFor / league.ortgLeague) * 100 * 0.55 + league.paceLeague * 0.45,
          league.paceLeague * 0.84,
          league.paceLeague * 1.16,
        )
      : league.paceLeague;

  const pace = Number(clamp(metrics.pace ?? paceFromPts, 52, 118).toFixed(1));

  const ortg =
    metrics.ptsFor !== null
      ? Number(clamp((metrics.ptsFor / pace) * 100, 72, 142).toFixed(1))
      : league.ortgLeague;

  const drtg =
    metrics.ptsAgainst !== null
      ? Number(clamp((metrics.ptsAgainst / pace) * 100, 72, 142).toFixed(1))
      : league.ortgLeague;

  return {
    pace,
    ortg,
    drtg,
    source: metrics.source,
  };
}

interface RawSlateGame {
  id: string;
  league: LeagueBaseline;
  kickoffIso: string;
  dateZagreb: string;
  statusKind: "scheduled" | "live" | "finished";
  statusDetail: string;
  homeTeamId: string;
  homeTeamName: string;
  awayTeamId: string;
  awayTeamName: string;
  homeRecord: string | null;
  awayRecord: string | null;
  homeAvgPts: number | null;
  awayAvgPts: number | null;
  homeScore: number | null;
  awayScore: number | null;
  spreadHome: number | null;
  bookLine: number | null;
  oddOver: number | null;
  oddUnder: number | null;
  oddsProvider: string | null;
}

export async function getDailyHoopsTotals(
  params: {
    dateZagreb?: string | undefined;
    forceRefresh?: boolean | undefined;
  } = {},
): Promise<HoopsTotalsDailyResponse> {
  const todayZagreb = formatZagrebDate(new Date());
  const rawDate = (params.dateZagreb ?? todayZagreb).trim();
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : todayZagreb;
  const targetDateZagreb = validDate < HOOPS_TOTALS_MIN_DATE ? HOOPS_TOTALS_MIN_DATE : validDate;

  const yesterdayZagreb = addDaysYmd(todayZagreb, -1);
  const tomorrowZagreb = addDaysYmd(todayZagreb, 1);

  if (!params.forceRefresh) {
    const cached = getCached(DAILY_CACHE, targetDateZagreb);
    if (cached) return cached;
  }

  const fetchDates = [
    addDaysYmd(targetDateZagreb, -1),
    targetDateZagreb,
    addDaysYmd(targetDateZagreb, 1),
  ];

  const tasks: Array<{ league: LeagueBaseline; dateYmd: string }> = [];
  for (const league of BASKETBALL_LEAGUES) {
    for (const dateYmd of fetchDates) {
      tasks.push({ league, dateYmd });
    }
  }

  const responses = await mapLimit(tasks, 6, async ({ league, dateYmd }) => {
    const compact = ymdToCompact(dateYmd);
    const url = `https://site.api.espn.com/apis/site/v2/sports/basketball/${league.slug}/scoreboard?dates=${compact}&limit=100`;
    const res = await fetchJsonWithTimeout<EspnScoreboardResponse>(url, 7500);
    return { league, res };
  });

  const seenIds = new Set<string>();
  const rawGames: RawSlateGame[] = [];

  for (const { league, res } of responses) {
    if (!res.ok || !Array.isArray(res.data.events)) continue;
    for (const ev of res.data.events) {
      const eventId = ev.id ?? "";
      const kickoffIso = ev.date ?? "";
      if (!eventId || !kickoffIso) continue;
      const dedupeKey = `${league.slug}:${eventId}`;
      if (seenIds.has(dedupeKey)) continue;

      const dateZagreb = formatZagrebDate(kickoffIso);
      if (dateZagreb !== targetDateZagreb || dateZagreb < HOOPS_TOTALS_MIN_DATE) {
        continue;
      }

      const comp = ev.competitions?.[0];
      const statusName = (comp?.status?.type?.name ?? "").toUpperCase();
      if (statusName.includes("CANCEL") || statusName.includes("POSTP")) continue;

      const competitors = comp?.competitors ?? [];
      const home = competitors.find((c) => c.homeAway === "home") ?? competitors[0];
      const away = competitors.find((c) => c.homeAway === "away") ?? competitors[1];
      if (!home?.team || !away?.team) continue;

      const homeName = home.team.displayName ?? home.team.shortDisplayName ?? home.team.name ?? "";
      const awayName = away.team.displayName ?? away.team.shortDisplayName ?? away.team.name ?? "";
      if (!homeName || !awayName) continue;

      const state = (comp?.status?.type?.state ?? "").toLowerCase();
      const statusKind: RawSlateGame["statusKind"] =
        state === "post" ? "finished" : state === "in" ? "live" : "scheduled";

      const odds0 = comp?.odds?.[0];
      const bookLine =
        parseOptionalNumber(odds0?.overUnder) ??
        parseOptionalNumber(odds0?.total?.over?.close?.line) ??
        parseOptionalNumber(odds0?.total?.over?.open?.line);
      const spreadHome = parseOptionalNumber(odds0?.spread);
      const oddOver =
        americanToDecimal(odds0?.total?.over?.close?.odds) ??
        americanToDecimal(odds0?.total?.over?.open?.odds);
      const oddUnder =
        americanToDecimal(odds0?.total?.under?.close?.odds) ??
        americanToDecimal(odds0?.total?.under?.open?.odds);

      const homeAvgStat = home.statistics?.find((s) => s.name === "avgPoints")?.displayValue;
      const awayAvgStat = away.statistics?.find((s) => s.name === "avgPoints")?.displayValue;

      seenIds.add(dedupeKey);
      rawGames.push({
        id: `hoops-${league.slug}-${eventId}`,
        league,
        kickoffIso,
        dateZagreb,
        statusKind,
        statusDetail: comp?.status?.type?.shortDetail ?? "",
        homeTeamId: home.team.id ?? "",
        homeTeamName: homeName,
        awayTeamId: away.team.id ?? "",
        awayTeamName: awayName,
        homeRecord: home.records?.[0]?.summary ?? null,
        awayRecord: away.records?.[0]?.summary ?? null,
        homeAvgPts: parseOptionalNumber(homeAvgStat),
        awayAvgPts: parseOptionalNumber(awayAvgStat),
        homeScore:
          statusKind === "finished" || statusKind === "live"
            ? parseOptionalNumber(home.score)
            : null,
        awayScore:
          statusKind === "finished" || statusKind === "live"
            ? parseOptionalNumber(away.score)
            : null,
        spreadHome,
        bookLine,
        oddOver,
        oddUnder,
        oddsProvider: odds0?.provider?.name ?? null,
      });
    }
  }

  // Prioritize up to 16 games (scheduled/live & bookmaker odds & higher-tier leagues first)
  const prioritized = [...rawGames]
    .sort((a, b) => {
      const aLive = a.statusKind === "finished" ? 0 : 1;
      const bLive = b.statusKind === "finished" ? 0 : 1;
      if (aLive !== bLive) return bLive - aLive;
      const aOdds = a.bookLine !== null ? 1 : 0;
      const bOdds = b.bookLine !== null ? 1 : 0;
      if (aOdds !== bOdds) return bOdds - aOdds;
      if (a.league.rank !== b.league.rank) return b.league.rank - a.league.rank;
      return a.kickoffIso.localeCompare(b.kickoffIso);
    })
    .slice(0, 16);

  const teamLookupMap = new Map<
    string,
    { leagueSlug: string; teamId: string; fallbackPts: number | null; fallbackRec: string | null }
  >();
  for (const g of prioritized) {
    if (g.homeTeamId) {
      teamLookupMap.set(`${g.league.slug}:${g.homeTeamId}`, {
        leagueSlug: g.league.slug,
        teamId: g.homeTeamId,
        fallbackPts: g.homeAvgPts,
        fallbackRec: g.homeRecord,
      });
    }
    if (g.awayTeamId) {
      teamLookupMap.set(`${g.league.slug}:${g.awayTeamId}`, {
        leagueSlug: g.league.slug,
        teamId: g.awayTeamId,
        fallbackPts: g.awayAvgPts,
        fallbackRec: g.awayRecord,
      });
    }
  }

  const metricsMap = new Map<string, TeamMetrics>();
  const teamTasks = Array.from(teamLookupMap.entries()).slice(0, 28);
  await mapLimit(teamTasks, 6, async ([key, meta]) => {
    const metrics = await fetchTeamMetrics(
      meta.leagueSlug,
      meta.teamId,
      meta.fallbackPts,
      meta.fallbackRec,
    );
    metricsMap.set(key, metrics);
  });

  const games: EspnBasketballDailyGame[] = rawGames.map((g) => {
    const homeMetrics = metricsMap.get(`${g.league.slug}:${g.homeTeamId}`);
    const awayMetrics = metricsMap.get(`${g.league.slug}:${g.awayTeamId}`);

    const homeRatings = resolveTeamRatings(
      homeMetrics ??
        (g.homeAvgPts !== null
          ? {
              pace: null,
              ptsFor: g.homeAvgPts,
              ptsAgainst: null,
              recordSummary: g.homeRecord,
              source: "espn-record",
            }
          : undefined),
      g.league,
    );
    const awayRatings = resolveTeamRatings(
      awayMetrics ??
        (g.awayAvgPts !== null
          ? {
              pace: null,
              ptsFor: g.awayAvgPts,
              ptsAgainst: null,
              recordSummary: g.awayRecord,
              source: "espn-record",
            }
          : undefined),
      g.league,
    );

    const statsSource: EspnBasketballDailyGame["statsSource"] =
      homeRatings.source === "espn-team-box" && awayRatings.source === "espn-team-box"
        ? "espn-team-box"
        : homeRatings.source !== "league-baseline" || awayRatings.source !== "league-baseline"
          ? "espn-record"
          : "league-baseline";

    const pOt = estimateOtProbFromSpread(g.spreadHome);

    // Compute preliminary projection to supply a fair half-point line when ESPN has no bookmaker odds
    const prelim = computeHoopsTotals({
      paceHome: homeRatings.pace,
      paceAway: awayRatings.pace,
      paceLeague: g.league.paceLeague,
      ortgHome: homeRatings.ortg,
      drtgHome: homeRatings.drtg,
      ortgAway: awayRatings.ortg,
      drtgAway: awayRatings.drtg,
      ortgLeague: g.league.ortgLeague,
      minReg: g.league.minReg,
      pOt,
      sd: g.league.sd,
      line: g.bookLine ?? 180,
      oddOver: g.oddOver,
      oddUnder: g.oddUnder,
    });

    const line = g.bookLine ?? Math.round(prelim.projOt * 2) / 2;

    const input: HoopsTotalsInput = {
      homeTeamName: g.homeTeamName,
      awayTeamName: g.awayTeamName,
      leagueName: g.league.name,
      paceHome: homeRatings.pace,
      paceAway: awayRatings.pace,
      paceLeague: g.league.paceLeague,
      ortgHome: homeRatings.ortg,
      drtgHome: homeRatings.drtg,
      ortgAway: awayRatings.ortg,
      drtgAway: awayRatings.drtg,
      ortgLeague: g.league.ortgLeague,
      minReg: g.league.minReg,
      pOt,
      sd: g.league.sd,
      line,
      oddOver: g.oddOver,
      oddUnder: g.oddUnder,
    };

    const calc = computeHoopsTotals(input);

    return {
      id: g.id,
      leagueSlug: g.league.slug,
      leagueName: g.league.name,
      format: g.league.format,
      kickoffIso: g.kickoffIso,
      dateZagreb: g.dateZagreb,
      statusKind: g.statusKind,
      statusDetail: g.statusDetail,
      homeTeamName: g.homeTeamName,
      awayTeamName: g.awayTeamName,
      homeRecord: homeMetrics?.recordSummary ?? g.homeRecord,
      awayRecord: awayMetrics?.recordSummary ?? g.awayRecord,
      homeScore: g.homeScore,
      awayScore: g.awayScore,
      spreadHome: g.spreadHome,
      hasBookLine: g.bookLine !== null,
      hasBookOdds: g.oddOver !== null && g.oddUnder !== null,
      oddsProvider: g.oddsProvider,
      statsSource,
      input,
      calc,
    };
  });

  games.sort((a, b) => {
    const aHasOdds = a.hasBookOdds ? 1 : 0;
    const bHasOdds = b.hasBookOdds ? 1 : 0;
    if (aHasOdds !== bHasOdds) return bHasOdds - aHasOdds;
    const aEv = a.calc.recommendedEvPct ?? -999;
    const bEv = b.calc.recommendedEvPct ?? -999;
    if (aEv !== bEv) return bEv - aEv;
    const aGap = Math.abs(a.calc.diffFromLine);
    const bGap = Math.abs(b.calc.diffFromLine);
    if (aGap !== bGap) return bGap - aGap;
    return a.kickoffIso.localeCompare(b.kickoffIso);
  });

  const leagueCounts = new Map<string, { slug: string; name: string; count: number }>();
  for (const g of games) {
    const cur = leagueCounts.get(g.leagueSlug) ?? {
      slug: g.leagueSlug,
      name: g.leagueName,
      count: 0,
    };
    cur.count += 1;
    leagueCounts.set(g.leagueSlug, cur);
  }

  const evPositiveCount = games.filter(
    (g) => g.calc.recommendedEvPct !== null && g.calc.recommendedEvPct > 0,
  ).length;
  const withOddsCount = games.filter((g) => g.hasBookLine).length;

  const response: HoopsTotalsDailyResponse = {
    targetDateZagreb,
    yesterdayZagreb,
    todayZagreb,
    tomorrowZagreb,
    minDate: HOOPS_TOTALS_MIN_DATE,
    generatedAtIso: new Date().toISOString(),
    games,
    leagues: Array.from(leagueCounts.values()),
    evPositiveCount,
    withOddsCount,
    dataNoteHr:
      games.length > 0
        ? `Učitano ${games.length} ESPN košarkaških utakmica za ${targetDateZagreb} (Europe/Zagreb). Pace, ORtg i DRtg izračunati su iz stvarnih timskih prosjeka (FGA - ORB + TOV + 0.44·FTA) i DraftKings linija s produžetkom.`
        : `Za datum ${targetDateZagreb} (Europe/Zagreb) nema zakazanih ESPN košarkaških utakmica. Odaberite drugi datum ili koristite ručni 4-koračni kalkulator ispod.`,
    dataNoteEn:
      games.length > 0
        ? `Loaded ${games.length} ESPN basketball games for ${targetDateZagreb} (Europe/Zagreb). Pace, ORtg and DRtg derived from live team box stats & DraftKings OT totals.`
        : `No ESPN basketball fixtures scheduled on ${targetDateZagreb} (Europe/Zagreb). Pick another date or use the 4-step calculator below.`,
  };

  setCached(DAILY_CACHE, targetDateZagreb, response, 10 * 60 * 1000);
  return response;
}
