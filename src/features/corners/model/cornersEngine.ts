import type {
  CornerLineRow,
  CornersAccuracyEntry,
  CornersCalculation,
  CornersInput,
  GameStateContext,
  PlayStyleContext,
  WeatherContext,
} from "./types";

export const CORNERS_MIN_DATE = "2026-01-01";
export const ZAGREB_TZ = "Europe/Zagreb";

export function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function formatZagrebDate(dateInput: Date | string): string {
  const dt = typeof dateInput === "string" ? new Date(dateInput) : dateInput;
  if (!Number.isFinite(dt.getTime())) return CORNERS_MIN_DATE;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: ZAGREB_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(dt);
  const y = parts.find((p) => p.type === "year")?.value ?? "2026";
  const m = parts.find((p) => p.type === "month")?.value ?? "01";
  const d = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${y}-${m}-${d}`;
}

export function addDaysYmd(ymd: string, deltaDays: number): string {
  const dt = new Date(`${ymd}T12:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

export function ymdToCompact(ymd: string): string {
  return ymd.replaceAll("-", "");
}

/**
 * Lanczos approximation for ln(Gamma(z)), accurate to ~1e-13 for z > 0.
 */
export function lgamma(z: number): number {
  const g = 7;
  const p = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
    -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6,
    1.5056327351493116e-7,
  ];
  if (z < 0.5) {
    return Math.log(Math.PI) - Math.log(Math.sin(Math.PI * z)) - lgamma(1 - z);
  }
  const zz = z - 1;
  let x = p[0] ?? 1;
  for (let i = 1; i < g + 2; i += 1) {
    x += (p[i] ?? 0) / (zz + i);
  }
  const t = zz + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (zz + 0.5) * Math.log(t) - t + Math.log(x);
}

export function poissonPmf(k: number, lambda: number): number {
  if (k < 0) return 0;
  const safeLam = Math.max(0.05, lambda);
  return Math.exp(-safeLam + k * Math.log(safeLam) - lgamma(k + 1));
}

export function poissonCdf(maxK: number, lambda: number): number {
  const limit = Math.floor(maxK);
  if (limit < 0) return 0;
  let sum = 0;
  for (let k = 0; k <= limit; k += 1) {
    sum += poissonPmf(k, lambda);
  }
  return clamp(sum, 0, 1);
}

/**
 * Negative Binomial PMF parameterized by mean μ (lambda) and dispersion r:
 * Var(X) = μ + μ² / r  (reduces to Poisson as r → ∞).
 */
export function negBinPmf(k: number, mean: number, r: number): number {
  if (k < 0) return 0;
  const safeMean = Math.max(0.05, mean);
  const safeR = Math.max(1.5, r);
  const p = safeR / (safeR + safeMean);
  const logProb =
    lgamma(k + safeR) - lgamma(safeR) - lgamma(k + 1) + safeR * Math.log(p) + k * Math.log(1 - p);
  return Math.exp(logProb);
}

export function negBinCdf(maxK: number, mean: number, r: number): number {
  const limit = Math.floor(maxK);
  if (limit < 0) return 0;
  let sum = 0;
  for (let k = 0; k <= limit; k += 1) {
    sum += negBinPmf(k, mean, r);
  }
  return clamp(sum, 0, 1);
}

export function resolveContextMultipliers(
  gameState: GameStateContext,
  style: PlayStyleContext,
  weather: WeatherContext,
): { factorHome: number; factorAway: number } {
  let factorHome = 1.0;
  let factorAway = 1.0;

  if (gameState === "home_fav_low_block") {
    factorHome *= 1.07;
    factorAway *= 0.96;
  } else if (gameState === "away_fav_low_block") {
    factorAway *= 1.07;
    factorHome *= 0.96;
  } else if (gameState === "tight_battle") {
    factorHome *= 0.96;
    factorAway *= 0.96;
  }

  if (style === "wing_cross_heavy") {
    factorHome *= 1.06;
    factorAway *= 1.04;
  } else if (style === "central_slow") {
    factorHome *= 0.94;
    factorAway *= 0.94;
  }

  if (weather === "wind_rain") {
    factorHome *= 0.97;
    factorAway *= 0.97;
  }

  return {
    factorHome: Number(clamp(factorHome, 0.8, 1.25).toFixed(3)),
    factorAway: Number(clamp(factorAway, 0.8, 1.25).toFixed(3)),
  };
}

