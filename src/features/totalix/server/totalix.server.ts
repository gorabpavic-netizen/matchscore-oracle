import { GoogleGenAI } from "@google/genai";
import {
  TOTALIX_MIN_DATE,
  addDaysYmd,
  analyzeTotalixMatch,
  clamp,
  evaluateTotalixPostMatch,
  fitTotalixLambdasFromOdds,
  formatZagrebDate,
  parseTotalixRecordStrength,
  roundTo,
  ymdToCompact,
} from "../model/totalixEngine";
import {
  buildSophiaModelCandidates,
  cleanGeminiModelId,
  isGeminiTextChatModel,
  normalizeGeminiChatContents,
  pickDiscoveredGeminiChatModels,
} from "../model/geminiModels";
import type {
  SophiaTurn,
  TotalixDailyResponse,
  TotalixMatchItem,
  TotalixPhase,
  TotalixStandingRow,
  TotalixStandingsResponse,
  TotalixTeamMetrics,
} from "../model/types";

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const DAILY_CACHE = new Map<string, CacheEntry<TotalixDailyResponse>>();
const STANDINGS_CACHE = new Map<string, CacheEntry<TotalixStandingsResponse>>();
const SUMMARY_CACHE = new Map<string, CacheEntry<EspnSummary | null>>();
const HIST_BOX_CACHE = new Map<string, CacheEntry<TeamBoxSample[] | null>>();

interface LeagueBaseline {
  name: string;
  avgGoalsHome: number;
  avgGoalsAway: number;
  avgCornersHome: number;
  avgCornersAway: number;
  dcRho: number;
  dispersionR: number;
  rank: number;
}

const LEAGUE_PROFILES: Record<string, LeagueBaseline> = {
  "eng.1": {
    name: "Premier League",
    avgGoalsHome: 1.58,
    avgGoalsAway: 1.24,
    avgCornersHome: 5.55,
    avgCornersAway: 4.65,
    dcRho: -0.055,
    dispersionR: 14,
    rank: 10,
  },
  "eng.2": {
    name: "EFL Championship",
    avgGoalsHome: 1.44,
    avgGoalsAway: 1.12,
    avgCornersHome: 5.5,
    avgCornersAway: 4.6,
    dcRho: -0.06,
    dispersionR: 13,
    rank: 7,
  },
  "esp.1": {
    name: "La Liga",
    avgGoalsHome: 1.46,
    avgGoalsAway: 1.06,
    avgCornersHome: 5.1,
    avgCornersAway: 4.15,
    dcRho: -0.065,
    dispersionR: 15,
    rank: 9,
  },
  "ita.1": {
    name: "Serie A",
    avgGoalsHome: 1.42,
    avgGoalsAway: 1.09,
    avgCornersHome: 5.05,
    avgCornersAway: 4.2,
    dcRho: -0.065,
    dispersionR: 16,
    rank: 9,
  },
  "ger.1": {
    name: "Bundesliga",
    avgGoalsHome: 1.72,
    avgGoalsAway: 1.34,
    avgCornersHome: 5.35,
    avgCornersAway: 4.45,
    dcRho: -0.04,
    dispersionR: 14,
    rank: 9,
  },
  "fra.1": {
    name: "Ligue 1",
    avgGoalsHome: 1.48,
    avgGoalsAway: 1.15,
    avgCornersHome: 4.95,
    avgCornersAway: 4.15,
    dcRho: -0.06,
    dispersionR: 16,
    rank: 8,
  },
  "ned.1": {
    name: "Eredivisie",
    avgGoalsHome: 1.74,
    avgGoalsAway: 1.32,
    avgCornersHome: 5.5,
    avgCornersAway: 4.5,
    dcRho: -0.04,
    dispersionR: 14,
    rank: 7,
  },
  "por.1": {
    name: "Primeira Liga",
    avgGoalsHome: 1.46,
    avgGoalsAway: 1.08,
    avgCornersHome: 5.2,
    avgCornersAway: 4.2,
    dcRho: -0.06,
    dispersionR: 15,
    rank: 7,
  },
  "ksa.1": {
    name: "Saudi Pro League",
    avgGoalsHome: 1.62,
    avgGoalsAway: 1.28,
    avgCornersHome: 5.2,
    avgCornersAway: 4.4,
    dcRho: -0.05,
    dispersionR: 13,
    rank: 6,
  },
  "uefa.champions": {
    name: "UEFA Champions League",
    avgGoalsHome: 1.68,
    avgGoalsAway: 1.28,
    avgCornersHome: 5.4,
    avgCornersAway: 4.4,
    dcRho: -0.05,
    dispersionR: 14,
    rank: 10,
  },
  "uefa.europa": {
    name: "UEFA Europa League",
    avgGoalsHome: 1.56,
    avgGoalsAway: 1.22,
    avgCornersHome: 5.3,
    avgCornersAway: 4.35,
    dcRho: -0.055,
    dispersionR: 14,
    rank: 8,
  },
  "uefa.europa.conf": {
    name: "UEFA Conference League",
    avgGoalsHome: 1.54,
    avgGoalsAway: 1.18,
    avgCornersHome: 5.25,
    avgCornersAway: 4.3,
    dcRho: -0.055,
    dispersionR: 14,
    rank: 7,
  },
  "cro.1": {
    name: "HNL (Hrvatska)",
    avgGoalsHome: 1.44,
    avgGoalsAway: 1.06,
    avgCornersHome: 5.1,
    avgCornersAway: 4.2,
    dcRho: -0.065,
    dispersionR: 15,
    rank: 7,
  },
};

const DEFAULT_BASELINE: LeagueBaseline = {
  name: "Nogomet",
  avgGoalsHome: 1.48,
  avgGoalsAway: 1.14,
  avgCornersHome: 5.25,
  avgCornersAway: 4.4,
  dcRho: -0.06,
  dispersionR: 15,
  rank: 4,
};

interface TeamBoxSample {
  teamId: string;
  isHome: boolean;
  goalsFor: number;
  goalsAgainst: number;
  possessionPct: number | null;
  shots: number | null;
  shotsOnTarget: number | null;
  cornersFor: number | null;
  cornersAgainst: number | null;
  crosses: number | null;
  fouls: number | null;
  yellows: number | null;
}

