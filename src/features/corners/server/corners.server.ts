import {
  CORNERS_MIN_DATE,
  addDaysYmd,
  clamp,
  computeCorners,
  formatZagrebDate,
  ymdToCompact,
} from "../model/cornersEngine";
import type {
  CornersDailyResponse,
  CornersInput,
  EspnCornerGameSummary,
  GameStateContext,
  PlayStyleContext,
} from "../model/types";

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

interface LeagueCornerBaseline {
  name: string;
  avgHome: number;
  avgAway: number;
  dispersionR: number;
  rank: number;
}

interface TeamBoxSample {
  eventId: string;
  dateIso: string;
  isHome: boolean;
  cornersFor: number;
  cornersAgainst: number;
  crossesFor: number | null;
}

const DAILY_CACHE = new Map<string, CacheEntry<CornersDailyResponse>>();
const HIST_BOXSCORE_CACHE = new Map<
  string,
  CacheEntry<{
    teams: Array<{
      teamId: string;
      isHome: boolean;
      corners: number;
      crosses: number | null;
    }>;
  } | null>
>();
const MATCH_SUMMARY_CACHE = new Map<string, CacheEntry<EspnSummary | null>>();

const LEAGUE_CORNER_PROFILES: Record<string, LeagueCornerBaseline> = {
  "eng.1": { name: "Premier League", avgHome: 5.55, avgAway: 4.65, dispersionR: 14, rank: 10 },
  "eng.2": { name: "EFL Championship", avgHome: 5.5, avgAway: 4.6, dispersionR: 13, rank: 7 },
  "esp.1": { name: "La Liga", avgHome: 5.1, avgAway: 4.15, dispersionR: 15, rank: 9 },
  "ita.1": { name: "Serie A", avgHome: 5.05, avgAway: 4.2, dispersionR: 16, rank: 9 },
  "ger.1": { name: "Bundesliga", avgHome: 5.35, avgAway: 4.45, dispersionR: 14, rank: 9 },
  "fra.1": { name: "Ligue 1", avgHome: 4.95, avgAway: 4.15, dispersionR: 16, rank: 8 },
  "ned.1": { name: "Eredivisie", avgHome: 5.5, avgAway: 4.5, dispersionR: 14, rank: 7 },
  "por.1": { name: "Primeira Liga", avgHome: 5.2, avgAway: 4.2, dispersionR: 15, rank: 7 },
  "ksa.1": { name: "Saudi Pro League", avgHome: 5.2, avgAway: 4.4, dispersionR: 13, rank: 6 },
  "uefa.champions": {
    name: "UEFA Champions League",
    avgHome: 5.4,
    avgAway: 4.4,
    dispersionR: 14,
    rank: 10,
  },
  "uefa.europa": {
    name: "UEFA Europa League",
    avgHome: 5.3,
    avgAway: 4.35,
    dispersionR: 14,
    rank: 8,
  },
  "uefa.europa.conf": {
    name: "UEFA Conference League",
    avgHome: 5.25,
    avgAway: 4.3,
    dispersionR: 14,
    rank: 7,
  },
};

const DEFAULT_LEAGUE_BASELINE: LeagueCornerBaseline = {
  name: "Nogomet",
  avgHome: 5.25,
  avgAway: 4.45,
  dispersionR: 15,
  rank: 4,
};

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
  if (map.size > 600) {
    const first = map.keys().next().value;
    if (first !== undefined) map.delete(first);
  }
  map.set(key, { value, expiresAt: Date.now() + ttlMs });
}

async function fetchJson<T>(url: string, timeoutMs = 7000): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: "application/json", "User-Agent": "ScoreOracle/1.0" },
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function mapLimit<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let idx = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (idx < items.length) {
      const cur = idx;
      idx += 1;
      const item = items[cur];
      if (item !== undefined) out[cur] = await worker(item);
    }
  });
  await Promise.all(workers);
  return out;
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

function americanToImpliedProb(raw: string | number | undefined): number | null {
  if (raw === undefined) return null;
  const num = Number(String(raw).replace(/[^\d.+-]/g, ""));
  if (!Number.isFinite(num) || num === 0) return null;
  if (num > 0) return 100 / (100 + num);
  return Math.abs(num) / (Math.abs(num) + 100);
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
}

interface EspnScoreboardEvent {
  id?: string;
  date?: string;
  season?: { slug?: string };
  competitions?: Array<{
    competitors?: EspnCompetitor[];
    status?: { type?: { state?: string; name?: string; shortDetail?: string } };
  }>;
}

interface EspnScoreboard {
  events?: EspnScoreboardEvent[];
}

