import { readAiSettings } from "@/lib/aiAssistant";
import type {
  AiCouncilReport,
  BacktestResult,
  HtFtDashboardResponse,
  HtFtMatchRecord,
  HtFtPrediction,
  LockedHtFtPick,
} from "./model/types";

function getStoredGeminiKey(): string | undefined {
  try {
    const ai = readAiSettings();
    const k = ai.key.trim();
    if (
      (ai.provider === "gemini" || k.startsWith("AIza")) &&
      /^[\w.-]{20,300}$/.test(k)
    ) {
      return k;
    }
  } catch {
    // Ignore blocked storage
  }
  return undefined;
}

async function callHtFtApi<T>(route: string, body: unknown): Promise<T> {
  const res = await fetch(route, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ data: body }),
  });
  const payload = (await res.json().catch(() => ({}))) as T & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(payload.error || `Greška poslužitelja (${res.status})`);
  }
  return payload;
}

export async function fetchHtFtDashboard(
  forceRefresh = false,
): Promise<HtFtDashboardResponse> {
  return callHtFtApi<HtFtDashboardResponse>("/api/htft/dashboard", {
    forceRefresh,
  });
}

export async function syncHtFtHistoryBatch(batchDays = 5): Promise<{
  fetchedDates: string[];
  matchesSaved: number;
  summariesFetched: number;
  done: boolean;
}> {
  return callHtFtApi("/api/htft/sync-history", { batchDays });
}

export async function hydrateHtFtDay(dateZagreb: string): Promise<{
  teamsHydrated: number;
  matchesEnriched: number;
}> {
  return callHtFtApi("/api/htft/hydrate-day", { dateZagreb });
}

export async function hydrateHtFtMatch(eventId: string): Promise<{
  teamsHydrated: number;
  matchesEnriched: number;
}> {
  return callHtFtApi("/api/htft/hydrate-match", { eventId });
}

export async function lockHtFtPick(
  eventId: string,
  match?: HtFtMatchRecord,
  prediction?: HtFtPrediction,
): Promise<LockedHtFtPick> {
  return callHtFtApi<LockedHtFtPick>("/api/htft/lock-pick", {
    eventId,
    ...(match ? { match } : {}),
    ...(prediction ? { prediction } : {}),
  });
}

export async function requestHtFtAiCouncil(
  eventId: string,
  forceRefresh = false,
  match?: HtFtMatchRecord,
  prediction?: HtFtPrediction,
): Promise<AiCouncilReport> {
  const userApiKey = getStoredGeminiKey();
  return callHtFtApi<AiCouncilReport>("/api/htft/ai-council", {
    eventId,
    forceRefresh,
    ...(userApiKey ? { userApiKey } : {}),
    ...(match ? { match } : {}),
    ...(prediction ? { prediction } : {}),
  });
}

export async function runHtFtBacktest(): Promise<BacktestResult> {
  return callHtFtApi<BacktestResult>("/api/htft/backtest", {});
}