interface EspnCompetitor {
  homeAway?: string;
  score?: unknown;
  form?: string;
  team?: {
    id?: string;
    displayName?: string;
    shortDisplayName?: string;
    name?: string;
  };
  records?: Array<{ summary?: string }>;
}

interface EspnOddsRaw {
  overUnder?: number;
  provider?: { name?: string };
  drawOdds?: { moneyLine?: number | string };
  homeTeamOdds?: { moneyLine?: number | string };
  awayTeamOdds?: { moneyLine?: number | string };
  overOdds?: number | string;
  underOdds?: number | string;
  moneyline?: {
    home?: { close?: { odds?: string } };
    away?: { close?: { odds?: string } };
    draw?: { close?: { odds?: string } };
  };
  total?: {
    over?: { close?: { line?: string; odds?: string } };
    under?: { close?: { line?: string; odds?: string } };
  };
}

interface EspnEvent {
  id?: string;
  date?: string;
  leagueSlug?: string;
  season?: { slug?: string };
  competitions?: Array<{
    competitors?: EspnCompetitor[];
    status?: {
      type?: { state?: string; shortDetail?: string; description?: string };
    };
    odds?: EspnOddsRaw[];
  }>;
}

interface EspnSummary {
  header?: {
    league?: { slug?: string; name?: string; abbreviation?: string };
    competitions?: Array<{
      competitors?: EspnCompetitor[];
      status?: {
        type?: { state?: string; shortDetail?: string; description?: string };
      };
    }>;
  };
  boxscore?: {
    teams?: Array<{
      team?: { id?: string; displayName?: string };
      statistics?: Array<{ name?: string; displayValue?: string }>;
    }>;
  };
  lastFiveGames?: Array<{
    team?: { id?: string; displayName?: string };
    events?: Array<{
      id?: string;
      atVs?: string;
      homeTeamScore?: string;
      awayTeamScore?: string;
    }>;
  }>;
  pickcenter?: EspnOddsRaw[];
}

function getCached<T>(map: Map<string, CacheEntry<T>>, key: string): T | null {
  const hit = map.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    map.delete(key);
    return null;
  }
  return hit.value;
}

function setCached<T>(map: Map<string, CacheEntry<T>>, key: string, value: T, ttlMs: number): void {
  if (map.size > 500) {
    const first = map.keys().next().value;
    if (first !== undefined) map.delete(first);
  }
  map.set(key, { value, expiresAt: Date.now() + ttlMs });
}

async function fetchJson<T>(url: string, timeoutMs = 6500): Promise<T | null> {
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
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (idx < items.length) {
      const i = idx;
      idx += 1;
      const item = items[i];
      if (item !== undefined) out[i] = await worker(item);
    }
  });
  await Promise.all(runners);
  return out;
}

function parseNum(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const cleaned = v
      .trim()
      .replace(/^[oOuU]\s*/, "")
      .replace(/%$/, "");
    if (!cleaned) return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  }
  if (v && typeof v === "object") {
    const obj = v as Record<string, unknown>;
    if ("value" in obj) return parseNum(obj["value"]);
    if ("displayValue" in obj) return parseNum(obj["displayValue"]);
  }
  return null;
}

function americanToDecimal(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "string") {
    const s = raw.trim().toUpperCase();
    if (!s) return null;
    if (s === "EVEN" || s === "EV") return 2.0;
    const n = Number(s);
    if (!Number.isFinite(n)) return null;
    return americanToDecimal(n);
  }
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw === 0) return null;
  if (raw >= 1.01 && raw < 50) return roundTo(raw, 2);
  if (raw >= 100) return roundTo(1 + raw / 100, 2);
  if (raw <= -100) return roundTo(1 + 100 / Math.abs(raw), 2);
  return null;
}

