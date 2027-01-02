import { resolveLeagueProfile } from "./leagueProfiles";
import { resolveConsensusOdds, shinProbabilities } from "./marketSharpness";

/** Client-only statistical model. No prediction service or historical training data. */
export type Odds = {
  home: number;
  draw: number;
  away: number;
  bttsYes?: number;
  bttsNo?: number;
  over25?: number;
  under25?: number;
  over15?: number;
  under15?: number;
  over35?: number;
  under35?: number;
  homeScores?: number;
  awayScores?: number;
};
/** One bookmaker's prices for one match. */
export type BookOdds = { name: string; odds: Partial<Odds> };
export type AdvancedStats = {
  homeXg?: number;
  awayXg?: number;
  homeXga?: number;
  awayXga?: number;
  homeShots?: number;
  awayShots?: number;
  h2h?: string;
};
export type MatchContext = {
  homeMissing?: boolean;
  awayMissing?: boolean;
  derby?: boolean;
  final?: boolean;
  homeManager?: boolean;
  awayManager?: boolean;
  homeFatigue?: boolean;
  awayFatigue?: boolean;
  fatigue?: boolean;
  weather?: boolean;
};
export type CalibrationProfile = {
  /** Log-loss-fitted probability temperature (1.0 = neutral, >1 flattens, <1 sharpens). */
  temperature: number;
  /** Residual Dixon–Coles low-score rho tweak learned from settled draws (bounded [-0.04, 0.04]). */
  rhoAdjust: number;
  /** Number of settled real matches behind this calibration. */
  sampleSize: number;
  /** True when sampleSize is large enough for calibration to activate safely. */
  active: boolean;
};

export type ModelOptions = {
  stats?: AdvancedStats;
  context?: MatchContext;
  /** Optional league name or id (e.g. "Bundesliga", "Serie A", "SuperSport HNL"). */
  league?: string;
  /** True when the odds were derived from team goal averages because no bookmaker odds exist. */
  estimated?: boolean;
  /** Model-derived display prices are not independent evidence. 1X2 remains the base prior. */
  estimatedMarkets?: (keyof Odds)[];
  /** Optional multi-bookmaker quotes; automatically upgrades 1X2 anchor via margin-weighted consensus. */
  books?: BookOdds[];
  /** Score selection mode: "aligned" blends OUTCOME_WEIGHT, "pure" selects max-probability cell. */
  scoreMode?: "aligned" | "pure";
  /** Optional closed-loop calibration profile fitted from settled History entries. */
  calibration?: CalibrationProfile;
};

/**
 * Conservative, bounded proxy converting shots on target per match into expected goals
 * ONLY when real xG/xGA inputs are missing. Typical conversion sits around 0.30 goals/SoT.
 */