function lineProbabilities(line: number, lambdaTotal: number, dispersionR: number): CornerLineRow {
  const isWhole = Math.abs(line - Math.round(line)) < 1e-6;
  if (isWhole) {
    const k = Math.round(line);
    const pPushNb = clamp(negBinPmf(k, lambdaTotal, dispersionR), 0, 0.5);
    const pUnderNb = clamp(negBinCdf(k - 1, lambdaTotal, dispersionR), 0.001, 0.998);
    const pOverNb = clamp(1 - pUnderNb - pPushNb, 0.001, 0.998);

    const pPushPo = clamp(poissonPmf(k, lambdaTotal), 0, 0.5);
    const pUnderPo = clamp(poissonCdf(k - 1, lambdaTotal), 0.001, 0.998);
    const pOverPo = clamp(1 - pUnderPo - pPushPo, 0.001, 0.998);

    return {
      line,
      isWhole: true,
      pOverNegBin: Number(pOverNb.toFixed(4)),
      pUnderNegBin: Number(pUnderNb.toFixed(4)),
      pPushNegBin: Number(pPushNb.toFixed(4)),
      pOverPoisson: Number(pOverPo.toFixed(4)),
      pUnderPoisson: Number(pUnderPo.toFixed(4)),
      pPushPoisson: Number(pPushPo.toFixed(4)),
    };
  }

  const kFloor = Math.floor(line);
  const pUnderNb = clamp(negBinCdf(kFloor, lambdaTotal, dispersionR), 0.001, 0.999);
  const pOverNb = clamp(1 - pUnderNb, 0.001, 0.999);

  const pUnderPo = clamp(poissonCdf(kFloor, lambdaTotal), 0.001, 0.999);
  const pOverPo = clamp(1 - pUnderPo, 0.001, 0.999);

  return {
    line,
    isWhole: false,
    pOverNegBin: Number(pOverNb.toFixed(4)),
    pUnderNegBin: Number(pUnderNb.toFixed(4)),
    pPushNegBin: 0,
    pOverPoisson: Number(pOverPo.toFixed(4)),
    pUnderPoisson: Number(pUnderPo.toFixed(4)),
    pPushPoisson: 0,
  };
}

/**
 * Computes full Corners O/U analysis:
 * 1) Recency-blended CF/CA (default 65% season / 35% recent)
 * 2) Opponent adjustment: Lambda_D = (CF_D * CA_G) / L_gost, Lambda_G = (CF_G * CA_D) / L_dom
 * 3) Game state / style / weather adjustment -> Lambda_Ukupno
 * 4) Negative Binomial (with dispersion r) & Poisson probabilities for half & whole Asian lines
 * 5) Bookmaker de-vig & exact EV (including Push refund formula on whole lines) + concrete tip
 */
