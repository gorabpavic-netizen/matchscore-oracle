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
export type ModelOptions = { stats?: AdvancedStats; context?: MatchContext };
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
  if (stats.homeXg !== undefined)
    home =
      0.6 *
        (stats.awayXga !== undefined ? ((stats.homeXg + stats.awayXga) / 2) * 1.15 : stats.homeXg) +
      0.4 * home;
  if (stats.awayXg !== undefined)
    away =
      0.6 *
        (stats.homeXga !== undefined ? ((stats.awayXg + stats.homeXga) / 2) * 0.85 : stats.awayXg) +
      0.4 * away;
  const h2h = parseH2H(stats.h2h ?? "");
  if (h2h) {
    home = 0.8 * home + 0.2 * h2h.home;
    away = 0.8 * away + 0.2 * h2h.away;
  }
  if (context.homeMissing) home *= 0.85;
  if (context.awayMissing) away *= 0.85;
  if (context.homeManager) home *= 1.12;
  if (context.awayManager) away *= 1.12;
  if (context.homeFatigue || context.fatigue) home *= 0.9;
  if (context.awayFatigue || context.fatigue) away *= 0.9;
  const common =
    (context.derby ? 1.2 : 1) * (context.final ? 0.9 : 1) * (context.weather ? 0.92 : 1);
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
): { overround: number; consistency: number; completeness: number; score: number } {
  const overround = 1 / odds.home + 1 / odds.draw + 1 / odds.away;
  const completeMarkets = [odds.bttsYes, odds.bttsNo, odds.over25, odds.under25].every(
    (v) => v !== undefined,
  );
  const xg = [stats.homeXg, stats.awayXg, stats.homeXga, stats.awayXga].every(
    (v) => v !== undefined,
  );
  const h2h = Boolean(parseH2H(stats.h2h ?? ""));
  const score =
    25 +
    (completeMarkets ? 15 : 0) +
    (xg ? 20 : 0) +
    (h2h ? 10 : 0) +
    (Object.values(context).some(Boolean) ? 10 : 0) +
    (overround < 1.1 ? 10 : 0) +
    (completeMarkets && fitError < 0.07 ? 10 : 0);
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
  predictedScore: Score;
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
};
export const ENSEMBLE_WEIGHTS = [0.35, 0.3, 0.25, 0.1] as const;
const EPS = 1e-12;
export function removeMargin(odds: number[]): number[] {
  if (!odds.length || odds.some((x) => !Number.isFinite(x) || x < 1.01 || x > 100))
    throw new Error("Odds must be between 1.01 and 100.");
  const raw = odds.map((x) => 1 / x);
  const total = raw.reduce((a, b) => a + b, 0);
  return raw.map((x) => x / total);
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
  if (h === 0 && a === 0) return 1 - lh * la * rho;
  if (h === 1 && a === 0) return 1 + la * rho;
  if (h === 0 && a === 1) return 1 + lh * rho;
  if (h === 1 && a === 1) return 1 - rho;
  return 1;
}
function normalize(xs: number[]): number[] {
  const s = xs.reduce((a, b) => a + b, 0);
  return xs.map((x) => x / Math.max(s, EPS));
}
const cells = Array.from({ length: 49 }, (_, i) => ({ home: Math.floor(i / 7), away: i % 7 }));
function distribution(lh: number, la: number, dc = false): number[] {
  // Bound negative rho so all low-score correction factors remain nonnegative.
  const rho = Math.max(-0.13, -0.99 / Math.max(lh, la));
  return normalize(
    cells.map(
      (c) =>
        poisson(c.home, lh) *
        poisson(c.away, la) *
        (dc ? dixonColesFactor(c.home, c.away, lh, la, rho) : 1),
    ),
  );
}
type Constraint = { test: (h: number, a: number) => boolean; target: number; weight: number };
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
export function calculatePrediction(odds: Odds, options: ModelOptions = {}): Prediction {
  Object.values(odds).forEach((v) => {
    if (!Number.isFinite(v) || v < 1.01 || v > 100)
      throw new Error("Odds must be between 1.01 and 100.");
  });
  const [home = 0, draw = 0, away = 0] = removeMargin([odds.home, odds.draw, odds.away]);
  const btts =
    odds.bttsYes !== undefined && odds.bttsNo !== undefined
      ? (removeMargin([odds.bttsYes, odds.bttsNo])[0] ?? 0.5)
      : 0.5;
  const over =
    odds.over25 !== undefined && odds.under25 !== undefined
      ? (removeMargin([odds.over25, odds.under25])[0] ?? 0.5)
      : 0.5;
  const cs: Constraint[] = [
    { test: (h, a) => h > a, target: home, weight: 1.4 },
    { test: (h, a) => h === a, target: draw, weight: 1.4 },
    { test: (h, a) => h < a, target: away, weight: 1.4 },
    {
      test: (h, a) => h > 0 && a > 0,
      target: btts,
      weight: odds.bttsYes !== undefined && odds.bttsNo !== undefined ? 1 : 0,
    },
    {
      test: (h, a) => h + a > 2,
      target: over,
      weight: odds.over25 !== undefined && odds.under25 !== undefined ? 1.3 : 0,
    },
  ];
  for (const [o, u, t] of [
    [odds.over15, odds.under15, 1],
    [odds.over35, odds.under35, 3],
  ] as const) {
    if (o !== undefined || u !== undefined) {
      const target =
        o !== undefined && u !== undefined
          ? (removeMargin([o, u])[0] ?? 0)
          : o !== undefined
            ? 1 / o
            : 1 - 1 / (u ?? 2);
      cs.push({ test: (h, a) => h + a > t, target, weight: 0.6 });
    }
  }
  if (odds.homeScores) cs.push({ test: (h) => h > 0, target: 1 / odds.homeScores, weight: 0.5 });
  if (odds.awayScores) cs.push({ test: (_, a) => a > 0, target: 1 / odds.awayScores, weight: 0.5 });
  const loss = (lh: number, la: number) => {
    const ps = distribution(lh, la);
    return cs.reduce((s, c) => s + c.weight * (total(ps, c.test) - c.target) ** 2, 0);
  };
  let lh = 1.5,
    la = 1.2,
    best = Infinity;
  for (let h = 0.15; h <= 5.6; h += 0.2)
    for (let a = 0.15; a <= 5.6; a += 0.2) {
      const l = loss(h, a);
      if (l < best) {
        best = l;
        lh = h;
        la = a;
      }
    }
  for (let step = 0.1; step >= 0.001; step /= 2) {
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
  const marketLambdaHome = lh,
    marketLambdaAway = la;
  const adjusted = adjustedLambdas(lh, la, {
    ...options,
    stats: { h2h: options.stats?.h2h ?? "" },
  });
  lh = adjusted.home;
  la = adjusted.away;
  const plain = distribution(lh, la),
    dc = distribution(lh, la, true);
  const marketPlain = distribution(marketLambdaHome, marketLambdaAway);
  let calibrated = [...marketPlain];
  // Market fit is a separate member; context is applied after fitting, never erased by re-fitting.
  for (let iter = 0; iter < 25; iter++)
    for (const c of cs.filter((c) => c.weight > 0)) {
      const target = c.target,
        p = total(calibrated, c.test);
      calibrated = normalize(
        calibrated.map((v, i) => {
          const cell = cells[i]!;
          return (
            v *
            Math.pow(
              c.test(cell.home, cell.away)
                ? target / Math.max(p, EPS)
                : (1 - target) / Math.max(1 - p, EPS),
              0.08,
            )
          );
        }),
      );
    }
  calibrated = normalize(
    calibrated.map((p, i) => (p * (plain[i] ?? 0)) / Math.max(marketPlain[i] ?? 0, EPS)),
  );
  const correlation = options.context?.final ? -0.12 : options.context?.derby ? 0.05 : -0.08;
  // A signed, centered interaction kernel supports negative dependence; classical shared-component
  // bivariate Poisson cannot have negative covariance. This is a transparent approximation.
  const bivariate = normalize(
    cells.map(
      (c, i) =>
        (plain[i] ?? 0) *
        Math.exp(Math.max(-2, Math.min(2, correlation * (c.home - lh) * (c.away - la)))),
    ),
  );
  const hasXg = options.stats?.homeXg !== undefined || options.stats?.awayXg !== undefined;
  const xgLambda = adjustedLambdas(marketLambdaHome, marketLambdaAway, options);
  const specifications = [
    { name: "Market implied", weight: 0.25, ps: calibrated },
    { name: "Poisson", weight: 0.2, ps: plain },
    { name: "Dixon–Coles", weight: 0.15, ps: dc },
    { name: "Bivariate approximation", weight: 0.15, ps: bivariate },
    ...(hasXg
      ? [{ name: "xG model", weight: 0.15, ps: distribution(xgLambda.home, xgLambda.away) }]
      : []),
  ];
  const weightSum = specifications.reduce((sum, m) => sum + m.weight, 0);
  const final = normalize(
    cells.map((_, i) =>
      specifications.reduce((sum, m) => sum + (m.weight / weightSum) * (m.ps[i] ?? 0), 0),
    ),
  );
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
  const fitError = Math.sqrt(
    loss(marketLambdaHome, marketLambdaAway) / cs.reduce((s, c) => s + c.weight, 0),
  );
  const matrix = cells
    .filter((c) => c.home <= 6 && c.away <= 6)
    .map((c) => ({ ...c, probability: final[c.home * 7 + c.away] ?? 0 }));
  const predictedScore = cells
    .map((c, i) => ({ ...c, probability: final[i] ?? 0 }))
    .sort((a, b) => b.probability - a.probability)[0]!;
  const confidenceDetails = confidenceMetrics(odds, fitError, options.stats, options.context);
  const warnings =
    fitError > 0.07 ? ["These markets disagree. Treat the prediction with extra caution."] : [];
  if (options.stats?.homeShots !== undefined || options.stats?.awayShots !== undefined)
    warnings.push(
      "Shots on target are supporting data-quality inputs, not untrained lambda multipliers.",
    );
  return {
    topScores,
    models,
    firstScorerHome: xgLambda.home / (xgLambda.home + xgLambda.away),
    matrix,
    predictedScore,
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
