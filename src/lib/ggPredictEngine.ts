import type { Fixture } from "./appData";
import {
  dixonColesFactor,
  effectiveFixtureOdds,
  poisson,
} from "./calculationEngine";
import { evaluateGoalMatrix, type GoalMatrixEvaluation } from "./goalMatrixEngine";
import { resolveLeagueProfile } from "./leagueProfiles";

export type GgLangCode = "hr" | "en" | "de" | "es" | "fr" | "it";

export type GgMarketKey =
  | "home"
  | "draw"
  | "away"
  | "dc1x"
  | "dcx2"
  | "dc12"
  | "over25"
  | "under25"
  | "bttsYes"
  | "bttsNo";

export type GgHandicapLine = {
  label: string;
  homeProb: number;
  pushProb: number;
  awayProb: number;
  fairHome: number;
  fairAway: number;
};

export type GgCorePrediction = {
  fixtureId: string;
  home: string;
  away: string;
  league: string;
  kickoff: string;
  status: string;
  actual?: string;
  goalMatrix: GoalMatrixEvaluation;

  // 1X2 & Double Chance
  probHome: number;
  probDraw: number;
  probAway: number;
  dc1x: number;
  dcx2: number;
  dc12: number;
  fairHome: number;
  fairDraw: number;
  fairAway: number;
  winnerPick: "1" | "X" | "2";
  dcPick: "1X" | "X2" | "12";

  // First Goal (conditional on scoring rate + P(0:0))
  firstGoalHomeProb: number;
  firstGoalAwayProb: number;
  noGoalProb: number;
  firstGoalPick: "home" | "away" | "none";

  // Estimated Corners & Yellow Cards (Poisson-derived heuristic from league profile & λ)
  expectedCorners: number;
  cornersRange: string;
  over85CornersProb: number;
  over95CornersProb: number;
  expectedCards: number;
  over35CardsProb: number;
  over45CardsProb: number;

  // Handicaps computed from 11x11 score matrix
  handicaps: GgHandicapLine[];

  // Best single selection across core markets
  bestPick: {
    market: GgMarketKey;
    labelHr: string;
    labelEn: string;
    probability: number;
    fairOdd: number;
    bookOdd: number | null;
    evPct: number | null;
  };
  confidence: number;
  hasRealOdds: boolean;
};

export type GgDailyCombo = {
  legs: {
    fixtureId: string;
    home: string;
    away: string;
    league: string;
    kickoff: string;
    market: GgMarketKey;
    labelHr: string;
    labelEn: string;
    probability: number;
    oddUsed: number;
    isRealOdd: boolean;
  }[];
  combinedProbability: number;
  combinedOdd: number;
  allRealOdds: boolean;
};

export type GgDailyPicks = {
  matchOfTheDay: GgCorePrediction | null;
  pickOfTheDay: GgCorePrediction | null;
  highOddPick: GgCorePrediction | null;
  bestDouble: GgDailyCombo | null;
  bestTreble: GgDailyCombo | null;
};

export type GgTrackedTip = {
  id: string;
  fixtureId: string;
  home: string;
  away: string;
  league: string;
  kickoff: string;
  market: GgMarketKey | "exact";
  selectionLabel: string;
  probability: number;
  fairOdd: number;
  bookOdd: number | null;
  actualScore?: string;
  status: "pending" | "won" | "lost";
  source: "gg_core" | "ai_consensus";
  savedAt: string;
};

export type GgTrackStats = {
  total: number;
  settled: number;
  won: number;
  lost: number;
  pending: number;
  hitRatePct: number;
  avgBrier: number;
  byLeague: { league: string; settled: number; won: number; hitRatePct: number }[];
};

const SIZE = 11;
const round1 = (n: number) => Math.round(n * 10) / 10;
const round2 = (n: number) => Math.round(n * 100) / 100;
const round4 = (n: number) => Math.round(n * 10000) / 10000;
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

const MARKET_LABELS: Record<GgMarketKey, { hr: string; en: string }> = {
  home: { hr: "1 (Domaćin)", en: "1 (Home Win)" },
  draw: { hr: "X (Neriješeno)", en: "X (Draw)" },
  away: { hr: "2 (Gost)", en: "2 (Away Win)" },
  dc1x: { hr: "1X (Domaćin ili X)", en: "1X (Home or Draw)" },
  dcx2: { hr: "X2 (Gost ili X)", en: "X2 (Away or Draw)" },
  dc12: { hr: "12 (Nema X)", en: "12 (Either Team)" },
  over25: { hr: "Over 2.5 golova", en: "Over 2.5 goals" },
  under25: { hr: "Under 2.5 golova", en: "Under 2.5 goals" },
  bttsYes: { hr: "BTTS: DA", en: "BTTS: Yes" },
  bttsNo: { hr: "BTTS: NE", en: "BTTS: No" },
};