export function shotsToXgProxy(shotsOnTarget: number, leagueAvg = 1.35): number {
  const clamped = Math.max(0, Math.min(20, shotsOnTarget));
  const raw = clamped * 0.3;
  // Shrink gently toward league average so extreme single-stat inputs never explode.
  return Math.max(0.25, Math.min(3.8, raw * 0.78 + leagueAvg * 0.22));
}
export function parseH2H(
  text: string,
): { home: number; away: number; count: number; draws: number } | null {
  if (!text.trim()) return null;
  const tokens = text.split(",");
  if (tokens.length > 5)
    throw new Error("Enter at most 5 H2H results, home-first, separated by commas.");
  const scores = tokens.map((token) => {
    const match = /^\s*(\d{1,2})\s*[-–:]\s*(\d{1,2})\s*$/.exec(token);
    if (!match || Number(match[1]) > 20 || Number(match[2]) > 20)
      throw new Error(
        "H2H format: 2-1, 1-1, 3-0. Use the current home team first in every result.",
      );
    return [Number(match[1]), Number(match[2])];
  });
  return {
    home: scores.reduce((s, c) => s + (c[0] ?? 0), 0) / scores.length,
    away: scores.reduce((s, c) => s + (c[1] ?? 0), 0) / scores.length,
    count: scores.length,
    draws: scores.filter((c) => c[0] === c[1]).length / scores.length,
  };
}
export function adjustedLambdas(
  home: number,
  away: number,
  options: ModelOptions = {},
): { home: number; away: number } {
  const stats = options.stats ?? {},
    context = options.context ?? {};
  for (const [key, value] of Object.entries(stats))
    if (
      key !== "h2h" &&
      value !== undefined &&
      (typeof value !== "number" ||
        !Number.isFinite(value) ||
        value < 0 ||
        value > (key.includes("Shots") ? 40 : 10))
    )
      throw new Error("Advanced stats must be 0–10 goals or 0–40 shots on target.");
  const profile = options.league ? resolveLeagueProfile(options.league) : null;
  const leagueAvgHome = profile ? profile.avgHomeGoals : TYPICAL_HOME;
  const leagueAvgAway = profile ? profile.avgAwayGoals : TYPICAL_AWAY;
  if (stats.homeXg !== undefined) {
    // Use geometric mean when opponent xGA is provided to avoid inflating expected goals
    // and avoid double-counting home advantage already present in home/away splits.
    const rawHome =
      stats.awayXga !== undefined
        ? Math.sqrt(Math.max(0.01, stats.homeXg * Math.max(0.01, stats.awayXga)))
        : stats.homeXg;
    const targetHome = Math.min(leagueAvgHome * 3.5, Math.max(0.1, rawHome));
    home = 0.65 * targetHome + 0.35 * home;
  } else if (stats.homeShots !== undefined) {
    const proxy = shotsToXgProxy(stats.homeShots, leagueAvgHome);
    home = 0.25 * proxy + 0.75 * home;
  }
  if (stats.awayXg !== undefined) {
    const rawAway =
      stats.homeXga !== undefined
        ? Math.sqrt(Math.max(0.01, stats.awayXg * Math.max(0.01, stats.homeXga)))
        : stats.awayXg;
    const targetAway = Math.min(leagueAvgAway * 3.5, Math.max(0.1, rawAway));
    away = 0.65 * targetAway + 0.35 * away;
  } else if (stats.awayShots !== undefined) {
    const proxy = shotsToXgProxy(stats.awayShots, leagueAvgAway);
    away = 0.25 * proxy + 0.75 * away;
  }
  const h2h = parseH2H(stats.h2h ?? "");
  if (h2h) {
    // Scale H2H weight gently with sample size (max 20% at 5 matches).
    const h2hWeight = Math.min(0.2, 0.05 * h2h.count);
    home = (1 - h2hWeight) * home + h2hWeight * h2h.home;
    away = (1 - h2hWeight) * away + h2hWeight * h2h.away;
  }
  if (context.homeMissing) home *= 0.85;
  if (context.awayMissing) away *= 0.85;
  if (context.homeManager) home *= 1.05;
  if (context.awayManager) away *= 1.05;
  if (context.homeFatigue || context.fatigue) home *= 0.92;
  if (context.awayFatigue || context.fatigue) away *= 0.92;
  // Derbies empirically tend to be slightly tighter and lower-scoring, not +20% goal fests.
  const common =
    (context.derby ? 0.94 : 1) * (context.final ? 0.9 : 1) * (context.weather ? 0.92 : 1);
  return {
    home: Math.max(0.01, Math.min(10, home * common)),
    away: Math.max(0.01, Math.min(10, away * common)),
  };
}
export function confidenceMetrics(
  odds: Odds,
  fitError: number,
  stats: AdvancedStats = {},
  context: MatchContext = {},
  unreliable = false,
): { overround: number; consistency: number; completeness: number; score: number } {
  const overround = 1 / odds.home + 1 / odds.draw + 1 / odds.away;
  const completeMarkets = [odds.bttsYes, odds.bttsNo, odds.over25, odds.under25].every(
    (v) => v !== undefined,
  );
  const xg = [stats.homeXg, stats.awayXg, stats.homeXga, stats.awayXga].every(
    (v) => v !== undefined,
  );
  const h2h = Boolean(parseH2H(stats.h2h ?? ""));
  const raw =
    25 +
    (completeMarkets ? 15 : 0) +
    (xg ? 20 : 0) +
    (h2h ? 10 : 0) +
    (Object.values(context).some(Boolean) ? 10 : 0) +
    (overround < 1.1 ? 10 : 0) +
    (completeMarkets && fitError < 0.07 ? 10 : 0);
  // Estimated or contradictory odds are not market evidence, however neatly the model fits them.
  const score = unreliable ? Math.min(raw, 35) : raw;
  return {
    overround,
    consistency: Math.max(0, 1 - fitError / 0.2),
    completeness: (25 + (completeMarkets ? 15 : 0) + (xg ? 20 : 0) + (h2h ? 10 : 0)) / 70,
    score,
  };
}