function prettyLeagueName(slug: string | undefined, rawName: string | undefined): string {
  if (slug) {
    const prof = LEAGUE_PROFILES[slug.toLowerCase()];
    if (prof) return prof.name;
  }
  if (rawName && rawName.toLowerCase() !== "soccer") return rawName;
  if (!slug || slug === "all" || slug === "soccer") return "Nogomet";
  return slug
    .replace(/^\d{4}-\d{2}-/, "")
    .replace(/[._-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function parseBoxscoreTeams(
  summary: EspnSummary | null,
  competitors?: EspnCompetitor[],
): TeamBoxSample[] {
  const teams = summary?.boxscore?.teams ?? [];
  if (!teams.length) return [];

  const homeComp = competitors?.find((c) => c.homeAway === "home");
  const awayComp = competitors?.find((c) => c.homeAway === "away");
  const homeId = homeComp?.team?.id ?? teams[0]?.team?.id ?? "";
  const awayId = awayComp?.team?.id ?? teams[1]?.team?.id ?? "";
  const homeGoals = parseNum(homeComp?.score) ?? 0;
  const awayGoals = parseNum(awayComp?.score) ?? 0;

  const statVal = (stats: Array<{ name?: string; displayValue?: string }>, names: string[]) => {
    for (const key of names) {
      const hit = stats.find((s) => s.name === key);
      if (hit) {
        const parsed = parseNum(hit.displayValue);
        if (parsed !== null) return parsed;
      }
    }
    return null;
  };

  const parsedRaw = teams.map((t, idx) => {
    const tid = t.team?.id ?? "";
    const isHome = tid ? tid === homeId : idx === 0;
    const stats = t.statistics ?? [];
    return {
      teamId: tid || (isHome ? homeId : awayId),
      isHome,
      goalsFor: isHome ? homeGoals : awayGoals,
      goalsAgainst: isHome ? awayGoals : homeGoals,
      possessionPct: statVal(stats, ["possessionPct"]),
      shots: statVal(stats, ["totalShots"]),
      shotsOnTarget: statVal(stats, ["shotsOnTarget"]),
      corners: statVal(stats, ["wonCorners"]),
      crosses: statVal(stats, ["totalCrosses"]),
      fouls: statVal(stats, ["foulsCommitted"]),
      yellows: statVal(stats, ["yellowCards"]),
    };
  });

  return parsedRaw.map((row) => {
    const opp = parsedRaw.find((other) => other.teamId !== row.teamId);
    return {
      teamId: row.teamId,
      isHome: row.isHome,
      goalsFor: row.goalsFor,
      goalsAgainst: row.goalsAgainst,
      possessionPct: row.possessionPct,
      shots: row.shots,
      shotsOnTarget: row.shotsOnTarget,
      cornersFor: row.corners,
      cornersAgainst: opp?.corners ?? null,
      crosses: row.crosses,
      fouls: row.fouls,
      yellows: row.yellows,
    };
  });
}

async function fetchSummaryCached(
  eventId: string,
  liveOrRecent: boolean,
): Promise<EspnSummary | null> {
  const cached = getCached(SUMMARY_CACHE, eventId);
  if (cached !== null) return cached;
  const data = await fetchJson<EspnSummary>(
    `https://site.api.espn.com/apis/site/v2/sports/soccer/all/summary?event=${encodeURIComponent(eventId)}`,
    6500,
  );
  setCached(SUMMARY_CACHE, eventId, data, liveOrRecent ? 45_000 : 12 * 60_000);
  return data;
}

async function fetchHistBoxCached(eventId: string): Promise<TeamBoxSample[] | null> {
  const cached = getCached(HIST_BOX_CACHE, eventId);
  if (cached !== null) return cached;
  const sum = await fetchSummaryCached(eventId, false);
  const comps = sum?.header?.competitions?.[0]?.competitors;
  const parsed = parseBoxscoreTeams(sum, comps);
  setCached(HIST_BOX_CACHE, eventId, parsed, 6 * 60 * 60_000);
  return parsed;
}

async function fetchDayEvents(ymd: string): Promise<EspnEvent[]> {
  const compact = ymdToCompact(ymd);
  const allUrl = `https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard?dates=${compact}&limit=100`;
  const allData = await fetchJson<{ events?: EspnEvent[] }>(allUrl, 6500);
  const rawEvents = (allData?.events ?? []).map((e) => ({
    ...e,
    leagueSlug: e.leagueSlug ?? "all",
  }));

  if (rawEvents.length < 45) {
    return rawEvents;
  }

  // Also grab top 5 leagues + UCL when global slate hits the 100-item ceiling
  const topSlugs = ["eng.1", "esp.1", "ita.1", "ger.1", "fra.1", "uefa.champions"];
  const extras = await mapLimit(topSlugs, 3, async (slug) => {
    const d = await fetchJson<{ events?: EspnEvent[] }>(
      `https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/scoreboard?dates=${compact}&limit=30`,
      5000,
    );
    return (d?.events ?? []).map((e) => ({ ...e, leagueSlug: slug }));
  });

  const byId = new Map<string, EspnEvent>();
  for (const ev of [...extras.flat(), ...rawEvents]) {
    if (ev.id && !byId.has(ev.id)) byId.set(ev.id, ev);
  }
  return Array.from(byId.values());
}

function buildTeamMetrics(params: {
  teamId: string;
  name: string;
  shortName: string;
  form: string;
  recordSummary: string;
  histSamples: TeamBoxSample[];
  baseline: LeagueBaseline;
  isHomeTeam: boolean;
  liveBox?: TeamBoxSample | undefined;
}): TotalixTeamMetrics {
  const {
    teamId,
    name,
    shortName,
    form,
    recordSummary,
    histSamples,
    baseline,
    isHomeTeam,
    liveBox,
  } = params;
  const n = histSamples.length;

  const avgField = (
    pick: (s: TeamBoxSample) => number | null,
    priorVal: number,
    priorWeight = 3.5,
  ): number => {
    const vals = histSamples.map(pick).filter((v): v is number => v !== null);
    if (!vals.length) return roundTo(priorVal, 2);
    const sum = vals.reduce((acc, v) => acc + v, 0);
    return roundTo((sum + priorWeight * priorVal) / (vals.length + priorWeight), 2);
  };

  const rec = parseTotalixRecordStrength(recordSummary);
  const formChars = form.toUpperCase().slice(0, 5);
  let formBias = 0;
  for (let i = 0; i < formChars.length; i += 1) {
    const ch = formChars[i];
    if (ch === "W") formBias += 0.035;
    else if (ch === "L") formBias -= 0.035;
  }
  const edge = (rec.winPct - 0.5) * rec.reliability + clamp(formBias, -0.14, 0.14);

  const baseGFor = clamp(
    (isHomeTeam ? baseline.avgGoalsHome : baseline.avgGoalsAway) * (1 + edge * 0.55),
    0.55,
    2.65,
  );
  const baseGAgainst = clamp(
    (isHomeTeam ? baseline.avgGoalsAway : baseline.avgGoalsHome) * (1 - edge * 0.45),
    0.5,
    2.45,
  );
  const baseCFor = clamp(
    (isHomeTeam ? baseline.avgCornersHome : baseline.avgCornersAway) * (1 + edge * 0.22),
    3.2,
    7.8,
  );
  const baseCAgainst = clamp(
    (isHomeTeam ? baseline.avgCornersAway : baseline.avgCornersHome) * (1 - edge * 0.2),
    3.0,
    7.2,
  );

  const goalsForAvg = avgField((s) => s.goalsFor, baseGFor, 3.0);
  const goalsAgainstAvg = avgField((s) => s.goalsAgainst, baseGAgainst, 3.0);
  const possessionPct = Math.round(
    liveBox?.possessionPct ?? avgField((s) => s.possessionPct, isHomeTeam ? 52 : 48, 3.0),
  );
  const shotsPerGame = liveBox?.shots ?? avgField((s) => s.shots, isHomeTeam ? 13.4 : 10.8, 3.5);
  const shotsOnTargetPerGame =
    liveBox?.shotsOnTarget ?? avgField((s) => s.shotsOnTarget, isHomeTeam ? 4.8 : 3.8, 3.5);
  const cornersForAvg = avgField((s) => s.cornersFor, baseCFor, 3.5);
  const cornersAgainstAvg = avgField((s) => s.cornersAgainst, baseCAgainst, 3.5);
  const crossesAvg = avgField((s) => s.crosses, 18.0, 4.0);
  const foulsAvg = avgField((s) => s.fouls, 11.2, 4.0);
  const yellowCardsAvg = avgField((s) => s.yellows, 2.0, 4.0);

  const notes: string[] = [];
  if (n > 0) {
    notes.push(`${n} ESPN boxscore uzorka`);
  } else {
    notes.push(`Bazirano na profilu lige (${baseline.name})`);
  }
  if (form) {
    const wins = (form.match(/W/g) ?? []).length;
    notes.push(`Zadnja forma ${form} (${wins}/${form.length} pobj.)`);
  }

  return {
    teamId,
    name,
    shortName,
    form,
    recordSummary,
    possessionPct: clamp(possessionPct, 25, 75),
    shotsPerGame,
    shotsOnTargetPerGame,
    goalsForAvg,
    goalsAgainstAvg,
    cornersForAvg,
    cornersAgainstAvg,
    crossesAvg,
    foulsAvg,
    yellowCardsAvg,
    sampleCount: n,
    recentNotes: notes,
  };
}

function extractBookOddsWithTotals(
  ev: EspnEvent,
  summary: EspnSummary | null,
): {
  bookOdds: TotalixMatchItem["bookOdds"];
  overLine: number | null;
  overOdd: number | null;
  underOdd: number | null;
} {
  const candidates = [...(summary?.pickcenter ?? []), ...(ev.competitions?.[0]?.odds ?? [])];
  for (const o of candidates) {
    if (!o) continue;
    const h =
      americanToDecimal(o.homeTeamOdds?.moneyLine) ??
      americanToDecimal(o.moneyline?.home?.close?.odds);
    const d =
      americanToDecimal(o.drawOdds?.moneyLine) ?? americanToDecimal(o.moneyline?.draw?.close?.odds);
    const a =
      americanToDecimal(o.awayTeamOdds?.moneyLine) ??
      americanToDecimal(o.moneyline?.away?.close?.odds);
    const overLine = parseNum(o.overUnder) ?? parseNum(o.total?.over?.close?.line);
    const ov = americanToDecimal(o.overOdds) ?? americanToDecimal(o.total?.over?.close?.odds);
    const un = americanToDecimal(o.underOdds) ?? americanToDecimal(o.total?.under?.close?.odds);
    if (h || d || a || (overLine !== null && ov && un)) {
      return {
        bookOdds: {
          home: h,
          draw: d,
          away: a,
          over25: overLine === 2.5 ? ov : null,
          under25: overLine === 2.5 ? un : null,
          providerName: o.provider?.name ?? "ESPN Odds",
        },
        overLine,
        overOdd: ov,
        underOdd: un,
      };
    }
  }
  return {
    bookOdds: {
      home: null,
      draw: null,
      away: null,
      over25: null,
      under25: null,
      providerName: null,
    },
    overLine: null,
    overOdd: null,
    underOdd: null,
  };
}

export async function getTotalixDailySlate(params: {
  startDateZagreb?: string | undefined;
  forceRefresh?: boolean | undefined;
}): Promise<TotalixDailyResponse> {
  const todayZagreb = formatZagrebDate(new Date());
  const requested =
    params.startDateZagreb && /^\d{4}-\d{2}-\d{2}$/.test(params.startDateZagreb)
      ? params.startDateZagreb
      : todayZagreb;
  const startDateZagreb = requested < TOTALIX_MIN_DATE ? TOTALIX_MIN_DATE : requested;
  const endDateZagreb = addDaysYmd(startDateZagreb, 6);

  if (!params.forceRefresh) {
    const cached = getCached(DAILY_CACHE, startDateZagreb);
    if (cached) return cached;
  }

  const days = Array.from({ length: 7 }, (_, i) => addDaysYmd(startDateZagreb, i));
  const dailyArrays = await mapLimit(days, 4, fetchDayEvents);

  const allUnique = new Map<string, EspnEvent>();
  for (const ev of dailyArrays.flat()) {
    if (ev.id && !allUnique.has(ev.id)) {
      allUnique.set(ev.id, ev);
    }
  }

  const scoredPool = Array.from(allUnique.values())
    .map((ev) => {
      const comp = ev.competitions?.[0];
      const comps = comp?.competitors ?? [];
      const home = comps.find((c) => c.homeAway === "home");
      const away = comps.find((c) => c.homeAway === "away");
      if (!home?.team?.displayName || !away?.team?.displayName || !ev.date) return null;
      const dt = new Date(ev.date);
      if (Number.isNaN(dt.getTime())) return null;
      const dateZagreb = formatZagrebDate(dt);
      if (dateZagreb < TOTALIX_MIN_DATE) return null;
      const rawState = comp?.status?.type?.state ?? "pre";
      const phase: TotalixPhase =
        rawState === "in" ? "live" : rawState === "post" ? "postmatch" : "prematch";
      const slug = (ev.leagueSlug ?? "all").toLowerCase();
      const prof = LEAGUE_PROFILES[slug] ?? DEFAULT_BASELINE;
      const phaseBoost = phase === "live" ? 30 : phase === "prematch" ? 12 : 4;
      return {
        ev,
        dateZagreb,
        phase,
        slug,
        rank: prof.rank + phaseBoost,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  scoredPool.sort((a, b) => b.rank - a.rank || a.ev.date!.localeCompare(b.ev.date!));

  // Balance leagues & keep up to 24 matches so all major competitions appear
  const selectedPool: typeof scoredPool = [];
  const leagueCounts = new Map<string, number>();
  for (const item of scoredPool) {
    if (selectedPool.length >= 24) break;
    const curCount = leagueCounts.get(item.slug) ?? 0;
    if (item.slug !== "all" && curCount >= 7) continue;
    leagueCounts.set(item.slug, curCount + 1);
    selectedPool.push(item);
  }

  const summaries = await mapLimit(selectedPool, 8, (item) =>
    fetchSummaryCached(item.ev.id!, item.phase === "live"),
  );

  // Collect up to 140 unique historical event IDs from lastFiveGames across selected matches
  const histIds = new Set<string>();
  for (const sum of summaries) {
    for (const grp of sum?.lastFiveGames ?? []) {
      for (const e of grp.events ?? []) {
        if (e.id && histIds.size < 140) histIds.add(e.id);
      }
    }
  }

  const histMap = new Map<string, TeamBoxSample[]>();
  const histEntries = await mapLimit(Array.from(histIds), 12, async (eid) => {
    const parsed = await fetchHistBoxCached(eid);
    return [eid, parsed ?? []] as const;
  });
  for (const [eid, rows] of histEntries) {
    histMap.set(eid, rows);
  }

  const matches: TotalixMatchItem[] = [];

  selectedPool.forEach((item, idx) => {
    const ev = item.ev;
    const sum = summaries[idx] ?? null;
    const comp = ev.competitions?.[0];
    const comps = comp?.competitors ?? [];
    const homeComp = comps.find((c) => c.homeAway === "home");
    const awayComp = comps.find((c) => c.homeAway === "away");
    if (!homeComp?.team || !awayComp?.team) return;

    const realSlug = (sum?.header?.league?.slug || item.slug || "all").toLowerCase();
    const baseline = LEAGUE_PROFILES[realSlug] ?? DEFAULT_BASELINE;
    const leagueName = prettyLeagueName(realSlug, sum?.header?.league?.name);

    const homeId = homeComp.team.id ?? "";
    const awayId = awayComp.team.id ?? "";

    const collectTeamHistory = (tid: string): TeamBoxSample[] => {
      const out: TeamBoxSample[] = [];
      const teamGroup = (sum?.lastFiveGames ?? []).find((g) => g.team?.id === tid);
      for (const he of teamGroup?.events ?? []) {
        if (!he.id) continue;
        const box = histMap.get(he.id);
        const matchRow = box?.find((b) => b.teamId === tid);
        if (matchRow) {
          out.push(matchRow);
        } else if (he.homeTeamScore !== undefined && he.awayTeamScore !== undefined) {
          const isH = he.atVs === "vs";
          const hg = Number(he.homeTeamScore);
          const ag = Number(he.awayTeamScore);
          if (Number.isFinite(hg) && Number.isFinite(ag)) {
            out.push({
              teamId: tid,
              isHome: isH,
              goalsFor: isH ? hg : ag,
              goalsAgainst: isH ? ag : hg,
              possessionPct: null,
              shots: null,
              shotsOnTarget: null,
              cornersFor: null,
              cornersAgainst: null,
              crosses: null,
              fouls: null,
              yellows: null,
            });
          }
        }
      }
      return out;
    };

    const currentBox = parseBoxscoreTeams(sum, comps);
    const liveHomeBox = currentBox.find((b) => b.teamId === homeId);
    const liveAwayBox = currentBox.find((b) => b.teamId === awayId);

    const homeMetrics = buildTeamMetrics({
      teamId: homeId,
      name: homeComp.team.displayName ?? homeComp.team.name ?? "Domaćin",
      shortName: homeComp.team.shortDisplayName ?? homeComp.team.name ?? "DOM",
      form: homeComp.form ?? "",
      recordSummary: homeComp.records?.[0]?.summary ?? "",
      histSamples: collectTeamHistory(homeId),
      baseline,
      isHomeTeam: true,
      liveBox: item.phase !== "prematch" ? liveHomeBox : undefined,
    });

    const awayMetrics = buildTeamMetrics({
      teamId: awayId,
      name: awayComp.team.displayName ?? awayComp.team.name ?? "Gost",
      shortName: awayComp.team.shortDisplayName ?? awayComp.team.name ?? "GOST",
      form: awayComp.form ?? "",
      recordSummary: awayComp.records?.[0]?.summary ?? "",
      histSamples: collectTeamHistory(awayId),
      baseline,
      isHomeTeam: false,
      liveBox: item.phase !== "prematch" ? liveAwayBox : undefined,
    });

    const extractedOdds = extractBookOddsWithTotals(ev, sum);
    const bookOdds = extractedOdds.bookOdds;

    // Opponent-adjusted goal lambdas from ESPN boxscore + record/form priors
    let lambdaHomeGoals =
      ((homeMetrics.goalsForAvg * awayMetrics.goalsAgainstAvg) /
        Math.max(0.7, baseline.avgGoalsAway)) *
        0.55 +
      homeMetrics.goalsForAvg * 0.45;
    let lambdaAwayGoals =
      ((awayMetrics.goalsForAvg * homeMetrics.goalsAgainstAvg) /
        Math.max(0.7, baseline.avgGoalsHome)) *
        0.55 +
      awayMetrics.goalsForAvg * 0.45;

    // When real 1X2 market odds exist, fit coherent market lambdas (including 1.5/2.5/3.5 O/U lines)
    // and anchor strongly while retaining real boxscore goal-rate signal
    if (bookOdds.home && bookOdds.draw && bookOdds.away) {
      const invSum = 1 / bookOdds.home + 1 / bookOdds.draw + 1 / bookOdds.away;
      const pH = 1 / bookOdds.home / invSum;
      const pD = 1 / bookOdds.draw / invSum;
      const pA = 1 / bookOdds.away / invSum;
      let overProb: number | null = null;
      if (
        extractedOdds.overLine !== null &&
        extractedOdds.overOdd &&
        extractedOdds.underOdd &&
        extractedOdds.overOdd > 1.01 &&
        extractedOdds.underOdd > 1.01
      ) {
        const pO = 1 / extractedOdds.overOdd;
        const pU = 1 / extractedOdds.underOdd;
        overProb = pO / (pO + pU);
      }
      const marketFit = fitTotalixLambdasFromOdds({
        homeProb: pH,
        drawProb: pD,
        awayProb: pA,
        overLine: extractedOdds.overLine,
        overProb,
        baselineTotal: lambdaHomeGoals + lambdaAwayGoals,
        dcRho: baseline.dcRho,
      });
      const hasRichSamples = homeMetrics.sampleCount >= 2 && awayMetrics.sampleCount >= 2;
      const formWeight = hasRichSamples ? 0.25 : 0.14;
      lambdaHomeGoals = clamp(
        marketFit.lambdaHome * (1 - formWeight) + lambdaHomeGoals * formWeight,
        0.3,
        4.0,
      );
      lambdaAwayGoals = clamp(
        marketFit.lambdaAway * (1 - formWeight) + lambdaAwayGoals * formWeight,
        0.25,
        3.7,
      );
    }

    const lambdaHomeCorners = clamp(
      (homeMetrics.cornersForAvg * awayMetrics.cornersAgainstAvg) /
        Math.max(2.5, baseline.avgCornersAway),
      2.0,
      9.8,
    );
    const lambdaAwayCorners = clamp(
      (awayMetrics.cornersForAvg * homeMetrics.cornersAgainstAvg) /
        Math.max(2.5, baseline.avgCornersHome),
      1.8,
      9.2,
    );

    const whatIfBase = {
      lambdaHomeGoals: roundTo(lambdaHomeGoals, 2),
      lambdaAwayGoals: roundTo(lambdaAwayGoals, 2),
      lambdaHomeCorners: roundTo(lambdaHomeCorners, 2),
      lambdaAwayCorners: roundTo(lambdaAwayCorners, 2),
      tempoMultiplier: 1.0,
      dcRho: baseline.dcRho,
      dispersionR: baseline.dispersionR,
      monteCarloTrials: 10000,
    };

    const prediction = analyzeTotalixMatch(whatIfBase);

    const homeScore = item.phase !== "prematch" ? parseNum(homeComp.score) : null;
    const awayScore = item.phase !== "prematch" ? parseNum(awayComp.score) : null;
    const actualCornersHome = item.phase !== "prematch" ? (liveHomeBox?.cornersFor ?? null) : null;
    const actualCornersAway = item.phase !== "prematch" ? (liveAwayBox?.cornersFor ?? null) : null;
    const actualCornersTotal =
      actualCornersHome !== null && actualCornersAway !== null
        ? actualCornersHome + actualCornersAway
        : null;

    const postMatch =
      item.phase === "postmatch" && homeScore !== null && awayScore !== null
        ? evaluateTotalixPostMatch({
            prediction,
            actualHome: homeScore,
            actualAway: awayScore,
            actualCornersTotal,
          })
        : null;

    matches.push({
      id: `totalix-${ev.id}`,
      eventId: ev.id!,
      leagueSlug: realSlug,
      leagueName,
      kickoffIso: ev.date!,
      dateZagreb: item.dateZagreb,
      phase: item.phase,
      statusDetail:
        comp?.status?.type?.shortDetail ??
        comp?.status?.type?.description ??
        (item.phase === "live" ? "Live" : item.phase === "postmatch" ? "FT" : "Scheduled"),
      homeScore,
      awayScore,
      actualCornersHome,
      actualCornersAway,
      home: homeMetrics,
      away: awayMetrics,
      bookOdds,
      whatIfBase,
      prediction,
      postMatch,
      dataSource:
        homeMetrics.sampleCount > 0 || awayMetrics.sampleCount > 0
          ? "espn-boxscore"
          : "espn-schedule",
    });
  });

  // Sort live first, then prematch chronologically, then postmatch
  const phaseOrder: Record<TotalixPhase, number> = {
    live: 0,
    prematch: 1,
    postmatch: 2,
  };
  matches.sort(
    (a, b) => phaseOrder[a.phase] - phaseOrder[b.phase] || a.kickoffIso.localeCompare(b.kickoffIso),
  );

  const leagueCountsOut = new Map<string, { slug: string; name: string; count: number }>();
  for (const m of matches) {
    const prev = leagueCountsOut.get(m.leagueSlug);
    if (prev) prev.count += 1;
    else
      leagueCountsOut.set(m.leagueSlug, {
        slug: m.leagueSlug,
        name: m.leagueName,
        count: 1,
      });
  }

  const response: TotalixDailyResponse = {
    startDateZagreb,
    endDateZagreb,
    todayZagreb,
    minDate: TOTALIX_MIN_DATE,
    generatedAtIso: new Date().toISOString(),
    leagues: Array.from(leagueCountsOut.values()).sort((a, b) => b.count - a.count),
    counts: {
      total: matches.length,
      prematch: matches.filter((m) => m.phase === "prematch").length,
      live: matches.filter((m) => m.phase === "live").length,
      postmatch: matches.filter((m) => m.phase === "postmatch").length,
    },
    matches,
  };

  const hasLive = response.counts.live > 0;
  setCached(DAILY_CACHE, startDateZagreb, response, hasLive ? 60_000 : 8 * 60_000);
  return response;
}

export async function getTotalixStandings(params: {
  leagueSlug: string;
  homeTeamId: string;
  awayTeamId: string;
}): Promise<TotalixStandingsResponse> {
  const slug = params.leagueSlug || "eng.1";
  const cacheKey = `${slug}|${params.homeTeamId}|${params.awayTeamId}`;
  const cached = getCached(STANDINGS_CACHE, cacheKey);
  if (cached) return cached;

  interface StandingsEntry {
    team?: { id?: string; displayName?: string; shortDisplayName?: string };
    stats?: Array<{ name?: string; value?: number; displayValue?: string }>;
  }
  interface StandingsApi {
    name?: string;
    children?: Array<{
      standings?: { entries?: StandingsEntry[] };
    }>;
    standings?: { entries?: StandingsEntry[] };
  }

  const data = await fetchJson<StandingsApi>(
    `https://site.api.espn.com/apis/v2/sports/soccer/${encodeURIComponent(slug)}/standings`,
    6000,
  );
  const entries = data?.children?.[0]?.standings?.entries ?? data?.standings?.entries ?? [];

  const statNum = (e: StandingsEntry, names: string[]): number => {
    for (const nm of names) {
      const hit = e.stats?.find((s) => s.name === nm);
      if (hit) {
        const val = parseNum(hit.value ?? hit.displayValue);
        if (val !== null) return val;
      }
    }
    return 0;
  };

  const rows: TotalixStandingRow[] = entries
    .map((e, i) => {
      const tid = e.team?.id ?? "";
      return {
        rank: statNum(e, ["rank"]) || i + 1,
        teamId: tid,
        teamName: e.team?.displayName ?? e.team?.shortDisplayName ?? "Team",
        played: statNum(e, ["gamesPlayed"]),
        wins: statNum(e, ["wins"]),
        draws: statNum(e, ["ties", "draws"]),
        losses: statNum(e, ["losses"]),
        goalDiff: statNum(e, ["pointDifferential"]),
        points: statNum(e, ["points"]),
        isMatchTeam: Boolean(tid && (tid === params.homeTeamId || tid === params.awayTeamId)),
      };
    })
    .sort((a, b) => a.rank - b.rank)
    .slice(0, 20);

  const out: TotalixStandingsResponse = {
    leagueSlug: slug,
    leagueName: prettyLeagueName(slug, data?.name),
    rows,
  };
  setCached(STANDINGS_CACHE, cacheKey, out, 15 * 60_000);
  return out;
}

function readEnvGeminiKey(): string {
  if (typeof process === "undefined") return "";
  const p = process as { env?: Record<string, string | undefined> };
  return p.env?.["GEMINI_API_KEY"]?.trim() || p.env?.["GOOGLE_API_KEY"]?.trim() || "";
}

const GEMINI_REST_BASE = "https://generativelanguage.googleapis.com/v1beta";
const USER_MODEL_CACHE = new Map<string, CacheEntry<string[]>>();

async function discoverGeminiGenerateModels(apiKey: string): Promise<string[]> {
  const cacheKey = `${apiKey.slice(0, 8)}:${apiKey.length}`;
  const cached = getCached(USER_MODEL_CACHE, cacheKey);
  if (cached) return cached;

  const res = await fetch(`${GEMINI_REST_BASE}/models?pageSize=200`, {
    signal: AbortSignal.timeout(10_000),
    headers: { "x-goog-api-key": apiKey, Accept: "application/json" },
  });
  if (!res.ok) {
    return [];
  }
  const body = (await res.json().catch(() => null)) as {
    models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
  } | null;
  const models = (body?.models ?? [])
    .filter((m) => m.supportedGenerationMethods?.includes("generateContent"))
    .map((m) => cleanGeminiModelId(m.name ?? ""))
    .filter(isGeminiTextChatModel);
  if (models.length > 0) {
    setCached(USER_MODEL_CACHE, cacheKey, models, 10 * 60_000);
  }
  return models;
}

async function callGeminiPublicGenerateContent(params: {
  apiKey: string;
  model: string;
  systemInstruction: string;
  messages: Array<{ role: "user" | "assistant"; text: string }>;
}): Promise<{
  ok: boolean;
  status: number;
  text: string;
  errorMessage: string;
}> {
  const contents = normalizeGeminiChatContents(params.messages);
  const res = await fetch(
    `${GEMINI_REST_BASE}/models/${encodeURIComponent(cleanGeminiModelId(params.model))}:generateContent`,
    {
      method: "POST",
      signal: AbortSignal.timeout(35_000),
      headers: {
        "x-goog-api-key": params.apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: params.systemInstruction }] },
        contents,
        generationConfig: { temperature: 0.25 },
      }),
    },
  );
  const body = (await res.json().catch(() => null)) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string; thought?: boolean }> };
    }>;
    error?: { message?: string };
  } | null;

  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      text: "",
      errorMessage: body?.error?.message?.slice(0, 240) ?? `HTTP ${res.status}`,
    };
  }

  const parts = body?.candidates?.[0]?.content?.parts ?? [];
  const text = parts
    .filter((pt) => !pt.thought && typeof pt.text === "string")
    .map((pt) => pt.text ?? "")
    .join("")
    .trim();

  return {
    ok: Boolean(text),
    status: res.status,
    text,
    errorMessage: text ? "" : "Empty reply",
  };
}

