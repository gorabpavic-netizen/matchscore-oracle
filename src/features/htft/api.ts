import type {
  AiCouncilReport,
  BacktestResult,
  HtFtDashboardResponse,
  LockedHtFtPick,
} from "./model/types";
import {
  getHtFtDashboardFn,
  hydrateHtFtDayFn,
  hydrateHtFtMatchFn,
  lockHtFtPickFn,
  requestHtFtAiCouncilFn,
  runHtFtBacktestFn,
  syncHtFtHistoryFn,
} from "./htft.functions";

export async function fetchHtFtDashboard(forceRefresh = false): Promise<HtFtDashboardResponse> {
  return getHtFtDashboardFn({ data: { forceRefresh } });
}

export async function syncHtFtHistoryBatch(batchDays = 5): Promise<{
  fetchedDates: string[];
  matchesSaved: number;
  summariesFetched: number;
  done: boolean;
}> {
  return syncHtFtHistoryFn({ data: { batchDays } });
}

export async function hydrateHtFtDay(dateZagreb: string): Promise<{
  teamsHydrated: number;
  matchesEnriched: number;
}> {
  return hydrateHtFtDayFn({ data: { dateZagreb } });
}

export async function hydrateHtFtMatch(eventId: string): Promise<{
  teamsHydrated: number;
  matchesEnriched: number;
}> {
  return hydrateHtFtMatchFn({ data: { eventId } });
}

export async function lockHtFtPick(eventId: string): Promise<LockedHtFtPick> {
  return lockHtFtPickFn({ data: { eventId } });
}

export async function requestHtFtAiCouncil(
  eventId: string,
  forceRefresh = false,
): Promise<AiCouncilReport> {
  return requestHtFtAiCouncilFn({ data: { eventId, forceRefresh } });
}

export async function runHtFtBacktest(): Promise<BacktestResult> {
  return runHtFtBacktestFn();
}
