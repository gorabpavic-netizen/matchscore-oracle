import type {
  ScorelineCell,
  TotalixFullPrediction,
  TotalixPostMatchReview,
  TotalixWhatIfInput,
} from "./types";

export const TOTALIX_MIN_DATE = "2026-01-01";
export const TOTALIX_TZ = "Europe/Zagreb";

export function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

export function roundTo(n: number, decimals = 2): number {
  const f = 10 ** decimals;
  return Math.round(n * f) / f;
}

export function formatZagrebDate(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TOTALIX_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const y = parts.find((p) => p.type === "year")?.value ?? "2026";
  const m = parts.find((p) => p.type === "month")?.value ?? "01";
  const d = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${y}-${m}-${d}`;
}

export function addDaysYmd(ymd: string, deltaDays: number): string {
  const parts = ymd.split("-").map(Number);
  const y = parts[0] ?? 2026;
  const m = parts[1] ?? 1;
  const d = parts[2] ?? 1;
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

export function ymdToCompact(ymd: string): string {
  return ymd.replaceAll("-", "");
}

function lgamma(z: number): number {
  const cof = [
    76.180091729471, -86.505320329417, 24.014098240831, -1.23173957245, 0.001208650974,
    -0.000005395239,
  ];
  const x = z;
  let y = z;
  let tmp = x + 5.5;
  tmp -= (x + 0.5) * Math.log(tmp);
  let ser = 1.00000000019;
  for (let j = 0; j < 6; j++) {
    y += 1;
    ser += (cof[j] ?? 0) / y;
  }
  return -tmp + Math.log((2.506628274631 * ser) / x);
}

export function poissonPmf(k: number, lambda: number): number {
  if (k < 0 || !Number.isInteger(k)) return 0;
  const mu = Math.max(0.01, lambda);
  return Math.exp(-mu + k * Math.log(mu) - lgamma(k + 1));
}

export function negBinPmf(k: number, mean: number, r: number): number {
  if (k < 0 || !Number.isInteger(k)) return 0;
  const mu = Math.max(0.05, mean);
  const shape = clamp(r, 4, 80);
  const p = shape / (shape + mu);
  const logProb =
    lgamma(k + shape) - lgamma(k + 1) - lgamma(shape) + shape * Math.log(p) + k * Math.log(1 - p);
  return Math.exp(logProb);
}

export function negBinCdf(maxK: number, mean: number, r: number): number {
  const limit = Math.floor(maxK);
  if (limit < 0) return 0;
  let sum = 0;
  for (let k = 0; k <= limit; k++) {
    sum += negBinPmf(k, mean, r);
  }
  return clamp(sum, 0, 1);
}

/** Deterministic PRNG (Mulberry32) so Monte Carlo output is reproducible for tests & UI. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function samplePoisson(lambda: number, rng: () => number): number {
  const mu = clamp(lambda, 0.05, 12);
  const L = Math.exp(-mu);
  let k = 0;
  let p = 1;
  do {
    k += 1;
    p *= rng();
  } while (p > L && k < 18);
  return k - 1;
}

function sampleGammaInt(shapeInt: number, rng: () => number): number {
  let sum = 0;
  for (let i = 0; i < shapeInt; i++) {
    const u = Math.max(1e-9, rng());
    sum -= Math.log(u);
  }
  return sum;
}

function sampleNegBin(mean: number, dispersionR: number, rng: () => number): number {
  const rInt = clamp(Math.round(dispersionR), 5, 40);
  const gammaSample = sampleGammaInt(rInt, rng);
  const effectiveLambda = (clamp(mean, 0.5, 25) * gammaSample) / rInt;
  const L = Math.exp(-Math.min(effectiveLambda, 35));
  let k = 0;
  let p = 1;
  do {
    k += 1;
    p *= rng();
  } while (p > L && k < 35);
  return k - 1;
}

function dixonColesTau(h: number, a: number, lh: number, la: number, rho: number): number {
  if (h === 0 && a === 0) return Math.max(0.05, 1 - lh * la * rho);
  if (h === 0 && a === 1) return Math.max(0.05, 1 + lh * rho);
  if (h === 1 && a === 0) return Math.max(0.05, 1 + la * rho);
  if (h === 1 && a === 1) return Math.max(0.05, 1 - rho);
  return 1;
}

function hashSeed(input: TotalixWhatIfInput): number {
  const s = `${input.lambdaHomeGoals.toFixed(3)}|${input.lambdaAwayGoals.toFixed(3)}|${input.lambdaHomeCorners.toFixed(2)}|${input.lambdaAwayCorners.toFixed(2)}|${input.tempoMultiplier.toFixed(2)}`;
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function parseTotalixRecordStrength(recordSummary: string): {
  winPct: number;
  games: number;
  reliability: number;
} {
  const cleaned = recordSummary.trim();
  if (!cleaned) return { winPct: 0.5, games: 0, reliability: 0 };
  const parts = cleaned.split("-").map((x) => Number(x.trim()));
  const w = parts[0] ?? 0;
  const d = parts[1] ?? 0;
  const l = parts[2] ?? 0;
  const games = w + d + l;
  if (!Number.isFinite(games) || games <= 0) {
    return { winPct: 0.5, games: 0, reliability: 0 };
  }
  return {
    winPct: clamp((w + 0.5 * d) / games, 0.12, 0.88),
    games,
    reliability: clamp(games / 12, 0, 1),
  };
}

export function fitTotalixLambdasFromOdds(params: {
  homeProb: number;
  drawProb: number;
  awayProb: number;
  overLine?: number | null;
  overProb?: number | null;
  baselineTotal?: number;
  dcRho?: number;
}): { lambdaHome: number; lambdaAway: number } {
  const {
    homeProb,
    drawProb,
    awayProb,
    overLine = null,
    overProb = null,
    baselineTotal = 2.65,
    dcRho = -0.055,
  } = params;

  const hasValidLine =
    overLine !== null &&
    overProb !== null &&
    (Math.abs(overLine - 1.5) < 0.06 ||
      Math.abs(overLine - 2.5) < 0.06 ||
      Math.abs(overLine - 3.5) < 0.06 ||
      Math.abs(overLine - 4.5) < 0.06);

  const lineBoost = hasValidLine
    ? ((overLine ?? 2.5) - 2.5) * 0.45 + ((overProb ?? 0.5) - 0.5) * 0.45
    : 0;
  const totalBase = clamp(baselineTotal + lineBoost, 1.8, 4.1);
  let lh = clamp(totalBase * 0.53 + (homeProb - awayProb) * 1.15, 0.35, 3.8);
  let la = clamp(totalBase * 0.47 + (awayProb - homeProb) * 1.15, 0.3, 3.5);

  const evalLoss = (x: number, y: number): number => {
    const MAX_G = 8;
    const pH = Array.from({ length: MAX_G + 1 }, (_, k) => poissonPmf(k, x));
    const pA = Array.from({ length: MAX_G + 1 }, (_, k) => poissonPmf(k, y));
    let wSum = 0;
    let hw = 0;
    let dw = 0;
    let aw = 0;
    let ov = 0;
    const targetCutoff = hasValidLine ? Math.ceil(overLine!) : 3;
    for (let h = 0; h <= MAX_G; h += 1) {
      for (let a = 0; a <= MAX_G; a += 1) {
        const w = (pH[h] ?? 0) * (pA[a] ?? 0) * dixonColesTau(h, a, x, y, dcRho);
        wSum += w;
        if (h > a) hw += w;
        else if (h === a) dw += w;
        else aw += w;
        if (hasValidLine && h + a >= targetCutoff) ov += w;
      }
    }
    const norm = wSum || 1;
    hw /= norm;
    dw /= norm;
    aw /= norm;
    ov /= norm;
    let err = (hw - homeProb) ** 2 + (dw - drawProb) ** 2 + (aw - awayProb) ** 2;
    if (hasValidLine && overProb !== null) {
      err += (ov - overProb) ** 2 * 1.35;
    } else {
      err += (x + y - totalBase) ** 2 * 0.04;
    }
    return err;
  };

  let best = evalLoss(lh, la);
  for (const step of [0.35, 0.16, 0.07, 0.03]) {
    for (let it = 0; it < 6; it += 1) {
      let moved = false;
      for (const [dx, dy] of [
        [step, 0],
        [-step, 0],
        [0, step],
        [0, -step],
        [step, step],
        [-step, -step],
        [step, -step],
        [-step, step],
      ] as const) {
        const nx = clamp(lh + dx, 0.25, 4.2);
        const ny = clamp(la + dy, 0.2, 3.8);
        const nl = evalLoss(nx, ny);
        if (nl < best - 1e-7) {
          lh = nx;
          la = ny;
          best = nl;
          moved = true;
        }
      }
      if (!moved) break;
    }
  }
  return { lambdaHome: roundTo(lh, 3), lambdaAway: roundTo(la, 3) };
}

export function analyzeTotalixMatch(rawInput: TotalixWhatIfInput): TotalixFullPrediction {
  const tempo = clamp(rawInput.tempoMultiplier, 0.75, 1.35);
  const lambdaHomeGoals = clamp(rawInput.lambdaHomeGoals * tempo, 0.2, 4.5);
  const lambdaAwayGoals = clamp(rawInput.lambdaAwayGoals * tempo, 0.2, 4.5);
  const lambdaTotalGoals = lambdaHomeGoals + lambdaAwayGoals;

  const cornerTempo = 1 + (tempo - 1) * 0.55;
  const lambdaHomeCorners = clamp(rawInput.lambdaHomeCorners * cornerTempo, 1.2, 11.5);
  const lambdaAwayCorners = clamp(rawInput.lambdaAwayCorners * cornerTempo, 1.2, 11.5);
  const lambdaTotalCorners = lambdaHomeCorners + lambdaAwayCorners;

  const rho = clamp(rawInput.dcRho, -0.18, 0.08);
  const dispersionR = clamp(rawInput.dispersionR, 8, 25);
  const trials = clamp(Math.round(rawInput.monteCarloTrials ?? 10000), 1000, 20000);

  // 1. Analytical Dixon-Coles matrix up to 10x10 for exact normalization
  const MAX_ANALYTICAL = 10;
  const gridAnalytical: number[][] = Array.from({ length: MAX_ANALYTICAL + 1 }, () =>
    new Array<number>(MAX_ANALYTICAL + 1).fill(0),
  );
  let totalWeight = 0;
  for (let h = 0; h <= MAX_ANALYTICAL; h++) {
    const pH = poissonPmf(h, lambdaHomeGoals);
    for (let a = 0; a <= MAX_ANALYTICAL; a++) {
      const pA = poissonPmf(a, lambdaAwayGoals);
      const tau = dixonColesTau(h, a, lambdaHomeGoals, lambdaAwayGoals, rho);
      const p = pH * pA * tau;
      gridAnalytical[h]![a] = p;
      totalWeight += p;
    }
  }
  const norm = totalWeight > 0 ? totalWeight : 1;

  let anHome = 0;
  let anDraw = 0;
  let anAway = 0;
  let anO15 = 0;
  let anO25 = 0;
  let anO35 = 0;
  let anBtts = 0;

  for (let h = 0; h <= MAX_ANALYTICAL; h++) {
    for (let a = 0; a <= MAX_ANALYTICAL; a++) {
      const p = (gridAnalytical[h]![a] ?? 0) / norm;
      gridAnalytical[h]![a] = p;
      if (h > a) anHome += p;
      else if (h === a) anDraw += p;
      else anAway += p;
      const tot = h + a;
      if (tot >= 2) anO15 += p;
      if (tot >= 3) anO25 += p;
      if (tot >= 4) anO35 += p;
      if (h >= 1 && a >= 1) anBtts += p;
    }
  }

  // 2. Seeded Monte Carlo simulation (10,000 trials)
  const rng = mulberry32(hashSeed(rawInput));
  const mcGrid: number[][] = Array.from({ length: 6 }, () => new Array<number>(6).fill(0));
  let mcHome = 0;
  let mcDraw = 0;
  let mcAway = 0;
  let mcO15 = 0;
  let mcO25 = 0;
  let mcO35 = 0;
  let mcBtts = 0;
  let mcC85 = 0;
  let mcC95 = 0;
  let mcC105 = 0;

  for (let i = 0; i < trials; i++) {
    const hg = samplePoisson(lambdaHomeGoals, rng);
    const ag = samplePoisson(lambdaAwayGoals, rng);
    if (hg > ag) mcHome += 1;
    else if (hg === ag) mcDraw += 1;
    else mcAway += 1;
    const totG = hg + ag;
    if (totG >= 2) mcO15 += 1;
    if (totG >= 3) mcO25 += 1;
    if (totG >= 4) mcO35 += 1;
    if (hg >= 1 && ag >= 1) mcBtts += 1;
    if (hg <= 5 && ag <= 5) {
      mcGrid[hg]![ag] = (mcGrid[hg]![ag] ?? 0) + 1;
    }

    const totalCornersTrial =
      sampleNegBin(lambdaHomeCorners, dispersionR, rng) +
      sampleNegBin(lambdaAwayCorners, dispersionR, rng);
    if (totalCornersTrial >= 9) mcC85 += 1;
    if (totalCornersTrial >= 10) mcC95 += 1;
    if (totalCornersTrial >= 11) mcC105 += 1;
  }

  // Blend 70% exact analytical Dixon-Coles + 30% Monte Carlo simulation (coherent & crisp)
  const homeWinRaw = 0.7 * anHome + 0.3 * (mcHome / trials);
  const drawRaw = 0.7 * anDraw + 0.3 * (mcDraw / trials);
  const awayWinRaw = 0.7 * anAway + 0.3 * (mcAway / trials);
  const splitSum = homeWinRaw + drawRaw + awayWinRaw || 1;
  const homeWin = homeWinRaw / splitSum;
  const draw = drawRaw / splitSum;
  const awayWin = awayWinRaw / splitSum;

  const recommended: "1" | "X" | "2" =
    homeWin >= draw && homeWin >= awayWin ? "1" : awayWin >= draw ? "2" : "X";

  const p1X = homeWin + draw;
  const pX2 = awayWin + draw;
  const p12 = homeWin + awayWin;
  let doubleChance: "1X" | "X2" | "12" = "1X";
  let doubleChanceProb = p1X;
  if (pX2 > doubleChanceProb && awayWin >= homeWin) {
    doubleChance = "X2";
    doubleChanceProb = pX2;
  } else if (p12 > doubleChanceProb && draw < 0.24) {
    doubleChance = "12";
    doubleChanceProb = p12;
  }

  const over15 = clamp(0.7 * anO15 + 0.3 * (mcO15 / trials), 0.05, 0.98);
  const over25 = clamp(0.7 * anO25 + 0.3 * (mcO25 / trials), 0.03, Math.min(over15, 0.95));
  const under25 = 1 - over25;
  const over35 = clamp(0.7 * anO35 + 0.3 * (mcO35 / trials), 0.01, Math.min(over25, 0.88));
  const bttsYes = clamp(0.7 * anBtts + 0.3 * (mcBtts / trials), 0.05, 0.95);
  const bttsNo = 1 - bttsYes;

  const goalTempoIndex = Math.round(clamp((lambdaTotalGoals / 4.2) * 100, 18, 98));
  const attackVitalityHome = Math.round(clamp((lambdaHomeGoals / 2.6) * 100, 20, 99));
  const attackVitalityAway = Math.round(clamp((lambdaAwayGoals / 2.6) * 100, 20, 99));

  const goalCandidates: Array<{
    tip: "OVER 2.5" | "UNDER 2.5" | "BTTS YES";
    prob: number;
  }> = [
    { tip: "OVER 2.5", prob: over25 },
    { tip: "UNDER 2.5", prob: under25 },
    { tip: "BTTS YES", prob: bttsYes },
  ];
  goalCandidates.sort((a, b) => b.prob - a.prob);
  const topGoal = goalCandidates[0]!;

  // Corner volume (70% Negative Binomial + 30% Monte Carlo)
  const nbOver85 = 1 - negBinCdf(8, lambdaTotalCorners, dispersionR);
  const nbOver95 = 1 - negBinCdf(9, lambdaTotalCorners, dispersionR);
  const nbOver105 = 1 - negBinCdf(10, lambdaTotalCorners, dispersionR);

  const over85 = clamp(0.7 * nbOver85 + 0.3 * (mcC85 / trials), 0.05, 0.96);
  const over95 = clamp(0.7 * nbOver95 + 0.3 * (mcC95 / trials), 0.03, Math.min(over85, 0.93));
  const under95 = 1 - over95;
  const over105 = clamp(0.7 * nbOver105 + 0.3 * (mcC105 / trials), 0.02, Math.min(over95, 0.88));
  const under105 = 1 - over105;

  const cornerOptions: Array<{
    tip: "OVER 8.5" | "OVER 9.5" | "UNDER 9.5" | "UNDER 10.5";
    prob: number;
  }> = [
    { tip: "OVER 8.5", prob: over85 },
    { tip: "OVER 9.5", prob: over95 },
    { tip: "UNDER 9.5", prob: under95 },
    { tip: "UNDER 10.5", prob: under105 },
  ];
  // Prefer sweet spot around 58%-72% so picks are informative and realistic
  cornerOptions.sort((a, b) => Math.abs(a.prob - 0.63) - Math.abs(b.prob - 0.63));
  const topCorner = cornerOptions[0]!;

  // 4. Scoreline Grid (6x6: 0..5 goals)
  const scoreGrid: ScorelineCell[][] = [];
  const allCells: ScorelineCell[] = [];
  for (let h = 0; h <= 5; h++) {
    const row: ScorelineCell[] = [];
    for (let a = 0; a <= 5; a++) {
      const probAnalytical = gridAnalytical[h]![a] ?? 0;
      const probMonteCarlo = (mcGrid[h]![a] ?? 0) / trials;
      const probBlended = 0.7 * probAnalytical + 0.3 * probMonteCarlo;
      const cell: ScorelineCell = {
        home: h,
        away: a,
        score: `${h}:${a}`,
        probAnalytical: roundTo(probAnalytical, 4),
        probMonteCarlo: roundTo(probMonteCarlo, 4),
        probBlended: roundTo(probBlended, 4),
        fairOdd: roundTo(1 / Math.max(0.005, probBlended), 2),
        outcome: h > a ? "1" : h === a ? "X" : "2",
        totalGoals: h + a,
      };
      row.push(cell);
      allCells.push(cell);
    }
    scoreGrid.push(row);
  }

  allCells.sort((a, b) => b.probBlended - a.probBlended);
  const topScores = allCells.slice(0, 6);

  // Choose an outcome-coherent, tempo-aware primary scoreline instead of raw Poisson 1:1 collapse
  let targetH = 1;
  let targetA = 1;
  if (recommended === "X") {
    if (lambdaTotalGoals < 2.15) {
      targetH = 0;
      targetA = 0;
    } else if (lambdaTotalGoals >= 3.18 || (lambdaTotalGoals >= 2.98 && bttsYes >= 0.6)) {
      targetH = 2;
      targetA = 2;
    } else {
      targetH = 1;
      targetA = 1;
    }
  } else if (recommended === "1") {
    let h = Math.round(lambdaHomeGoals);
    let a = Math.round(lambdaAwayGoals);
    if (a === 1 && lambdaAwayGoals < 1.02 && bttsYes < 0.55) a = 0;
    if (h === 2 && lambdaHomeGoals >= 2.2 && lambdaHomeGoals - lambdaAwayGoals >= 1.0) h = 3;
    if (h <= a) {
      if (lambdaTotalGoals < 2.6 && a > 0) a = Math.max(0, h - 1);
      else h = a + 1;
    }
    if (h <= a) h = a + 1;
    targetH = clamp(h, 1, 5);
    targetA = clamp(a, 0, 4);
  } else {
    let h = Math.round(lambdaHomeGoals);
    let a = Math.round(lambdaAwayGoals);
    if (h === 1 && lambdaHomeGoals < 1.02 && bttsYes < 0.55) h = 0;
    if (a === 2 && lambdaAwayGoals >= 2.2 && lambdaAwayGoals - lambdaHomeGoals >= 1.0) a = 3;
    if (a <= h) {
      if (lambdaTotalGoals < 2.6 && h > 0) h = Math.max(0, a - 1);
      else a = h + 1;
    }
    if (a <= h) a = h + 1;
    targetA = clamp(a, 1, 5);
    targetH = clamp(h, 0, 4);
  }

  const mostLikelyScore =
    allCells.find((c) => c.home === targetH && c.away === targetA) ??
    allCells.find((c) => c.outcome === recommended) ??
    allCells[0]!;

  return {
    lambdaHomeGoals: roundTo(lambdaHomeGoals, 2),
    lambdaAwayGoals: roundTo(lambdaAwayGoals, 2),
    lambdaTotalGoals: roundTo(lambdaTotalGoals, 2),
    lambdaHomeCorners: roundTo(lambdaHomeCorners, 2),
    lambdaAwayCorners: roundTo(lambdaAwayCorners, 2),
    lambdaTotalCorners: roundTo(lambdaTotalCorners, 2),
    monteCarloTrials: trials,
    threeWay: {
      homeWin: roundTo(homeWin, 4),
      draw: roundTo(draw, 4),
      awayWin: roundTo(awayWin, 4),
      fairHome: roundTo(1 / Math.max(0.02, homeWin), 2),
      fairDraw: roundTo(1 / Math.max(0.02, draw), 2),
      fairAway: roundTo(1 / Math.max(0.02, awayWin), 2),
      recommended,
      doubleChance,
      doubleChanceProb: roundTo(doubleChanceProb, 4),
    },
    goalFlow: {
      over15: roundTo(over15, 4),
      over25: roundTo(over25, 4),
      under25: roundTo(under25, 4),
      over35: roundTo(over35, 4),
      bttsYes: roundTo(bttsYes, 4),
      bttsNo: roundTo(bttsNo, 4),
      goalTempoIndex,
      attackVitalityHome,
      attackVitalityAway,
      primaryGoalTip: topGoal.tip,
      primaryGoalProb: roundTo(topGoal.prob, 4),
    },
    cornerVolume: {
      over85: roundTo(over85, 4),
      over95: roundTo(over95, 4),
      under95: roundTo(under95, 4),
      over105: roundTo(over105, 4),
      primaryCornerTip: topCorner.tip,
      primaryCornerProb: roundTo(topCorner.prob, 4),
      primaryCornerFairOdd: roundTo(1 / Math.max(0.04, topCorner.prob), 2),
    },
    scoreGrid,
    topScores,
    mostLikelyScore,
  };
}

export function evaluateTotalixPostMatch(params: {
  prediction: TotalixFullPrediction;
  actualHome: number;
  actualAway: number;
  actualCornersTotal: number | null;
}): TotalixPostMatchReview {
  const { prediction, actualHome, actualAway, actualCornersTotal } = params;
  const actualOutcome: "1" | "X" | "2" =
    actualHome > actualAway ? "1" : actualHome === actualAway ? "X" : "2";
  const predictedOutcomeHit = prediction.threeWay.recommended === actualOutcome;
  const totalG = actualHome + actualAway;
  const goalLine25Actual = totalG >= 3 ? "OVER 2.5" : "UNDER 2.5";

  let goalTipHit = false;
  if (prediction.goalFlow.primaryGoalTip === "OVER 2.5") goalTipHit = totalG >= 3;
  else if (prediction.goalFlow.primaryGoalTip === "UNDER 2.5") goalTipHit = totalG <= 2;
  else goalTipHit = actualHome >= 1 && actualAway >= 1;

  const exactScoreHit =
    prediction.mostLikelyScore.home === actualHome &&
    prediction.mostLikelyScore.away === actualAway;

  const closeGoalDiffHit =
    prediction.mostLikelyScore.outcome === actualOutcome &&
    Math.abs(
      prediction.mostLikelyScore.home - prediction.mostLikelyScore.away - (actualHome - actualAway),
    ) <= 1;

  let cornerTipHit: boolean | null = null;
  if (actualCornersTotal !== null) {
    const tip = prediction.cornerVolume.primaryCornerTip;
    if (tip === "OVER 8.5") cornerTipHit = actualCornersTotal >= 9;
    else if (tip === "OVER 9.5") cornerTipHit = actualCornersTotal >= 10;
    else if (tip === "UNDER 9.5") cornerTipHit = actualCornersTotal <= 9;
    else cornerTipHit = actualCornersTotal <= 10;
  }

  return {
    actualHome,
    actualAway,
    actualOutcome,
    predictedOutcomeHit,
    goalLine25Actual,
    goalTipHit,
    exactScoreHit,
    closeGoalDiffHit,
    actualCornersTotal,
    cornerTipHit,
  };
}
