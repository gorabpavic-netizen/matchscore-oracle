import type { Entry } from "./appData";
import type { CalibrationProfile } from "./calculationEngine";
import { rankedProbabilityScore } from "./syndicateEngine";

export type CalibrationBucket = {
  label: string;
  count: number;
  avgConfidence: number;
  outcomeAccuracy: number;
};

export type CalibrationReport = {
  settled: number;
  exactScoreHitRate: number;
  outcomeHitRate: number;
  doubleChanceHitRate: number;
  bttsHitRate: number;
  over25HitRate: number;
  brierScore1X2: number;
  logLoss1X2: number;
  rps1X2: number;
  buckets: CalibrationBucket[];
};

const EPS = 1e-12;

function parseActual(score: string | undefined): [number, number] | null {
  if (!score) return null;
  const match = /^(\d{1,2})-(\d{1,2})$/.exec(score.trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2])];
}

function outcomeIndex(home: number, away: number): 0 | 1 | 2 {
  return home > away ? 0 : home === away ? 1 : 2;
}

const BUCKETS = [
  { label: "0–40%", min: 0, max: 40 },
  { label: "41–60%", min: 41, max: 60 },
  { label: "61–80%", min: 61, max: 80 },
  { label: "81–100%", min: 81, max: 100 },
] as const;

/** Evaluates settled predictions against real final scores including Ranked Probability Score (RPS). */
export function evaluateCalibration(entries: Entry[]): CalibrationReport {
  const settled = entries.flatMap((entry) => {
    const actual = parseActual(entry.actual);
    return actual ? [{ entry, home: actual[0], away: actual[1] }] : [];
  });

  if (!settled.length) {
    return {
      settled: 0,
      exactScoreHitRate: 0,
      outcomeHitRate: 0,
      doubleChanceHitRate: 0,
      bttsHitRate: 0,
      over25HitRate: 0,
      brierScore1X2: 0,
      logLoss1X2: 0,
      rps1X2: 0,
      buckets: BUCKETS.map((b) => ({
        label: b.label,
        count: 0,
        avgConfidence: 0,
        outcomeAccuracy: 0,
      })),
    };
  }

  let exactHits = 0;
  let outcomeHits = 0;
  let dcHits = 0;
  let bttsHits = 0;
  let over25Hits = 0;
  let brierSum = 0;
  let logLossSum = 0;
  let rpsSum = 0;

  for (const { entry, home, away } of settled) {
    const r = entry.result;
    if (r.predictedScore.home === home && r.predictedScore.away === away) exactHits++;

    const actualIdx = outcomeIndex(home, away);
    const predIdx = outcomeIndex(r.predictedScore.home, r.predictedScore.away);
    if (actualIdx === predIdx) outcomeHits++;

    // Best Double Chance pair covered by model probabilities (1X, X2, or 12)
    const dc1X = r.homeWin + r.draw;
    const dcX2 = r.draw + r.awayWin;
    const dc12 = r.homeWin + r.awayWin;
    const dcHit =
      dc1X >= dcX2 && dc1X >= dc12
        ? actualIdx !== 2
        : dcX2 >= dc1X && dcX2 >= dc12
          ? actualIdx !== 0
          : actualIdx !== 1;
    if (dcHit) dcHits++;

    const actualBtts = home > 0 && away > 0;
    if (r.btts >= 0.5 === actualBtts) bttsHits++;

    const actualOver25 = home + away > 2;
    if (r.over25 >= 0.5 === actualOver25) over25Hits++;

    const probs: [number, number, number] = [r.homeWin, r.draw, r.awayWin];
    const target: [number, number, number] = [
      actualIdx === 0 ? 1 : 0,
      actualIdx === 1 ? 1 : 0,
      actualIdx === 2 ? 1 : 0,
    ];
    brierSum +=
      (probs[0] - target[0]) ** 2 + (probs[1] - target[1]) ** 2 + (probs[2] - target[2]) ** 2;

    const pActual = Math.max(probs[actualIdx], EPS);
    logLossSum += -Math.log(pActual);

    const actualCode = actualIdx === 0 ? "1" : actualIdx === 1 ? "X" : "2";
    rpsSum += rankedProbabilityScore(
      { home: r.homeWin, draw: r.draw, away: r.awayWin },
      actualCode,
    );
  }

  const n = settled.length;
  const buckets = BUCKETS.map((bucket) => {
    const rows = settled.filter(
      ({ entry }) => entry.result.confidence >= bucket.min && entry.result.confidence <= bucket.max,
    );
    if (!rows.length) {
      return { label: bucket.label, count: 0, avgConfidence: 0, outcomeAccuracy: 0 };
    }
    const avgConfidence =
      rows.reduce((sum, row) => sum + row.entry.result.confidence, 0) / rows.length;
    const hits = rows.filter(
      (row) =>
        outcomeIndex(row.home, row.away) ===
        outcomeIndex(row.entry.result.predictedScore.home, row.entry.result.predictedScore.away),
    ).length;
    return {
      label: bucket.label,
      count: rows.length,
      avgConfidence: Math.round(avgConfidence * 10) / 10,
      outcomeAccuracy: hits / rows.length,
    };
  });

  return {
    settled: n,
    exactScoreHitRate: exactHits / n,
    outcomeHitRate: outcomeHits / n,
    doubleChanceHitRate: dcHits / n,
    bttsHitRate: bttsHits / n,
    over25HitRate: over25Hits / n,
    brierScore1X2: Math.round((brierSum / n) * 10000) / 10000,
    logLoss1X2: Math.round((logLossSum / n) * 10000) / 10000,
    rps1X2: Math.round((rpsSum / n) * 10000) / 10000,
    buckets,
  };
}