function poissonTailOver(lambda: number, kInclusive: number): number {
  let under = 0;
  for (let k = 0; k < kInclusive; k++) {
    under += poisson(k, lambda);
  }
  return round4(clamp(1 - under, 0.01, 0.99));
}

function buildMatrix(lh: number, la: number, rho: number): number[] {
  const safeH = clamp(lh, 0.15, 5.2);
  const safeA = clamp(la, 0.15, 5.2);
  const safeRho = Math.max(rho, -0.95 / Math.max(safeH, safeA));
  const hs = Array.from({ length: SIZE }, (_, k) => poisson(k, safeH));
  const as = Array.from({ length: SIZE }, (_, k) => poisson(k, safeA));
  const out = new Array<number>(SIZE * SIZE).fill(0);
  let sum = 0;
  for (let h = 0; h < SIZE; h++) {
    for (let a = 0; a < SIZE; a++) {
      const dc = rho === 0 ? 1 : Math.max(0.01, dixonColesFactor(h, a, safeH, safeA, safeRho));
      const p = (hs[h] ?? 0) * (as[a] ?? 0) * dc;
      out[h * SIZE + a] = p;
      sum += p;
    }
  }
  const norm = Math.max(sum, 1e-12);
  for (let i = 0; i < out.length; i++) out[i] = (out[i] ?? 0) / norm;
  return out;
}

function computeHandicapLine(
  matrix: number[],
  line: number,
  label: string,
): GgHandicapLine {
  let homeProb = 0;
  let pushProb = 0;
  let awayProb = 0;
  for (let h = 0; h < SIZE; h++) {
    for (let a = 0; a < SIZE; a++) {
      const p = matrix[h * SIZE + a] ?? 0;
      const adj = h + line - a;
      if (Math.abs(adj) < 1e-9) pushProb += p;
      else if (adj > 0) homeProb += p;
      else awayProb += p;
    }
  }
  const active = Math.max(homeProb + awayProb, 1e-9);
  return {
    label,
    homeProb: round4(homeProb),
    pushProb: round4(pushProb),
    awayProb: round4(awayProb),
    fairHome: round2(active / Math.max(homeProb, 0.005)),
    fairAway: round2(active / Math.max(awayProb, 0.005)),
  };
}

/**
 * GG AI Core deterministic model across 1X2, DC, O/U 2.5, BTTS, Exact Score,
 * First Goal, Corners (est.), Yellow Cards (est.), and Asian Handicaps.
 */
