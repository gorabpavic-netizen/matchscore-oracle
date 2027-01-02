import {
  XG_CORE_MIN_DATE,
  addDaysYmd,
  americanToDecimal,
  analyzeXgCoreMatch,
  computeProxyXg,
  computeStreaksAndRoi,
  formatZagrebDate,
  ymdToCompact,
} from "../model/xgCoreEngine";
import type {
  HistoricalTeamResult,
  XgCoreDailyResponse,
  XgCoreRawMatch,
  XgCoreRawOdds,
} from "../model/types";

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const DAILY_CACHE = new Map<string, CacheEntry<XgCoreDailyResponse>>();
const SCOREBOARD_CACHE = new Map<string, CacheEntry<EspnEvent[]>>();
const SUMMARY_CACHE = new Map<string, CacheEntry<EspnSummary>>();
const HIST_CACHE = new Map<string, CacheEntry<HistoricalTeamResult[]>>();

const LEAGUE_NAME_MAP: Record<string, string> = {
  "eng.1": "Premier League",
  "eng.2": "EFL Championship",
  "eng.3": "EFL League One",
  "eng.4": "EFL League Two",
  "eng.5": "National League",
  "eng.fa": "FA Cup",
  "eng.league_cup": "EFL Cup",
  "esp.1": "La Liga",
  "esp.2": "La Liga 2",
  "ita.1": "Serie A",
  "ita.2": "Serie B",
  "ger.1": "Bundesliga",
  "ger.2": "2. Bundesliga",
  "fra.1": "Ligue 1",
  "fra.2": "Ligue 2",
  "por.1": "Primeira Liga",
  "ned.1": "Eredivisie",
  "bel.1": "Pro League",
  "sco.1": "Scottish Premiership",
  "sco.2": "Scottish Championship",
  "aus.1": "A-League Men",
  "aus.w.1": "A-League Women",
  "ksa.1": "Saudi Pro League",
  "tur.1": "Süper Lig",
  "gre.1": "Super League Greece",
  "cro.1": "HNL (Hrvatska)",
  "aut.1": "Bundesliga (AT)",
  "sui.1": "Super League (CH)",
  "usa.1": "MLS",
  "mex.1": "Liga MX",
  "bra.1": "Brasileirão",
  "arg.1": "Liga Profesional",
  "uefa.champions": "UEFA Champions League",
  "uefa.europa": "UEFA Europa League",
  "uefa.europa.conf": "UEFA Conference League",
  "uefa.nations": "UEFA Nations League",
};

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
  if (map.size > 400) {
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
    const cleaned = v.trim().replace(/^[oOuU]\s*/, "");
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

const UPPERCASE_WORDS = new Set([
  "fa",
  "efl",
  "mls",
  "uefa",
  "afc",
  "caf",
  "hnl",
  "mx",
  "at",
  "ch",
  "ii",
  "iii",
  "iv",
]);

function prettyLeagueName(leagueSlug: string | undefined, seasonSlug: string | undefined): string {
  if (leagueSlug) {
    const mapped = LEAGUE_NAME_MAP[leagueSlug.toLowerCase()];
    if (mapped) return mapped;
  }
  const normalizedSlug = (leagueSlug ?? "").toLowerCase().trim();
  const raw =
    seasonSlug ??
    (normalizedSlug && normalizedSlug !== "regular-season" && normalizedSlug !== "soccer"
      ? leagueSlug
      : "");
  if (!raw) return "Nogomet";
  const cleaned = raw
    .replace(/^\d{4}-\d{2}-/, "")
    .replace(/^\d{4}-/, "")
    .replace(/[-_]+/g, " ")
    .trim();
  if (
    !cleaned ||
    cleaned.toLowerCase() === "regular season" ||
    cleaned.toLowerCase() === "soccer"
  ) {
    if (normalizedSlug && normalizedSlug !== "regular-season" && normalizedSlug !== "soccer") {
      return normalizedSlug.toUpperCase();
    }
    return "Nogomet";
  }
  return cleaned
    .split(/\s+/)
    .map((w) =>
      UPPERCASE_WORDS.has(w.toLowerCase())
        ? w.toUpperCase()
        : w.charAt(0).toUpperCase() + w.slice(1),
    )
    .join(" ");
}

interface EspnOddsStruct {
  overUnder?: number;
  provider?: { name?: string };
  drawOdds?: { moneyLine?: number | string };
  moneyline?: {
    home?: { close?: { odds?: string; link?: { tracking?: { tags?: { league?: string } } } } };
    away?: { close?: { odds?: string } };
    draw?: { close?: { odds?: string } };
  };
  total?: {
    over?: { close?: { line?: string; odds?: string } };
    under?: { close?: { line?: string; odds?: string } };
  };
  pointSpread?: {
    home?: { close?: { line?: string; odds?: string } };
    away?: { close?: { line?: string; odds?: string } };
  };
  homeTeamOdds?: { moneyLine?: number | string; spreadOdds?: number | string };
  awayTeamOdds?: { moneyLine?: number | string; spreadOdds?: number | string };
  overOdds?: number | string;
  underOdds?: number | string;
  spread?: number | string;
}

interface EspnCompetitor {
  homeAway?: string;
  score?: unknown;
  form?: string;
  team?: { id?: string; displayName?: string; name?: string; shortDisplayName?: string };
  records?: Array<{ summary?: string }>;
}

interface EspnEvent {
  id?: string;
  date?: string;
  season?: { slug?: string };
  competitions?: Array<{
    competitors?: EspnCompetitor[];
    status?: { type?: { state?: string } };
    odds?: EspnOddsStruct[];
  }>;
}

interface EspnSummary {
  boxscore?: {
    teams?: Array<{
      team?: { id?: string };
      statistics?: Array<{ name?: string; displayValue?: string }>;
    }>;
  };
  lastFiveGames?: Array<{
    team?: { id?: string; displayName?: string };
    events?: Array<{
      id?: string;
      gameDate?: string;
      atVs?: string;
      homeTeamId?: string;
      awayTeamId?: string;
      homeTeamScore?: string;
      awayTeamScore?: string;
      opponent?: { displayName?: string; shortDisplayName?: string };
      leagueName?: string;
      leagueAbbreviation?: string;
    }>;
  }>;
  seasonseries?: Array<{
    summary?: string;
    events?: Array<{
      id?: string;
      date?: string;
      status?: string;
      competitors?: Array<{
        homeAway?: string;
        score?: string | number;
        team?: { id?: string; displayName?: string; shortDisplayName?: string };
      }>;
    }>;
  }>;
  injuries?: Array<{
    team?: { id?: string };
    injuries?: unknown[];
  }>;
  pickcenter?: EspnOddsStruct[];
}

function parseOdds(o: EspnOddsStruct | undefined): XgCoreRawOdds {
  if (!o) {
    return {
      homeOdd: null,
      drawOdd: null,
      awayOdd: null,
      overLine: null,
      overOdd: null,
      underOdd: null,
      spreadLine: null,
      spreadHomeOdd: null,
      spreadAwayOdd: null,
      provider: null,
    };
  }
  return {
    homeOdd:
      americanToDecimal(o.moneyline?.home?.close?.odds) ??
      americanToDecimal(o.homeTeamOdds?.moneyLine),
    drawOdd:
      americanToDecimal(o.moneyline?.draw?.close?.odds) ?? americanToDecimal(o.drawOdds?.moneyLine),
    awayOdd:
      americanToDecimal(o.moneyline?.away?.close?.odds) ??
      americanToDecimal(o.awayTeamOdds?.moneyLine),
    overLine: parseNum(o.overUnder) ?? parseNum(o.total?.over?.close?.line),
    overOdd: americanToDecimal(o.total?.over?.close?.odds) ?? americanToDecimal(o.overOdds),
    underOdd: americanToDecimal(o.total?.under?.close?.odds) ?? americanToDecimal(o.underOdds),
    spreadLine: parseNum(o.pointSpread?.home?.close?.line) ?? parseNum(o.spread),
    spreadHomeOdd:
      americanToDecimal(o.pointSpread?.home?.close?.odds) ??
      americanToDecimal(o.homeTeamOdds?.spreadOdds),
    spreadAwayOdd:
      americanToDecimal(o.pointSpread?.away?.close?.odds) ??
      americanToDecimal(o.awayTeamOdds?.spreadOdds),
    provider: o.provider?.name ?? null,
  };
}

function mergeOdds(a: XgCoreRawOdds, b: XgCoreRawOdds): XgCoreRawOdds {
  return {
    homeOdd: a.homeOdd ?? b.homeOdd,
    drawOdd: a.drawOdd ?? b.drawOdd,
    awayOdd: a.awayOdd ?? b.awayOdd,
    overLine: a.overLine ?? b.overLine,
    overOdd: a.overOdd ?? b.overOdd,
    underOdd: a.underOdd ?? b.underOdd,
    spreadLine: a.spreadLine ?? b.spreadLine,
    spreadHomeOdd: a.spreadHomeOdd ?? b.spreadHomeOdd,
    spreadAwayOdd: a.spreadAwayOdd ?? b.spreadAwayOdd,
    provider: a.provider ?? b.provider,
  };
}

function pickBestOdds(list: Array<EspnOddsStruct | null | undefined> | undefined): XgCoreRawOdds {
  if (!Array.isArray(list) || list.length === 0) return parseOdds(undefined);
  let acc = parseOdds(undefined);
  for (const item of list) {
    if (!item) continue;
    acc = mergeOdds(acc, parseOdds(item));
  }
  return acc;
}

function extractBoxscoreProxyXg(summary: EspnSummary | null, teamId: string): number | null {
  const block = summary?.boxscore?.teams?.find((t) => t.team?.id === teamId);
  if (!block?.statistics) return null;
  const get = (name: string) =>
    parseNum(block.statistics?.find((s) => s.name === name)?.displayValue);
  return computeProxyXg({
    totalShots: get("totalShots"),
    shotsOnTarget: get("shotsOnTarget"),
    wonCorners: get("wonCorners"),
    yellowCards: get("yellowCards"),
    redCards: get("redCards"),
    possessionPct: get("possessionPct"),
    penaltyKickShots: get("penaltyKickShots"),
  });
}

async function fetchScoreboard(dateYmd: string, ttlMs: number): Promise<EspnEvent[]> {
  const key = `sb:${dateYmd}`;
  const cached = getCached(SCOREBOARD_CACHE, key);
  if (cached) return cached;
  const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard?dates=${ymdToCompact(dateYmd)}&limit=100`;
  const data = await fetchJson<{ events?: EspnEvent[] }>(url, 7500);
  const events = Array.isArray(data?.events) ? data.events : [];
  setCached(SCOREBOARD_CACHE, key, events, ttlMs);
  return events;
}

async function fetchSummary(eventId: string, ttlMs: number): Promise<EspnSummary | null> {
  if (!eventId || !/^\d+$/.test(eventId)) return null;
  const key = `sum:${eventId}`;
  const cached = getCached(SUMMARY_CACHE, key);
  if (cached) return cached;
  const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/all/summary?event=${eventId}`;
  const data = await fetchJson<EspnSummary>(url, 6000);
  if (!data) return null;
  setCached(SUMMARY_CACHE, key, data, ttlMs);
  return data;
}

function parseTeamGamesFromSummary(
  summary: EspnSummary | null,
  teamId: string,
  fallbackLeague: string,
): XgCoreRawMatch["homeGamesRaw"] {
  if (!summary?.lastFiveGames || !teamId) return [];
  const block = summary.lastFiveGames.find((b) => b.team?.id === teamId);
  if (!block?.events) return [];
  const out: XgCoreRawMatch["homeGamesRaw"] = [];
  for (const ev of block.events) {
    const hs = parseNum(ev.homeTeamScore);
    const as = parseNum(ev.awayTeamScore);
    if (hs === null || as === null) continue;
    const isHome = ev.homeTeamId === teamId || ev.atVs === "vs";
    out.push({
      id: ev.id ?? `${ev.gameDate ?? ""}-${hs}-${as}`,
      dateIso: ev.gameDate ?? "",
      opponentName: ev.opponent?.displayName ?? ev.opponent?.shortDisplayName ?? "Protivnik",
      isHome,
      goalsFor: isHome ? hs : as,
      goalsAgainst: isHome ? as : hs,
      proxyXgFor: null,
      proxyXgAgainst: null,
      competitionLabel: ev.leagueName ?? ev.leagueAbbreviation ?? fallbackLeague,
    });
  }
  return out;
}

function parseH2hFromSummary(
  summary: EspnSummary | null,
  homeTeamId: string,
  fallbackLeague: string,
): { summaryText: string | null; games: XgCoreRawMatch["h2hRaw"] } {
  const ss = summary?.seasonseries?.[0];
  if (!ss) return { summaryText: null, games: [] };
  const games: XgCoreRawMatch["h2hRaw"] = [];
  for (const ev of ss.events ?? []) {
    if (ev.status !== "post" || !Array.isArray(ev.competitors) || ev.competitors.length < 2) {
      continue;
    }
    const home = ev.competitors.find((c) => c.homeAway === "home") ?? ev.competitors[0];
    const away = ev.competitors.find((c) => c.homeAway === "away") ?? ev.competitors[1];
    const hs = parseNum(home?.score);
    const as = parseNum(away?.score);
    if (hs === null || as === null) continue;
    const ourTeamIsHome = home?.team?.id === homeTeamId;
    games.push({
      id: ev.id ?? `${ev.date ?? ""}-${hs}-${as}`,
      dateIso: ev.date ?? "",
      opponentName: ourTeamIsHome
        ? (away?.team?.displayName ?? "Gost")
        : (home?.team?.displayName ?? "Domaćin"),
      isHome: ourTeamIsHome,
      goalsFor: ourTeamIsHome ? hs : as,
      goalsAgainst: ourTeamIsHome ? as : hs,
      competitionLabel: fallbackLeague,
    });
  }
  return { summaryText: ss.summary ?? null, games };
}

async function getHistoricalPoolForStreaks(
  beforeDateZagreb: string,
): Promise<HistoricalTeamResult[]> {
  const key = `hist:${beforeDateZagreb}`;
  const cached = getCached(HIST_CACHE, key);
  if (cached) return cached;

  const dates = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
    .map((d) => addDaysYmd(beforeDateZagreb, -d))
    .filter((d) => d >= XG_CORE_MIN_DATE);

  const boards = await mapLimit(dates, 5, (d) => fetchScoreboard(d, 60 * 60 * 1000));
  const seen = new Set<string>();
  const finished: EspnEvent[] = [];
  for (const list of boards) {
    for (const ev of list) {
      const id = ev.id ?? "";
      if (!id || seen.has(id)) continue;
      if (ev.competitions?.[0]?.status?.type?.state?.toLowerCase() !== "post") continue;
      seen.add(id);
      finished.push(ev);
    }
  }

  // Enrich top 20 recent finished matches with boxscore proxy xG & closing odds
  const top = finished.slice(0, 20);
  const sumMap = new Map<string, EspnSummary | null>();
  await mapLimit(top, 6, async (ev) => {
    const id = ev.id ?? "";
    sumMap.set(id, await fetchSummary(id, 2 * 60 * 60 * 1000));
  });

  const out: HistoricalTeamResult[] = [];
  for (const ev of finished) {
    const id = ev.id ?? "";
    const comp = ev.competitions?.[0];
    const comps = comp?.competitors ?? [];
    const home = comps.find((c) => c.homeAway === "home") ?? comps[0];
    const away = comps.find((c) => c.homeAway === "away") ?? comps[1];
    if (!home?.team || !away?.team) continue;
    const hs = parseNum(home.score);
    const as = parseNum(away.score);
    if (hs === null || as === null) continue;
    const sum = sumMap.get(id) ?? null;
    const odds = mergeOdds(pickBestOdds(comp?.odds), pickBestOdds(sum?.pickcenter));
    const leagueSlug =
      comp?.odds?.[0]?.moneyline?.home?.close?.link?.tracking?.tags?.league ?? ev.season?.slug;

    out.push({
      dateZagreb: formatZagrebDate(ev.date ?? ""),
      leagueName: prettyLeagueName(leagueSlug, ev.season?.slug),
      homeTeamName: home.team.displayName ?? home.team.name ?? "Domaćin",
      awayTeamName: away.team.displayName ?? away.team.name ?? "Gost",
      scoreHome: hs,
      scoreAway: as,
      homeOdd: odds.homeOdd,
      awayOdd: odds.awayOdd,
      drawOdd: odds.drawOdd,
      proxyXgHome: extractBoxscoreProxyXg(sum, home.team.id ?? ""),
      proxyXgAway: extractBoxscoreProxyXg(sum, away.team.id ?? ""),
    });
  }

  setCached(HIST_CACHE, key, out, 45 * 60 * 1000);
  return out;
}

export interface XgCoreParams {
  dateZagreb?: string | undefined;
  forceRefresh?: boolean | undefined;
}

export async function getXgCoreDaily(params: XgCoreParams = {}): Promise<XgCoreDailyResponse> {
  const todayZagreb = formatZagrebDate(new Date());
  const yesterdayZagreb = addDaysYmd(todayZagreb, -1);
  const tomorrowZagreb = addDaysYmd(todayZagreb, 1);
  const rawDate = (params.dateZagreb ?? todayZagreb).trim();
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : todayZagreb;
  const targetDateZagreb = valid < XG_CORE_MIN_DATE ? XG_CORE_MIN_DATE : valid;

  const cacheKey = `daily:${targetDateZagreb}`;
  if (!params.forceRefresh) {
    const cached = getCached(DAILY_CACHE, cacheKey);
    if (cached) return cached;
  }

  const fetchDates = [
    addDaysYmd(targetDateZagreb, -1),
    targetDateZagreb,
    addDaysYmd(targetDateZagreb, 1),
  ].filter((d) => d >= XG_CORE_MIN_DATE);

  const [boards, histPool] = await Promise.all([
    Promise.all(fetchDates.map((d) => fetchScoreboard(d, 5 * 60 * 1000))),
    getHistoricalPoolForStreaks(todayZagreb),
  ]);

  const seen = new Set<string>();
  const dayEvents: EspnEvent[] = [];
  for (const list of boards) {
    for (const ev of list) {
      const id = ev.id ?? "";
      const iso = ev.date ?? "";
      if (!id || !iso || seen.has(id)) continue;
      const gZagreb = formatZagrebDate(iso);
      if (gZagreb !== targetDateZagreb || gZagreb < XG_CORE_MIN_DATE) continue;
      seen.add(id);
      dayEvents.push(ev);
    }
  }
  dayEvents.sort((a, b) => new Date(a.date ?? 0).getTime() - new Date(b.date ?? 0).getTime());

  // Hydrate summaries for up to 56 matches to populate 4 buckets, H2H, injuries & proxy xG
  const toHydrate = [...dayEvents]
    .sort((a, b) => {
      const ao = a.competitions?.[0]?.odds?.some(Boolean) ? 1 : 0;
      const bo = b.competitions?.[0]?.odds?.some(Boolean) ? 1 : 0;
      return bo - ao;
    })
    .slice(0, 56);

  const sumMap = new Map<string, EspnSummary | null>();
  await mapLimit(toHydrate, 8, async (ev) => {
    const id = ev.id ?? "";
    const ttl =
      ev.competitions?.[0]?.status?.type?.state === "post" ? 60 * 60 * 1000 : 12 * 60 * 1000;
    sumMap.set(id, await fetchSummary(id, ttl));
  });

  const combinedHistForStreaks: HistoricalTeamResult[] = [...histPool];
  const analyses = [];
  for (const ev of dayEvents) {
    const id = ev.id ?? "";
    const comp = ev.competitions?.[0];
    const comps = comp?.competitors ?? [];
    const home = comps.find((c) => c.homeAway === "home") ?? comps[0];
    const away = comps.find((c) => c.homeAway === "away") ?? comps[1];
    if (!home?.team || !away?.team) continue;

    const sum = sumMap.get(id) ?? null;
    const state = (comp?.status?.type?.state ?? "").toLowerCase();
    const statusKind: XgCoreRawMatch["statusKind"] =
      state === "post" ? "finished" : state === "in" ? "live" : "planned";
    const leagueSlug =
      comp?.odds?.[0]?.moneyline?.home?.close?.link?.tracking?.tags?.league ??
      ev.season?.slug ??
      "soccer";
    const leagueName = prettyLeagueName(leagueSlug, ev.season?.slug);
    const odds = mergeOdds(pickBestOdds(comp?.odds), pickBestOdds(sum?.pickcenter));

    const homeId = home.team.id ?? "";
    const awayId = away.team.id ?? "";
    const homeGamesRaw = parseTeamGamesFromSummary(sum, homeId, leagueName);
    const awayGamesRaw = parseTeamGamesFromSummary(sum, awayId, leagueName);
    const h2hParsed = parseH2hFromSummary(sum, homeId, leagueName);

    const homeInjuriesDetected =
      sum?.injuries?.find((x) => x.team?.id === homeId)?.injuries?.length ?? 0;
    const awayInjuriesDetected =
      sum?.injuries?.find((x) => x.team?.id === awayId)?.injuries?.length ?? 0;

    // Also feed lastFiveGames into streaks pool so active streaks span 4-6+ games cleanly
    for (const g of homeGamesRaw) {
      const compLabel =
        g.competitionLabel && g.competitionLabel.toLowerCase() !== "regular-season"
          ? g.competitionLabel
          : leagueName;
      combinedHistForStreaks.push({
        dateZagreb: formatZagrebDate(g.dateIso),
        leagueName: compLabel,
        homeTeamName: g.isHome ? (home.team.displayName ?? "Home") : g.opponentName,
        awayTeamName: g.isHome ? g.opponentName : (home.team.displayName ?? "Home"),
        scoreHome: g.isHome ? g.goalsFor : g.goalsAgainst,
        scoreAway: g.isHome ? g.goalsAgainst : g.goalsFor,
        homeOdd: null,
        awayOdd: null,
        drawOdd: null,
        proxyXgHome: null,
        proxyXgAway: null,
      });
    }

    const rawMatch: XgCoreRawMatch = {
      id,
      kickoffIso: ev.date ?? "",
      dateZagreb: formatZagrebDate(ev.date ?? ""),
      leagueSlug,
      leagueName,
      homeTeamId: homeId,
      homeTeamName:
        home.team.displayName ?? home.team.shortDisplayName ?? home.team.name ?? "Domaćin",
      awayTeamId: awayId,
      awayTeamName: away.team.displayName ?? away.team.shortDisplayName ?? away.team.name ?? "Gost",
      homeForm: (home.form ?? "").slice(-5),
      awayForm: (away.form ?? "").slice(-5),
      homeRecord: home.records?.[0]?.summary ?? null,
      awayRecord: away.records?.[0]?.summary ?? null,
      statusKind,
      scoreHome: statusKind === "planned" ? null : parseNum(home.score),
      scoreAway: statusKind === "planned" ? null : parseNum(away.score),
      odds,
      h2hSummary: h2hParsed.summaryText,
      homeGamesRaw,
      awayGamesRaw,
      h2hRaw: h2hParsed.games,
      homeInjuriesDetected,
      awayInjuriesDetected,
    };

    analyses.push(analyzeXgCoreMatch(rawMatch));
  }

  // Deduplicate combined streak history
  const uniqHist = new Map<string, HistoricalTeamResult>();
  for (const h of combinedHistForStreaks) {
    const k = `${h.dateZagreb}|${h.homeTeamName}|${h.awayTeamName}`;
    if (!uniqHist.has(k) || h.homeOdd !== null) {
      uniqHist.set(k, h);
    }
  }
  const streaks = computeStreaksAndRoi(Array.from(uniqHist.values()));

  const leagueCounts = new Map<string, { slug: string; name: string; count: number }>();
  for (const m of analyses) {
    const normKey = m.leagueName.toLowerCase().trim();
    const cur = leagueCounts.get(normKey) ?? { slug: m.leagueSlug, name: m.leagueName, count: 0 };
    cur.count += 1;
    leagueCounts.set(normKey, cur);
  }
  const leagues = Array.from(leagueCounts.values()).sort((a, b) => b.count - a.count);

  const valueCount = analyses.filter((m) => m.bestValueBet !== null).length;

  const response: XgCoreDailyResponse = {
    targetDateZagreb,
    yesterdayZagreb,
    todayZagreb,
    tomorrowZagreb,
    minDate: XG_CORE_MIN_DATE,
    generatedAtIso: new Date().toISOString(),
    matches: analyses,
    leagues,
    streaks,
    historyGamesScanned: uniqHist.size,
    valueCount,
    dataNoteHr: `Sve Premium značajke su 100% besplatne i otključane. Analiza koristi stvarne ESPN utakmice, H2H, formu, DraftKings tečajeve i skeniranje serija na ${uniqHist.size} završenih utakmica.`,
    dataNoteEn: `All Premium features are 100% free and unlocked. Uses real ESPN fixtures, H2H, form, DraftKings odds, and streak scanning across ${uniqHist.size} completed games.`,
  };

  setCached(DAILY_CACHE, cacheKey, response, 5 * 60 * 1000);
  return response;
}
