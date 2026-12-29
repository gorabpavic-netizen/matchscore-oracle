import { eloMatchProbabilities } from "./eloRating";
import { shinProbabilities } from "./marketSharpness";

export type Outcome1X2 = "1" | "X" | "2";

export type HtFtCode =
  | "1/1"
  | "1/X"
  | "1/2"
  | "X/1"
  | "X/X"
  | "X/2"
  | "2/1"
  | "2/X"
  | "2/2";

export const HTFT_CODES: readonly HtFtCode[] = [
  "1/1",
  "1/X",
  "1/2",
  "X/1",
  "X/X",
  "X/2",
  "2/1",
  "2/X",
  "2/2",
] as const;

export type TimeDecayedProfile = {
  /** Exponentially weighted W/D/L performance score (0–1). */
  weightedWinRate: number;
  /** Recency momentum delta comparing newest 2 games vs older games (-0.5..+0.5). */
  momentumDelta: number;
  /** Estimated club Elo rating centered at 1500. */
  estimatedElo: number;
  /** Effective sample weight after exponential decay. */
  effectiveSamples: number;
};

export type TabularEnsembleInput = {
  homeOdd?: number | undefined;
  drawOdd?: number | undefined;
  awayOdd?: number | undefined;
  homeElo: number;
  awayElo: number;
  homeDecayedForm: number;
  awayDecayedForm: number;
  lambdaHome: number;
  lambdaAway: number;
  homeRestDays?: number | undefined;
  awayRestDays?: number | undefined;
  homeInjuries?: number | undefined;
  awayInjuries?: number | undefined;
};

export type TabularEnsembleOutput = {
  homeProb: number;
  drawProb: number;
  awayProb: number;
  homeEloProb: number;
  awayEloProb: number;
  drawEloProb: number;
  adjustedLambdaHome: number;
  adjustedLambdaAway: number;
  fatigueEdgeNoteEn: string | null;
  fatigueEdgeNoteHr: string | null;
};

export type MarkovHtFtOptions = {
  /** Share of expected goals in 1st half (default 0.445). */
  firstHalfShare?: number;
  /** Temperature scaling >1 softens extreme cell spikes; default 1.05. */
  temperature?: number;
  /** Extra 2H attacking boost from fresh bench / fitness edge (-0.1..+0.15). */
  homeSecondHalfBoost?: number;
  awaySecondHalfBoost?: number;
  /** Optional fatigue penalties for congested (<4d rest) sides. */
  homeFatigue?: boolean;
  awayFatigue?: boolean;
  /** Optional H2H high-tempo / chaos boost. */
  highVarianceTempo?: boolean;
};

export type MarkovHtFtCell = {
  code: HtFtCode;
  probability: number;
  fairOdd: number;
};

export type MarkovHtFtResult = {
  matrix: MarkovHtFtCell[];
  top1: MarkovHtFtCell;
  top2Prob: number;
  top3Prob: number;
  equalizerProb: number;
  reversalProb: number;
  htOver05Prob: number;
};

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const round4 = (n: number) => Math.round(n * 10000) / 10000;
const round2 = (n: number) => Math.round(n * 100) / 100;
const EPS = 1e-12;

function poissonPmf(k: number, lambda: number): number {
  const safe = Math.max(0.01, lambda);
  let p = Math.exp(-safe);
  for (let i = 1; i <= k; i++) p = (p * safe) / i;
  return p;
}

/**
 * Ranked Probability Score (RPS) for 1X2 ordered outcomes ("1", "X", "2").
 * Standard syndicate scoring rule: lower is better (0.000 = perfect, ~0.195–0.210 = strong).
 */