async function askSophiaViaUserKey(params: {
  apiKey: string;
  systemInstruction: string;
  messages: Array<{ role: "user" | "assistant"; text: string }>;
  preferredModel?: string | undefined;
  lang: "en" | "hr";
}): Promise<string> {
  const candidates = buildSophiaModelCandidates(params.preferredModel);
  const tried: string[] = [];
  let lastErr = "";
  let lastStatus = 0;
  let sawQuota = false;

  const tryModel = async (model: string): Promise<string | null> => {
    tried.push(model);
    const res = await callGeminiPublicGenerateContent({
      apiKey: params.apiKey,
      model,
      systemInstruction: params.systemInstruction,
      messages: params.messages,
    });
    if (res.ok && res.text) return res.text;
    lastErr = res.errorMessage;
    lastStatus = res.status;
    if (res.status === 401 || res.status === 403 || /api[_ ]?key/i.test(res.errorMessage)) {
      throw new Error(
        params.lang === "hr"
          ? "Gemini API ključ iz Postavki nije valjan ili je odbijen. Provjerite ključ u Postavkama."
          : "The Gemini API key in Settings was rejected. Please verify your key in Settings.",
      );
    }
    if (res.status === 429) {
      sawQuota = true;
    }
    return null;
  };

  for (const model of candidates) {
    const reply = await tryModel(model);
    if (reply) return reply;
  }

  if (lastStatus === 404 || lastStatus === 400 || sawQuota || !lastErr) {
    const discovered = await discoverGeminiGenerateModels(params.apiKey);
    const fallbacks = pickDiscoveredGeminiChatModels(discovered, tried).slice(0, 2);
    for (const model of fallbacks) {
      const reply = await tryModel(model);
      if (reply) return reply;
    }
  }

  if (sawQuota) {
    throw new Error(
      params.lang === "hr"
        ? "Gemini API kvota za vaš ključ je trenutačno iscrpljena. Pokušajte malo kasnije."
        : "Gemini API quota exceeded for your key. Please retry shortly.",
    );
  }

  throw new Error(
    lastErr ||
      (params.lang === "hr"
        ? "Sophia AI nije uspjela dobiti odgovor s vašim Gemini ključem."
        : "Sophia AI could not get a response using your Gemini key."),
  );
}

