import {
  MATH_PRED_MIN_DATE,
  addDaysYmd,
  americanToDecimal,
  buildFullTimeMatrix,
  computeActualHtFt,
  computeHtFtMatrix,
  devigThreeWay,
  devigTwoWay,
  evaluateSoccerMatch,
  formatZagrebDate,
  ymdToCompact,
} from "../model/mathEngine";
import type {
  EspnRawOdds,
  HistoricalBacktestRecord,
  HtFtCode,
  MatchStatusKind,
  MathPredDailyResponse,
  RawSoccerMatch,
  TeamRecentResult,
} from "../model/types";

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const DAILY_CACHE = new Map<string, CacheEntry<MathPredDailyResponse>>();
const SCOREBOARD_CACHE = new Map<string, CacheEntry<EspnEvent[]>>();
const SUMMARY_CACHE = new Map<string, CacheEntry<EspnSummaryData>>();
const HISTORY_POOL_CACHE = new Map<string, CacheEntry<HistoricalBacktestRecord[]>>();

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
    const firstKey = map.keys().next().value;
    if (firstKey !== undefined) map.delete(firstKey);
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
  // Summary pickcenter flat format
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
  linescores?: Array<{ displayValue?: string; value?: number }>;
}

interface EspnEvent {
  id?: string;
  date?: string;
  name?: string;
  season?: { slug?: string; year?: number };
  competitions?: Array<{
    competitors?: EspnCompetitor[];
    status?: {
      type?: { state?: string; name?: string; shortDetail?: string; completed?: boolean };
    };
    odds?: EspnOddsStruct[];
  }>;
}