export function evaluateGgCore(fixture: Fixture): GgCorePrediction {
  const gm = evaluateGoalMatrix(fixture);
  const leagueProf = resolveLeagueProfile(fixture.league);
  const matrix = buildMatrix(gm.lambdaHome, gm.lambdaAway, gm.leagueRho);

  let probHome = 0;
  let probDraw = 0;
  let probAway = 0;
  for (let h = 0; h < SIZE; h++) {
    for (let a = 0; a < SIZE; a++) {
      const p = matrix[h * SIZE + a] ?? 0;
      if (h > a) probHome += p;
      else if (h === a) probDraw += p;
      else probAway += p;
    }
  }
  probHome = round4(clamp(probHome, 0.005, 0.99));
  probDraw = round4(clamp(probDraw, 0.005, 0.99));
  probAway = round4(clamp(1 - probHome - probDraw, 0.005, 0.99));

  const dc1x = round4(clamp(probHome + probDraw, 0, 1));
  const dcx2 = round4(clamp(probAway + probDraw, 0, 1));
  const dc12 = round4(clamp(probHome + probAway, 0, 1));

  const winnerPick: "1" | "X" | "2" =
    probHome >= probDraw && probHome >= probAway
      ? "1"
      : probAway >= probDraw
        ? "2"
        : "X";

  const dcPick: "1X" | "X2" | "12" =
    dc1x >= dcx2 && dc1x >= dc12 ? "1X" : dcx2 >= dc12 ? "X2" : "12";

  // First goal probabilities (exact Poisson race property)
  const p00 = round4(clamp(matrix[0] ?? 0.05, 0.005, 0.6));
  const scoreAny = 1 - p00;
  const totalLambda = Math.max(gm.lambdaHome + gm.lambdaAway, 0.1);
  const firstGoalHomeProb = round4(scoreAny * (gm.lambdaHome / totalLambda));
  const firstGoalAwayProb = round4(scoreAny * (gm.lambdaAway / totalLambda));
  const noGoalProb = p00;
  const firstGoalPick: "home" | "away" | "none" =
    noGoalProb >= firstGoalHomeProb && noGoalProb >= firstGoalAwayProb
      ? "none"
      : firstGoalHomeProb >= firstGoalAwayProb
        ? "home"
        : "away";

  // Corners estimate (derived transparently from attacking pressure & league avg)
  const baselineTotal = leagueProf.avgHomeGoals + leagueProf.avgAwayGoals;
  const attackTempo = clamp(gm.expectedTotal / Math.max(baselineTotal, 2.0), 0.78, 1.32);
  const expectedCorners = round1(clamp(9.4 * (0.55 + 0.45 * attackTempo), 6.5, 13.8));
  const cornersLow = Math.max(4, Math.floor(expectedCorners - 1.5));
  const cornersHigh = Math.ceil(expectedCorners + 1.5);
  const over85CornersProb = poissonTailOver(expectedCorners, 9);
  const over95CornersProb = poissonTailOver(expectedCorners, 10);

  // Yellow cards estimate (tighter matches generate slightly more cards)
  const closeness = 1 - Math.abs(probHome - probAway); // 0..1
  const expectedCards = round1(clamp(3.6 + closeness * 1.45, 2.8, 6.2));
  const over35CardsProb = poissonTailOver(expectedCards, 4);
  const over45CardsProb = poissonTailOver(expectedCards, 5);

  const handicaps: GgHandicapLine[] = [
    computeHandicapLine(matrix, -1, "AH -1.0"),
    computeHandicapLine(matrix, -0.5, "AH -0.5"),
    computeHandicapLine(matrix, 0, "AH 0.0 (DNB)"),
    computeHandicapLine(matrix, 0.5, "AH +0.5"),
    computeHandicapLine(matrix, 1, "AH +1.0"),
  ];

  // Real bookmaker odds lookup (only when genuine non-estimated odds exist)
  const resolved = effectiveFixtureOdds(fixture);
  const realOdds =
    resolved && !fixture.estimated && !resolved.estimated ? resolved.odds : null;
  const isEstMarket = (k: string) =>
    Boolean(fixture.estimatedMarkets?.includes(k as keyof NonNullable<Fixture["odds"]>) || resolved?.estimatedMarkets?.includes(k as keyof NonNullable<Fixture["odds"]>));

  const getBook = (k: GgMarketKey): number | null => {
    if (!realOdds) return null;
    if (k === "home" || k === "draw" || k === "away") {
      if (isEstMarket(k)) return null;
      const v = realOdds[k];
      return typeof v === "number" && Number.isFinite(v) && v > 1.01 ? round2(v) : null;
    }
    if (k === "over25" || k === "under25" || k === "bttsYes" || k === "bttsNo") {
      if (isEstMarket(k)) return null;
      const v = realOdds[k];
      return typeof v === "number" && Number.isFinite(v) && v > 1.01 ? round2(v) : null;
    }
    return null;
  };

  const candidates: GgMarketKey[] = [
    "home",
    "away",
    "dc1x",
    "dcx2",
    "over25",
    "under25",
    "bttsYes",
    "bttsNo",
  ];
  const probOf = (k: GgMarketKey): number => {
    switch (k) {
      case "home":
        return probHome;
      case "draw":
        return probDraw;
      case "away":
        return probAway;
      case "dc1x":
        return dc1x;
      case "dcx2":
        return dcx2;
      case "dc12":
        return dc12;
      case "over25":
        return gm.over25;
      case "under25":
        return gm.under25;
      case "bttsYes":
        return gm.bttsYes;
      case "bttsNo":
        return gm.bttsNo;
    }
  };

  const scoredCandidates = candidates.map((key) => {
    const p = probOf(key);
    const odd = getBook(key);
    const fairOdd = round2(1 / Math.max(p, 0.01));
    const effectiveOdd = odd ?? fairOdd;
    const evPct = odd !== null ? round1((p * odd - 1) * 100) : null;
    // Prefer strong actionable probability (avoid trivial 1.02–1.18 lines unless no alternative exists).
    const ultraShortPenalty =
      effectiveOdd < 1.15 ? 45 : effectiveOdd < 1.25 ? 25 : effectiveOdd < 1.32 ? 10 : 0;
    const score =
      p * 100 +
      (evPct !== null && evPct > 0 ? Math.min(12, evPct) : 0) +
      (odd !== null ? 5 : 0) -
      ultraShortPenalty;
    return {
      market: key,
      labelHr: MARKET_LABELS[key].hr,
      labelEn: MARKET_LABELS[key].en,
      probability: p,
      fairOdd,
      bookOdd: odd,
      evPct,
      score,
    };
  });

  scoredCandidates.sort((a, b) => b.score - a.score);
  const top = scoredCandidates[0]!;

  return {
    fixtureId: String(fixture.id),
    home: fixture.home,
    away: fixture.away,
    league: fixture.league || leagueProf.label,
    kickoff: fixture.kickoff,
    status: fixture.status || "NS",
    ...(fixture.actual ? { actual: fixture.actual } : {}),
    goalMatrix: gm,
    probHome,
    probDraw,
    probAway,
    dc1x,
    dcx2,
    dc12,
    fairHome: round2(1 / probHome),
    fairDraw: round2(1 / probDraw),
    fairAway: round2(1 / probAway),
    winnerPick,
    dcPick,
    firstGoalHomeProb,
    firstGoalAwayProb,
    noGoalProb,
    firstGoalPick,
    expectedCorners,
    cornersRange: `${cornersLow}–${cornersHigh}`,
    over85CornersProb,
    over95CornersProb,
    expectedCards,
    over35CardsProb,
    over45CardsProb,
    handicaps,
    bestPick: {
      market: top.market,
      labelHr: top.labelHr,
      labelEn: top.labelEn,
      probability: top.probability,
      fairOdd: top.fairOdd,
      bookOdd: top.bookOdd,
      evPct: top.evPct,
    },
    confidence: gm.confidence,
    hasRealOdds: gm.hasRealBookOdds,
  };
}