export type Score = { home: number; away: number; probability: number };
export type Prediction = {
  matrix: Score[];
  /** Best pick: weighs the exact score together with the outcome (1/X/2) it implies. */
  predictedScore: Score;
  /** Expected goals of the final distribution, so they always agree with the shown chances. */
  expectedHome: number;
  expectedAway: number;
  lambdaHome: number;
  lambdaAway: number;
  homeWin: number;
  draw: number;
  awayWin: number;
  btts: number;
  over25: number;
  over15: number;
  over35: number;
  homeCleanSheet: number;
  awayCleanSheet: number;
  confidence: number;
  confidenceDetails: ReturnType<typeof confidenceMetrics>;
  marketLambdaHome: number;
  marketLambdaAway: number;
  h2h: ReturnType<typeof parseH2H>;
  fitError: number;
  tailMass: number;
  warnings: string[];
  topScores: Score[];
  models: { name: string; weight: number; topScores: Score[] }[];
  firstScorerHome: number;
  /** Highest-probability exact score cell ignoring OUTCOME_WEIGHT. */
  pureBestScore?: Score;
  /** True when multi-bookmaker margin-weighted consensus replaced single-book 1X2 odds. */
  consensusApplied?: boolean;
  /** Number of valid bookmakers included in consensus (when available). */
  consensusBookCount?: number;
  /** True when a settled-History CalibrationProfile adjusted the distribution. */
  calibrationApplied?: boolean;
};
export const WARNINGS = {
  estimated: {
    en: "No bookmaker odds were available. Model estimates are less reliable, especially without team statistics.",
    hr: "Kvote kladionica nisu bile dostupne. Procjene modela manje su pouzdane, osobito bez statistike timova.",
  },
  disagree: {
    en: "These markets disagree. Treat the prediction with extra caution.",
    hr: "Unesene kvote se međusobno ne slažu. Budite dodatno oprezni s prognozom.",
  },
  shots: {
    en: "Shots on target were used as a bounded xG proxy because xG/xGA values were missing.",
    hr: "Udarci u okvir korišteni su kao ograničena xG procjena jer pravi xG/xGA nedostaju.",
  },
} as const;
export const ENSEMBLE_WEIGHTS = [0.35, 0.3, 0.25, 0.1] as const;
const EPS = 1e-12;
export function removeMargin(odds: number[]): number[] {
  if (!odds.length || odds.some((x) => !Number.isFinite(x) || x < 1.01 || x > 100))
    throw new Error("Odds must be between 1.01 and 100.");
  const raw = odds.map((x) => 1 / x);
  // Power method: bookmakers load more margin on longshots, so dividing everything equally
  // understates favourites. Find k where the powered probabilities sum to one.
  let low = 0.2,
    high = 5;
  for (let i = 0; i < 60; i++) {
    const k = (low + high) / 2;
    if (raw.reduce((sum, p) => sum + Math.pow(p, k), 0) > 1) low = k;
    else high = k;
  }
  return normalize(raw.map((p) => Math.pow(p, high)));
}
export function poisson(k: number, lambda: number): number {
  let p = Math.exp(-lambda);
  for (let i = 1; i <= k; i++) p *= lambda / i;
  return p;
}
/** Canonical DC signs preserve mass and marginals (unlike the two minus signs in the brief). */
export function dixonColesFactor(
  h: number,
  a: number,
  lh: number,
  la: number,
  rho = -0.13,
): number {
  if (h === 0 && a === 0) return Math.max(0, 1 - lh * la * rho);
  if (h === 1 && a === 0) return Math.max(0, 1 + la * rho);
  if (h === 0 && a === 1) return Math.max(0, 1 + lh * rho);
  if (h === 1 && a === 1) return Math.max(0, 1 - rho);
  return 1;
}
function normalize(xs: number[]): number[] {
  const s = xs.reduce((a, b) => a + b, 0);
  return xs.map((x) => x / Math.max(s, EPS));
}
/** Scores up to 10 goals are modelled; the 7x7 heatmap shows only a part of them. */
const SIZE = 11;
const cells = Array.from({ length: SIZE * SIZE }, (_, i) => ({
  home: Math.floor(i / SIZE),
  away: i % SIZE,
}));
/** Weak low-score dependence: the classic -0.13 fitted 9,131 real matches worst of the values tried. */
const RHO = -0.02;
/** How much the implied outcome counts next to the exact score; tuned on real results. */
export const OUTCOME_WEIGHT = 0.12;
function poissonVector(lambda: number): number[] {
  const values = [Math.exp(-lambda)];
  for (let i = 1; i < SIZE; i++) values.push(((values[i - 1] ?? 0) * lambda) / i);
  return values;
}
function distribution(lh: number, la: number, dc = false, baseRho = RHO): number[] {
  const hs = poissonVector(lh),
    as = poissonVector(la);
  // Bound negative rho so all low-score correction factors remain nonnegative.
  const rho = Math.max(baseRho, -0.99 / Math.max(lh, la));
  return normalize(
    cells.map(
      (c) =>
        (hs[c.home] ?? 0) *
        (as[c.away] ?? 0) *
        (dc ? dixonColesFactor(c.home, c.away, lh, la, rho) : 1),
    ),
  );
}
type Constraint = {
  test: (h: number, a: number) => boolean;
  target: number;
  weight: number;
  /** Goal markets may be left out when they contradict the 1X2 odds. */
  optional?: boolean;
};
function total(ps: number[], test: Constraint["test"]): number {
  return cells.reduce((s, c, i) => s + (test(c.home, c.away) ? (ps[i] ?? 0) : 0), 0);
}
export function bayesianFusion(
  models: number[][],
  weights: readonly number[] = ENSEMBLE_WEIGHTS,
): number[] {
  if (
    models.length !== weights.length ||
    !models.length ||
    models.some((m) => m.length !== models[0]?.length)
  )
    throw new Error("Ensemble dimensions do not match.");
  const normalized = models.map(normalize);
  const w = normalize([...weights]);
  return normalize(
    (normalized[0] ?? []).map((_, i) => {
      const arithmetic = normalized.reduce((s, m, j) => s + (w[j] ?? 0) * (m[i] ?? 0), 0);
      const geometric = Math.exp(
        normalized.reduce((s, m, j) => s + (w[j] ?? 0) * Math.log(Math.max(m[i] ?? 0, EPS)), 0),
      );
      // Bayesian agreement likelihood: consensus is retained, model-specific outliers dampened.
      return arithmetic * Math.pow(geometric / Math.max(arithmetic, EPS), 0.25);
    }),
  );
}
/** Rescale a distribution until its totals match the market. 1X2 goes last so it holds exactly. */
function matchMarkets(ps: number[], constraints: Constraint[]): number[] {
  const active = constraints.filter((c) => c.weight > 0).reverse();
  let current = ps;
  for (let round = 0; round < 25; round++) {
    let change = 0;
    for (const c of active) {
      const p = total(current, c.test);
      if (c.weight >= 1) change = Math.max(change, Math.abs(p - c.target));
      const strength = c.weight >= 1 ? 1 : 0.5;
      const inside = Math.pow(c.target / Math.max(p, EPS), strength);
      const outside = Math.pow((1 - c.target) / Math.max(1 - p, EPS), strength);
      current = normalize(
        current.map((v, i) => {
          const cell = cells[i];
          return cell && c.test(cell.home, cell.away) ? v * inside : v * outside;
        }),
      );
    }
    if (change < 1e-6) break;
  }
  return current;
}
const outcomeOf = (home: number, away: number) => (home > away ? 0 : home === away ? 1 : 2);
/**
 * The single likeliest score is 1-1 for most matches, even with a clear favourite. Counting the
 * outcome too keeps the exact-score hit rate and names the right outcome far more often.
 */