export function rankedProbabilityScore(
  probs: { home: number; draw: number; away: number },
  actual: Outcome1X2,
): number {
  const sum = Math.max(EPS, probs.home + probs.draw + probs.away);
  const p1 = clamp(probs.home / sum, 0, 1);
  const px = clamp(probs.draw / sum, 0, 1);
  const o1 = actual === "1" ? 1 : 0;
  const ox = actual === "X" ? 1 : 0;

  const cdfP1 = p1;
  const cdfO1 = o1;
  const cdfP2 = p1 + px;
  const cdfO2 = o1 + ox;

  const rps = 0.5 * ((cdfP1 - cdfO1) ** 2 + (cdfP2 - cdfO2) ** 2);
  return round4(rps);
}

/**
 * Multi-class Log Loss for 1X2 or 9-way HT/FT calibrated probability evaluation.
 */
export function multiClassLogLoss(probs: number[], actualIndex: number): number {
  const p = clamp(probs[actualIndex] ?? EPS, EPS, 1);
  return round4(-Math.log(p));
}

/**
 * Exponential time-decay weighting of recent results + season record into dynamic Elo.
 * Recent games (index 0) receive ~2.4x the weight of games 5 matches ago (decay = 0.80).
 */
export function extractTimeDecayedFormStats(input: {
  form?: string | undefined;
  record?: string | undefined;
  avgFor?: number | undefined;
  avgAgainst?: number | undefined;
  recentGames?: number | undefined;
}): TimeDecayedProfile {
  const decay = 0.8;
  const clean = (input.form ?? "").toUpperCase().replace(/[^WDL]/g, "").slice(0, 6);

  let recordPpg = 0.5;
  let seasonPlayed = 0;
  if (input.record) {
    const m = /(\d+)-(\d+)-(\d+)/.exec(input.record);
    if (m) {
      const w = Number(m[1]);
      const d = Number(m[2]);
      const l = Number(m[3]);
      seasonPlayed = w + d + l;
      if (seasonPlayed > 0) recordPpg = (w * 3 + d) / (seasonPlayed * 3);
    }
  }

  let weightSum = 0;
  let ptsSum = 0;
  let recent2Pts = 0;
  let recent2W = 0;
  let olderPts = 0;
  let olderW = 0;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const score = ch === "W" ? 1 : ch === "D" ? 1 / 3 : 0;
    const w = Math.pow(decay, i);
    weightSum += w;
    ptsSum += w * score;
    if (i < 2) {
      recent2W += w;
      recent2Pts += w * score;
    } else {
      olderW += w;
      olderPts += w * score;
    }
  }

  const formRate = weightSum > 0 ? ptsSum / weightSum : recordPpg;
  // Blend Bayesian season record (60% when >=8 games) with time-decayed form (40%+).
  const seasonShare = seasonPlayed >= 8 ? 0.55 : seasonPlayed > 0 ? 0.35 : 0;
  const weightedWinRate = round4(
    clamp(formRate * (1 - seasonShare) + recordPpg * seasonShare, 0.08, 0.94),
  );

  const recentAvg = recent2W > 0 ? recent2Pts / recent2W : weightedWinRate;
  const olderAvg = olderW > 0 ? olderPts / olderW : recordPpg;
  const momentumDelta = round4(clamp(recentAvg - olderAvg, -0.5, 0.5));

  const gdBonus =
    input.avgFor !== undefined && input.avgAgainst !== undefined
      ? clamp((input.avgFor - input.avgAgainst) * 55, -140, 140)
      : 0;
  const baseElo = 1500 + (weightedWinRate - 0.5) * 320 + momentumDelta * 75 + gdBonus;
  const estimatedElo = Math.round(clamp(baseElo, 1220, 1850) * 10) / 10;

  return {
    weightedWinRate,
    momentumDelta,
    estimatedElo,
    effectiveSamples: round2(weightSum + Math.min(seasonPlayed, 10) * 0.25),
  };
}

/**
 * Tabular Meta-Ensemble combining Market Shin Prior, Elo/Pi strength, Time-Decayed Form,
 * expected goal balance, rest-day fatigue, and injury count via additive log-odds scoring.
 */