function buildCombo(items: GgCorePrediction[]): GgDailyCombo | null {
  if (items.length < 2) return null;
  const legs = items.map((e) => {
    const oddUsed = e.bestPick.bookOdd ?? e.bestPick.fairOdd;
    return {
      fixtureId: e.fixtureId,
      home: e.home,
      away: e.away,
      league: e.league,
      kickoff: e.kickoff,
      market: e.bestPick.market,
      labelHr: e.bestPick.labelHr,
      labelEn: e.bestPick.labelEn,
      probability: e.bestPick.probability,
      oddUsed: round2(oddUsed),
      isRealOdd: e.bestPick.bookOdd !== null,
    };
  });
  const combinedProbability = round4(
    legs.reduce((acc, l) => acc * l.probability, 1),
  );
  const combinedOdd = round2(legs.reduce((acc, l) => acc * l.oddUsed, 1));
  return {
    legs,
    combinedProbability,
    combinedOdd,
    allRealOdds: legs.every((l) => l.isRealOdd),
  };
}

/** Builds Daily Picks (Match of the Day, Pick of the Day, High-Odd Value, Double & Treble). */
export function buildGgDailyPicks(evals: GgCorePrediction[]): GgDailyPicks {
  const upcoming = evals.filter((e) => e.status === "NS");
  if (!upcoming.length) {
    return {
      matchOfTheDay: null,
      pickOfTheDay: null,
      highOddPick: null,
      bestDouble: null,
      bestTreble: null,
    };
  }

  const byConfidence = [...upcoming].sort((a, b) => {
    const sa = a.confidence + (a.hasRealOdds ? 15 : 0) + (a.goalMatrix.volatility === "low" ? 8 : 0);
    const sb = b.confidence + (b.hasRealOdds ? 15 : 0) + (b.goalMatrix.volatility === "low" ? 8 : 0);
    return sb - sa;
  });

  const matchOfTheDay = byConfidence[0] ?? null;

  const playableOdd = (e: GgCorePrediction) => e.bestPick.bookOdd ?? e.bestPick.fairOdd;

  const bySafety = [...upcoming].sort((a, b) => {
    const playableA = playableOdd(a) >= 1.25 && playableOdd(a) <= 2.15 ? 18 : 0;
    const playableB = playableOdd(b) >= 1.25 && playableOdd(b) <= 2.15 ? 18 : 0;
    const sa = a.bestPick.probability * 100 + a.confidence * 0.25 + (a.hasRealOdds ? 12 : 0) + playableA;
    const sb = b.bestPick.probability * 100 + b.confidence * 0.25 + (b.hasRealOdds ? 12 : 0) + playableB;
    return sb - sa;
  });
  const pickOfTheDay =
    bySafety.find((e) => e.fixtureId !== matchOfTheDay?.fixtureId) ?? bySafety[0] ?? null;

  const highFromBest = upcoming
    .filter((e) => {
      const odd = playableOdd(e);
      return odd >= 1.8 && odd <= 3.6;
    })
    .sort((a, b) => {
      const evA = a.bestPick.evPct ?? -5;
      const evB = b.bestPick.evPct ?? -5;
      return evB + b.confidence * 0.2 + (b.hasRealOdds ? 6 : 0) - (evA + a.confidence * 0.2 + (a.hasRealOdds ? 6 : 0));
    });

  // Fallback: inspect balanced 1X2 / O2.5 / BTTS markets when bestPick leans short
  const deriveHighValueAlt = (e: GgCorePrediction): GgCorePrediction | null => {
    const rawOpts: Array<{ key: GgMarketKey; prob: number }> = [
      { key: "home", prob: e.probHome },
      { key: "away", prob: e.probAway },
      { key: "over25", prob: e.goalMatrix.over25 },
      { key: "under25", prob: e.goalMatrix.under25 },
      { key: "bttsYes", prob: e.goalMatrix.bttsYes },
      { key: "bttsNo", prob: e.goalMatrix.bttsNo },
    ];
    const opts = rawOpts.filter((o) => o.prob >= 0.32 && o.prob <= 0.56);
    if (!opts.length) return null;
    opts.sort((a, b) => b.prob - a.prob);
    const chosen = opts[0]!;
    const fairOdd = round2(1 / Math.max(chosen.prob, 0.01));
    return {
      ...e,
      bestPick: {
        market: chosen.key,
        labelHr: MARKET_LABELS[chosen.key].hr,
        labelEn: MARKET_LABELS[chosen.key].en,
        probability: chosen.prob,
        fairOdd,
        bookOdd: null,
        evPct: null,
      },
    };
  };

  let highOddPick: GgCorePrediction | null =
    highFromBest.find(
      (e) =>
        e.fixtureId !== matchOfTheDay?.fixtureId &&
        e.fixtureId !== pickOfTheDay?.fixtureId,
    ) ?? highFromBest[0] ?? null;

  if (!highOddPick) {
    const altPool = byConfidence
      .filter(
        (e) =>
          e.fixtureId !== matchOfTheDay?.fixtureId &&
          e.fixtureId !== pickOfTheDay?.fixtureId,
      )
      .map(deriveHighValueAlt)
      .filter((x): x is GgCorePrediction => x !== null);
    highOddPick = altPool[0] ?? deriveHighValueAlt(byConfidence[0]!) ?? null;
  }

  const comboPool = bySafety.filter((e) => playableOdd(e) >= 1.22);
  const comboSource = comboPool.length >= 2 ? comboPool : bySafety;
  const uniqueForCombos: GgCorePrediction[] = [];
  for (const e of comboSource) {
    if (!uniqueForCombos.some((u) => u.fixtureId === e.fixtureId)) {
      uniqueForCombos.push(e);
    }
    if (uniqueForCombos.length >= 3) break;
  }

  return {
    matchOfTheDay,
    pickOfTheDay,
    highOddPick,
    bestDouble: buildCombo(uniqueForCombos.slice(0, 2)),
    bestTreble: uniqueForCombos.length >= 3 ? buildCombo(uniqueForCombos.slice(0, 3)) : null,
  };
}

