import type {
  AiCouncilReport,
  BacktestResult,
  HtFtMatchRecord,
  LockedHtFtPick,
  SyncStatusInfo,
} from "../model/types";

export const HTFT_HISTORY_START = "2026-01-01";
export const HTFT_DEFAULT_THRESHOLD = 0.18;

interface MemoryStoreShape {
  matches: Record<string, HtFtMatchRecord>;
  councils: Record<string, AiCouncilReport>;
  lockedPicks: Record<string, LockedHtFtPick>;
  meta: Record<string, string>;
  backtest: BacktestResult | null;
}

const memoryStore: MemoryStoreShape = {
  matches: {},
  councils: {},
  lockedPicks: {},
  meta: {},
  backtest: null,
};

export async function upsertMatches(records: HtFtMatchRecord[]): Promise<void> {
  for (const r of records) {
    memoryStore.matches[r.eventId] = r;
  }
}

export async function getMatchById(eventId: string): Promise<HtFtMatchRecord | null> {
  return memoryStore.matches[eventId] ?? null;
}

export async function getMatchesByDates(dates: string[]): Promise<HtFtMatchRecord[]> {
  if (dates.length === 0) return [];
  const set = new Set(dates);
  return Object.values(memoryStore.matches)
    .filter((m) => set.has(m.dateZagreb))
    .sort((a, b) => a.kickoffIso.localeCompare(b.kickoffIso));
}

export async function getFinishedMatchesSince(fromDateZagreb: string): Promise<HtFtMatchRecord[]> {
  return Object.values(memoryStore.matches)
    .filter((m) => m.statusKind === "finished" && m.dateZagreb >= fromDateZagreb)
    .sort((a, b) => a.kickoffIso.localeCompare(b.kickoffIso));
}

export async function getMeta(key: string): Promise<string | null> {
  return memoryStore.meta[key] ?? null;
}

export async function setMeta(key: string, value: string): Promise<void> {
  memoryStore.meta[key] = value;
}

export async function getCouncilByEventId(eventId: string): Promise<AiCouncilReport | null> {
  const hit = memoryStore.councils[eventId];
  return hit && hit.status === "ok" ? hit : null;
}

export async function getCouncilsByEventIds(
  eventIds: string[],
): Promise<Map<string, AiCouncilReport>> {
  const map = new Map<string, AiCouncilReport>();
  for (const id of eventIds) {
    const hit = memoryStore.councils[id];
    if (hit && hit.status === "ok") {
      map.set(id, hit);
    }
  }
  return map;
}

export async function saveCouncilReport(report: AiCouncilReport): Promise<void> {
  memoryStore.councils[report.eventId] = report;
}

export async function upsertLockedPick(pick: LockedHtFtPick): Promise<void> {
  memoryStore.lockedPicks[pick.eventId] = pick;
}

export async function getAllLockedPicks(): Promise<LockedHtFtPick[]> {
  return Object.values(memoryStore.lockedPicks).sort((a, b) =>
    b.kickoffIso.localeCompare(a.kickoffIso),
  );
}

export async function saveBacktestResult(res: BacktestResult): Promise<void> {
  memoryStore.backtest = res;
  await setMeta("backtest_latest", JSON.stringify(res));
  await setMeta("active_threshold", String(res.calibratedThreshold));
}

export async function getStoredBacktestResult(): Promise<BacktestResult | null> {
  if (memoryStore.backtest) return memoryStore.backtest;
  const raw = await getMeta("backtest_latest");
  if (!raw) return null;
  try {
    return JSON.parse(raw) as BacktestResult;
  } catch {
    return null;
  }
}

export async function getSyncStatusInfo(): Promise<SyncStatusInfo> {
  const cursor = (await getMeta("history_cursor_date")) ?? HTFT_HISTORY_START;
  const completeThrough = (await getMeta("history_complete_through")) ?? "";
  const lastDaily = await getMeta("last_daily_refresh_iso");
  const thresholdRaw = await getMeta("active_threshold");
  const activeThreshold = thresholdRaw ? Number(thresholdRaw) : HTFT_DEFAULT_THRESHOLD;

  const all = Object.values(memoryStore.matches);
  const totalStoredMatches = all.length;
  const finishedWithHtCount = all.filter((m) => m.statusKind === "finished" && m.htKnown).length;

  return {
    historyStartDate: HTFT_HISTORY_START,
    historyCursorDate: cursor,
    historyCompleteThroughDate: completeThrough,
    totalStoredMatches,
    finishedWithHtCount,
    lastDailyRefreshIso: lastDaily,
    activeThreshold: Number.isFinite(activeThreshold) ? activeThreshold : HTFT_DEFAULT_THRESHOLD,
  };
}