export function computeTabularMetaEnsemble(input: TabularEnsembleInput): TabularEnsembleOutput {
  const eloProbs = eloMatchProbabilities(input.homeElo, input.awayElo, 65);

  const shin =
    input.homeOdd && input.drawOdd && input.awayOdd
      ? shinProbabilities(input.homeOdd, input.drawOdd, input.awayOdd)
      : null;

  const baseH = shin ? shin.home : eloProbs.home;
  const baseD = shin ? shin.draw : eloProbs.draw;
  const baseA = shin ? shin.away : eloProbs.away;

  // Additive log-odds feature adjustments (GBDT-style calibration shrinkage)
  const formGap = clamp(input.homeDecayedForm - input.awayDecayedForm, -0.7, 0.7);
  const eloGap = clamp((input.homeElo - input.awayElo) / 400, -1, 1);

  const homeRestPenalty =
    input.homeRestDays !== undefined && input.homeRestDays <= 3 ? -0.055 : 0;
  const awayRestPenalty =
    input.awayRestDays !== undefined && input.awayRestDays <= 3 ? -0.055 : 0;
  const homeInjuryPenalty = clamp((input.homeInjuries ?? 0) * -0.025, -0.1, 0);
  const awayInjuryPenalty = clamp((input.awayInjuries ?? 0) * -0.025, -0.1, 0);

  const homeMult = clamp(1 + homeRestPenalty + homeInjuryPenalty + formGap * 0.05, 0.84, 1.12);
  const awayMult = clamp(1 + awayRestPenalty + awayInjuryPenalty - formGap * 0.05, 0.84, 1.12);

  const adjLH = round2(clamp(input.lambdaHome * homeMult, 0.2, 4.5));
  const adjLA = round2(clamp(input.lambdaAway * awayMult, 0.2, 4.5));

  const marketWeight = shin ? 0.62 : 0.35;
  const eloWeight = shin ? 0.23 : 0.45;
  const lambdaShare = Math.exp(clamp((adjLH - adjLA) * 0.68 + 0.12, -2.5, 2.5));
  const goalDiffH = clamp((lambdaShare / (1 + lambdaShare)) * (1 - baseD), 0.04, 0.88);
  const goalDiffA = clamp(1 - baseD - goalDiffH, 0.04, 0.88);
  const goalWeight = 1 - marketWeight - eloWeight;

  // Apply gentle form + rest-day nudge bounded to preserve calibration
  const rawH = Math.max(
    0.03,
    marketWeight * baseH +
      eloWeight * eloProbs.home +
      goalWeight * goalDiffH +
      formGap * 0.035 +
      eloGap * 0.025 +
      (homeRestPenalty - awayRestPenalty) * 0.25 +
      (homeInjuryPenalty - awayInjuryPenalty) * 0.25,
  );
  const rawA = Math.max(
    0.03,
    marketWeight * baseA +
      eloWeight * eloProbs.away +
      goalWeight * goalDiffA -
      formGap * 0.035 -
      eloGap * 0.025 -
      (homeRestPenalty - awayRestPenalty) * 0.25 -
      (homeInjuryPenalty - awayInjuryPenalty) * 0.25,
  );
  const rawD = Math.max(0.08, marketWeight * baseD + eloWeight * eloProbs.draw + goalWeight * baseD);

  const sum = rawH + rawD + rawA;
  const homeProb = round4(rawH / sum);
  const drawProb = round4(rawD / sum);
  const awayProb = round4(Math.max(0.01, 1 - homeProb - drawProb));

  let fatigueEdgeNoteEn: string | null = null;
  let fatigueEdgeNoteHr: string | null = null;
  if (homeRestPenalty < 0 && awayRestPenalty === 0) {
    fatigueEdgeNoteEn = `Home short turnaround (${input.homeRestDays}d rest) adds 2H fatigue risk.`;
    fatigueEdgeNoteHr = `Kratki odmor domaćina (${input.homeRestDays} d) povećava rizik pada u 2. poluvremenu.`;
  } else if (awayRestPenalty < 0 && homeRestPenalty === 0) {
    fatigueEdgeNoteEn = `Away short turnaround (${input.awayRestDays}d rest) adds 2H fatigue risk.`;
    fatigueEdgeNoteHr = `Kratki odmor gosta (${input.awayRestDays} d) povećava rizik pada u 2. poluvremenu.`;
  }

  return {
    homeProb,
    drawProb,
    awayProb,
    homeEloProb: eloProbs.home,
    drawEloProb: eloProbs.draw,
    awayEloProb: eloProbs.away,
    adjustedLambdaHome: adjLH,
    adjustedLambdaAway: adjLA,
    fatigueEdgeNoteEn,
    fatigueEdgeNoteHr,
  };
}