// =========================================================================
// PRO CALCULATORS (100% pure, free, deterministic)
// =========================================================================

export function calcOddsProbability(decimalOdd: number): {
  valid: boolean;
  impliedPct: number;
  american: string;
  fractional: string;
} {
  if (!Number.isFinite(decimalOdd) || decimalOdd <= 1.01) {
    return { valid: false, impliedPct: 0, american: "—", fractional: "—" };
  }
  const impliedPct = round2((1 / decimalOdd) * 100);
  const net = decimalOdd - 1;
  const american =
    decimalOdd >= 2
      ? `+${Math.round(net * 100)}`
      : `${Math.round(-100 / net)}`;
  // Simplified fractional representation (nearest denominator up to 20)
  let bestNum = Math.round(net);
  let bestDen = 1;
  let bestErr = Math.abs(net - bestNum);
  for (let d = 1; d <= 20; d++) {
    const n = Math.round(net * d);
    const err = Math.abs(net - n / d);
    if (err < bestErr - 1e-6) {
      bestErr = err;
      bestNum = n;
      bestDen = d;
    }
  }
  return {
    valid: true,
    impliedPct,
    american,
    fractional: `${bestNum}/${bestDen}`,
  };
}

export function calcArbitrage(
  odds: number[],
  totalStake: number,
): {
  valid: boolean;
  impliedSumPct: number;
  isArbitrage: boolean;
  profitPct: number;
  guaranteedProfit: number;
  guaranteedReturn: number;
  stakes: number[];
} {
  const cleanOdds = odds.filter((o) => Number.isFinite(o) && o > 1.01);
  if (cleanOdds.length < 2 || cleanOdds.length !== odds.length || !Number.isFinite(totalStake) || totalStake <= 0) {
    return {
      valid: false,
      impliedSumPct: 0,
      isArbitrage: false,
      profitPct: 0,
      guaranteedProfit: 0,
      guaranteedReturn: 0,
      stakes: [],
    };
  }
  const invSum = cleanOdds.reduce((acc, o) => acc + 1 / o, 0);
  const stakes = cleanOdds.map((o) => round2((totalStake * (1 / o)) / invSum));
  const guaranteedReturn = round2(totalStake / invSum);
  const guaranteedProfit = round2(guaranteedReturn - totalStake);
  const profitPct = round2((1 / invSum - 1) * 100);
  return {
    valid: true,
    impliedSumPct: round2(invSum * 100),
    isArbitrage: invSum < 1,
    profitPct,
    guaranteedProfit,
    guaranteedReturn,
    stakes,
  };
}