export function pickScore(scores: Score[], minGoals = 0): Score {
  const outcomes = [0, 0, 0];
  for (const s of scores) {
    const i = outcomeOf(s.home, s.away);
    outcomes[i] = (outcomes[i] ?? 0) + s.probability;
  }
  const value = (s: Score) =>
    s.probability + OUTCOME_WEIGHT * (outcomes[outcomeOf(s.home, s.away)] ?? 0);
  return scores
    .filter((s) => s.home + s.away >= minGoals)
    .reduce((best, s) => (value(s) > value(best) ? s : best));
}
/**
 * The likeliest single score of a high-scoring match still looks modest (2-0, 2-1), because the
 * goals spread over many scores. When the market itself is this sure of four or more goals, only
 * scores with that many goals are considered. Checked on 21,199 real matches: in the 351 that
 * qualify, 62% really had four or more goals and the outcome hit rate stays the same.
 */
const HIGH_SCORING_CERTAINTY = 0.55;
/** Four or more goals merely likelier than not: too unsure for 4, but 2-0 would contradict it. */
const HIGH_SCORING_LIKELY = 0.5;
/** `over(n)` is the chance of more than n goals. */
export function goalFloor(over: (goals: number) => number): number {
  if (over(3) < HIGH_SCORING_LIKELY) return 0;
  if (over(3) < HIGH_SCORING_CERTAINTY) return 3;
  let floor = 4;
  while (floor < 8 && over(floor) >= HIGH_SCORING_CERTAINTY) floor++;
  return floor;
}
/** Real matches stay below this error 99.9% of the time; above it the odds contradict each other. */
const CONTRADICTION = 0.05;
/** Sharp gap between ensemble models on the home-win chance signals an anomaly (e.g. xG vs odds). */
const MODEL_SPREAD_ANOMALY = 0.25;
/** Chances of a complete market sum to a little over one; far off means a typo or a mixed-up price. */
function plausibleMargin(odds: number[]): boolean {
  const sum = odds.reduce((total, o) => total + 1 / o, 0);
  return sum > 0.96 && sum < 1.25;
}
/** Typical league total goals, used as a gentle anchor only when no goal odds are supplied. */
const PRIOR_TOTAL_GOALS = 2.7;
const PRIOR_WEIGHT = 0.025;
type MarketFit = { home: number; away: number; error: number };
/** Expected goals of both teams that come closest to all given markets. */
function fitMarkets(
  constraints: Constraint[],
  goalsPrior = false,
  priorTotal = PRIOR_TOTAL_GOALS,
): MarketFit {
  const weighted = constraints.map((c) => ({
    ...c,
    hit: cells.map((cell) => (c.test(cell.home, cell.away) ? 1 : 0)),
  }));
  const marketLoss = (lh: number, la: number) => {
    const hs = poissonVector(lh),
      as = poissonVector(la);
    const sums = weighted.map(() => 0);
    let mass = 0;
    for (let i = 0; i < cells.length; i++) {
      const p = (hs[Math.floor(i / SIZE)] ?? 0) * (as[i % SIZE] ?? 0);
      mass += p;
      for (let j = 0; j < weighted.length; j++)
        if (weighted[j]?.hit[i]) sums[j] = (sums[j] ?? 0) + p;
    }
    return weighted.reduce(
      (sum, c, j) => sum + c.weight * ((sums[j] ?? 0) / mass - c.target) ** 2,
      0,
    );
  };
  const loss = (lh: number, la: number) =>
    marketLoss(lh, la) + (goalsPrior ? PRIOR_WEIGHT * (lh + la - priorTotal) ** 2 : 0);
  let lh = 1.5,
    la = 1.2,
    best = Infinity;
  for (let h = 0.15; h <= 5.6; h += 0.45)
    for (let a = 0.15; a <= 5.6; a += 0.45) {
      const l = loss(h, a);
      if (l < best) {
        best = l;
        lh = h;
        la = a;
      }
    }
  for (let step = 0.2; step >= 0.001; step /= 2) {
    let improved = true;
    let rounds = 0;
    while (improved && rounds++ < 80) {
      improved = false;
      for (const [dh, da] of [
        [step, 0],
        [-step, 0],
        [0, step],
        [0, -step],
      ]) {
        const h = Math.max(0.05, Math.min(7, lh + (dh ?? 0))),
          a = Math.max(0.05, Math.min(7, la + (da ?? 0)));
        const l = loss(h, a);
        if (l < best) {
          best = l;
          lh = h;
          la = a;
          improved = true;
        }
      }
    }
  }
  const weight = constraints.reduce((sum, c) => sum + c.weight, 0);
  // Measure contradiction strictly against the market odds, never against the gentle goals prior.
  return { home: lh, away: la, error: Math.sqrt(marketLoss(lh, la) / weight) };
}
/**
 * Leaves out goal markets that contradict the match odds, one at a time, always the one whose
 * removal helps most. The 1X2 odds stay: they are the most reliable prices on offer.
 */
function withoutContradictions(
  constraints: Constraint[],
  priorTotal = PRIOR_TOTAL_GOALS,
): {
  constraints: Constraint[];
  fit: MarketFit;
  /** Error with every market included, so the removal does not hide how bad the input was. */
  inputError: number;
} {
  const onlyMatchOdds = (cs: Constraint[]) => cs.every((c) => !c.optional);
  let current = constraints;
  let fit = fitMarkets(current, onlyMatchOdds(current), priorTotal);
  const inputError = fit.error;
  while (fit.error > CONTRADICTION) {
    const options = current
      .filter((c) => c.optional)
      .map((dropped) => {
        const rest = current.filter((c) => c !== dropped);
        return { rest, fit: fitMarkets(rest, onlyMatchOdds(rest), priorTotal) };
      });
    if (!options.length) break;
    const best = options.reduce((a, b) => (b.fit.error < a.fit.error ? b : a));
    current = best.rest;
    fit = best.fit;
  }
  return { constraints: current, fit, inputError };
}
/**
 * Fair odds from season goal averages, for matches no bookmaker has priced. `played` is the
 * number of games behind the averages: few games pull the estimate towards a typical match.
 */