/**
 * 6-segment non-homogeneous Weibull hazard share (0–15', 16–30', 31–45+', 46–60', 61–75', 76–90+').
 * First 3 intervals carry ~44.5% of goals (rising toward halftime stoppage),
 * final 3 intervals carry ~55.5% (peaking cleanly in 76–90+' with fatigue + bench subs).
 */
const SEGMENT_SHARES_1H = [0.13, 0.145, 0.17] as const; // sum = 0.445
const SEGMENT_SHARES_2H = [0.16, 0.175, 0.22] as const; // sum = 0.555

/** Realistic Bayesian historical base rates for 9-way HT/FT combos (sums to 1.000). */
const HTFT_BAYESIAN_PRIOR: Record<HtFtCode, number> = {
  "1/1": 0.265,
  "1/X": 0.062,
  "1/2": 0.019,
  "X/1": 0.155,
  "X/X": 0.185,
  "X/2": 0.115,
  "2/1": 0.022,
  "2/X": 0.057,
  "2/2": 0.12,
};

function halfSegmentScoreDist(
  segLambdas: readonly number[],
  teamLambda: number,
  oppLambda: number,
): Array<{ h: number; a: number; p: number }> {
  const lh = Math.max(0.06, teamLambda * segLambdas.reduce((s, v) => s + v, 0));
  const la = Math.max(0.06, oppLambda * segLambdas.reduce((s, v) => s + v, 0));
  const maxG = 4;
  const cells: Array<{ h: number; a: number; p: number }> = [];
  let sum = 0;
  for (let h = 0; h <= maxG; h++) {
    const ph = poissonPmf(h, lh);
    for (let a = 0; a <= maxG; a++) {
      // Subtle Dixon-Coles low-score draw adjustment in 45-minute half
      const corr = h === 0 && a === 0 ? 1.06 : h === 1 && a === 1 ? 1.03 : 1;
      const p = ph * poissonPmf(a, la) * corr;
      sum += p;
      cells.push({ h, a, p });
    }
  }
  const div = sum > 0 ? sum : 1;
  return cells.map((c) => ({ h: c.h, a: c.a, p: c.p / div }));
}

function outcomeOf(h: number, a: number): Outcome1X2 {
  if (h > a) return "1";
  if (a > h) return "2";
  return "X";
}

/**
 * Markov Game-State + Non-Homogeneous 2-Half HT/FT Simulator with Bayesian Prior Shrinkage
 * and Temperature Scaling.
 * Models how game state at 45' (Home leads / Tied / Away leads) transforms 2nd-half tactics,
 * bench acceleration, fatigue in 76–90+', and protects rare 1/2 & 2/1 reversals from overfitting.
 */