export function computeCorners(input: CornersInput): CornersCalculation {
  const wSeason = clamp(input.seasonWeight, 0, 1);
  const wRecent = 1 - wSeason;

  const cfHomeBlended = clamp(wSeason * input.cfHomeSeason + wRecent * input.cfHomeRecent, 1.5, 12);
  const caHomeBlended = clamp(wSeason * input.caHomeSeason + wRecent * input.caHomeRecent, 1.5, 12);
  const cfAwayBlended = clamp(wSeason * input.cfAwaySeason + wRecent * input.cfAwayRecent, 1.5, 12);
  const caAwayBlended = clamp(wSeason * input.caAwaySeason + wRecent * input.caAwayRecent, 1.5, 12);

  const lHome = clamp(input.leagueAvgHome, 2.5, 9);
  const lAway = clamp(input.leagueAvgAway, 2.5, 9);

  // Step 1: Opponent adjustment
  const lambdaHomeBase = (cfHomeBlended * caAwayBlended) / lAway;
  const lambdaAwayBase = (cfAwayBlended * caHomeBlended) / lHome;

  // Step 2: Context adjustment (style, game state, weather or custom factor)
  const autoMult = resolveContextMultipliers(input.gameState, input.style, input.weather);
  const factorHome =
    input.customFactorHome !== undefined &&
    input.customFactorHome !== null &&
    Number.isFinite(input.customFactorHome)
      ? clamp(input.customFactorHome, 0.75, 1.35)
      : autoMult.factorHome;
  const factorAway =
    input.customFactorAway !== undefined &&
    input.customFactorAway !== null &&
    Number.isFinite(input.customFactorAway)
      ? clamp(input.customFactorAway, 0.75, 1.35)
      : autoMult.factorAway;

  const lambdaHome = lambdaHomeBase * factorHome;
  const lambdaAway = lambdaAwayBase * factorAway;
  const lambdaTotal = clamp(lambdaHome + lambdaAway, 3.0, 22.0);

  const r = clamp(input.dispersionR, 4, 40);
  const mainLine = clamp(input.line, 4.5, 18.5);
  const mainProbs = lineProbabilities(mainLine, lambdaTotal, r);

  const pOver = input.distribution === "poisson" ? mainProbs.pOverPoisson : mainProbs.pOverNegBin;
  const pUnder =
    input.distribution === "poisson" ? mainProbs.pUnderPoisson : mainProbs.pUnderNegBin;
  const pPush = input.distribution === "poisson" ? mainProbs.pPushPoisson : mainProbs.pPushNegBin;

  const modelFairOddOver = Number(clamp((1 - pPush) / Math.max(0.01, pOver), 1.02, 50).toFixed(2));
  const modelFairOddUnder = Number(
    clamp((1 - pPush) / Math.max(0.01, pUnder), 1.02, 50).toFixed(2),
  );

  const validOver =
    input.oddOver !== null && Number.isFinite(input.oddOver) && input.oddOver > 1.01
      ? input.oddOver
      : null;
  const validUnder =
    input.oddUnder !== null && Number.isFinite(input.oddUnder) && input.oddUnder > 1.01
      ? input.oddUnder
      : null;

  const impOver = validOver !== null ? 1 / validOver : null;
  const impUnder = validUnder !== null ? 1 / validUnder : null;
  const impSum = impOver !== null && impUnder !== null ? impOver + impUnder : null;

  const fairOverBook = impOver !== null && impSum !== null && impSum > 0 ? impOver / impSum : null;
  const fairUnderBook =
    impUnder !== null && impSum !== null && impSum > 0 ? impUnder / impSum : null;
  const marginPct = impSum !== null ? Number(((impSum - 1) * 100).toFixed(2)) : null;

  // EV formulas matching prompt Section 3 (half-line vs whole Asian line with Push refund)
  const evOver =
    validOver !== null
      ? mainProbs.isWhole
        ? pOver * (validOver - 1) - pUnder
        : pOver * validOver - 1
      : null;
  const evUnder =
    validUnder !== null
      ? mainProbs.isWhole
        ? pUnder * (validUnder - 1) - pOver
        : pUnder * validUnder - 1
      : null;

  // Conditional win prob excluding push for clean edge comparison vs de-vigged book prob
  const pOverNoPush = 1 - pPush > 0.01 ? pOver / (1 - pPush) : pOver;
  const pUnderNoPush = 1 - pPush > 0.01 ? pUnder / (1 - pPush) : pUnder;

  const edgeOverPct =
    fairOverBook !== null
      ? Number(((pOverNoPush - fairOverBook) * 100).toFixed(1))
      : impOver !== null
        ? Number(((pOverNoPush - impOver) * 100).toFixed(1))
        : null;
  const edgeUnderPct =
    fairUnderBook !== null
      ? Number(((pUnderNoPush - fairUnderBook) * 100).toFixed(1))
      : impUnder !== null
        ? Number(((pUnderNoPush - impUnder) * 100).toFixed(1))
        : null;

  // Concrete tip on the active line
  let lineTipSide: "OVER" | "UNDER" = pOver >= pUnder ? "OVER" : "UNDER";
  let lineTipProb = lineTipSide === "OVER" ? pOver : pUnder;
  let lineTipEvPct: number | null =
    lineTipSide === "OVER"
      ? evOver !== null
        ? Number((evOver * 100).toFixed(1))
        : null
      : evUnder !== null
        ? Number((evUnder * 100).toFixed(1))
        : null;

  if (evOver !== null && evUnder !== null) {
    if (evOver > evUnder && evOver > 0.01) {
      lineTipSide = "OVER";
      lineTipProb = pOver;
      lineTipEvPct = Number((evOver * 100).toFixed(1));
    } else if (evUnder > evOver && evUnder > 0.01) {
      lineTipSide = "UNDER";
      lineTipProb = pUnder;
      lineTipEvPct = Number((evUnder * 100).toFixed(1));
    }
  }

  // Optimal concrete Over/Under pick across playable half lines [7.5, 8.5, 9.5, 10.5, 11.5]
  const halfCandidates = [7.5, 8.5, 9.5, 10.5, 11.5];
  let optimalLine = 9.5;
  let optimalSide: "OVER" | "UNDER" = pOver >= pUnder ? "OVER" : "UNDER";
  let optimalProb = lineTipProb;
  let bestScore = -999;

  for (const candLine of halfCandidates) {
    const row = lineProbabilities(candLine, lambdaTotal, r);
    const overP = input.distribution === "poisson" ? row.pOverPoisson : row.pOverNegBin;
    const underP = input.distribution === "poisson" ? row.pUnderPoisson : row.pUnderNegBin;

    for (const [side, prob] of [
      ["OVER", overP],
      ["UNDER", underP],
    ] as const) {
      if (prob < 0.53) continue;
      // Sweet spot: ~62.5% hit probability (fair odd ~1.60), penalize extremes > 74% or < 55%
      const distFromSweet = Math.abs(prob - 0.625);
      const lowPenalty = prob < 0.56 ? (0.56 - prob) * 1.5 : 0;
      const highPenalty = prob > 0.72 ? (prob - 0.72) * 2.0 : 0;
      const score = 1 - distFromSweet - lowPenalty - highPenalty;
      if (score > bestScore) {
        bestScore = score;
        optimalLine = candLine;
        optimalSide = side;
        optimalProb = prob;
      }
    }
  }

  const standardGrid = [7.5, 8.5, 9.0, 9.5, 10.0, 10.5, 11.5];
  if (!standardGrid.some((x) => Math.abs(x - mainLine) < 1e-6)) {
    standardGrid.push(mainLine);
    standardGrid.sort((a, b) => a - b);
  }
  const lineTable = standardGrid.map((ln) => lineProbabilities(ln, lambdaTotal, r));

  return {
    cfHomeBlended: Number(cfHomeBlended.toFixed(2)),
    caHomeBlended: Number(caHomeBlended.toFixed(2)),
    cfAwayBlended: Number(cfAwayBlended.toFixed(2)),
    caAwayBlended: Number(caAwayBlended.toFixed(2)),
    lambdaHomeBase: Number(lambdaHomeBase.toFixed(2)),
    lambdaAwayBase: Number(lambdaAwayBase.toFixed(2)),
    factorHome: Number(factorHome.toFixed(3)),
    factorAway: Number(factorAway.toFixed(3)),
    lambdaHome: Number(lambdaHome.toFixed(2)),
    lambdaAway: Number(lambdaAway.toFixed(2)),
    lambdaTotal: Number(lambdaTotal.toFixed(2)),
    isWholeLine: mainProbs.isWhole,
    pOver: Number(pOver.toFixed(4)),
    pUnder: Number(pUnder.toFixed(4)),
    pPush: Number(pPush.toFixed(4)),
    pOverPoisson: mainProbs.pOverPoisson,
    pUnderPoisson: mainProbs.pUnderPoisson,
    pPushPoisson: mainProbs.pPushPoisson,
    pOverNegBin: mainProbs.pOverNegBin,
    pUnderNegBin: mainProbs.pUnderNegBin,
    pPushNegBin: mainProbs.pPushNegBin,
    modelFairOddOver,
    modelFairOddUnder,
    impOver: impOver !== null ? Number(impOver.toFixed(4)) : null,
    impUnder: impUnder !== null ? Number(impUnder.toFixed(4)) : null,
    fairOverBook: fairOverBook !== null ? Number(fairOverBook.toFixed(4)) : null,
    fairUnderBook: fairUnderBook !== null ? Number(fairUnderBook.toFixed(4)) : null,
    marginPct,
    evOver: evOver !== null ? Number(evOver.toFixed(4)) : null,
    evUnder: evUnder !== null ? Number(evUnder.toFixed(4)) : null,
    edgeOverPct,
    edgeUnderPct,
    lineTipSide,
    lineTipProb: Number(lineTipProb.toFixed(4)),
    lineTipEvPct,
    optimalLine,
    optimalSide,
    optimalProb: Number(optimalProb.toFixed(4)),
    optimalFairOdd: Number((1 / Math.max(0.05, optimalProb)).toFixed(2)),
    lineTable,
  };
}