interface EspnSummary {
  header?: {
    league?: {
      slug?: string;
      name?: string;
      abbreviation?: string;
    };
  };
  boxscore?: {
    teams?: Array<{
      homeAway?: string;
      team?: { id?: string };
      statistics?: Array<{ name?: string; displayValue?: string }>;
    }>;
  };
  lastFiveGames?: Array<{
    team?: { id?: string };
    events?: Array<{
      id?: string;
      gameDate?: string;
      atVs?: string;
    }>;
  }>;
  pickcenter?: Array<{
    homeTeamOdds?: { moneyLine?: number | string };
    awayTeamOdds?: { moneyLine?: number | string };
  }>;
}

interface EspnTeamSchedule {
  events?: Array<{
    id?: string;
    date?: string;
    competitions?: Array<{
      competitors?: EspnCompetitor[];
      status?: { type?: { completed?: boolean } };
    }>;
  }>;
}

function cleanLeagueFromSeasonSlug(seasonSlug: string | undefined): {
  slug: string;
  profile: LeagueCornerBaseline;
} {
  const s = (seasonSlug ?? "").toLowerCase();
  if (s.includes("english-premier-league")) {
    return { slug: "eng.1", profile: LEAGUE_CORNER_PROFILES["eng.1"] ?? DEFAULT_LEAGUE_BASELINE };
  }
  if (s.includes("championship")) {
    return { slug: "eng.2", profile: LEAGUE_CORNER_PROFILES["eng.2"] ?? DEFAULT_LEAGUE_BASELINE };
  }
  if (s.includes("laliga") || s.includes("spanish-primera")) {
    return { slug: "esp.1", profile: LEAGUE_CORNER_PROFILES["esp.1"] ?? DEFAULT_LEAGUE_BASELINE };
  }
  if (s.includes("serie-a") || s.includes("italian-serie-a")) {
    return { slug: "ita.1", profile: LEAGUE_CORNER_PROFILES["ita.1"] ?? DEFAULT_LEAGUE_BASELINE };
  }
  if (s.includes("bundesliga")) {
    return { slug: "ger.1", profile: LEAGUE_CORNER_PROFILES["ger.1"] ?? DEFAULT_LEAGUE_BASELINE };
  }
  if (s.includes("ligue-1")) {
    return { slug: "fra.1", profile: LEAGUE_CORNER_PROFILES["fra.1"] ?? DEFAULT_LEAGUE_BASELINE };
  }
  if (s.includes("eredivisie")) {
    return { slug: "ned.1", profile: LEAGUE_CORNER_PROFILES["ned.1"] ?? DEFAULT_LEAGUE_BASELINE };
  }
  if (s.includes("portuguese-primeira")) {
    return { slug: "por.1", profile: LEAGUE_CORNER_PROFILES["por.1"] ?? DEFAULT_LEAGUE_BASELINE };
  }
  if (s.includes("saudi-pro-league")) {
    return { slug: "ksa.1", profile: LEAGUE_CORNER_PROFILES["ksa.1"] ?? DEFAULT_LEAGUE_BASELINE };
  }
  if (s.includes("champions-league")) {
    return {
      slug: "uefa.champions",
      profile: LEAGUE_CORNER_PROFILES["uefa.champions"] ?? DEFAULT_LEAGUE_BASELINE,
    };
  }
  if (s.includes("europa-league")) {
    return {
      slug: "uefa.europa",
      profile: LEAGUE_CORNER_PROFILES["uefa.europa"] ?? DEFAULT_LEAGUE_BASELINE,
    };
  }
  if (s.includes("conference-league")) {
    return {
      slug: "uefa.europa.conf",
      profile: LEAGUE_CORNER_PROFILES["uefa.europa.conf"] ?? DEFAULT_LEAGUE_BASELINE,
    };
  }
  const cleanName = s
    .replace(/^\d{4}-\d{2}-/, "")
    .replace(/^\d{4}-/, "")
    .replace(/[-_]+/g, " ")
    .trim();
  const displayName =
    cleanName &&
    !["regular season", "first phase", "round of 16", "round of 32"].includes(cleanName)
      ? cleanName.replace(/\b\w/g, (m) => m.toUpperCase())
      : "Nogomet";
  return {
    slug: cleanName || "soccer",
    profile: { ...DEFAULT_LEAGUE_BASELINE, name: displayName },
  };
}

function extractBoxscoreFromSummary(sum: EspnSummary | null): {
  teams: Array<{
    teamId: string;
    isHome: boolean;
    corners: number;
    crosses: number | null;
  }>;
} | null {
  const rawTeams = sum?.boxscore?.teams ?? [];
  if (rawTeams.length !== 2) return null;
  const parsed: Array<{
    teamId: string;
    isHome: boolean;
    corners: number;
    crosses: number | null;
  }> = [];

  for (const t of rawTeams) {
    const teamId = t.team?.id ?? "";
    const cornersStat = t.statistics?.find((s) => s.name === "wonCorners");
    const crossesStat = t.statistics?.find((s) => s.name === "totalCrosses");
    const corners = parseOptionalNumber(cornersStat?.displayValue);
    if (!teamId || corners === null) return null;
    parsed.push({
      teamId,
      isHome: t.homeAway === "home",
      corners,
      crosses: parseOptionalNumber(crossesStat?.displayValue),
    });
  }
  return parsed.length === 2 ? { teams: parsed } : null;
}

