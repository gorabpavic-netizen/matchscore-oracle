import { runChronologicalBacktest } from "../model/backtest";
import {
  actualHtFtCode,
  buildHistoryFeatureIndex,
  MIN_REQUIRED_MATCHES,
  predictMatchFromIndex,
} from "../model/poissonHtFt";
import type {
  AiCouncilReport,
  BacktestResult,
  HtFtDashboardResponse,
  HtFtMatchRecord,
  HtFtPrediction,
  HtFtSlateItem,
  LockedHtFtPick,
} from "../model/types";
import {
  getAllLockedPicks,
  getCouncilsByEventIds,
  getFinishedMatchesSince,
  getMatchById,
  getMatchesByDates,
  getMeta,
  getStoredBacktestResult,
  getSyncStatusInfo,
  HTFT_HISTORY_START,
  saveBacktestResult,
  setMeta,
  upsertLockedPick,
  upsertMatches,
} from "./db.server";
import {
  addDaysYmd,
  fetchMatchSummary,
  fetchScoreboardForDate,
  fetchTeamScheduleMatches,
  formatZagrebDate,
  mapWithConcurrency,
} from "./espnClient.server";
import { runHtFtAiCouncil } from "./aiCouncil.server";

const DAILY_REFRESH_TTL_MS = 15 * 60 * 1000;
const MAX_SUMMARY_PER_SYNC = 40;

export function getDisplayWeekDates(todayZagreb: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDaysYmd(todayZagreb, i));
}

export function getIngestWindowDates(todayZagreb: string): string[] {
  // Day-by-day from yesterday (-1) to +8 days (10 days total)
  return Array.from({ length: 10 }, (_, i) => addDaysYmd(todayZagreb, i - 1));
}

async function enrichFinishedSummaries(
  matches: HtFtMatchRecord[],
  cap = MAX_SUMMARY_PER_SYNC,
): Promise<HtFtMatchRecord[]> {
  const existingMap = new Map<string, HtFtMatchRecord>();
  const finished = matches.filter(
    (m) => m.statusKind === "finished" && !m.summaryFetched,
  );
  if (finished.length === 0) return [];

  // Skip re-fetching summaries that are already marked summaryFetched in DB
  for (const m of finished) {
    const dbRow = await getMatchById(m.eventId);
    if (!dbRow || !dbRow.summaryFetched) {
      existingMap.set(m.eventId, m);
    }
    if (existingMap.size >= cap) break;
  }

  const candidates = [...existingMap.values()];
  if (candidates.length === 0) return [];
  const enriched = await mapWithConcurrency(candidates, 6, (m) =>
    fetchMatchSummary(m),
  );
  await upsertMatches(enriched);
  return enriched;
}

/**
 * Hydrate 2026+ completed matches + halftime scores for teams playing in target matches
 * using ESPN's team schedule endpoint + summary endpoint.
 */
async function hydrateTeamsSample(
  targetMatches: HtFtMatchRecord[],
  maxTeams = 16,
  summariesPerTeamCap = 12,
): Promise<{ teamsHydrated: number; matchesEnriched: number }> {
  const history = await getFinishedMatchesSince(HTFT_HISTORY_START);
  const counts = new Map<string, number>();
  for (const h of history) {
    if (h.htKnown) {
      counts.set(h.homeTeamId, (counts.get(h.homeTeamId) ?? 0) + 1);
      counts.set(h.awayTeamId, (counts.get(h.awayTeamId) ?? 0) + 1);
    }
  }

  const teamsToFetch = new Map<string, string>();
  for (const m of targetMatches) {
    if (
      (counts.get(m.homeTeamId) ?? 0) < MIN_REQUIRED_MATCHES &&
      !teamsToFetch.has(m.homeTeamId)
    ) {
      teamsToFetch.set(m.homeTeamId, m.leagueSlug);
    }
    if (teamsToFetch.size >= maxTeams) break;
    if (
      (counts.get(m.awayTeamId) ?? 0) < MIN_REQUIRED_MATCHES &&
      !teamsToFetch.has(m.awayTeamId)
    ) {
      teamsToFetch.set(m.awayTeamId, m.leagueSlug);
    }
    if (teamsToFetch.size >= maxTeams) break;
  }

  if (teamsToFetch.size === 0) {
    return { teamsHydrated: 0, matchesEnriched: 0 };
  }

  const scheduleLists = await mapWithConcurrency(
    [...teamsToFetch.entries()],
    4,
    ([tid, slug]) => fetchTeamScheduleMatches(tid, slug),
  );

  const uniqueEvents = new Map<string, HtFtMatchRecord>();
  for (const list of scheduleLists) {
    // Most recent matches first so we immediately capture the latest form & >= 8 matches
    const recent = [...list].sort((a, b) =>
      b.kickoffIso.localeCompare(a.kickoffIso),
    );
    for (const ev of recent.slice(0, summariesPerTeamCap)) {
      uniqueEvents.set(ev.eventId, ev);
    }
  }

  const allScheduled = [...uniqueEvents.values()];
  if (allScheduled.length > 0) {
    await upsertMatches(allScheduled);
  }
  const enriched = await enrichFinishedSummaries(allScheduled, maxTeams * 8);
  return { teamsHydrated: teamsToFetch.size, matchesEnriched: enriched.length };
}