export function calcHedge(
  backStake: number,
  backOdd: number,
  hedgeOdd: number,
): {
  valid: boolean;
  hedgeStake: number;
  totalOutlay: number;
  guaranteedReturn: number;
  guaranteedProfit: number;
  roiPct: number;
} {
  if (
    !Number.isFinite(backStake) ||
    !Number.isFinite(backOdd) ||
    !Number.isFinite(hedgeOdd) ||
    backStake <= 0 ||
    backOdd <= 1.01 ||
    hedgeOdd <= 1.01
  ) {
    return {
      valid: false,
      hedgeStake: 0,
      totalOutlay: 0,
      guaranteedReturn: 0,
      guaranteedProfit: 0,
      roiPct: 0,
    };
  }
  const payout = backStake * backOdd;
  const hedgeStake = round2(payout / hedgeOdd);
  const totalOutlay = round2(backStake + hedgeStake);
  const guaranteedReturn = round2(payout);
  const guaranteedProfit = round2(guaranteedReturn - totalOutlay);
  const roiPct = round2((guaranteedProfit / totalOutlay) * 100);
  return {
    valid: true,
    hedgeStake,
    totalOutlay,
    guaranteedReturn,
    guaranteedProfit,
    roiPct,
  };
}

export function calcKellyCriterion(
  probPct: number,
  bookOdd: number,
  bankroll: number,
  fraction: number,
): {
  valid: boolean;
  fairOdd: number;
  evPct: number;
  edgePct: number;
  fullKellyPct: number;
  recommendedPct: number;
  recommendedStake: number;
} {
  if (
    !Number.isFinite(probPct) ||
    !Number.isFinite(bookOdd) ||
    !Number.isFinite(bankroll) ||
    !Number.isFinite(fraction) ||
    probPct <= 0 ||
    probPct >= 100 ||
    bookOdd <= 1.01 ||
    bankroll < 0 ||
    fraction <= 0
  ) {
    return {
      valid: false,
      fairOdd: 0,
      evPct: 0,
      edgePct: 0,
      fullKellyPct: 0,
      recommendedPct: 0,
      recommendedStake: 0,
    };
  }
  const p = probPct / 100;
  const ev = p * bookOdd - 1;
  const edge = p - 1 / bookOdd;
  const rawKelly = ev > 0 ? ev / (bookOdd - 1) : 0;
  const fullKellyPct = round2(rawKelly * 100);
  const recommendedPct = round2(Math.min(10, rawKelly * fraction * 100));
  const recommendedStake = round2((bankroll * recommendedPct) / 100);
  return {
    valid: true,
    fairOdd: round2(1 / p),
    evPct: round2(ev * 100),
    edgePct: round2(edge * 100),
    fullKellyPct,
    recommendedPct,
    recommendedStake,
  };
}