async function fetchMatchSummaryCached(
  eventId: string,
  leagueSlugHint: string | undefined,
  ttlMs: number,
): Promise<EspnSummary | null> {
  const cacheKey = `sum:${eventId}`;
  const cached = getCached(MATCH_SUMMARY_CACHE, cacheKey);
  if (cached !== null) return cached;

  const slug =
    leagueSlugHint && /^[a-z0-9.]+$/i.test(leagueSlugHint) && leagueSlugHint.includes(".")
      ? leagueSlugHint
      : "all";
  const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/summary?event=${eventId}`;
  let data = await fetchJson<EspnSummary>(url, 6500);
  if (!data && slug !== "all") {
    data = await fetchJson<EspnSummary>(
      `https://site.api.espn.com/apis/site/v2/sports/soccer/all/summary?event=${eventId}`,
      6500,
    );
  }
  setCached(MATCH_SUMMARY_CACHE, cacheKey, data, ttlMs);
  return data;
}

async function fetchHistBoxscore(eventId: string): Promise<{
  teams: Array<{
    teamId: string;
    isHome: boolean;
    corners: number;
    crosses: number | null;
  }>;
} | null> {
  const cached = getCached(HIST_BOXSCORE_CACHE, eventId);
  if (cached !== null) return cached;

  const sum = await fetchJson<EspnSummary>(
    `https://site.api.espn.com/apis/site/v2/sports/soccer/all/summary?event=${eventId}`,
    5500,
  );
  const parsed = extractBoxscoreFromSummary(sum);
  setCached(HIST_BOXSCORE_CACHE, eventId, parsed, 24 * 60 * 60 * 1000);
  return parsed;
}

function summarizeTeamCornerSamples(
  samples: TeamBoxSample[],
  preferHome: boolean,
  fallbackFor: number,
  fallbackAgainst: number,
): {
  cfSeason: number;
  cfRecent: number;
  caSeason: number;
  caRecent: number;
  crossesAvg: number | null;
  sampleCount: number;
} {
  if (samples.length === 0) {
    return {
      cfSeason: fallbackFor,
      cfRecent: fallbackFor,
      caSeason: fallbackAgainst,
      caRecent: fallbackAgainst,
      crossesAvg: null,
      sampleCount: 0,
    };
  }

  const ordered = [...samples].sort((a, b) => b.dateIso.localeCompare(a.dateIso));
  const venueMatched = ordered.filter((s) => s.isHome === preferHome);

  // Season (venue-weighted): venue-matched games get 2.0x weight, opposite venue 1.0x
  let wSum = 0;
  let cfSum = 0;
  let caSum = 0;
  let crSum = 0;
  let crCount = 0;

  for (const s of ordered) {
    const w = s.isHome === preferHome ? 2.0 : 1.0;
    wSum += w;
    cfSum += s.cornersFor * w;
    caSum += s.cornersAgainst * w;
    if (s.crossesFor !== null) {
      crSum += s.crossesFor;
      crCount += 1;
    }
  }

  const rawCfSeason = cfSum / Math.max(1, wSum);
  const rawCaSeason = caSum / Math.max(1, wSum);

  // Empirical-Bayes shrinkage toward league baseline (priorW = 10.5 prevents small-sample multiplicative inflation)
  const priorW = 10.5;
  const n = ordered.length;
  const cfSeason = Number(
    clamp((rawCfSeason * n + fallbackFor * priorW) / (n + priorW), 3.2, 7.2).toFixed(2),
  );
  const caSeason = Number(
    clamp((rawCaSeason * n + fallbackAgainst * priorW) / (n + priorW), 3.2, 7.2).toFixed(2),
  );

  // Recent matches (up to 5 venue-matched or latest 5) stabilized toward season mean (k=4.5)
  const recentPool = venueMatched.length >= 2 ? venueMatched.slice(0, 5) : ordered.slice(0, 5);
  const rLen = recentPool.length;
  const rawCfRecent = recentPool.reduce((acc, s) => acc + s.cornersFor, 0) / rLen;
  const rawCaRecent = recentPool.reduce((acc, s) => acc + s.cornersAgainst, 0) / rLen;

  const cfRecent = Number(
    clamp((rawCfRecent * rLen + cfSeason * 4.5) / (rLen + 4.5), 3.2, 7.4).toFixed(2),
  );
  const caRecent = Number(
    clamp((rawCaRecent * rLen + caSeason * 4.5) / (rLen + 4.5), 3.2, 7.4).toFixed(2),
  );

  return {
    cfSeason,
    cfRecent,
    caSeason,
    caRecent,
    crossesAvg: crCount > 0 ? Number((crSum / crCount).toFixed(1)) : null,
    sampleCount: ordered.length,
  };
}

