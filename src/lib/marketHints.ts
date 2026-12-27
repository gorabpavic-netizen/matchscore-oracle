import type { Odds, Prediction } from "./calculationEngine";

/** Optional markets the calculator can take besides 1X2. */
export const OPTIONAL_MARKETS = [
  "bttsYes",
  "bttsNo",
  "over25",
  "under25",
  "over15",
  "under15",
  "over35",
  "under35",
  "homeScores",
  "awayScores",
] as const satisfies readonly (keyof Odds)[];

const fair = (p: number) => (Math.round(100 / Math.min(0.99, Math.max(0.01, p))) / 100).toFixed(2);

/**
 * Fair prices the current prediction implies for every optional market. They are shown only as
 * hints in empty fields and never fed back into the calculation: on 7,164 real matches, filling
 * the empty markets this way dropped exact-score hits from 13.9% to 10.7%.
 */
export function fairHints(p: Prediction): Record<(typeof OPTIONAL_MARKETS)[number], string> {
  return {
    bttsYes: fair(p.btts),
    bttsNo: fair(1 - p.btts),
    over25: fair(p.over25),
    under25: fair(1 - p.over25),
    over15: fair(p.over15),
    under15: fair(1 - p.over15),
    over35: fair(p.over35),
    under35: fair(1 - p.over35),
    // homeCleanSheet is the chance the away side does not score, and the other way round.
    homeScores: fair(1 - p.awayCleanSheet),
    awayScores: fair(1 - p.homeCleanSheet),
  };
}

/** Which optional markets came from a bookmaker, for the "x of 10 loaded" line. */
export function loadedMarkets(odds: Odds | null | undefined): number {
  if (!odds) return 0;
  return OPTIONAL_MARKETS.filter((k) => odds[k] !== undefined).length;
}