export async function refreshDailySchedule(force = false): Promise<void> {
  const todayZagreb = formatZagrebDate(new Date());
  const lastRefresh = await getMeta("last_daily_refresh_iso");
  const lastRefreshDay = await getMeta("last_daily_refresh_day");

  if (!force && lastRefresh && lastRefreshDay === todayZagreb) {
    const age = Date.now() - new Date(lastRefresh).getTime();
    if (Number.isFinite(age) && age < DAILY_REFRESH_TTL_MS) {
      return;
    }
  }

  const windowDates = getIngestWindowDates(todayZagreb);
  const perDay = await mapWithConcurrency(windowDates, 4, (d) =>
    fetchScoreboardForDate(d, 5 * 60 * 1000).catch(
      () => [] as HtFtMatchRecord[],
    ),
  );
  const flat = perDay.flat();
  if (flat.length > 0) {
    const leagueMapRaw = await getMeta("league_slug_cache");
    const leagueCache: Record<string, { slug: string; name: string }> =
      leagueMapRaw
        ? (JSON.parse(leagueMapRaw) as Record<
            string,
            { slug: string; name: string }
          >)
        : {};

    for (const m of flat) {
      const hit = leagueCache[m.leagueSlug];
      if (hit) {
        m.leagueSlug = hit.slug;
        m.leagueName = hit.name;
      }
    }

    const unseenLeagueBuckets = new Map<string, HtFtMatchRecord>();
    for (const m of flat) {
      if (
        (m.leagueSlug.includes("::") || m.leagueSlug.startsWith("league-")) &&
        !unseenLeagueBuckets.has(m.leagueSlug)
      ) {
        unseenLeagueBuckets.set(m.leagueSlug, m);
      }
    }
    if (unseenLeagueBuckets.size > 0) {
      const reps = [...unseenLeagueBuckets.entries()].slice(0, 14);
      await mapWithConcurrency(reps, 4, async ([bucketKey, sample]) => {
        const fetched = await fetchMatchSummary(sample);
        if (
          fetched.leagueSlug &&
          !fetched.leagueSlug.includes("::") &&
          !fetched.leagueSlug.startsWith("league-")
        ) {
          leagueCache[bucketKey] = {
            slug: fetched.leagueSlug,
            name: fetched.leagueName,
          };
        }
        return fetched;
      });
      for (const m of flat) {
        const hit = leagueCache[m.leagueSlug];
        if (hit) {
          m.leagueSlug = hit.slug;
          m.leagueName = hit.name;
        }
      }
      await setMeta("league_slug_cache", JSON.stringify(leagueCache));
    }

    await upsertMatches(flat);
    await enrichFinishedSummaries(flat, 45);

    // Hydrate recent 2026+ team schedules for today's & tomorrow's slate so tips calculate right away
    const priorityMatches = flat.filter(
      (m) =>
        (m.dateZagreb === todayZagreb ||
          m.dateZagreb === addDaysYmd(todayZagreb, 1)) &&
        m.statusKind === "scheduled",
    );
    const fallbackPriority =
      priorityMatches.length > 0
        ? priorityMatches
        : flat.filter((m) => m.dateZagreb === todayZagreb);
    await hydrateTeamsSample(fallbackPriority.slice(0, 10), 16, 12);
  }

  await setMeta("last_daily_refresh_iso", new Date().toISOString());
  await setMeta("last_daily_refresh_day", todayZagreb);
}

export async function hydrateDayTeams(dateZagreb: string): Promise<{
  teamsHydrated: number;
  matchesEnriched: number;
}> {
  const dayMatches = await getMatchesByDates([dateZagreb]);
  return hydrateTeamsSample(dayMatches, 36, 14);
}

export async function hydrateSingleMatchTeams(eventId: string): Promise<{
  teamsHydrated: number;
  matchesEnriched: number;
}> {
  const match = await getMatchById(eventId);
  if (!match) throw new Error("Utakmica nije pronađena u bazi.");
  return hydrateTeamsSample([match], 2, 16);
}