function detectContextFromMetrics(params: {
  homeWinProbEst: number | null;
  homeCrossesAvg: number | null;
  awayCrossesAvg: number | null;
}): { gameState: GameStateContext; style: PlayStyleContext } {
  let gameState: GameStateContext = "neutral";
  if (params.homeWinProbEst !== null) {
    if (params.homeWinProbEst >= 0.66) gameState = "home_fav_low_block";
    else if (params.homeWinProbEst <= 0.2) gameState = "away_fav_low_block";
    else if (params.homeWinProbEst >= 0.34 && params.homeWinProbEst <= 0.45) {
      gameState = "tight_battle";
    }
  }

  let style: PlayStyleContext = "balanced";
  if (params.homeCrossesAvg !== null && params.awayCrossesAvg !== null) {
    const avgCrosses = (params.homeCrossesAvg + params.awayCrossesAvg) / 2;
    if (avgCrosses >= 22.0) style = "wing_cross_heavy";
    else if (avgCrosses <= 15.5) style = "central_slow";
  }

  return { gameState, style };
}

export async function getDailyCornersSlate(
  params: {
    startDateZagreb?: string | undefined;
    forceRefresh?: boolean | undefined;
  } = {},
): Promise<CornersDailyResponse> {
  const todayZagreb = formatZagrebDate(new Date());
  const rawStart = (params.startDateZagreb ?? todayZagreb).trim();
  const validStart = /^\d{4}-\d{2}-\d{2}$/.test(rawStart) ? rawStart : todayZagreb;
  const startDateZagreb = validStart < CORNERS_MIN_DATE ? CORNERS_MIN_DATE : validStart;
  const endDateZagreb = addDaysYmd(startDateZagreb, 6);

  if (!params.forceRefresh) {
    const cached = getCached(DAILY_CACHE, startDateZagreb);
    if (cached) return cached;
  }

  const fetchDates = Array.from({ length: 9 }, (_, i) => addDaysYmd(startDateZagreb, i - 1));

  const dayScoreboards = await mapLimit(fetchDates, 6, async (d) => {
    const compact = ymdToCompact(d);
    const sb = await fetchJson<EspnScoreboard>(
      `https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard?dates=${compact}&limit=100`,
      7500,
    );
    return { date: d, events: sb?.events ?? [] };
  });

  // On busy weekend days where `all` hit cap (>= 90), also query top 5 leagues explicitly
  const extraLeagues = ["eng.1", "esp.1", "ita.1", "ger.1", "fra.1", "uefa.champions"];
  const saturatedDates = dayScoreboards.filter((d) => d.events.length >= 85).map((d) => d.date);

  const extraTasks: Array<{ league: string; date: string }> = [];
  for (const d of saturatedDates) {
    for (const lg of extraLeagues) extraTasks.push({ league: lg, date: d });
  }
  const extraBoards = await mapLimit(extraTasks, 6, async (t) => {
    const sb = await fetchJson<EspnScoreboard>(
      `https://site.api.espn.com/apis/site/v2/sports/soccer/${t.league}/scoreboard?dates=${ymdToCompact(t.date)}&limit=50`,
      6500,
    );
    return { leagueHint: t.league, events: sb?.events ?? [] };
  });

  interface RawSoccerEvent {
    eventId: string;
    kickoffIso: string;
    dateZagreb: string;
    statusKind: "scheduled" | "live" | "finished";
    statusDetail: string;
    homeTeamId: string;
    homeTeamName: string;
    awayTeamId: string;
    awayTeamName: string;
    homeScore: number | null;
    awayScore: number | null;
    leagueSlug: string;
    profile: LeagueCornerBaseline;
  }

  const seenIds = new Set<string>();
  const rawEvents: RawSoccerEvent[] = [];

  const allSources: Array<{ leagueHint?: string; events: EspnScoreboardEvent[] }> = [
    ...dayScoreboards.map((d) => ({ events: d.events })),
    ...extraBoards,
  ];

  for (const src of allSources) {
    for (const ev of src.events) {
      const eventId = ev.id ?? "";
      const kickoffIso = ev.date ?? "";
      if (!eventId || !kickoffIso || seenIds.has(eventId)) continue;

      const dateZagreb = formatZagrebDate(kickoffIso);
      if (
        dateZagreb < CORNERS_MIN_DATE ||
        dateZagreb < startDateZagreb ||
        dateZagreb > endDateZagreb
      ) {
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
      const statusKind: RawSoccerEvent["statusKind"] =
        state === "post" ? "finished" : state === "in" ? "live" : "scheduled";

      const mapped = src.leagueHint
        ? {
            slug: src.leagueHint,
            profile: LEAGUE_CORNER_PROFILES[src.leagueHint] ?? DEFAULT_LEAGUE_BASELINE,
          }
        : cleanLeagueFromSeasonSlug(ev.season?.slug);

      seenIds.add(eventId);
      rawEvents.push({
        eventId,
        kickoffIso,
        dateZagreb,
        statusKind,
        statusDetail: comp?.status?.type?.shortDetail ?? "",
        homeTeamId: home.team.id ?? "",
        homeTeamName: homeName,
        awayTeamId: away.team.id ?? "",
        awayTeamName: awayName,
        homeScore:
          statusKind === "finished" || statusKind === "live"
            ? parseOptionalNumber(home.score)
            : null,
        awayScore:
          statusKind === "finished" || statusKind === "live"
            ? parseOptionalNumber(away.score)
            : null,
        leagueSlug: mapped.slug,
        profile: mapped.profile,
      });
    }
  }

  // Prioritize up to 24 matches across the 7-day window (balanced across leagues so PL doesn't crowd out La Liga / Serie A / Ligue 1)
  const sortedCandidates = [...rawEvents].sort((a, b) => {
    const aLive = a.statusKind === "finished" ? 0 : 1;
    const bLive = b.statusKind === "finished" ? 0 : 1;
    if (aLive !== bLive) return bLive - aLive;
    if (a.profile.rank !== b.profile.rank) return b.profile.rank - a.profile.rank;
    return a.kickoffIso.localeCompare(b.kickoffIso);
  });

  const prioritized: RawSoccerEvent[] = [];
  const perLeagueTaken = new Map<string, number>();
  for (const ev of sortedCandidates) {
    if (prioritized.length >= 24) break;
    const c = perLeagueTaken.get(ev.leagueSlug) ?? 0;
    if (c >= 7) continue;
    perLeagueTaken.set(ev.leagueSlug, c + 1);
    prioritized.push(ev);
  }
  for (const ev of sortedCandidates) {
    if (prioritized.length >= 24) break;
    if (!prioritized.some((p) => p.eventId === ev.eventId)) {
      prioritized.push(ev);
    }
  }

  // Fetch match summaries for prioritized fixtures
  const summaryMap = new Map<string, EspnSummary | null>();
  await mapLimit(prioritized, 8, async (ev) => {
    const ttl = ev.statusKind === "finished" ? 24 * 60 * 60 * 1000 : 15 * 60 * 1000;
    const sum = await fetchMatchSummaryCached(ev.eventId, ev.leagueSlug, ttl);
    summaryMap.set(ev.eventId, sum);
  });

  // Collect up to 180 unique recent historical event IDs from lastFiveGames (5 per team)
  const histIdsNeeded = new Set<string>();
  for (const ev of prioritized) {
    const sum = summaryMap.get(ev.eventId);
    for (const block of sum?.lastFiveGames ?? []) {
      for (const recentEv of (block.events ?? []).slice(0, 5)) {
        if (recentEv.id && histIdsNeeded.size < 180) {
          histIdsNeeded.add(recentEv.id);
        }
      }
    }
  }

  const histBoxMap = new Map<
    string,
    {
      teams: Array<{
        teamId: string;
        isHome: boolean;
        corners: number;
        crosses: number | null;
      }>;
    } | null
  >();
  await mapLimit(Array.from(histIdsNeeded), 12, async (hid) => {
    const bx = await fetchHistBoxscore(hid);
    histBoxMap.set(hid, bx);
  });

  const games: EspnCornerGameSummary[] = prioritized.map((ev) => {
    const sum = summaryMap.get(ev.eventId) ?? null;

    // Update league slug/name from header.league if available
    const headerSlug = sum?.header?.league?.slug;
    const leagueSlug = headerSlug ?? ev.leagueSlug;
    const profile =
      (headerSlug ? LEAGUE_CORNER_PROFILES[headerSlug] : undefined) ??
      (sum?.header?.league?.abbreviation
        ? { ...ev.profile, name: sum.header.league.abbreviation }
        : ev.profile);

    // Extract actual corners if this match is live/finished
    const currentBox = extractBoxscoreFromSummary(sum);
    let actualCornersHome: number | null = null;
    let actualCornersAway: number | null = null;
    if (currentBox) {
      const hBox =
        currentBox.teams.find((t) => t.teamId === ev.homeTeamId) ??
        currentBox.teams.find((t) => t.isHome);
      const aBox =
        currentBox.teams.find((t) => t.teamId === ev.awayTeamId) ??
        currentBox.teams.find((t) => !t.isHome);
      actualCornersHome = hBox?.corners ?? null;
      actualCornersAway = aBox?.corners ?? null;
    }
    const actualCornersTotal =
      actualCornersHome !== null && actualCornersAway !== null
        ? actualCornersHome + actualCornersAway
        : null;

    // Build home & away historical corner samples
    const extractSamplesForTeam = (teamId: string): TeamBoxSample[] => {
      const block = sum?.lastFiveGames?.find((x) => x.team?.id === teamId);
      const samples: TeamBoxSample[] = [];
      for (const recentEv of block?.events ?? []) {
        const eid = recentEv.id;
        if (!eid) continue;
        const bx = histBoxMap.get(eid);
        if (!bx) continue;
        const me = bx.teams.find((t) => t.teamId === teamId);
        const opp = bx.teams.find((t) => t.teamId !== teamId);
        if (!me || !opp) continue;
        samples.push({
          eventId: eid,
          dateIso: recentEv.gameDate ?? "",
          isHome: recentEv.atVs === "vs" || me.isHome,
          cornersFor: me.corners,
          cornersAgainst: opp.corners,
          crossesFor: me.crosses,
        });
      }
      return samples;
    };

    const homeSamples = extractSamplesForTeam(ev.homeTeamId);
    const awaySamples = extractSamplesForTeam(ev.awayTeamId);

    const homeSummary = summarizeTeamCornerSamples(
      homeSamples,
      true,
      profile.avgHome,
      profile.avgAway,
    );
    const awaySummary = summarizeTeamCornerSamples(
      awaySamples,
      false,
      profile.avgAway,
      profile.avgHome,
    );

    const pick0 = sum?.pickcenter?.find((p) =>
      Boolean(p && (p.homeTeamOdds?.moneyLine || p.awayTeamOdds?.moneyLine)),
    );
    const pHomeML = americanToImpliedProb(pick0?.homeTeamOdds?.moneyLine);
    const pAwayML = americanToImpliedProb(pick0?.awayTeamOdds?.moneyLine);
    const homeWinProbEst =
      pHomeML !== null && pAwayML !== null
        ? Number((pHomeML / (pHomeML + pAwayML + 0.27)).toFixed(3))
        : null;

    const ctx = detectContextFromMetrics({
      homeWinProbEst,
      homeCrossesAvg: homeSummary.crossesAvg,
      awayCrossesAvg: awaySummary.crossesAvg,
    });

    const dataSource: EspnCornerGameSummary["dataSource"] =
      homeSummary.sampleCount >= 2 && awaySummary.sampleCount >= 2
        ? "espn-boxscore"
        : homeSummary.sampleCount > 0 || awaySummary.sampleCount > 0
          ? "espn-partial"
          : "league-baseline";

    const preliminary = computeCorners({
      homeTeamName: ev.homeTeamName,
      awayTeamName: ev.awayTeamName,
      leagueName: profile.name,
      cfHomeSeason: homeSummary.cfSeason,
      cfHomeRecent: homeSummary.cfRecent,
      caHomeSeason: homeSummary.caSeason,
      caHomeRecent: homeSummary.caRecent,
      cfAwaySeason: awaySummary.cfSeason,
      cfAwayRecent: awaySummary.cfRecent,
      caAwaySeason: awaySummary.caSeason,
      caAwayRecent: awaySummary.caRecent,
      seasonWeight: 0.65,
      leagueAvgHome: profile.avgHome,
      leagueAvgAway: profile.avgAway,
      gameState: ctx.gameState,
      style: ctx.style,
      weather: "normal",
      distribution: "negbin",
      dispersionR: profile.dispersionR,
      line: 9.5,
      oddOver: null,
      oddUnder: null,
    });

    const targetLine = preliminary.optimalLine;
    const input: CornersInput = {
      homeTeamName: ev.homeTeamName,
      awayTeamName: ev.awayTeamName,
      leagueName: profile.name,
      cfHomeSeason: homeSummary.cfSeason,
      cfHomeRecent: homeSummary.cfRecent,
      caHomeSeason: homeSummary.caSeason,
      caHomeRecent: homeSummary.caRecent,
      cfAwaySeason: awaySummary.cfSeason,
      cfAwayRecent: awaySummary.cfRecent,
      caAwaySeason: awaySummary.caSeason,
      caAwayRecent: awaySummary.caRecent,
      seasonWeight: 0.65,
      leagueAvgHome: profile.avgHome,
      leagueAvgAway: profile.avgAway,
      gameState: ctx.gameState,
      style: ctx.style,
      weather: "normal",
      distribution: "negbin",
      dispersionR: profile.dispersionR,
      line: targetLine,
      oddOver: null,
      oddUnder: null,
    };

    const calc = computeCorners(input);

    return {
      id: `corners-${ev.eventId}`,
      eventId: ev.eventId,
      leagueSlug,
      leagueName: profile.name,
      kickoffIso: ev.kickoffIso,
      dateZagreb: ev.dateZagreb,
      statusKind: ev.statusKind,
      statusDetail: ev.statusDetail,
      homeTeamId: ev.homeTeamId,
      homeTeamName: ev.homeTeamName,
      awayTeamId: ev.awayTeamId,
      awayTeamName: ev.awayTeamName,
      homeScore: ev.homeScore,
      awayScore: ev.awayScore,
      actualCornersHome,
      actualCornersAway,
      actualCornersTotal,
      homeSampleCount: homeSummary.sampleCount,
      awaySampleCount: awaySummary.sampleCount,
      homeCrossesAvg: homeSummary.crossesAvg,
      awayCrossesAvg: awaySummary.crossesAvg,
      homeWinProbEst,
      dataSource,
      input,
      calc,
    };
  });

  // Sort by highest corner edge / probability confidence, then kickoff
  games.sort((a, b) => {
    const aReal = a.dataSource === "espn-boxscore" ? 1 : 0;
    const bReal = b.dataSource === "espn-boxscore" ? 1 : 0;
    if (aReal !== bReal) return bReal - aReal;
    if (b.calc.optimalProb !== a.calc.optimalProb) {
      return b.calc.optimalProb - a.calc.optimalProb;
    }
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

  const boxscoreCount = games.filter((g) => g.dataSource === "espn-boxscore").length;
  const overCount = games.filter((g) => g.calc.optimalSide === "OVER").length;
  const underCount = games.filter((g) => g.calc.optimalSide === "UNDER").length;

  const response: CornersDailyResponse = {
    startDateZagreb,
    endDateZagreb,
    todayZagreb,
    minDate: CORNERS_MIN_DATE,
    generatedAtIso: new Date().toISOString(),
    games,
    leagues: Array.from(leagueCounts.values()),
    boxscoreCount,
    overCount,
    underCount,
    noteHr:
      games.length > 0
        ? `Učitano ${games.length} nogometnih utakmica za 7-dnevni raspon ${startDateZagreb} – ${endDateZagreb} (Europe/Zagreb, sezona 2026+). Stvarni korneri i centaršutevi iz ESPN boxscore statistike učitani su za ${boxscoreCount} utakmica.`
        : `Nema ESPN nogometnih utakmica u rasponu ${startDateZagreb} – ${endDateZagreb} (Europe/Zagreb). Pokušajte drugi datum ili koristite kalkulator ispod.`,
    noteEn:
      games.length > 0
        ? `Loaded ${games.length} football fixtures across ${startDateZagreb} – ${endDateZagreb} (Europe/Zagreb, 2026+ season). Live ESPN boxscore corners & crosses hydrated for ${boxscoreCount} fixtures.`
        : `No ESPN soccer fixtures found in ${startDateZagreb} – ${endDateZagreb} (Europe/Zagreb).`,
  };

  setCached(DAILY_CACHE, startDateZagreb, response, 10 * 60 * 1000);
  return response;
}

/**
 * On-demand deep hydration for a single fixture using full 2026+ season team schedules
 * (up to 14 completed matches per team) split strictly by Home vs Away & Season (65%) vs Recent (35%).
 */
export async function hydrateCornerMatchDeep(params: {
  leagueSlug: string;
  homeTeamId: string;
  awayTeamId: string;
  homeTeamName: string;
  awayTeamName: string;
  leagueName: string;
  beforeDateZagreb: string;
  homeWinProbEst?: number | null | undefined;
}): Promise<{
  input: CornersInput;
  homeSamplesUsed: number;
  awaySamplesUsed: number;
}> {
  const profile = LEAGUE_CORNER_PROFILES[params.leagueSlug] ?? {
    ...DEFAULT_LEAGUE_BASELINE,
    name: params.leagueName || "Nogomet",
  };

  const fetchScheduleIds = async (
    teamId: string,
  ): Promise<Array<{ id: string; date: string; isHome: boolean }>> => {
    if (!teamId || !/^\d+$/.test(teamId)) return [];
    const slug = params.leagueSlug && params.leagueSlug.includes(".") ? params.leagueSlug : "eng.1";
    const sched = await fetchJson<EspnTeamSchedule>(
      `https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/teams/${teamId}/schedule`,
      6500,
    );
    const out: Array<{ id: string; date: string; isHome: boolean }> = [];
    for (const ev of sched?.events ?? []) {
      const comp = ev.competitions?.[0];
      if (!comp?.status?.type?.completed || !ev.id || !ev.date) continue;
      const dZag = formatZagrebDate(ev.date);
      if (dZag >= params.beforeDateZagreb || dZag < "2025-08-01") continue;
      const me = comp.competitors?.find((c) => c.team?.id === teamId);
      out.push({
        id: ev.id,
        date: ev.date,
        isHome: me?.homeAway === "home",
      });
    }
    // Prefer 2026+ matches; sort newest first and take up to 14
    const only2026 = out.filter((x) => formatZagrebDate(x.date) >= CORNERS_MIN_DATE);
    const chosen = (only2026.length >= 4 ? only2026 : out)
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, 14);
    return chosen;
  };

  const [homeSched, awaySched] = await Promise.all([
    fetchScheduleIds(params.homeTeamId),
    fetchScheduleIds(params.awayTeamId),
  ]);

  const uniqueHistIds = Array.from(
    new Set([...homeSched.map((x) => x.id), ...awaySched.map((x) => x.id)]),
  ).slice(0, 26);

  const boxResults = new Map<
    string,
    {
      teams: Array<{
        teamId: string;
        isHome: boolean;
        corners: number;
        crosses: number | null;
      }>;
    } | null
  >();
  await mapLimit(uniqueHistIds, 10, async (id) => {
    boxResults.set(id, await fetchHistBoxscore(id));
  });

  const buildSamples = (
    sched: Array<{ id: string; date: string; isHome: boolean }>,
    teamId: string,
  ): TeamBoxSample[] => {
    const res: TeamBoxSample[] = [];
    for (const item of sched) {
      const bx = boxResults.get(item.id);
      if (!bx) continue;
      const me = bx.teams.find((t) => t.teamId === teamId);
      const opp = bx.teams.find((t) => t.teamId !== teamId);
      if (!me || !opp) continue;
      res.push({
        eventId: item.id,
        dateIso: item.date,
        isHome: item.isHome,
        cornersFor: me.corners,
        cornersAgainst: opp.corners,
        crossesFor: me.crosses,
      });
    }
    return res;
  };

  const homeSamples = buildSamples(homeSched, params.homeTeamId);
  const awaySamples = buildSamples(awaySched, params.awayTeamId);

  const homeSummary = summarizeTeamCornerSamples(
    homeSamples,
    true,
    profile.avgHome,
    profile.avgAway,
  );
  const awaySummary = summarizeTeamCornerSamples(
    awaySamples,
    false,
    profile.avgAway,
    profile.avgHome,
  );

  const ctx = detectContextFromMetrics({
    homeWinProbEst: params.homeWinProbEst ?? null,
    homeCrossesAvg: homeSummary.crossesAvg,
    awayCrossesAvg: awaySummary.crossesAvg,
  });

  const prelim = computeCorners({
    homeTeamName: params.homeTeamName,
    awayTeamName: params.awayTeamName,
    leagueName: profile.name,
    cfHomeSeason: homeSummary.cfSeason,
    cfHomeRecent: homeSummary.cfRecent,
    caHomeSeason: homeSummary.caSeason,
    caHomeRecent: homeSummary.caRecent,
    cfAwaySeason: awaySummary.cfSeason,
    cfAwayRecent: awaySummary.cfRecent,
    caAwaySeason: awaySummary.caSeason,
    caAwayRecent: awaySummary.caRecent,
    seasonWeight: 0.65,
    leagueAvgHome: profile.avgHome,
    leagueAvgAway: profile.avgAway,
    gameState: ctx.gameState,
    style: ctx.style,
    weather: "normal",
    distribution: "negbin",
    dispersionR: profile.dispersionR,
    line: 9.5,
    oddOver: null,
    oddUnder: null,
  });

  const input: CornersInput = {
    homeTeamName: params.homeTeamName,
    awayTeamName: params.awayTeamName,
    leagueName: profile.name,
    cfHomeSeason: homeSummary.cfSeason,
    cfHomeRecent: homeSummary.cfRecent,
    caHomeSeason: homeSummary.caSeason,
    caHomeRecent: homeSummary.caRecent,
    cfAwaySeason: awaySummary.cfSeason,
    cfAwayRecent: awaySummary.cfRecent,
    caAwaySeason: awaySummary.caSeason,
    caAwayRecent: awaySummary.caRecent,
    seasonWeight: 0.65,
    leagueAvgHome: profile.avgHome,
    leagueAvgAway: profile.avgAway,
    gameState: ctx.gameState,
    style: ctx.style,
    weather: "normal",
    distribution: "negbin",
    dispersionR: profile.dispersionR,
    line: prelim.optimalLine,
    oddOver: null,
    oddUnder: null,
  };

  return {
    input,
    homeSamplesUsed: homeSummary.sampleCount,
    awaySamplesUsed: awaySummary.sampleCount,
  };
}