export type FittedCalibrationDetails = CalibrationProfile & {
  logLossBefore: number;
  logLossAfter: number;
  brierBefore: number;
  brierAfter: number;
  drawResidual: number;
};

function scaleTriplet(
  probs: [number, number, number],
  temperature: number,
): [number, number, number] {
  const invT = 1 / Math.max(0.75, Math.min(1.45, temperature));
  const a = Math.pow(Math.max(probs[0], EPS), invT);
  const b = Math.pow(Math.max(probs[1], EPS), invT);
  const c = Math.pow(Math.max(probs[2], EPS), invT);
  const sum = Math.max(a + b + c, EPS);
  return [a / sum, b / sum, c / sum];
}

/**
 * Closed-loop calibration from settled real History entries:
 * Fits a regularized probability temperature T ∈ [0.75, 1.45] via 1X2 Log-Loss
 * and a bounded low-score rho residual from observed vs predicted draw rates.
 * Activates safely only once >= 15 real matches are settled.
 */
export function fitCalibrationProfile(entries: Entry[], minSettled = 15): FittedCalibrationDetails {
  const settled = entries.flatMap((entry) => {
    const actual = parseActual(entry.actual);
    if (!actual) return [];
    const r = entry.result;
    if (!Number.isFinite(r.homeWin) || !Number.isFinite(r.draw) || !Number.isFinite(r.awayWin)) {
      return [];
    }
    return [
      {
        probs: [r.homeWin, r.draw, r.awayWin] as [number, number, number],
        idx: outcomeIndex(actual[0], actual[1]),
      },
    ];
  });

  const n = settled.length;
  if (!n) {
    return {
      temperature: 1,
      rhoAdjust: 0,
      sampleSize: 0,
      active: false,
      logLossBefore: 0,
      logLossAfter: 0,
      brierBefore: 0,
      brierAfter: 0,
      drawResidual: 0,
    };
  }

  const scoreAt = (temp: number) => {
    let ll = 0;
    let br = 0;
    for (const s of settled) {
      const p = scaleTriplet(s.probs, temp);
      ll += -Math.log(Math.max(p[s.idx], EPS));
      br +=
        (p[0] - (s.idx === 0 ? 1 : 0)) ** 2 +
        (p[1] - (s.idx === 1 ? 1 : 0)) ** 2 +
        (p[2] - (s.idx === 2 ? 1 : 0)) ** 2;
    }
    return { ll: ll / n, br: br / n };
  };

  const base = scoreAt(1);
  const actualDraws = settled.filter((s) => s.idx === 1).length / n;
  const predDraws = settled.reduce((sum, s) => sum + s.probs[1], 0) / n;
  const drawResidual = Math.round((actualDraws - predDraws) * 1000) / 1000;

  if (n < minSettled) {
    return {
      temperature: 1,
      rhoAdjust: 0,
      sampleSize: n,
      active: false,
      logLossBefore: Math.round(base.ll * 10000) / 10000,
      logLossAfter: Math.round(base.ll * 10000) / 10000,
      brierBefore: Math.round(base.br * 10000) / 10000,
      brierAfter: Math.round(base.br * 10000) / 10000,
      drawResidual,
    };
  }

  let bestT = 1;
  let bestObj = base.ll;
  // Regularize toward T = 1.0 inversely proportional to sample size to prevent overfitting.
  const regStrength = 12 / n;
  for (let t = 0.75; t <= 1.4501; t += 0.02) {
    const temp = Math.round(t * 100) / 100;
    const { ll } = scoreAt(temp);
    const obj = ll + regStrength * (temp - 1) ** 2;
    if (obj < bestObj) {
      bestObj = obj;
      bestT = temp;
    }
  }

  const after = scoreAt(bestT);
  const rhoShrink = Math.min(1, n / 60);
  // Negative rho boosts 0-0 and 1-1 draw probabilities slightly in Dixon-Coles.
  const rhoAdjust =
    Math.round(Math.max(-0.04, Math.min(0.04, -drawResidual * 0.25 * rhoShrink)) * 1000) / 1000;

  return {
    temperature: bestT,
    rhoAdjust,
    sampleSize: n,
    active: true,
    logLossBefore: Math.round(base.ll * 10000) / 10000,
    logLossAfter: Math.round(after.ll * 10000) / 10000,
    brierBefore: Math.round(base.br * 10000) / 10000,
    brierAfter: Math.round(after.br * 10000) / 10000,
    drawResidual,
  };
}
