import type { BookOdds, Odds } from "./calculationEngine";

export type Fair1X2 = {
  home: number;
  draw: number;
  away: number;
  overround: number;
  /** Estimated Shin insider-trading fraction z (higher when longshots carry extra margin). */
  z: number;
};

const SHARP_BOOKS = ["pinnacle", "betfair", "smarkets", "matchbook", "sbobet"];

function isValidPrice(v: number | undefined): v is number {
  return typeof v === "number" && Number.isFinite(v) && v > 1.01 && v < 1000;
}

/**
 * Removes bookmaker margin from 1X2 odds using Shin's (1993) method.
 * Falls back to proportional normalization if the odds are degenerate.
 */
export function shinProbabilities(home: number, draw: number, away: number): Fair1X2 | null {
  if (!isValidPrice(home) || !isValidPrice(draw) || !isValidPrice(away)) return null;
  const q = [1 / home, 1 / draw, 1 / away];
  const overround = (q[0] ?? 0) + (q[1] ?? 0) + (q[2] ?? 0);
  if (overround <= 1) {
    return {
      home: (q[0] ?? 0) / overround,
      draw: (q[1] ?? 0) / overround,
      away: (q[2] ?? 0) / overround,
      overround,
      z: 0,
    };
  }

  const probsAt = (z: number) =>
    q.map((qi) => {
      const term = z * z + (4 * (1 - z) * qi * qi) / overround;
      return (Math.sqrt(Math.max(0, term)) - z) / (2 * (1 - z));
    });

  let lo = 0;
  let hi = 0.4;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    const sum = probsAt(mid).reduce((s, p) => s + p, 0);
    if (sum > 1) lo = mid;
    else hi = mid;
  }

  const z = (lo + hi) / 2;
  const ps = probsAt(z);
  const sum = ps.reduce((s, p) => s + p, 0);
  if (!Number.isFinite(sum) || sum <= 0) return null;

  return {
    home: (ps[0] ?? 0) / sum,
    draw: (ps[1] ?? 0) / sum,
    away: (ps[2] ?? 0) / sum,
    overround,
    z,
  };
}

/**
 * Margin-weighted 1X2 consensus across multiple bookmakers.
 * Lower-margin and sharp books receive higher weight automatically.
 */
export function weightedConsensusOdds(
  books: BookOdds[],
): (Pick<Odds, "home" | "draw" | "away"> & { bookCount: number; averageMargin: number }) | null {
  let wSum = 0;
  let pH = 0;
  let pD = 0;
  let pA = 0;
  let marginSum = 0;
  let bookCount = 0;

  for (const book of books) {
    const h = book.odds.home;
    const d = book.odds.draw;
    const a = book.odds.away;
    if (!isValidPrice(h) || !isValidPrice(d) || !isValidPrice(a)) continue;
    const fair = shinProbabilities(h, d, a);
    if (!fair) continue;

    const margin = Math.max(0.01, fair.overround - 1);
    const name = book.name.toLowerCase();
    const sharpBoost = SHARP_BOOKS.some((s) => name.includes(s)) ? 1.8 : 1;
    const weight = sharpBoost / margin;

    wSum += weight;
    pH += weight * fair.home;
    pD += weight * fair.draw;
    pA += weight * fair.away;
    marginSum += margin;
    bookCount += 1;
  }

  if (!bookCount || wSum <= 0) return null;

  return {
    home: Math.round((wSum / pH) * 100) / 100,
    draw: Math.round((wSum / pD) * 100) / 100,
    away: Math.round((wSum / pA) * 100) / 100,
    bookCount,
    averageMargin: Math.round((marginSum / bookCount) * 10000) / 100,
  };
}

/**
 * Returns margin-weighted sharp-book 1X2 odds when 2+ valid bookmakers exist,
 * preserving O/U and BTTS lines from `base`.
 */
export function resolveConsensusOdds(
  base: Odds,
  books?: BookOdds[],
): { odds: Odds; bookCount: number; consensusApplied: boolean } {
  if (!books || books.length < 2) {
    return { odds: base, bookCount: books?.length ?? 0, consensusApplied: false };
  }
  const cons = weightedConsensusOdds(books);
  if (!cons || cons.bookCount < 2) {
    return { odds: base, bookCount: cons?.bookCount ?? books.length, consensusApplied: false };
  }
  return {
    odds: {
      ...base,
      home: cons.home,
      draw: cons.draw,
      away: cons.away,
    },
    bookCount: cons.bookCount,
    consensusApplied: true,
  };
}

/**
 * Closing Line Value (CLV): positive means the taken/opening price beat the fair closing price.
 */
export function closingLineValue(
  openingOdd: number,
  fairClosingProbability: number,
): number | null {
  if (!isValidPrice(openingOdd) || !Number.isFinite(fairClosingProbability)) return null;
  if (fairClosingProbability <= 0 || fairClosingProbability >= 1) return null;
  return openingOdd * fairClosingProbability - 1;
}

export type OddsMove = {
  side: "home" | "draw" | "away";
  deltaProbability: number;
  isSteamMove: boolean;
};

/**
 * Detects meaningful implied-probability shifts between opening and current 1X2 odds.
 */
export function detectOddsMove(
  opening: Pick<Odds, "home" | "draw" | "away">,
  current: Pick<Odds, "home" | "draw" | "away">,
  threshold = 0.04,
): OddsMove[] {
  const openFair = shinProbabilities(opening.home, opening.draw, opening.away);
  const currFair = shinProbabilities(current.home, current.draw, current.away);
  if (!openFair || !currFair) return [];

  const sides: ("home" | "draw" | "away")[] = ["home", "draw", "away"];
  return sides.map((side) => {
    const deltaProbability = Math.round((currFair[side] - openFair[side]) * 10000) / 10000;
    return {
      side,
      deltaProbability,
      isSteamMove: Math.abs(deltaProbability) >= threshold,
    };
  });
}