export function evaluateCornersSettlement(params: {
  line: number;
  predictedSide: "OVER" | "UNDER";
  pPredictedSide: number;
  actualTotalCorners: number;
}): { outcome: "WIN" | "LOSS" | "PUSH"; brierScore: number | null } {
  const isWhole = Math.abs(params.line - Math.round(params.line)) < 1e-6;
  if (isWhole && params.actualTotalCorners === Math.round(params.line)) {
    return { outcome: "PUSH", brierScore: null };
  }
  const wentOver = params.actualTotalCorners > params.line;
  const won =
    (params.predictedSide === "OVER" && wentOver) ||
    (params.predictedSide === "UNDER" && !wentOver);
  const actualBinary = won ? 1 : 0;
  const brier = Number(Math.pow(clamp(params.pPredictedSide, 0, 1) - actualBinary, 2).toFixed(4));
  return {
    outcome: won ? "WIN" : "LOSS",
    brierScore: brier,
  };
}

export function summarizeAccuracyLog(entries: CornersAccuracyEntry[]): {
  total: number;
  settledNonPush: number;
  wins: number;
  hitRatePct: number | null;
  avgBrier: number | null;
} {
  const nonPush = entries.filter((e) => e.outcome !== "PUSH");
  const wins = nonPush.filter((e) => e.outcome === "WIN").length;
  const briers = nonPush
    .map((e) => e.brierScore)
    .filter((b): b is number => b !== null && Number.isFinite(b));
  return {
    total: entries.length,
    settledNonPush: nonPush.length,
    wins,
    hitRatePct: nonPush.length > 0 ? Number(((wins / nonPush.length) * 100).toFixed(1)) : null,
    avgBrier:
      briers.length > 0
        ? Number((briers.reduce((acc, v) => acc + v, 0) / briers.length).toFixed(4))
        : null,
  };
}

