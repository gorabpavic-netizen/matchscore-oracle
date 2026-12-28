import { calculatePrediction, type Odds } from "./calculationEngine";
import type { Entry } from "./appData";

/**
 * Pre-match odds refresh.
 * Late prices hold more information than early ones (team news, line-ups, money), so a saved
 * prediction is recalculated from fresh odds about two hours before kick-off, and once more about
 * half an hour before. At most two extra requests per match.
 */
export const FIRST_WINDOW_MS = 2 * 60 * 60 * 1000;
export const FINAL_WINDOW_MS = 30 * 60 * 1000;
/** A refresh this close to the final window already counts as the final one. */
const FINAL_GAP_MS = 45 * 60 * 1000;

/** Only API-Football matches (numeric ids) can be looked up again by id. */
export function refreshable(e: Entry): boolean {
  return /^\d+$/.test(e.matchId ?? "") && Boolean(e.kickoff) && !e.actual;
}

/** True when this saved prediction should get fresh odds now. */
export function dueForRefresh(e: Entry, now: number): boolean {
  if (!refreshable(e)) return false;
  const kickoff = Date.parse(e.kickoff ?? "");
  if (!Number.isFinite(kickoff)) return false;
  const left = kickoff - now;
  if (left <= 0 || left > FIRST_WINDOW_MS) return false;
  if (!e.refreshedAt) return true;
  const last = Date.parse(e.refreshedAt);
  if (!Number.isFinite(last)) return true;
  return left <= FINAL_WINDOW_MS && kickoff - last > FINAL_GAP_MS;
}

/** Prices that differ by less than this are treated as unchanged. */
const SAME_PRICE = 0.005;
export function oddsChanged(a: Odds, b: Odds): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)] as (keyof Odds)[]);
  for (const k of keys) {
    const x = a[k],
      y = b[k];
    if (x === undefined || y === undefined) {
      if (x !== y) return true;
      continue;
    }
    if (Math.abs(x - y) > SAME_PRICE) return true;
  }
  return false;
}

export type RefreshOutcome = {
  entry: Entry;
  /** The predicted score moved, e.g. "2-1" → "1-1". */
  scoreChanged: boolean;
  before: string;
  after: string;
};

const scoreOf = (e: Entry) => `${e.result.predictedScore.home}-${e.result.predictedScore.away}`;

/**
 * Applies fresh odds to a saved prediction and recalculates it.
 * Estimated odds (from team form, not bookmakers) never replace real bookmaker prices.
 * The first prices are kept in openingOdds so the change stays visible.
 */
export function applyFreshOdds(
  e: Entry,
  fresh: Odds | null,
  estimated: boolean,
  now: number,
): RefreshOutcome {
  const stamp = new Date(now).toISOString();
  const before = scoreOf(e);
  const wasEstimated = Boolean(e.options.estimated);
  const usable = fresh && (!estimated || wasEstimated);
  if (!usable || !oddsChanged(e.odds, fresh)) {
    const entry = { ...e, refreshedAt: stamp };
    return { entry, scoreChanged: false, before, after: before };
  }
  const options = {
    ...e.options,
    ...(e.league ? { league: e.league } : {}),
  };
  // Fresh provider prices replace old display estimates, including their provenance.
  delete options.estimatedMarkets;
  if (estimated) options.estimated = true;
  else delete options.estimated;
  const entry: Entry = {
    ...e,
    odds: fresh,
    options,
    result: calculatePrediction(fresh, options),
    openingOdds: e.openingOdds ?? e.odds,
    refreshedAt: stamp,
  };
  const after = scoreOf(entry);
  return { entry, scoreChanged: before !== after, before, after };
}
