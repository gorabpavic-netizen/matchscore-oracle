import { readAiSettings } from "@/lib/aiAssistant";
import type {
  AiCouncilReport,
  BacktestResult,
  HtFtDashboardResponse,
  HtFtMatchRecord,
  HtFtPrediction,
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

function getStoredGeminiKey(): string | undefined {
  try {
    const ai = readAiSettings();
    const k = ai.key.trim();
    if ((ai.provider === "gemini" || k.startsWith("AIza")) && /^[\w.-]{20,300}$/.test(k)) {
      return k;
    }
  } catch {
    // Ignore blocked storage
  }
  return undefined;
}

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

export async function lockHtFtPick(
  eventId: string,
  match?: HtFtMatchRecord,
  prediction?: HtFtPrediction,
): Promise<LockedHtFtPick> {
  return lockHtFtPickFn({
    data: {
      eventId,
      ...(match ? { match } : {}),
      ...(prediction ? { prediction } : {}),
    },
  });
}

export async function requestHtFtAiCouncil(
  eventId: string,
  forceRefresh = false,
  match?: HtFtMatchRecord,
  prediction?: HtFtPrediction,
): Promise<AiCouncilReport> {
  const userApiKey = getStoredGeminiKey();
  return requestHtFtAiCouncilFn({
    data: {
      eventId,
      forceRefresh,
      ...(userApiKey ? { userApiKey } : {}),
      ...(match ? { match } : {}),
      ...(prediction ? { prediction } : {}),
    },
  });
}

export async function runHtFtBacktest(): Promise<BacktestResult> {
  return runHtFtBacktestFn();
}