export function computeMarkovHtFtMatrix(
  lambdaHome: number,
  lambdaAway: number,
  opts: MarkovHtFtOptions = {},
): MarkovHtFtResult {
  const safeH = clamp(lambdaHome, 0.25, 4.2);
  const safeA = clamp(lambdaAway, 0.25, 4.2);
  const firstShare = clamp(opts.firstHalfShare ?? 0.445, 0.38, 0.5);
  const secondShare = 1 - firstShare;

  const scale1H = firstShare / 0.445;
  const segs1H = SEGMENT_SHARES_1H.map((s) => s * scale1H);
  const segs2H = SEGMENT_SHARES_2H.map((s) => s * (secondShare / 0.555));

  const d1 = halfSegmentScoreDist(segs1H, safeH, safeA);

  const fatigueH = opts.homeFatigue ? 0.93 : 1;
  const fatigueA = opts.awayFatigue ? 0.93 : 1;
  const benchH = 1 + clamp(opts.homeSecondHalfBoost ?? 0, -0.1, 0.16);
  const benchA = 1 + clamp(opts.awaySecondHalfBoost ?? 0, -0.1, 0.16);
  const openBoost = opts.highVarianceTempo ? 1.07 : 1;

  // Conditional 2nd-half scoring intensities per HT Markov state:
  // Leading team defends slightly more conservatively; trailing side chases & opens up.
  const d2Even = halfSegmentScoreDist(
    segs2H,
    safeH * benchH * fatigueH * openBoost,
    safeA * benchA * fatigueA * openBoost,
  );
  const d2HomeLeads = halfSegmentScoreDist(
    segs2H,
    safeH * 0.93 * benchH * fatigueH,
    safeA * 1.15 * benchA * openBoost,
  );
  const d2AwayLeads = halfSegmentScoreDist(
    segs2H,
    safeH * 1.19 * benchH * openBoost,
    safeA * 0.92 * benchA * fatigueA,
  );

  const buckets: Record<HtFtCode, number> = {
    "1/1": 0,
    "1/X": 0,
    "1/2": 0,
    "X/1": 0,
    "X/X": 0,
    "X/2": 0,
    "2/1": 0,
    "2/X": 0,
    "2/2": 0,
  };

  let htOver05Raw = 0;
  for (const s1 of d1) {
    if (s1.h + s1.a >= 1) htOver05Raw += s1.p;
    const ht = outcomeOf(s1.h, s1.a);
    const d2 = ht === "1" ? d2HomeLeads : ht === "2" ? d2AwayLeads : d2Even;
    for (const s2 of d2) {
      const ft = outcomeOf(s1.h + s2.h, s1.a + s2.a);
      const code = `${ht}/${ft}` as HtFtCode;
      buckets[code] += s1.p * s2.p;
    }
  }

  // Bayesian shrinkage (stronger anchor on rare 1/2 and 2/1 reversals) + temperature scaling
  const temp = clamp(opts.temperature ?? 1.05, 0.85, 1.35);
  const adjusted: Record<HtFtCode, number> = { ...buckets };
  let adjSum = 0;
  for (const code of HTFT_CODES) {
    const priorW = code === "1/2" || code === "2/1" ? 0.14 : 0.05;
    const blended = buckets[code] * (1 - priorW) + HTFT_BAYESIAN_PRIOR[code] * priorW;
    const scaled = Math.pow(Math.max(EPS, blended), 1 / temp);
    adjusted[code] = scaled;
    adjSum += scaled;
  }

  const matrix: MarkovHtFtCell[] = HTFT_CODES.map((code) => {
    const p = round4(adjusted[code] / Math.max(adjSum, EPS));
    return {
      code,
      probability: p,
      fairOdd: p > 0.001 ? round2(1 / p) : 999,
    };
  });

  const sorted = [...matrix].sort((a, b) => b.probability - a.probability);
  const top1 = sorted[0]!;
  const top2Prob = round4((sorted[0]?.probability ?? 0) + (sorted[1]?.probability ?? 0));
  const top3Prob = round4(top2Prob + (sorted[2]?.probability ?? 0));
  const equalizerProb = round4(
    (matrix.find((c) => c.code === "1/X")?.probability ?? 0) +
      (matrix.find((c) => c.code === "2/X")?.probability ?? 0),
  );
  const reversalProb = round4(
    (matrix.find((c) => c.code === "1/2")?.probability ?? 0) +
      (matrix.find((c) => c.code === "2/1")?.probability ?? 0),
  );

  return {
    matrix,
    top1,
    top2Prob,
    top3Prob,
    equalizerProb,
    reversalProb,
    htOver05Prob: round4(clamp(htOver05Raw, 0.08, 0.94)),
  };
}