export function oddsFromAverages(a: {
  homeFor: number;
  homeAgainst: number;
  awayFor: number;
  awayAgainst: number;
  homePlayed: number;
  awayPlayed: number;
  /** True when averages are overall season stats (not home/away splits), so home advantage is applied symmetrically. */
  overall?: boolean;
}): Odds {
  const shrink = (value: number, typical: number, played: number) =>
    (value * played + typical * SHRINK_GAMES) / (played + SHRINK_GAMES);
  let lh: number;
  let la: number;
  if (a.overall) {
    const avg = (TYPICAL_HOME + TYPICAL_AWAY) / 2;
    const homeBoost = Math.sqrt(TYPICAL_HOME / TYPICAL_AWAY);
    lh =
      ((shrink(a.homeFor, avg, a.homePlayed) * shrink(a.awayAgainst, avg, a.awayPlayed)) / avg) *
      homeBoost;
    la =
      (shrink(a.awayFor, avg, a.awayPlayed) * shrink(a.homeAgainst, avg, a.homePlayed)) /
      avg /
      homeBoost;
  } else {
    lh =
      (shrink(a.homeFor, TYPICAL_HOME, a.homePlayed) *
        shrink(a.awayAgainst, TYPICAL_HOME, a.awayPlayed)) /
      TYPICAL_HOME;
    la =
      (shrink(a.awayFor, TYPICAL_AWAY, a.awayPlayed) *
        shrink(a.homeAgainst, TYPICAL_AWAY, a.homePlayed)) /
      TYPICAL_AWAY;
  }
  const ps = distribution(Math.min(6, Math.max(0.2, lh)), Math.min(6, Math.max(0.2, la)), true);
  const fair = (test: Constraint["test"]) =>
    Math.round(Math.min(100, Math.max(1.01, 1 / Math.max(total(ps, test), EPS))) * 100) / 100;
  return {
    home: fair((h, x) => h > x),
    draw: fair((h, x) => h === x),
    away: fair((h, x) => h < x),
    bttsYes: fair((h, x) => h > 0 && x > 0),
    bttsNo: fair((h, x) => h === 0 || x === 0),
    over25: fair((h, x) => h + x > 2),
    under25: fair((h, x) => h + x < 3),
  };
}
const TYPICAL_HOME = 1.52;
const TYPICAL_AWAY = 1.23;
const SHRINK_GAMES = 8;
/** Typical margin on a one-sided price, where the opposite odds are unknown. */
const ONE_SIDED_MARGIN = 1.05;
/** Applies mild probability temperature scaling (p^(1/T)) to a normalized matrix. */
function applyMatrixTemperature(ps: number[], temperature: number): number[] {
  const safeT = Math.max(0.75, Math.min(1.45, temperature));
  if (Math.abs(safeT - 1) < 1e-3) return ps;
  const invT = 1 / safeT;
  return normalize(ps.map((p) => Math.pow(Math.max(p, EPS), invT)));
}

/**
 * Extracts continuous Shin/power-implied expected goals directly from market odds
 * (1X2 + optional O/U and BTTS lines). Used by ExactScore and downstream modules.
 */
export function resolveMarketLambdas(
  odds: Odds,
  league?: string,
  books?: BookOdds[],
): { home: number; away: number; error: number; consensusApplied: boolean; bookCount: number } {
  const cons = resolveConsensusOdds(odds, books);
  const effective = cons.odds;
  const profile = league ? resolveLeagueProfile(league) : null;
  const priorTotal = profile ? profile.avgHomeGoals + profile.avgAwayGoals : PRIOR_TOTAL_GOALS;
  const shin = shinProbabilities(effective.home, effective.draw, effective.away);
  const [h = 0, d = 0, a = 0] = shin
    ? [shin.home, shin.draw, shin.away]
    : removeMargin([effective.home, effective.draw, effective.away]);
  const cs: Constraint[] = [
    { test: (x, y) => x > y, target: h, weight: 1.4 },
    { test: (x, y) => x === y, target: d, weight: 1.4 },
    { test: (x, y) => x < y, target: a, weight: 1.4 },
  ];
  const pushPair = (
    yes: number | undefined,
    no: number | undefined,
    test: Constraint["test"],
    w: number,
  ) => {
    if (yes !== undefined && no !== undefined && plausibleMargin([yes, no])) {
      cs.push({ test, target: removeMargin([yes, no])[0] ?? 0.5, weight: w, optional: true });
    }
  };
  pushPair(effective.bttsYes, effective.bttsNo, (x, y) => x > 0 && y > 0, 1);
  pushPair(effective.over25, effective.under25, (x, y) => x + y > 2, 1.3);
  pushPair(effective.over15, effective.under15, (x, y) => x + y > 1, 0.6);
  pushPair(effective.over35, effective.under35, (x, y) => x + y > 3, 0.6);
  const { fit } = withoutContradictions(cs, priorTotal);
  return {
    home: fit.home,
    away: fit.away,
    error: fit.error,
    consensusApplied: cons.consensusApplied,
    bookCount: cons.bookCount,
  };
}