export async function sync2026HistoryBatch(batchDays = 5): Promise<{
  fetchedDates: string[];
  matchesSaved: number;
  summariesFetched: number;
  done: boolean;
}> {
  const todayZagreb = formatZagrebDate(new Date());
  const yesterday = addDaysYmd(todayZagreb, -1);

  // Move backwards from yesterday toward 2026-01-01 so recent 2026 matches & form populate first!
  let backwardCursor = (await getMeta("history_backward_cursor")) ?? yesterday;
  if (backwardCursor > yesterday) backwardCursor = yesterday;

  if (backwardCursor < HTFT_HISTORY_START) {
    const finished = await getFinishedMatchesSince(HTFT_HISTORY_START);
    const enriched = await enrichFinishedSummaries(finished, 50);
    await gradePendingLockedPicks();
    return {
      fetchedDates: [],
      matchesSaved: 0,
      summariesFetched: enriched.length,
      done: finished.every((m) => m.summaryFetched),
    };
  }

  const datesToFetch: string[] = [];
  let cur = backwardCursor;
  for (let i = 0; i < batchDays && cur >= HTFT_HISTORY_START; i++) {
    datesToFetch.push(cur);
    cur = addDaysYmd(cur, -1);
  }

  const dayResults = await mapWithConcurrency(datesToFetch, 3, (d) =>
    fetchScoreboardForDate(d, 6 * 60 * 60 * 1000).catch(
      () => [] as HtFtMatchRecord[],
    ),
  );
  const matches = dayResults.flat();
  if (matches.length > 0) {
    await upsertMatches(matches);
  }
  const enriched = await enrichFinishedSummaries(matches, 75);

  await setMeta("history_backward_cursor", cur);
  const earliestFetched =
    datesToFetch[datesToFetch.length - 1] ?? backwardCursor;
  await setMeta(
    "history_complete_through",
    `${earliestFetched} → ${yesterday}`,
  );
  await gradePendingLockedPicks();

  return {
    fetchedDates: datesToFetch,
    matchesSaved: matches.length,
    summariesFetched: enriched.length,
    done: cur < HTFT_HISTORY_START,
  };
}

export async function gradePendingLockedPicks(): Promise<LockedHtFtPick[]> {
  const allPicks = await getAllLockedPicks();
  const pending = allPicks.filter((p) => p.outcome === "pending");

  for (const pick of pending) {
    let match = await getMatchById(pick.eventId);
    if (!match) continue;

    if (match.statusKind === "postponed" || match.statusKind === "canceled") {
      await upsertLockedPick({
        ...pick,
        outcome: "void",
        gradedAtIso: new Date().toISOString(),
      });
      continue;
    }

    const kickoffMs = new Date(match.kickoffIso).getTime();
    if (
      Number.isFinite(kickoffMs) &&
      Date.now() - kickoffMs > 110 * 60 * 1000 &&
      (!match.summaryFetched || match.statusKind !== "finished")
    ) {
      match = await fetchMatchSummary(match);
      await upsertMatches([match]);
    }

    if (match.statusKind === "finished" && match.htKnown) {
      const actualCode = actualHtFtCode(match);
      if (actualCode) {
        await upsertLockedPick({
          ...pick,
          actualCode,
          actualScoreHt: `${match.htHome}-${match.htAway}`,
          actualScoreFt90: `${match.ftHome90}-${match.ftAway90}`,
          outcome: actualCode === pick.pickedCode ? "hit" : "miss",
          gradedAtIso: new Date().toISOString(),
        });
      }
    }
  }

  return getAllLockedPicks();
}