export async function askSophiaAnalyst(params: {
  match: TotalixMatchItem;
  messages: Array<{ role: "user" | "assistant"; text: string }>;
  lang: "en" | "hr";
  userApiKey?: string | undefined;
  userModel?: string | undefined;
}): Promise<SophiaTurn> {
  const serverKey = readEnvGeminiKey();
  const trimmedUser = params.userApiKey?.trim() ?? "";
  const safeUserKey = /^[\w.-]{20,300}$/.test(trimmedUser) ? trimmedUser : "";

  if (!serverKey && !safeUserKey) {
    throw new Error(
      params.lang === "hr"
        ? "Gemini API ključ nije konfiguriran. Unesite svoj Gemini ključ u Postavke (Settings) ili postavite GEMINI_API_KEY na poslužitelju."
        : "Gemini API key not configured. Enter your Gemini key in Settings or set GEMINI_API_KEY on the server.",
    );
  }

  const m = params.match;
  const p = m.prediction;
  const matchContext = [
    `Match: ${m.home.name} vs ${m.away.name} (${m.leagueName})`,
    `Phase: ${m.phase} | Status: ${m.statusDetail} | Kickoff: ${m.kickoffIso}`,
    m.homeScore !== null && m.awayScore !== null
      ? `Current/Final Score: ${m.homeScore}:${m.awayScore}`
      : "Score: Not started",
    `1X2 Three-Way Split: Home ${Math.round(p.threeWay.homeWin * 100)}% (fair ${p.threeWay.fairHome}), Draw ${Math.round(p.threeWay.draw * 100)}% (fair ${p.threeWay.fairDraw}), Away ${Math.round(p.threeWay.awayWin * 100)}% (fair ${p.threeWay.fairAway}) | Pick: ${p.threeWay.recommended} / Double Chance ${p.threeWay.doubleChance}`,
    `Total Goals & Flow: xG Home ${p.lambdaHomeGoals} + xG Away ${p.lambdaAwayGoals} = ${p.lambdaTotalGoals} | Over 1.5=${Math.round(p.goalFlow.over15 * 100)}%, Over 2.5=${Math.round(p.goalFlow.over25 * 100)}%, Over 3.5=${Math.round(p.goalFlow.over35 * 100)}%, BTTS=${Math.round(p.goalFlow.bttsYes * 100)}% | Tempo Index=${p.goalFlow.goalTempoIndex}/100`,
    `Total Corners: Home λ=${p.lambdaHomeCorners} + Away λ=${p.lambdaAwayCorners} = ${p.lambdaTotalCorners} | Over 8.5=${Math.round(p.cornerVolume.over85 * 100)}%, Over 9.5=${Math.round(p.cornerVolume.over95 * 100)}%, Over 10.5=${Math.round(p.cornerVolume.over105 * 100)}% | Tip: ${p.cornerVolume.primaryCornerTip}`,
    `Monte Carlo (${p.monteCarloTrials} trials) + Dixon-Coles Top Exact Scores: ${p.topScores.map((s) => `${s.score} (${(s.probBlended * 100).toFixed(1)}%)`).join(", ")}`,
    `Match Hub Comparison: Possession ${m.home.possessionPct}% vs ${m.away.possessionPct}% | Shots ${m.home.shotsPerGame} vs ${m.away.shotsPerGame} (On Target ${m.home.shotsOnTargetPerGame} vs ${m.away.shotsOnTargetPerGame}) | Corners avg ${m.home.cornersForAvg} vs ${m.away.cornersForAvg} | Crosses ${m.home.crossesAvg} vs ${m.away.crossesAvg} | Form ${m.home.form || "N/A"} vs ${m.away.form || "N/A"}`,
    m.postMatch
      ? `Post-Match Evaluation: Outcome Hit=${m.postMatch.predictedOutcomeHit}, Goal Tip Hit=${m.postMatch.goalTipHit}, Exact Score Hit=${m.postMatch.exactScoreHit}`
      : "",
  ]
    .filter(Boolean)
    .join("\n");

  const systemInstruction =
    params.lang === "hr"
      ? `Ti si Sophia, AI nogometna analitičarka u aplikaciji Totalix AI (100% besplatan Premium bez reklama). Objašnjavaš matematiku i kontekst utakmice jasno, koncizno i argumentirano na hrvatskom jeziku koristeći isključivo stvarne podatke utakmice u nastavku. Uvijek naglasi razloge iza postotaka (posjed, udarci, gol-ritam, korneri, Monte Carlo mreža rezultata) i podsjeti da nogomet nosi nepredvidivost te nema garancije ishoda. Odgovori u 3–6 jasnih rečenica bez nepotrebnog ukrašavanja.\n\n[PODACI UTAKMICE]\n${matchContext}`
      : `You are Sophia, the conversational AI football analyst inside Totalix AI (Free Premium edition). Explain the math and tactical story behind the probabilities clearly and concisely using only the verified match telemetry below. Reference shots, possession, goal flow, corners, and Monte Carlo scoreline probabilities, and remind the user that football carries variance with no guarantees. Keep replies focused (3–6 sentences).\n\n[MATCH TELEMETRY]\n${matchContext}`;

  const historyText = params.messages
    .slice(-8)
    .map((turn) => `${turn.role === "user" ? "User" : "Sophia"}: ${turn.text}`)
    .join("\n");

  let text = "";

  // 1. Prefer server key via AI Studio Interactions API when configured on host
  if (serverKey) {
    try {
      const ai = new GoogleGenAI({
        apiKey: serverKey,
        httpOptions: {
          timeout: 45_000,
          retryOptions: { attempts: 1 },
          headers: { "User-Agent": "aistudio-build" },
        },
      });
      const interaction = await ai.interactions.create({
        model: "gemini-3.5-flash-lite",
        input: historyText,
        system_instruction: systemInstruction,
        store: false,
      });
      text = interaction.output_text?.trim() ?? "";
    } catch {
      if (!safeUserKey) {
        text = await askSophiaViaUserKey({
          apiKey: serverKey,
          systemInstruction,
          messages: params.messages,
          preferredModel: params.userModel,
          lang: params.lang,
        });
      }
    }
  }

  // 2. Use the user's Gemini API key from Settings (standard path on Lovable / GitHub deployments)
  if (!text && safeUserKey) {
    text = await askSophiaViaUserKey({
      apiKey: safeUserKey,
      systemInstruction,
      messages: params.messages,
      preferredModel: params.userModel,
      lang: params.lang,
    });
  }

  if (!text) {
    throw new Error(
      params.lang === "hr"
        ? "Sophia AI nije vratila tekstualni odgovor."
        : "Sophia AI returned an empty response.",
    );
  }

  return {
    role: "assistant",
    text,
    mode: "gemini",
    timestampIso: new Date().toISOString(),
  };
}