export function calcLineMovement(
  openingOdd: number,
  currentOdd: number,
): {
  valid: boolean;
  openingImpliedPct: number;
  currentImpliedPct: number;
  shiftPp: number;
  signal: "sharp_drop" | "moderate_drop" | "drift" | "flat";
} {
  if (
    !Number.isFinite(openingOdd) ||
    !Number.isFinite(currentOdd) ||
    openingOdd <= 1.01 ||
    currentOdd <= 1.01
  ) {
    return {
      valid: false,
      openingImpliedPct: 0,
      currentImpliedPct: 0,
      shiftPp: 0,
      signal: "flat",
    };
  }
  const openP = (1 / openingOdd) * 100;
  const curP = (1 / currentOdd) * 100;
  const shiftPp = round2(curP - openP);
  const signal: "sharp_drop" | "moderate_drop" | "drift" | "flat" =
    shiftPp >= 5
      ? "sharp_drop"
      : shiftPp >= 2
        ? "moderate_drop"
        : shiftPp <= -2
          ? "drift"
          : "flat";
  return {
    valid: true,
    openingImpliedPct: round2(openP),
    currentImpliedPct: round2(curP),
    shiftPp,
    signal,
  };
}

// =========================================================================
// TRACKER GRADING & STATS
// =========================================================================

export function gradeGgTip(tip: GgTrackedTip, actualScore: string): GgTrackedTip {
  const parts = actualScore.split(/[-:]/).map((s) => parseInt(s.trim(), 10));
  if (parts.length !== 2 || Number.isNaN(parts[0]) || Number.isNaN(parts[1])) {
    return tip;
  }
  const h = parts[0]!;
  const a = parts[1]!;
  const total = h + a;
  let won = false;
  switch (tip.market) {
    case "home":
      won = h > a;
      break;
    case "draw":
      won = h === a;
      break;
    case "away":
      won = a > h;
      break;
    case "dc1x":
      won = h >= a;
      break;
    case "dcx2":
      won = a >= h;
      break;
    case "dc12":
      won = h !== a;
      break;
    case "over25":
      won = total >= 3;
      break;
    case "under25":
      won = total <= 2;
      break;
    case "bttsYes":
      won = h >= 1 && a >= 1;
      break;
    case "bttsNo":
      won = h === 0 || a === 0;
      break;
    case "exact":
      won = tip.selectionLabel.replace(":", "-").trim() === `${h}-${a}`;
      break;
  }
  return {
    ...tip,
    actualScore: `${h}-${a}`,
    status: won ? "won" : "lost",
  };
}

export function computeGgStats(tips: GgTrackedTip[]): GgTrackStats {
  const settled = tips.filter((t) => t.status === "won" || t.status === "lost");
  const won = settled.filter((t) => t.status === "won").length;
  const lost = settled.filter((t) => t.status === "lost").length;
  const pending = tips.length - settled.length;
  const brierSum = settled.reduce((acc, t) => {
    const y = t.status === "won" ? 1 : 0;
    return acc + (t.probability - y) ** 2;
  }, 0);
  const leagueMap = new Map<string, { settled: number; won: number }>();
  for (const t of settled) {
    const cur = leagueMap.get(t.league) ?? { settled: 0, won: 0 };
    cur.settled++;
    if (t.status === "won") cur.won++;
    leagueMap.set(t.league, cur);
  }
  const byLeague = [...leagueMap.entries()]
    .map(([league, v]) => ({
      league,
      settled: v.settled,
      won: v.won,
      hitRatePct: round1((v.won / v.settled) * 100),
    }))
    .sort((a, b) => b.settled - a.settled);

  return {
    total: tips.length,
    settled: settled.length,
    won,
    lost,
    pending,
    hitRatePct: settled.length ? round1((won / settled.length) * 100) : 0,
    avgBrier: settled.length ? round4(brierSum / settled.length) : 0,
    byLeague,
  };
}