export function calculatePrediction(odds: Odds, options: ModelOptions = {}): Prediction {
  if (options.estimatedMarkets?.length) {
    odds = { ...odds };
    for (const key of options.estimatedMarkets)
      if (key !== "home" && key !== "draw" && key !== "away") delete odds[key];
  }
  let consensusApplied = false;
  let consensusBookCount = options.books?.length ?? 0;
  if (!options.estimated && options.books && options.books.length >= 2) {
    const cons = resolveConsensusOdds(odds, options.books);
    if (cons.consensusApplied) {
      odds = cons.odds;
      consensusApplied = true;
      consensusBookCount = cons.bookCount;
    }
  }
  Object.values(odds).forEach((v) => {
    if (v === undefined) return;
    if (!Number.isFinite(v) || v < 1.01 || v > 100)
      throw new Error("Odds must be between 1.01 and 100.");
  });
  const profile = options.league ? resolveLeagueProfile(options.league) : null;
  const priorTotal = profile ? profile.avgHomeGoals + profile.avgAwayGoals : PRIOR_TOTAL_GOALS;
  const calibrationActive = Boolean(
    options.calibration?.active && options.calibration.sampleSize >= 15,
  );
  const rhoAdjust = calibrationActive
    ? Math.max(-0.04, Math.min(0.04, options.calibration?.rhoAdjust ?? 0))
    : 0;
  const leagueRho = Math.max(-0.12, Math.min(0.04, (profile ? profile.rho : RHO) + rhoAdjust));
  const shin1x2 = shinProbabilities(odds.home, odds.draw, odds.away);
  const [home = 0, draw = 0, away = 0] = shin1x2
    ? [shin1x2.home, shin1x2.draw, shin1x2.away]
    : removeMargin([odds.home, odds.draw, odds.away]);
  const all: Constraint[] = [
    { test: (h, a) => h > a, target: home, weight: 1.4 },
    { test: (h, a) => h === a, target: draw, weight: 1.4 },
    { test: (h, a) => h < a, target: away, weight: 1.4 },
  ];
  let mispriced = !plausibleMargin([odds.home, odds.draw, odds.away]);
  /** With one side of a market missing, its margin is unknown, so the price counts for less. */
  const add = (
    yes: number | undefined,
    no: number | undefined,
    test: Constraint["test"],
    weight: number,
  ) => {
    if (yes !== undefined && no !== undefined) {
      if (plausibleMargin([yes, no]))
        all.push({ test, target: removeMargin([yes, no])[0] ?? 0.5, weight, optional: true });
      else mispriced = true;
      return;
    }
    const price = yes ?? no;
    if (price === undefined) return;
    all.push({
      test: yes === undefined ? (h, a) => !test(h, a) : test,
      target: 1 / (price * ONE_SIDED_MARGIN),
      weight: Math.min(weight, 0.6),
      optional: true,
    });
  };
  add(odds.bttsYes, odds.bttsNo, (h, a) => h > 0 && a > 0, 1);
  add(odds.over25, odds.under25, (h, a) => h + a > 2, 1.3);
  add(odds.over15, odds.under15, (h, a) => h + a > 1, 0.6);
  add(odds.over35, odds.under35, (h, a) => h + a > 3, 0.6);
  add(odds.homeScores, undefined, (h) => h > 0, 0.5);
  add(odds.awayScores, undefined, (_, a) => a > 0, 0.5);
  const { constraints: cs, fit, inputError: fitError } = withoutContradictions(all, priorTotal);
  const contradictory = mispriced || fitError > CONTRADICTION;
  let lh = fit.home,
    la = fit.away;
  const marketLambdaHome = lh,
    marketLambdaAway = la;
  const adjusted = adjustedLambdas(lh, la, {
    ...options,
    stats: { h2h: options.stats?.h2h ?? "" },
  });
  lh = adjusted.home;
  la = adjusted.away;
  const marketPlain = distribution(marketLambdaHome, marketLambdaAway);
  const adjustedPlain = distribution(lh, la);
  // Every member first matches the market. Context and H2H are applied afterwards as a tilt, so
  // the fit never erases them.
  const tilt = adjustedPlain.map((p, i) => p / Math.max(marketPlain[i] ?? 0, EPS));
  const member = (ps: number[]) => normalize(ps.map((p, i) => p * (tilt[i] ?? 1)));
  const plain = adjustedPlain;
  const calibrated = member(matchMarkets(marketPlain, cs));
  const dc = member(
    matchMarkets(distribution(marketLambdaHome, marketLambdaAway, true, leagueRho), cs),
  );
  const correlation = options.context?.final ? -0.12 : options.context?.derby ? 0.05 : -0.02;
  // A signed, centered interaction kernel supports negative dependence; classical shared-component
  // bivariate Poisson cannot have negative covariance. This is a transparent approximation.
  const bivariate = member(
    matchMarkets(
      normalize(
        cells.map(
          (c, i) =>
            (marketPlain[i] ?? 0) *
            Math.exp(
              Math.max(
                -2,
                Math.min(
                  2,
                  correlation * (c.home - marketLambdaHome) * (c.away - marketLambdaAway),
                ),
              ),
            ),
        ),
      ),
      cs,
    ),
  );
  const hasXg = options.stats?.homeXg !== undefined || options.stats?.awayXg !== undefined;
  const hasShotsOnly =
    !hasXg && (options.stats?.homeShots !== undefined || options.stats?.awayShots !== undefined);
  const hasFullXg =
    options.stats?.homeXg !== undefined &&
    options.stats?.awayXg !== undefined &&
    options.stats?.homeXga !== undefined &&
    options.stats?.awayXga !== undefined;
  const xgLambda = adjustedLambdas(marketLambdaHome, marketLambdaAway, options);
  // Keep xG/proxy model coherent with real bookmaker odds by anchoring mildly toward market fit.
  const xgBase = distribution(xgLambda.home, xgLambda.away, true, leagueRho);
  const xgCoherent = options.estimated
    ? xgBase
    : matchMarkets(
        xgBase,
        cs.slice(0, 3).map((c) => ({ ...c, weight: 0.35 })),
      );
  const specifications = [
    { name: "Market implied", weight: hasFullXg ? 0.22 : 0.28, ps: calibrated },
    { name: "Poisson", weight: hasFullXg ? 0.14 : 0.2, ps: plain },
    { name: "Dixon–Coles", weight: hasFullXg ? 0.17 : 0.2, ps: dc },
    { name: "Bivariate approximation", weight: hasFullXg ? 0.12 : 0.15, ps: bivariate },
    ...(hasXg || hasShotsOnly
      ? [
          {
            name: hasXg ? "xG model" : "SoT proxy model",
            weight: hasFullXg ? 0.28 : hasXg ? 0.18 : 0.12,
            ps: xgCoherent,
          },
        ]
      : []),
  ];
  const weightSum = specifications.reduce((sum, m) => sum + m.weight, 0);
  const rawFinal = bayesianFusion(
    specifications.map((m) => m.ps),
    specifications.map((m) => m.weight),
  );
  const final = calibrationActive
    ? applyMatrixTemperature(rawFinal, options.calibration?.temperature ?? 1)
    : rawFinal;
  const ranked = (ps: number[]) =>
    cells
      .map((c, i) => ({ ...c, probability: ps[i] ?? 0 }))
      .sort((a, b) => b.probability - a.probability);
  const models = specifications.map((m) => ({
    name: m.name,
    weight: m.weight / weightSum,
    topScores: ranked(m.ps).slice(0, 3),
  }));
  const topScores = ranked(final).slice(0, 10);
  const matrix = cells
    .filter((c) => c.home <= 6 && c.away <= 6)
    .map((c) => ({ ...c, probability: final[c.home * SIZE + c.away] ?? 0 }));
  const over = (ps: number[], goals: number) => total(ps, (h, a) => h + a > goals);
  // Silent background anomaly check: sharp disagreement among models (e.g. xG vs odds).
  const homeWins = specifications.map((m) => total(m.ps, (h, a) => h > a));
  const modelDisagreement = Math.max(...homeWins) - Math.min(...homeWins) > MODEL_SPREAD_ANOMALY;
  const anomalous = contradictory || modelDisagreement;
  // A high score needs evidence: goal odds from bookmakers, no anomalies, and every model
  // agreeing. Otherwise the plain best pick stands.
  const hasGoalOdds = [
    odds.over15,
    odds.under15,
    odds.over25,
    odds.under25,
    odds.over35,
    odds.under35,
  ].some((v) => v !== undefined);
  const sureOfGoals =
    hasGoalOdds &&
    !anomalous &&
    !options.estimated &&
    specifications.every((m) => over(m.ps, 3) >= HIGH_SCORING_LIKELY);
  const floor = sureOfGoals ? goalFloor((n) => over(final, n)) : 0;
  const pureBestScore = [...matrix]
    .filter((s) => s.home + s.away >= floor)
    .reduce((best, s) => (s.probability > best.probability ? s : best));
  const predictedScore = options.scoreMode === "pure" ? pureBestScore : pickScore(matrix, floor);
  const expected = (side: "home" | "away") =>
    cells.reduce((sum, c, i) => sum + c[side] * (final[i] ?? 0), 0);
  const confidenceDetails = confidenceMetrics(
    odds,
    fitError,
    options.stats,
    options.context,
    Boolean(options.estimated) || anomalous,
  );
  const warnings: string[] = [];
  if (options.estimated) warnings.push(WARNINGS.estimated.en);
  if (anomalous) warnings.push(WARNINGS.disagree.en);
  if (hasShotsOnly) warnings.push(WARNINGS.shots.en);
  const expHome = expected("home");
  const expAway = expected("away");
  return {
    topScores,
    models,
    firstScorerHome: expHome / Math.max(expHome + expAway, EPS),
    matrix,
    predictedScore,
    pureBestScore,
    consensusApplied,
    consensusBookCount,
    calibrationApplied: calibrationActive,
    expectedHome: expHome,
    expectedAway: expAway,
    confidenceDetails,
    marketLambdaHome,
    marketLambdaAway,
    h2h: parseH2H(options.stats?.h2h ?? ""),
    lambdaHome: xgLambda.home,
    lambdaAway: xgLambda.away,
    homeWin: total(final, (h, a) => h > a),
    draw: total(final, (h, a) => h === a),
    awayWin: total(final, (h, a) => h < a),
    btts: total(final, (h, a) => h > 0 && a > 0),
    over25: total(final, (h, a) => h + a > 2),
    over15: total(final, (h, a) => h + a > 1),
    over35: total(final, (h, a) => h + a > 3),
    homeCleanSheet: total(final, (_, a) => a === 0),
    awayCleanSheet: total(final, (h) => h === 0),
    confidence: confidenceDetails.score,
    fitError,
    tailMass: 1 - matrix.reduce((s, c) => s + c.probability, 0),
    warnings,
  };
}
export function valueBet(probability: number, odds: number): number {
  return probability * odds - 1;
}

