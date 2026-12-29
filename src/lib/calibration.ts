import type { Entry } from "./appData";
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
    if ((r.btts >= 0.5) === actualBtts) bttsHits++;

    const actualOver25 = home + away > 2;
    if ((r.over25 >= 0.5) === actualOver25) over25Hits++;

    const probs: [number, number, number] = [r.homeWin, r.draw, r.awayWin];
    const target: [number, number, number] = [
      actualIdx === 0 ? 1 : 0,
      actualIdx === 1 ? 1 : 0,
      actualIdx === 2 ? 1 : 0,
    ];
    brierSum +=
      (probs[0] - target[0]) ** 2 +
      (probs[1] - target[1]) ** 2 +
      (probs[2] - target[2]) ** 2;

    const pActual = Math.max(probs[actualIdx], EPS);
    logLossSum += -Math.log(pActual);

    const actualCode = actualIdx === 0 ? "1" : actualIdx === 1 ? "X" : "2";
    rpsSum += rankedProbabilityScore({ home: r.homeWin, draw: r.draw, away: r.awayWin }, actualCode);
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