interface EspnSummaryData {
  header?: {
    competitions?: Array<{
      competitors?: EspnCompetitor[];
    }>;
  };
  lastFiveGames?: Array<{
    team?: { id?: string };
    events?: Array<{
      gameDate?: string;
      atVs?: string;
      homeTeamId?: string;
      awayTeamId?: string;
      homeTeamScore?: string;
      awayTeamScore?: string;
    }>;
  }>;
  pickcenter?: EspnOddsStruct[];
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

function prettyLeagueName(leagueSlug: string | undefined, seasonSlug: string | undefined): string {
  if (leagueSlug) {
    const mapped = LEAGUE_NAME_MAP[leagueSlug.toLowerCase()];
    if (mapped) return mapped;
  }
  if (!seasonSlug) return leagueSlug ? leagueSlug.toUpperCase() : "Nogomet";
  const cleaned = seasonSlug
    .replace(/^\d{4}-\d{2}-/, "")
    .replace(/^\d{4}-/, "")
    .replace(/[-_]+/g, " ")
    .trim();
  if (!cleaned || cleaned.toLowerCase() === "regular season") {
    return leagueSlug ? leagueSlug.toUpperCase() : "Nogomet";
  }
  return cleaned
    .split(/\s+/)
    .map((w) => (w.length <= 3 ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");
}

function parseStatus(stateRaw: string | undefined): MatchStatusKind {
  const s = (stateRaw ?? "").toLowerCase();
  if (s === "post") return "finished";
  if (s === "in") return "live";
  return "planned";
}

function parseOddsStruct(o: EspnOddsStruct | undefined): EspnRawOdds {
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
  const homeOdd =
    americanToDecimal(o.moneyline?.home?.close?.odds) ??
    americanToDecimal(o.homeTeamOdds?.moneyLine);
  const drawOdd =
    americanToDecimal(o.moneyline?.draw?.close?.odds) ?? americanToDecimal(o.drawOdds?.moneyLine);
  const awayOdd =
    americanToDecimal(o.moneyline?.away?.close?.odds) ??
    americanToDecimal(o.awayTeamOdds?.moneyLine);
  const overLine = parseNum(o.overUnder) ?? parseNum(o.total?.over?.close?.line);
  const overOdd = americanToDecimal(o.total?.over?.close?.odds) ?? americanToDecimal(o.overOdds);
  const underOdd = americanToDecimal(o.total?.under?.close?.odds) ?? americanToDecimal(o.underOdds);
  const spreadLine = parseNum(o.pointSpread?.home?.close?.line) ?? parseNum(o.spread);
  const spreadHomeOdd =
    americanToDecimal(o.pointSpread?.home?.close?.odds) ??
    americanToDecimal(o.homeTeamOdds?.spreadOdds);
  const spreadAwayOdd =
    americanToDecimal(o.pointSpread?.away?.close?.odds) ??
    americanToDecimal(o.awayTeamOdds?.spreadOdds);

  return {
    homeOdd,
    drawOdd,
    awayOdd,
    overLine,
    overOdd,
    underOdd,
    spreadLine,
    spreadHomeOdd,
    spreadAwayOdd,
    provider: o.provider?.name ?? null,
  };
}

function mergeOdds(a: EspnRawOdds, b: EspnRawOdds): EspnRawOdds {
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

function pickBestOddsStruct(
  list: Array<EspnOddsStruct | null | undefined> | undefined,
): EspnRawOdds {
  if (!Array.isArray(list) || list.length === 0) return parseOddsStruct(undefined);
  let acc = parseOddsStruct(undefined);
  for (const item of list) {
    if (!item) continue;
    acc = mergeOdds(acc, parseOddsStruct(item));
  }
  return acc;
}

function extractRecentFromSummary(
  summary: EspnSummaryData | null,
  teamId: string,
): TeamRecentResult[] {
  if (!summary?.lastFiveGames || !teamId) return [];
  const block = summary.lastFiveGames.find((b) => b.team?.id === teamId);
  if (!block?.events) return [];
  const out: TeamRecentResult[] = [];
  for (const ev of block.events) {
    const hs = parseNum(ev.homeTeamScore);
    const as = parseNum(ev.awayTeamScore);
    if (hs === null || as === null) continue;
    const isHome = ev.homeTeamId === teamId || ev.atVs === "vs";
    out.push({
      dateIso: ev.gameDate ?? "",
      goalsFor: isHome ? hs : as,
      goalsAgainst: isHome ? as : hs,
      isHome,
    });
  }
  return out.slice(0, 6);
}

function extractHtFromSummary(summary: EspnSummaryData | null): {
  htHome: number | null;
  htAway: number | null;
} {
  const comps = summary?.header?.competitions?.[0]?.competitors;
  if (!comps || comps.length < 2) return { htHome: null, htAway: null };
  const home = comps.find((c) => c.homeAway === "home") ?? comps[0];
  const away = comps.find((c) => c.homeAway === "away") ?? comps[1];
  const htHome = parseNum(home?.linescores?.[0]?.displayValue ?? home?.linescores?.[0]?.value);
  const htAway = parseNum(away?.linescores?.[0]?.displayValue ?? away?.linescores?.[0]?.value);
  return { htHome, htAway };
}

async function fetchScoreboard(dateYmd: string, ttlMs: number): Promise<EspnEvent[]> {
  const cacheKey = `sb:${dateYmd}`;
  const cached = getCached(SCOREBOARD_CACHE, cacheKey);
  if (cached) return cached;
  const compact = ymdToCompact(dateYmd);
  const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard?dates=${compact}&limit=100`;
  const data = await fetchJson<{ events?: EspnEvent[] }>(url, 7500);
  const events = Array.isArray(data?.events) ? data.events : [];
  setCached(SCOREBOARD_CACHE, cacheKey, events, ttlMs);
  return events;
}

async function fetchSummary(eventId: string, ttlMs: number): Promise<EspnSummaryData | null> {
  if (!eventId || !/^\d+$/.test(eventId)) return null;
  const cacheKey = `sum:${eventId}`;
  const cached = getCached(SUMMARY_CACHE, cacheKey);
  if (cached) return cached;
  const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/all/summary?event=${eventId}`;
  const data = await fetchJson<EspnSummaryData>(url, 6000);
  if (!data) return null;
  setCached(SUMMARY_CACHE, cacheKey, data, ttlMs);
  return data;
}

function buildHistoricalPoolRecord(
  ev: EspnEvent,
  summary: EspnSummaryData | null,
): HistoricalBacktestRecord | null {
  const eventId = ev.id ?? "";
  const kickoffIso = ev.date ?? "";
  if (!eventId || !kickoffIso) return null;
  const comp = ev.competitions?.[0];
  if (!comp || comp.status?.type?.state?.toLowerCase() !== "post") return null;

  const comps = comp.competitors ?? [];
  const home = comps.find((c) => c.homeAway === "home") ?? comps[0];
  const away = comps.find((c) => c.homeAway === "away") ?? comps[1];
  if (!home?.team || !away?.team) return null;

  const scoreHome = parseNum(home.score);
  const scoreAway = parseNum(away.score);
  if (scoreHome === null || scoreAway === null) return null;

  const { htHome, htAway } = extractHtFromSummary(summary);
  const actualHtFt: HtFtCode | null = computeActualHtFt(htHome, htAway, scoreHome, scoreAway);

  const odds = mergeOdds(pickBestOddsStruct(comp.odds), pickBestOddsStruct(summary?.pickcenter));
  const mkt1x2 = devigThreeWay(odds.homeOdd, odds.drawOdd, odds.awayOdd);
  const mktOu = odds.overLine === 2.5 ? devigTwoWay(odds.overOdd, odds.underOdd) : null;

  // Estimate underlying pre-match strength from closing odds or league baseline
  const lh = mkt1x2
    ? Math.max(0.45, Math.min(2.9, 1.45 + (mkt1x2.home - mkt1x2.away) * 1.15))
    : 1.42;
  const la = mkt1x2
    ? Math.max(0.4, Math.min(2.7, 1.18 + (mkt1x2.away - mkt1x2.home) * 1.05))
    : 1.15;

  const ft = buildFullTimeMatrix(lh, la);
  const htftProbs = computeHtFtMatrix(lh * 0.445, la * 0.445, lh * 0.555, la * 0.555);

  const leagueTag =
    comp.odds?.[0]?.moneyline?.home?.close?.link?.tracking?.tags?.league ??
    ev.season?.slug ??
    "soccer";

  const actual1x2 = scoreHome > scoreAway ? "1" : scoreHome < scoreAway ? "2" : "X";
  const actualOu25 = scoreHome + scoreAway >= 3 ? "O2.5" : "U2.5";
  const actualBtts = scoreHome >= 1 && scoreAway >= 1 ? "BTTS+" : "BTTS-";

  return {
    eventId,
    dateZagreb: formatZagrebDate(kickoffIso),
    leagueSlug: leagueTag,
    leagueName: prettyLeagueName(leagueTag, ev.season?.slug),
    homeTeamName: home.team.displayName ?? home.team.name ?? "Domaćin",
    awayTeamName: away.team.displayName ?? away.team.name ?? "Gost",
    scoreHome,
    scoreAway,
    htHome,
    htAway,
    actualHtFt,
    actual1x2,
    actualOu25,
    actualBtts,
    actualExact: `${scoreHome}-${scoreAway}`,
    homeProb: mkt1x2?.home ?? ft.homeWin,
    drawProb: mkt1x2?.draw ?? ft.draw,
    awayProb: mkt1x2?.away ?? ft.awayWin,
    over25Prob: mktOu?.over ?? ft.over25,
    bttsProb: ft.bttsYes,
    htftProbs,
    ...(odds.homeOdd && odds.drawOdd && odds.awayOdd
      ? { sourceOdd1x2: { "1": odds.homeOdd, X: odds.drawOdd, "2": odds.awayOdd } }
      : {}),
    ...(odds.overLine === 2.5 && odds.overOdd && odds.underOdd
      ? { sourceOddOu25: { "O2.5": odds.overOdd, "U2.5": odds.underOdd } }
      : {}),
  };
}

async function getRealHistoryPool(beforeDateZagreb: string): Promise<HistoricalBacktestRecord[]> {
  const cacheKey = `hist:${beforeDateZagreb}`;
  const cached = getCached(HISTORY_POOL_CACHE, cacheKey);
  if (cached) return cached;

  // Fetch past 8 days of finished matches from ESPN soccer/all
  const histDates = [1, 2, 3, 4, 5, 6, 7, 8]
    .map((d) => addDaysYmd(beforeDateZagreb, -d))
    .filter((d) => d >= MATH_PRED_MIN_DATE);

  const boards = await mapLimit(histDates, 4, (d) => fetchScoreboard(d, 60 * 60 * 1000));
  const seen = new Set<string>();
  const finishedEvents: EspnEvent[] = [];
  for (const list of boards) {
    for (const ev of list) {
      const id = ev.id ?? "";
      if (!id || seen.has(id)) continue;
      const st = ev.competitions?.[0]?.status?.type?.state?.toLowerCase();
      if (st !== "post") continue;
      seen.add(id);
      finishedEvents.push(ev);
    }
  }

  // Enrich up to 40 most recent finished matches with real HT/FT linescores & closing odds
  const topForSummary = finishedEvents
    .sort((a, b) => new Date(b.date ?? 0).getTime() - new Date(a.date ?? 0).getTime())
    .slice(0, 40);

  const summaryMap = new Map<string, EspnSummaryData | null>();
  await mapLimit(topForSummary, 8, async (ev) => {
    const id = ev.id ?? "";
    const sum = await fetchSummary(id, 2 * 60 * 60 * 1000);
    summaryMap.set(id, sum);
  });

  const pool: HistoricalBacktestRecord[] = [];
  for (const ev of finishedEvents.slice(0, 80)) {
    const id = ev.id ?? "";
    const rec = buildHistoricalPoolRecord(ev, summaryMap.get(id) ?? null);
    if (rec) pool.push(rec);
  }

  setCached(HISTORY_POOL_CACHE, cacheKey, pool, 45 * 60 * 1000);
  return pool;
}

export interface MathPredParams {
  dateZagreb?: string | undefined;
  forceRefresh?: boolean | undefined;
}

export async function getMathPredDaily(
  params: MathPredParams = {},
): Promise<MathPredDailyResponse> {
  const todayZagreb = formatZagrebDate(new Date());
  const yesterdayZagreb = addDaysYmd(todayZagreb, -1);
  const tomorrowZagreb = addDaysYmd(todayZagreb, 1);
  const raw = (params.dateZagreb ?? todayZagreb).trim();
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : todayZagreb;
  const targetDateZagreb = valid < MATH_PRED_MIN_DATE ? MATH_PRED_MIN_DATE : valid;

  const cacheKey = `daily:${targetDateZagreb}`;
  if (!params.forceRefresh) {
    const cached = getCached(DAILY_CACHE, cacheKey);
    if (cached) return cached;
  }

  const fetchDates = [
    addDaysYmd(targetDateZagreb, -1),
    targetDateZagreb,
    addDaysYmd(targetDateZagreb, 1),
  ].filter((d) => d >= MATH_PRED_MIN_DATE);

  const [boards, historyPool] = await Promise.all([
    Promise.all(fetchDates.map((d) => fetchScoreboard(d, 5 * 60 * 1000))),
    getRealHistoryPool(todayZagreb),
  ]);

  const seen = new Set<string>();
  const dayEvents: EspnEvent[] = [];
  for (const list of boards) {
    for (const ev of list) {
      const id = ev.id ?? "";
      const kickoffIso = ev.date ?? "";
      if (!id || !kickoffIso || seen.has(id)) continue;
      const gZagreb = formatZagrebDate(kickoffIso);
      if (gZagreb !== targetDateZagreb || gZagreb < MATH_PRED_MIN_DATE) continue;
      seen.add(id);
      dayEvents.push(ev);
    }
  }

  // Sort chronologically
  dayEvents.sort((a, b) => new Date(a.date ?? 0).getTime() - new Date(b.date ?? 0).getTime());

  // Hydrate summaries for up to 56 matches (prioritizing ones with odds or finished needing HT score)
  const toHydrate = [...dayEvents]
    .sort((a, b) => {
      const aO = a.competitions?.[0]?.odds?.some(Boolean) ? 1 : 0;
      const bO = b.competitions?.[0]?.odds?.some(Boolean) ? 1 : 0;
      if (aO !== bO) return bO - aO;
      const aF = a.competitions?.[0]?.status?.type?.state === "post" ? 1 : 0;
      const bF = b.competitions?.[0]?.status?.type?.state === "post" ? 1 : 0;
      return bF - aF;
    })
    .slice(0, 56);

  const daySummaryMap = new Map<string, EspnSummaryData | null>();
  await mapLimit(toHydrate, 8, async (ev) => {
    const id = ev.id ?? "";
    const ttl =
      ev.competitions?.[0]?.status?.type?.state === "post" ? 60 * 60 * 1000 : 12 * 60 * 1000;
    const sum = await fetchSummary(id, ttl);
    daySummaryMap.set(id, sum);
  });

  const rawMatches: RawSoccerMatch[] = [];
  for (const ev of dayEvents) {
    const id = ev.id ?? "";
    const kickoffIso = ev.date ?? "";
    const comp = ev.competitions?.[0];
    const comps = comp?.competitors ?? [];
    const home = comps.find((c) => c.homeAway === "home") ?? comps[0];
    const away = comps.find((c) => c.homeAway === "away") ?? comps[1];
    if (!home?.team || !away?.team) continue;

    const sum = daySummaryMap.get(id) ?? null;
    const statusKind = parseStatus(comp?.status?.type?.state);
    const { htHome, htAway } =
      statusKind === "planned" ? { htHome: null, htAway: null } : extractHtFromSummary(sum);
    const scoreHome = statusKind === "planned" ? null : parseNum(home.score);
    const scoreAway = statusKind === "planned" ? null : parseNum(away.score);
    const odds = mergeOdds(pickBestOddsStruct(comp?.odds), pickBestOddsStruct(sum?.pickcenter));

    const leagueSlug =
      comp?.odds?.[0]?.moneyline?.home?.close?.link?.tracking?.tags?.league ??
      ev.season?.slug ??
      "soccer";
    const leagueName = prettyLeagueName(leagueSlug, ev.season?.slug);

    rawMatches.push({
      id,
      kickoffIso,
      dateZagreb: formatZagrebDate(kickoffIso),
      leagueSlug,
      leagueName,
      homeTeamId: home.team.id ?? "",
      homeTeamName:
        home.team.displayName ?? home.team.shortDisplayName ?? home.team.name ?? "Domaćin",
      awayTeamId: away.team.id ?? "",
      awayTeamName: away.team.displayName ?? away.team.shortDisplayName ?? away.team.name ?? "Gost",
      homeForm: (home.form ?? "").slice(-5),
      awayForm: (away.form ?? "").slice(-5),
      homeRecord: home.records?.[0]?.summary ?? null,
      awayRecord: away.records?.[0]?.summary ?? null,
      statusKind,
      statusDetail: comp?.status?.type?.shortDetail ?? "",
      scoreHome,
      scoreAway,
      htHome,
      htAway,
      cornersTotal: null,
      cardsTotal: null,
      odds,
      homeRecent: extractRecentFromSummary(sum, home.team.id ?? ""),
      awayRecent: extractRecentFromSummary(sum, away.team.id ?? ""),
    });
  }

  const rows = rawMatches.map((m) => evaluateSoccerMatch(m, historyPool));

  const leagueCounts = new Map<string, { name: string; count: number }>();
  for (const r of rows) {
    const cur = leagueCounts.get(r.leagueSlug) ?? { name: r.leagueName, count: 0 };
    cur.count += 1;
    leagueCounts.set(r.leagueSlug, cur);
  }
  const leagues = Array.from(leagueCounts.entries())
    .map(([slug, meta]) => ({ slug, name: meta.name, count: meta.count }))
    .sort((a, b) => b.count - a.count);

  const htftHistorySize = historyPool.filter((h) => h.actualHtFt !== null).length;

  const response: MathPredDailyResponse = {
    targetDateZagreb,
    yesterdayZagreb,
    todayZagreb,
    tomorrowZagreb,
    minDate: MATH_PRED_MIN_DATE,
    generatedAtIso: new Date().toISOString(),
    matches: rows,
    leagues,
    historyPoolSize: historyPool.length,
    htftHistorySize,
    dataNoteHr: `100% besplatno putem ESPN javnog API-ja. WinRate je izračunat na ${historyPool.length} stvarnih završenih utakmica (${htftHistorySize} s poznatim HT/FT rezultatom poluvremena).`,
    dataNoteEn: `100% free via ESPN public API. WinRate is computed from ${historyPool.length} real completed matches (${htftHistorySize} with verified HT/FT halftime scores).`,
  };

  setCached(DAILY_CACHE, cacheKey, response, 5 * 60 * 1000);
  return response;
}