export const CORNERS_PRESETS: Record<
  "balanced" | "high_wing" | "low_closed",
  Omit<CornersInput, "homeTeamName" | "awayTeamName" | "leagueName">
> = {
  balanced: {
    cfHomeSeason: 5.8,
    cfHomeRecent: 6.2,
    caHomeSeason: 4.3,
    caHomeRecent: 4.1,
    cfAwaySeason: 4.7,
    cfAwayRecent: 5.0,
    caAwaySeason: 5.4,
    caAwayRecent: 5.6,
    seasonWeight: 0.65,
    leagueAvgHome: 5.3,
    leagueAvgAway: 4.6,
    gameState: "neutral",
    style: "balanced",
    weather: "normal",
    distribution: "negbin",
    dispersionR: 15,
    line: 9.5,
    oddOver: 1.9,
    oddUnder: 1.9,
  },
  high_wing: {
    cfHomeSeason: 6.9,
    cfHomeRecent: 7.4,
    caHomeSeason: 3.9,
    caHomeRecent: 3.8,
    cfAwaySeason: 4.4,
    cfAwayRecent: 4.6,
    caAwaySeason: 6.3,
    caAwayRecent: 6.8,
    seasonWeight: 0.65,
    leagueAvgHome: 5.3,
    leagueAvgAway: 4.6,
    gameState: "home_fav_low_block",
    style: "wing_cross_heavy",
    weather: "normal",
    distribution: "negbin",
    dispersionR: 14,
    line: 10.5,
    oddOver: 1.95,
    oddUnder: 1.85,
  },
  low_closed: {
    cfHomeSeason: 4.3,
    cfHomeRecent: 4.0,
    caHomeSeason: 4.1,
    caHomeRecent: 3.9,
    cfAwaySeason: 3.9,
    cfAwayRecent: 3.7,
    caAwaySeason: 4.4,
    caAwayRecent: 4.2,
    seasonWeight: 0.65,
    leagueAvgHome: 5.3,
    leagueAvgAway: 4.6,
    gameState: "tight_battle",
    style: "central_slow",
    weather: "normal",
    distribution: "negbin",
    dispersionR: 18,
    line: 8.5,
    oddOver: 1.9,
    oddUnder: 1.9,
  },
};