export type FixtureStatContext = {
  odds?: Odds | null | undefined;
  league?: string | undefined;
  estimated?: boolean | undefined;
  estimatedMarkets?: (keyof Odds)[] | undefined;
  h2h?: string | undefined;
  homeAvgFor?: number | undefined;
  homeAvgAgainst?: number | undefined;
  awayAvgFor?: number | undefined;
  awayAvgAgainst?: number | undefined;
  homeRecentGames?: number | undefined;
  awayRecentGames?: number | undefined;
  homeForm?: string | undefined;
  awayForm?: string | undefined;
  homeRecord?: string | undefined;
  awayRecord?: string | undefined;
  homeRestDays?: number | undefined;
  awayRestDays?: number | undefined;
  homeInjuries?: number | undefined;
  awayInjuries?: number | undefined;
  books?: BookOdds[] | undefined;
  formBlended?: boolean | undefined;
};

/**
 * Builds ModelOptions from a Fixture's real season/recent goal averages, H2H, rest days, and injuries
 * while avoiding circular imports with appData.ts.
 */
export function fixtureModelOptions(f: FixtureStatContext): ModelOptions {
  const stats: AdvancedStats = {};
  if (f.h2h) {
    try {
      if (parseH2H(f.h2h)) stats.h2h = f.h2h;
    } catch {
      // Ignore malformed H2H strings cleanly
    }
  }
  const clampGoal = (n: number) => Math.round(Math.min(4.5, Math.max(0.15, n)) * 100) / 100;
  if (typeof f.homeAvgFor === "number" && Number.isFinite(f.homeAvgFor)) {
    stats.homeXg = clampGoal(f.homeAvgFor);
  }
  if (typeof f.homeAvgAgainst === "number" && Number.isFinite(f.homeAvgAgainst)) {
    stats.homeXga = clampGoal(f.homeAvgAgainst);
  }
  if (typeof f.awayAvgFor === "number" && Number.isFinite(f.awayAvgFor)) {
    stats.awayXg = clampGoal(f.awayAvgFor);
  }
  if (typeof f.awayAvgAgainst === "number" && Number.isFinite(f.awayAvgAgainst)) {
    stats.awayXga = clampGoal(f.awayAvgAgainst);
  }

  const context: MatchContext = {};
  if (f.homeRestDays !== undefined && f.homeRestDays <= 3) context.homeFatigue = true;
  if (f.awayRestDays !== undefined && f.awayRestDays <= 3) context.awayFatigue = true;
  if (f.homeInjuries !== undefined && f.homeInjuries >= 2) context.homeMissing = true;
  if (f.awayInjuries !== undefined && f.awayInjuries >= 2) context.awayMissing = true;

  return {
    estimated: Boolean(f.estimated),
    ...(f.estimatedMarkets?.length ? { estimatedMarkets: f.estimatedMarkets } : {}),
    ...(f.league ? { league: f.league } : {}),
    ...(f.books?.length ? { books: f.books } : {}),
    ...(Object.keys(stats).length ? { stats } : {}),
    ...(Object.keys(context).length ? { context } : {}),
  };
}