export async function getHtFtDashboard(
  forceRefresh = false,
): Promise<HtFtDashboardResponse> {
  await refreshDailySchedule(forceRefresh);
  await gradePendingLockedPicks();

  const todayZagreb = formatZagrebDate(new Date());
  const days = getDisplayWeekDates(todayZagreb);
  const [slateMatches, historyMatches, syncStatus, lockedPicks, backtest] =
    await Promise.all([
      getMatchesByDates(days),
      getFinishedMatchesSince(HTFT_HISTORY_START),
      getSyncStatusInfo(),
      getAllLockedPicks(),
      getStoredBacktestResult(),
    ]);

  const councils = await getCouncilsByEventIds(
    slateMatches.map((m) => m.eventId),
  );
  const lockedByEvent = new Map(lockedPicks.map((p) => [p.eventId, p]));

  const nowIso = new Date().toISOString();
  const baseIndex = buildHistoryFeatureIndex(historyMatches, nowIso);

  const items: HtFtSlateItem[] = slateMatches.map((match) => ({
    match,
    prediction: predictMatchFromIndex(
      match,
      baseIndex,
      syncStatus.activeThreshold,
    ),
    council: councils.get(match.eventId) ?? null,
    lockedPick: lockedByEvent.get(match.eventId) ?? null,
  }));

  const leagueMap = new Map<
    string,
    { slug: string; name: string; count: number }
  >();
  for (const m of slateMatches) {
    const cur = leagueMap.get(m.leagueSlug);
    if (cur) cur.count += 1;
    else
      leagueMap.set(m.leagueSlug, {
        slug: m.leagueSlug,
        name: m.leagueName,
        count: 1,
      });
  }
  const leagues = [...leagueMap.values()].sort((a, b) => b.count - a.count);

  return {
    todayZagreb,
    days,
    leagues,
    items,
    syncStatus,
    lockedPicks,
    backtest,
  };
}

export async function lockPredictionForEvent(
  eventId: string,
  fallback?: {
    match?: HtFtMatchRecord | undefined;
    prediction?: HtFtPrediction | undefined;
  },
): Promise<LockedHtFtPick> {
  const match = (await getMatchById(eventId)) ?? fallback?.match;
  if (!match) {
    throw new Error("Utakmica nije pronađena u bazi.");
  }
  const kickoffMs = new Date(match.kickoffIso).getTime();
  if (
    match.statusKind !== "scheduled" ||
    !Number.isFinite(kickoffMs) ||
    kickoffMs <= Date.now()
  ) {
    throw new Error("Tip je moguće zaključati samo prije početka utakmice.");
  }

  const [historyMatches, syncStatus] = await Promise.all([
    getFinishedMatchesSince(HTFT_HISTORY_START),
    getSyncStatusInfo(),
  ]);
  const index = buildHistoryFeatureIndex(historyMatches, match.kickoffIso);
  const computed = predictMatchFromIndex(
    match,
    index,
    syncStatus.activeThreshold,
  );
  const prediction =
    !computed.skip && computed.bestPick
      ? computed
      : fallback?.prediction &&
          !fallback.prediction.skip &&
          fallback.prediction.bestPick
        ? fallback.prediction
        : computed;

  if (prediction.skip || !prediction.bestPick) {
    throw new Error(
      prediction.skipReason ??
        "Ova utakmica ima oznaku PRESKOČI i ne može se zaključati.",
    );
  }

  const pick: LockedHtFtPick = {
    eventId: match.eventId,
    dateZagreb: match.dateZagreb,
    kickoffIso: match.kickoffIso,
    leagueSlug: match.leagueSlug,
    leagueName: match.leagueName,
    homeTeamName: match.homeTeamName,
    awayTeamName: match.awayTeamName,
    pickedCode: prediction.bestPick,
    pickedProb: prediction.bestProb,
    confidencePct: prediction.confidencePct,
    lockedAtIso: new Date().toISOString(),
    actualCode: null,
    actualScoreHt: null,
    actualScoreFt90: null,
    outcome: "pending",
    gradedAtIso: null,
  };

  await upsertLockedPick(pick);
  return pick;
}

export async function requestAiCouncilForEvent(
  eventId: string,
  forceRefresh = false,
  options?: {
    userApiKey?: string | undefined;
    match?: HtFtMatchRecord | undefined;
    prediction?: HtFtPrediction | undefined;
  },
): Promise<AiCouncilReport> {
  const dbMatch = await getMatchById(eventId);
  const match = dbMatch ?? options?.match;
  if (!match) {
    throw new Error("Utakmica nije pronađena u bazi.");
  }
  const [historyMatches, syncStatus] = await Promise.all([
    getFinishedMatchesSince(HTFT_HISTORY_START),
    getSyncStatusInfo(),
  ]);
  const index = buildHistoryFeatureIndex(historyMatches, match.kickoffIso);
  const computed = predictMatchFromIndex(
    match,
    index,
    syncStatus.activeThreshold,
  );
  const prediction =
    !computed.skip && computed.bestPick
      ? computed
      : (options?.prediction ?? computed);
  return runHtFtAiCouncil(match, prediction, forceRefresh, options?.userApiKey);
}

export async function runAndPersistBacktest(): Promise<BacktestResult> {
  const finished = await getFinishedMatchesSince(HTFT_HISTORY_START);
  const result = runChronologicalBacktest(finished);
  await saveBacktestResult(result);
  return result;
}