function parsePpgRatio(record?: string, form?: string): number | null {
  if (record) {
    const m = /(\d+)-(\d+)-(\d+)/.exec(record);
    if (m) {
      const w = Number(m[1]);
      const d = Number(m[2]);
      const l = Number(m[3]);
      const played = w + d + l;
      if (played > 0) return (w * 3 + d) / (played * 3);
    }
  }
  if (form) {
    const clean = form
      .toUpperCase()
      .replace(/[^WDL]/g, "")
      .slice(0, 5);
    if (clean.length > 0) {
      let pts = 0;
      for (const ch of clean) pts += ch === "W" ? 3 : ch === "D" ? 1 : 0;
      return pts / (clean.length * 3);
    }
  }
  return null;
}

/**
 * Returns real bookmaker odds when available, or derives coherent Poisson-based statistical
 * odds from verified team goal averages / records / form when live odds are unavailable.
 */
export function effectiveFixtureOdds(f: FixtureStatContext): {
  odds: Odds;
  estimated: boolean;
  estimatedMarkets: (keyof Odds)[];
} | null {
  if (
    f.odds &&
    Number.isFinite(f.odds.home) &&
    f.odds.home > 1.01 &&
    Number.isFinite(f.odds.draw) &&
    f.odds.draw > 1.01 &&
    Number.isFinite(f.odds.away) &&
    f.odds.away > 1.01
  ) {
    return {
      odds: f.odds,
      estimated: Boolean(f.estimated),
      estimatedMarkets: f.estimatedMarkets ?? [],
    };
  }

  const hasGoalAvgs =
    f.homeAvgFor !== undefined ||
    f.homeAvgAgainst !== undefined ||
    f.awayAvgFor !== undefined ||
    f.awayAvgAgainst !== undefined;
  const hStrength = parsePpgRatio(f.homeRecord, f.homeForm);
  const aStrength = parsePpgRatio(f.awayRecord, f.awayForm);

  if (!hasGoalAvgs && hStrength === null && aStrength === null) return null;

  const avg = (TYPICAL_HOME + TYPICAL_AWAY) / 2;
  const homeShift = hStrength !== null ? (hStrength - 0.5) * 0.45 : 0;
  const awayShift = aStrength !== null ? (aStrength - 0.5) * 0.45 : 0;

  const homeFor = Math.max(0.4, f.homeAvgFor ?? avg + homeShift);
  const homeAgainst = Math.max(0.4, f.homeAvgAgainst ?? avg - homeShift * 0.7);
  const awayFor = Math.max(0.4, f.awayAvgFor ?? avg + awayShift);
  const awayAgainst = Math.max(0.4, f.awayAvgAgainst ?? avg - awayShift * 0.7);

  const estimatedOdds = oddsFromAverages({
    homeFor,
    homeAgainst,
    awayFor,
    awayAgainst,
    homePlayed: f.homeRecentGames ?? (hasGoalAvgs ? 8 : 5),
    awayPlayed: f.awayRecentGames ?? (hasGoalAvgs ? 8 : 5),
    overall: true,
  });

  return {
    odds: estimatedOdds,
    estimated: true,
    estimatedMarkets: ["bttsYes", "bttsNo", "over25", "under25"],
  };
}
