import type { Fixture } from "./appData";
import {
  calculatePrediction,
  fixtureModelOptions,
  type BookOdds,
  type Odds,
} from "./calculationEngine";
import { shinProbabilities } from "./marketSharpness";
import { computeQuarterKelly } from "./unifiedEngine";

export type SimMarketKey =
  | "home"
  | "draw"
  | "away"
  | "dc1x"
  | "dcx2"
  | "dc12"
  | "bttsYes"
  | "bttsNo"
  | "over05"
  | "under05"
  | "over15"
  | "under15"
  | "over25"
  | "under25"
  | "over35"
  | "under35"
  | "htOver05"
  | "homeToScore";

export type SimMarketResult = {
  key: SimMarketKey;
  labelEn: string;
  labelHr: string;
  group: "1X2" | "BTTS" | "Goals" | "Double" | "Special";
  probability: number;
  fairOdd: number;
  bookOdd: number | null;
  edgePct: number | null;
  evPer10: number | null;
  kellyQuarterPct?: number | undefined;
  isValue: boolean;
  /** Optional key on Fixture.odds for cross-referencing real bookmaker price. */
  oddsField?: keyof Odds;
};

export type GoalIntervalBand = {
  label: string;
  startMin: number;
  endMin: number;
  homeSharePct: number;
  awaySharePct: number;
  anyGoalPct: number;
};

export type MonteCarloSummary = {
  fixtureId: string;
  iterations: number;
  expectedHome: number;
  expectedAway: number;
  expectedTotal: number;
  markets: SimMarketResult[];
  topScores: { score: string; probability: number }[];
  intervals: GoalIntervalBand[];
  stoppageMinutes2H?: number | undefined;
  redCardShockRate?: number | undefined;
  elapsedMs: number;
};

export type EvTrapRow = {
  id: string;
  labelEn: string;
  labelHr: string;
  odd: number;
  evAmount: number;
  evPct: number;
  verdict: "positive" | "breakeven" | "negative" | "loss";
};

export type FilterMarket = "bttsYes" | "bttsNo" | "over25" | "under25";

export type SavedFilterPreset = {
  id: string;
  nameEn: string;
  nameHr: string;
  market: FilterMarket;
  minTotalXg: number;
  maxTotalXg: number;
  minTeamXg: number;
  minProbPct: number;
  minOdd: number;
  maxOdd: number;
  builtIn?: boolean;
};

export type OddsDropSnapshot = {
  fixtureId: string;
  market: keyof Odds;
  openingOdd: number;
  currentOdd: number;
  recordedAt: string;
  updatedAt: string;
};

export type OddsDropRow = {
  fixtureId: string;
  match: string;
  league: string;
  kickoff: string;
  market: keyof Odds;
  label: string;
  openingOdd: number;
  currentOdd: number;
  dropPct: number;
  impliedOpeningPct: number;
  impliedCurrentPct: number;
  shiftPctPoints: number;
  modelProb: number | null;
  fairOdd: number | null;
  evOpeningPer10: number | null;
  evCurrentPer10: number | null;
  direction: "drop" | "drift" | "flat";
  source: "saved" | "snapshot";
};

export type SharpAnomalyRow = {
  id: string;
  fixtureId: string;
  match: string;
  league: string;
  market: string;
  sharpBook: string;
  softBook: string;
  sharpOdd: number;
  softOdd: number;
  trueProb: number;
  fairOdd: number;
  sharpMarginPct: number;
  edgePct: number;
  evPer10: number;
  quarterKellyPct: number;
};

export type MoneywayVerdict = "smart-money" | "fake-drop" | "public-crowd" | "neutral";

export type MoneywayAssessment = {
  verdict: MoneywayVerdict;
  labelEn: string;
  labelHr: string;
  reasonEn: string;
  reasonHr: string;
  dropPct: number;
  impliedShiftPct: number;
  estimatedStakeOnSide: number;
  confidenceScore: number;
};

export type OddPulseLogRecord = {
  id: string;
  fixtureId: string;
  match: string;
  league: string;
  kickoff: string;
  source: "sim" | "filter" | "sharp";
  market: SimMarketKey | "home" | "draw" | "away" | "bttsYes" | "bttsNo" | "over25" | "under25";
  label: string;
  modelProb: number;
  fairOdd: number;
  takenOdd: number;
  closingOdd?: number;
  evAtLockPct: number;
  lockedAt: string;
  actualFT?: string;
  status: "pending" | "hit" | "miss" | "void";
};

export const BUILT_IN_FILTERS: SavedFilterPreset[] = [
  {
    id: "preset-btts-yes",
    nameEn: "BTTS Yes · High Tempo",
    nameHr: "BTTS Da · Visok tempo",
    market: "bttsYes",
    minTotalXg: 2.75,
    maxTotalXg: 6.5,
    minTeamXg: 1.1,
    minProbPct: 58,
    minOdd: 1.65,
    maxOdd: 2.5,
    builtIn: true,
  },
  {
    id: "preset-btts-no",
    nameEn: "BTTS No · Defensive Lock",
    nameHr: "BTTS Ne · Čvrsta obrana",
    market: "bttsNo",
    minTotalXg: 0,
    maxTotalXg: 2.65,
    minTeamXg: 0,
    minProbPct: 52,
    minOdd: 1.6,
    maxOdd: 2.6,
    builtIn: true,
  },
  {
    id: "preset-over-25",
    nameEn: "Over 2.5 · Attacking Match",
    nameHr: "Više 2.5 · Napadački par",
    market: "over25",
    minTotalXg: 2.85,
    maxTotalXg: 6.5,
    minTeamXg: 0.9,
    minProbPct: 58,
    minOdd: 1.6,
    maxOdd: 2.45,
    builtIn: true,
  },
  {
    id: "preset-under-25",
    nameEn: "Under 2.5 · Low-Margin Control",
    nameHr: "Manje 2.5 · Zatvorena utakmica",
    market: "under25",
    minTotalXg: 0,
    maxTotalXg: 2.45,
    minTeamXg: 0,
    minProbPct: 55,
    minOdd: 1.6,
    maxOdd: 2.55,
    builtIn: true,
  },
];

/** Realistic non-homogeneous football scoring hazard per 15-min band (sums to 1.0, peaking in 31–45+' and 76–90+'). */
const INTERVAL_WEIGHTS = [0.13, 0.145, 0.17, 0.16, 0.175, 0.22] as const;
const INTERVAL_LABELS = ["0–15'", "16–30'", "31–45+'", "46–60'", "61–75'", "76–90+'"] as const;

const MARKET_META: {
  key: SimMarketKey;
  labelEn: string;
  labelHr: string;
  group: SimMarketResult["group"];
  oddsField?: keyof Odds;
}[] = [
  {
    key: "home",
    labelEn: "Home win (1)",
    labelHr: "Pobjeda domaćina (1)",
    group: "1X2",
    oddsField: "home",
  },
  { key: "draw", labelEn: "Draw (X)", labelHr: "Remi (X)", group: "1X2", oddsField: "draw" },
  {
    key: "away",
    labelEn: "Away win (2)",
    labelHr: "Pobjeda gosta (2)",
    group: "1X2",
    oddsField: "away",
  },
  { key: "dc1x", labelEn: "Double Chance 1X", labelHr: "Dupla šansa 1X", group: "Double" },
  { key: "dcx2", labelEn: "Double Chance X2", labelHr: "Dupla šansa X2", group: "Double" },
  { key: "dc12", labelEn: "Double Chance 12", labelHr: "Dupla šansa 12", group: "Double" },
  {
    key: "bttsYes",
    labelEn: "BTTS · Yes",
    labelHr: "Oba daju gol · Da",
    group: "BTTS",
    oddsField: "bttsYes",
  },
  {
    key: "bttsNo",
    labelEn: "BTTS · No",
    labelHr: "Oba daju gol · Ne",
    group: "BTTS",
    oddsField: "bttsNo",
  },
  { key: "over05", labelEn: "Over 0.5 Goals", labelHr: "Više od 0.5 gola", group: "Goals" },
  { key: "under05", labelEn: "Under 0.5 Goals", labelHr: "Manje od 0.5 gola", group: "Goals" },
  {
    key: "over15",
    labelEn: "Over 1.5 Goals",
    labelHr: "Više od 1.5 gola",
    group: "Goals",
    oddsField: "over15",
  },
  {
    key: "under15",
    labelEn: "Under 1.5 Goals",
    labelHr: "Manje od 1.5 gola",
    group: "Goals",
    oddsField: "under15",
  },
  {
    key: "over25",
    labelEn: "Over 2.5 Goals",
    labelHr: "Više od 2.5 gola",
    group: "Goals",
    oddsField: "over25",
  },
  {
    key: "under25",
    labelEn: "Under 2.5 Goals",
    labelHr: "Manje od 2.5 gola",
    group: "Goals",
    oddsField: "under25",
  },
  {
    key: "over35",
    labelEn: "Over 3.5 Goals",
    labelHr: "Više od 3.5 gola",
    group: "Goals",
    oddsField: "over35",
  },
  {
    key: "under35",
    labelEn: "Under 3.5 Goals",
    labelHr: "Manje od 3.5 gola",
    group: "Goals",
    oddsField: "under35",
  },
  {
    key: "htOver05",
    labelEn: "1st Half Over 0.5",
    labelHr: "1. pol. više od 0.5",
    group: "Special",
  },
  {
    key: "homeToScore",
    labelEn: "Home to Score",
    labelHr: "Domaćin daje gol",
    group: "Special",
    oddsField: "homeScores",
  },
];

const MARKET_ODDS_LABELS: Partial<Record<keyof Odds, string>> = {
  home: "1",
  draw: "X",
  away: "2",
  bttsYes: "BTTS Yes",
  bttsNo: "BTTS No",
  over15: "O1.5",
  under15: "U1.5",
  over25: "O2.5",
  under25: "U2.5",
  over35: "O3.5",
  under35: "U3.5",
  homeScores: "Home Goal",
  awayScores: "Away Goal",
};

function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function samplePoisson(expNegLambda: number, rng: () => number): number {
  if (expNegLambda >= 1) return 0;
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= rng();
  } while (p > expNegLambda && k < 12);
  return k - 1;
}

function parseH2hGoalMeta(
  raw?: string,
): { avgGoals: number; bttsRate: number; count: number } | null {
  if (!raw) return null;
  const tokens = raw.split(",");
  const pairs: Array<[number, number]> = [];
  for (const tok of tokens) {
    const m = /^\s*(\d{1,2})\s*[-–:]\s*(\d{1,2})\s*$/.exec(tok);
    if (!m) continue;
    pairs.push([Number(m[1]), Number(m[2])]);
  }
  if (!pairs.length) return null;
  const avgGoals = pairs.reduce((s, [h, a]) => s + h + a, 0) / pairs.length;
  const bttsRate = pairs.filter(([h, a]) => h >= 1 && a >= 1).length / pairs.length;
  return { avgGoals, bttsRate, count: pairs.length };
}

export function deriveExpectedGoals(fixture: Fixture): {
  lambdaHome: number;
  lambdaAway: number;
  estimated: boolean;
  overdispersionSigma: number;
  leakyDefense: boolean;
  h2hBttsPct: number | null;
} {
  const h2hMeta = parseH2hGoalMeta(fixture.h2h);
  const leakyDefense = Boolean(
    fixture.homeAvgAgainst !== undefined &&
    fixture.awayAvgAgainst !== undefined &&
    fixture.homeAvgAgainst >= 1.35 &&
    fixture.awayAvgAgainst >= 1.35,
  );
  const h2hOpen = Boolean(
    h2hMeta && h2hMeta.count >= 3 && h2hMeta.bttsRate >= 0.6 && h2hMeta.avgGoals >= 2.5,
  );
  const overdispersionSigma = Math.min(
    0.28,
    0.15 + (leakyDefense ? 0.07 : 0) + (h2hOpen ? 0.05 : 0),
  );
  const h2hBttsPct = h2hMeta ? Math.round(h2hMeta.bttsRate * 100) : null;

  if (
    fixture.odds &&
    fixture.odds.home > 1.01 &&
    fixture.odds.draw > 1.01 &&
    fixture.odds.away > 1.01
  ) {
    try {
      const pred = calculatePrediction(fixture.odds, fixtureModelOptions(fixture));
      if (
        Number.isFinite(pred.expectedHome) &&
        Number.isFinite(pred.expectedAway) &&
        pred.expectedHome > 0.05 &&
        pred.expectedAway > 0.05
      ) {
        return {
          lambdaHome: Math.min(4.5, Math.max(0.2, pred.expectedHome)),
          lambdaAway: Math.min(4.5, Math.max(0.2, pred.expectedAway)),
          estimated: Boolean(fixture.estimated),
          overdispersionSigma,
          leakyDefense,
          h2hBttsPct,
        };
      }
    } catch {
      // Fallback below
    }
  }
  const hFor = fixture.homeAvgFor ?? 1.45;
  const aAg = fixture.awayAvgAgainst ?? 1.25;
  const aFor = fixture.awayAvgFor ?? 1.15;
  const hAg = fixture.homeAvgAgainst ?? 1.1;
  return {
    lambdaHome: Math.min(4.2, Math.max(0.25, (hFor + aAg) / 2)),
    lambdaAway: Math.min(4.2, Math.max(0.25, (aFor + hAg) / 2)),
    estimated: true,
    overdispersionSigma,
    leakyDefense,
    h2hBttsPct,
  };
}

export function fairOddFromProb(probability: number): number {
  if (!Number.isFinite(probability) || probability <= 0.0005) return 999;
  return Math.round((1 / probability) * 100) / 100;
}

export function computeEdgeAndEv10(
  probability: number,
  bookOdd: number,
): {
  edgePct: number;
  evPer10: number;
} {
  const ev = probability * bookOdd - 1;
  return {
    edgePct: Math.round(ev * 1000) / 10,
    evPer10: Math.round(ev * 10 * 100) / 100,
  };
}

/**
 * Runs a fast, deterministic minute-weighted Monte Carlo simulation across
 * 6 realistic 15-minute intervals (equivalent to minute-by-minute Poisson arrival).
 * Easily completes 100,000 simulations in ~30–60ms in modern JS engines.
 */
export function runMonteCarloMatch(
  fixture: Fixture,
  iterations = 100_000,
  customBookOdds?: Partial<Record<SimMarketKey, number>>,
  seedOverride?: number,
): MonteCarloSummary {
  const started = typeof performance !== "undefined" ? performance.now() : Date.now();
  const safeIter = Math.max(1_000, Math.min(200_000, Math.floor(iterations)));
  const { lambdaHome, lambdaAway, overdispersionSigma, leakyDefense } =
    deriveExpectedGoals(fixture);
  const rng = mulberry32(seedOverride ?? hashSeed(`${fixture.id}:${fixture.home}:${fixture.away}`));

  const baseLH = INTERVAL_WEIGHTS.map((w) => lambdaHome * w);
  const baseLA = INTERVAL_WEIGHTS.map((w) => lambdaAway * w);
  const halfVar = 0.5 * overdispersionSigma * overdispersionSigma;
  const homeFatigue = fixture.homeRestDays !== undefined && fixture.homeRestDays <= 3;
  const awayFatigue = fixture.awayRestDays !== undefined && fixture.awayRestDays <= 3;
  const stoppageMinutes2H = leakyDefense ? 5.6 : 4.9;
  const stoppageMult = 1 + Math.max(0, stoppageMinutes2H - 4.5) * 0.015;
  const redCardRatePerBand = 0.008; // ~3.9% match red-card probability across intervals 1..5

  let homeWins = 0;
  let draws = 0;
  let awayWins = 0;
  let bttsYes = 0;
  let over05 = 0;
  let over15 = 0;
  let over25 = 0;
  let over35 = 0;
  let htOver05 = 0;
  let homeToScore = 0;
  let sumH = 0;
  let sumA = 0;
  let redCardMatches = 0;

  // Score grid capped at 0..6 for top score tracking
  const scoreGrid = new Uint32Array(49);
  const bandHome = new Uint32Array(6);
  const bandAway = new Uint32Array(6);
  const bandAny = new Uint32Array(6);

  for (let i = 0; i < safeIter; i++) {
    let h = 0;
    let a = 0;
    let ht = 0;
    let redHomeMult = 1;
    let redAwayMult = 1;
    let hadRed = false;
    // Match-tempo Gamma-Poisson overdispersion multiplier (E[tempo] ≈ 1.0)
    const z = (rng() + rng() - 1) * 2.44948974;
    const tempo = Math.min(2.15, Math.max(0.42, Math.exp(overdispersionSigma * z - halfVar)));

    for (let b = 0; b < 6; b++) {
      // Discrete Red Card / 10-vs-11 tactical shock in intervals 1..5
      if (b >= 1 && redHomeMult === 1 && redAwayMult === 1) {
        const cardRoll = rng();
        if (cardRoll < redCardRatePerBand) {
          hadRed = true;
          if (rng() < 0.5) {
            redHomeMult = 0.68;
            redAwayMult = 1.28;
          } else {
            redAwayMult = 0.68;
            redHomeMult = 1.28;
          }
        }
      }

      // Zero-sum / mean-calibrated Markov game-state chase & late fatigue drift
      let chaseH = 1;
      let chaseA = 1;
      if (b === 1 || b === 2) {
        if (h < a) {
          chaseH = 1.03;
          chaseA = 0.97;
        } else if (h > a) {
          chaseH = 0.97;
          chaseA = 1.03;
        }
      } else if (b >= 3) {
        if (h < a) {
          chaseH = b === 5 ? 1.18 : 1.12;
          chaseA = b === 5 ? 0.88 : 0.92;
        } else if (h > a) {
          chaseH = b === 5 ? 0.89 : 0.93;
          chaseA = b === 5 ? 1.16 : 1.1;
        } else if (b === 5) {
          chaseH = 0.97;
          chaseA = 0.97;
        }
      }
      // 55'–70' & 75'+ bench sprint asymmetry + 2H stoppage time expansion (52–56 min 2H)
      if (b >= 4) {
        if (homeFatigue) {
          chaseH *= 0.95;
          chaseA *= 1.06;
        }
        if (awayFatigue) {
          chaseA *= 0.95;
          chaseH *= 1.06;
        }
      }
      const stopMult = b === 5 ? stoppageMult : 1;

      const mh = tempo * chaseH * redHomeMult * stopMult;
      const ma = tempo * chaseA * redAwayMult * stopMult;
      const gh = samplePoisson(Math.exp(-(baseLH[b]! * mh)), rng);
      const ga = samplePoisson(Math.exp(-(baseLA[b]! * ma)), rng);
      if (gh > 0) {
        h += gh;
        bandHome[b]! += 1;
      }
      if (ga > 0) {
        a += ga;
        bandAway[b]! += 1;
      }
      if (gh > 0 || ga > 0) {
        bandAny[b]! += 1;
      }
      if (b === 2) {
        ht = h + a;
      }
    }
    if (hadRed) redCardMatches++;

    sumH += h;
    sumA += a;

    const total = h + a;
    if (h > a) homeWins++;
    else if (h === a) draws++;
    else awayWins++;

    if (h > 0 && a > 0) bttsYes++;
    if (h > 0) homeToScore++;
    if (total >= 1) over05++;
    if (total >= 2) over15++;
    if (total >= 3) over25++;
    if (total >= 4) over35++;
    if (ht >= 1) htOver05++;

    if (h <= 6 && a <= 6) {
      scoreGrid[h * 7 + a]! += 1;
    }
  }

  const pHome = homeWins / safeIter;
  const pDraw = draws / safeIter;
  const pAway = awayWins / safeIter;
  const pBtts = bttsYes / safeIter;
  const pO05 = over05 / safeIter;
  const pO15 = over15 / safeIter;
  const pO25 = over25 / safeIter;
  const pO35 = over35 / safeIter;

  const probMap: Record<SimMarketKey, number> = {
    home: pHome,
    draw: pDraw,
    away: pAway,
    dc1x: pHome + pDraw,
    dcx2: pDraw + pAway,
    dc12: pHome + pAway,
    bttsYes: pBtts,
    bttsNo: 1 - pBtts,
    over05: pO05,
    under05: 1 - pO05,
    over15: pO15,
    under15: 1 - pO15,
    over25: pO25,
    under25: 1 - pO25,
    over35: pO35,
    under35: 1 - pO35,
    htOver05: htOver05 / safeIter,
    homeToScore: homeToScore / safeIter,
  };

  const estimatedSet = new Set(fixture.estimatedMarkets ?? []);

  const markets: SimMarketResult[] = MARKET_META.map((meta) => {
    const probability = probMap[meta.key];
    const fairOdd = fairOddFromProb(probability);
    const manualOdd = customBookOdds?.[meta.key];
    let bookOdd: number | null = null;
    if (typeof manualOdd === "number" && Number.isFinite(manualOdd) && manualOdd > 1.01) {
      bookOdd = manualOdd;
    } else if (
      meta.oddsField &&
      !fixture.estimated &&
      !estimatedSet.has(meta.oddsField) &&
      fixture.odds?.[meta.oddsField]
    ) {
      const candidate = fixture.odds[meta.oddsField];
      if (typeof candidate === "number" && candidate > 1.01) bookOdd = candidate;
    }

    const ev = bookOdd !== null ? computeEdgeAndEv10(probability, bookOdd) : null;
    const kelly = bookOdd !== null ? computeQuarterKelly(probability, bookOdd) : null;
    return {
      key: meta.key,
      labelEn: meta.labelEn,
      labelHr: meta.labelHr,
      group: meta.group,
      probability,
      fairOdd,
      bookOdd,
      edgePct: ev ? ev.edgePct : null,
      evPer10: ev ? ev.evPer10 : null,
      kellyQuarterPct: kelly ? kelly.quarterKellyPct : 0,
      isValue: Boolean(ev && ev.edgePct >= 2.0),
      ...(meta.oddsField ? { oddsField: meta.oddsField } : {}),
    };
  });

  const topScores: { score: string; probability: number }[] = [];
  for (let h = 0; h <= 6; h++) {
    for (let a = 0; a <= 6; a++) {
      const count = scoreGrid[h * 7 + a]!;
      if (count > 0) {
        topScores.push({ score: `${h}-${a}`, probability: count / safeIter });
      }
    }
  }
  topScores.sort((a, b) => b.probability - a.probability);

  const intervals: GoalIntervalBand[] = INTERVAL_LABELS.map((label, idx) => ({
    label,
    startMin: idx * 15 + 1,
    endMin: idx === 5 ? 90 : (idx + 1) * 15,
    homeSharePct: Math.round((bandHome[idx]! / safeIter) * 1000) / 10,
    awaySharePct: Math.round((bandAway[idx]! / safeIter) * 1000) / 10,
    anyGoalPct: Math.round((bandAny[idx]! / safeIter) * 1000) / 10,
  }));

  const elapsedMs = Math.max(
    1,
    Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - started),
  );

  return {
    fixtureId: fixture.id,
    iterations: safeIter,
    expectedHome: Math.round((sumH / safeIter) * 100) / 100,
    expectedAway: Math.round((sumA / safeIter) * 100) / 100,
    expectedTotal: Math.round(((sumH + sumA) / safeIter) * 100) / 100,
    markets,
    topScores: topScores.slice(0, 6),
    intervals,
    stoppageMinutes2H,
    redCardShockRate: Math.round((redCardMatches / safeIter) * 1000) / 1000,
    elapsedMs,
  };
}

/**
 * Exact OddAlerts-style "Why Traps & Drops Fool You" EV table.
 * Default (trueProb=0.50, stake=10): 2.20 -> +1.00, 2.00 -> 0.00, 1.95 -> -0.25, 1.85 -> -0.75.
 */
export function buildEvTrapTable(trueProb = 0.5, stake = 10): EvTrapRow[] {
  const safeProb = Math.min(0.95, Math.max(0.05, trueProb));
  const safeStake = Math.max(1, stake);
  const fair = 1 / safeProb;
  const scenarios: {
    id: string;
    labelEn: string;
    labelHr: string;
    odd: number;
  }[] = [
    {
      id: "opening",
      labelEn: "Opening odd (+10%)",
      labelHr: "Početna kvota (+10%)",
      odd: Math.round(fair * 1.1 * 100) / 100,
    },
    {
      id: "breakeven",
      labelEn: "Fair / Break-even",
      labelHr: "Granica (poštena)",
      odd: Math.round(fair * 100) / 100,
    },
    {
      id: "after-drop",
      labelEn: "After drop (−2.5%)",
      labelHr: "Nakon pada (−2.5%)",
      odd: Math.round(fair * 0.975 * 100) / 100,
    },
    {
      id: "late",
      labelEn: "Late entry (−7.5%)",
      labelHr: "Kasni ulaz (−7.5%)",
      odd: Math.round(fair * 0.925 * 100) / 100,
    },
  ];

  return scenarios.map((s) => {
    const rawEv = safeProb * s.odd - 1;
    const evAmount = Math.round(rawEv * safeStake * 100) / 100;
    const evPct = Math.round(rawEv * 1000) / 10;
    let verdict: EvTrapRow["verdict"] = "breakeven";
    if (evAmount > 0.01) verdict = "positive";
    else if (evAmount < -0.01 && rawEv > -0.05) verdict = "negative";
    else if (evAmount <= -0.01) verdict = "loss";
    return {
      ...s,
      evAmount: Object.is(evAmount, -0) ? 0 : evAmount,
      evPct: Object.is(evPct, -0) ? 0 : evPct,
      verdict,
    };
  });
}

export function evaluateFilterMatch(
  fixture: Fixture,
  summary: MonteCarloSummary,
  preset: SavedFilterPreset,
): {
  matches: boolean;
  probPct: number;
  fairOdd: number;
  bookOdd: number | null;
  edgePct: number | null;
} {
  const m = summary.markets.find((x) => x.key === preset.market);
  if (!m) {
    return { matches: false, probPct: 0, fairOdd: 999, bookOdd: null, edgePct: null };
  }
  const probPct = Math.round(m.probability * 1000) / 10;
  const totalXg = summary.expectedTotal;
  const minTeam = Math.min(summary.expectedHome, summary.expectedAway);

  const xgOk =
    totalXg >= preset.minTotalXg && totalXg <= preset.maxTotalXg && minTeam >= preset.minTeamXg;
  const probOk = probPct >= preset.minProbPct;
  const oddForCheck = m.bookOdd ?? m.fairOdd;
  const oddOk = oddForCheck >= preset.minOdd && oddForCheck <= preset.maxOdd;

  return {
    matches: Boolean(fixture.id) && xgOk && probOk && oddOk,
    probPct,
    fairOdd: m.fairOdd,
    bookOdd: m.bookOdd,
    edgePct: m.edgePct,
  };
}

export function computeOddsDropRows(
  fixtures: Fixture[],
  snapshots: OddsDropSnapshot[],
  entriesWithMoves: {
    matchId?: string;
    homeTeam?: string;
    awayTeam?: string;
    league?: string;
    kickoff?: string;
    odds: Odds;
    openingOdds?: Odds;
    bttsProb?: number;
    over25Prob?: number;
    homeProb?: number;
    drawProb?: number;
    awayProb?: number;
  }[],
): OddsDropRow[] {
  const fixtureMap = new Map(fixtures.map((f) => [f.id, f]));
  const rows: OddsDropRow[] = [];

  for (const e of entriesWithMoves) {
    if (!e.openingOdds) continue;
    for (const key of [
      "home",
      "draw",
      "away",
      "bttsYes",
      "bttsNo",
      "over25",
      "under25",
    ] as (keyof Odds)[]) {
      const open = e.openingOdds[key];
      const curr = e.odds[key];
      if (!open || !curr || open <= 1.01 || curr <= 1.01) continue;
      if (Math.abs(open - curr) < 0.01) continue;
      const modelProb =
        key === "home"
          ? (e.homeProb ?? null)
          : key === "draw"
            ? (e.drawProb ?? null)
            : key === "away"
              ? (e.awayProb ?? null)
              : key === "bttsYes"
                ? (e.bttsProb ?? null)
                : key === "bttsNo" && e.bttsProb !== undefined
                  ? 1 - e.bttsProb
                  : key === "over25"
                    ? (e.over25Prob ?? null)
                    : key === "under25" && e.over25Prob !== undefined
                      ? 1 - e.over25Prob
                      : null;
      const dropPct = Math.round(((open - curr) / open) * 1000) / 10;
      const impliedOpeningPct = Math.round((1 / open) * 1000) / 10;
      const impliedCurrentPct = Math.round((1 / curr) * 1000) / 10;
      rows.push({
        fixtureId: e.matchId ?? `${e.homeTeam}-${e.awayTeam}`,
        match: `${e.homeTeam ?? "Home"} – ${e.awayTeam ?? "Away"}`,
        league: e.league ?? "Saved Match",
        kickoff: e.kickoff ?? "",
        market: key,
        label: MARKET_ODDS_LABELS[key] ?? key,
        openingOdd: Math.round(open * 100) / 100,
        currentOdd: Math.round(curr * 100) / 100,
        dropPct,
        impliedOpeningPct,
        impliedCurrentPct,
        shiftPctPoints: Math.round((impliedCurrentPct - impliedOpeningPct) * 10) / 10,
        modelProb,
        fairOdd: modelProb ? fairOddFromProb(modelProb) : null,
        evOpeningPer10: modelProb ? computeEdgeAndEv10(modelProb, open).evPer10 : null,
        evCurrentPer10: modelProb ? computeEdgeAndEv10(modelProb, curr).evPer10 : null,
        direction: dropPct >= 1 ? "drop" : dropPct <= -1 ? "drift" : "flat",
        source: "saved",
      });
    }
  }

  for (const snap of snapshots) {
    const f = fixtureMap.get(snap.fixtureId);
    const liveCurrent = f?.odds?.[snap.market];
    const curr =
      typeof liveCurrent === "number" && liveCurrent > 1.01 ? liveCurrent : snap.currentOdd;
    const open = snap.openingOdd;
    if (open <= 1.01 || curr <= 1.01) continue;
    const dropPct = Math.round(((open - curr) / open) * 1000) / 10;
    const impliedOpeningPct = Math.round((1 / open) * 1000) / 10;
    const impliedCurrentPct = Math.round((1 / curr) * 1000) / 10;
    rows.push({
      fixtureId: snap.fixtureId,
      match: f ? `${f.home} – ${f.away}` : snap.fixtureId,
      league: f?.league ?? "Tracked",
      kickoff: f?.kickoff ?? "",
      market: snap.market,
      label: MARKET_ODDS_LABELS[snap.market] ?? snap.market,
      openingOdd: Math.round(open * 100) / 100,
      currentOdd: Math.round(curr * 100) / 100,
      dropPct,
      impliedOpeningPct,
      impliedCurrentPct,
      shiftPctPoints: Math.round((impliedCurrentPct - impliedOpeningPct) * 10) / 10,
      modelProb: null,
      fairOdd: null,
      evOpeningPer10: null,
      evCurrentPer10: null,
      direction: dropPct >= 1 ? "drop" : dropPct <= -1 ? "drift" : "flat",
      source: "snapshot",
    });
  }

  return rows.sort((a, b) => Math.abs(b.dropPct) - Math.abs(a.dropPct));
}

const SHARP_NAMES = ["pinnacle", "betfair", "smarkets", "matchbook", "sbobet", "betdaq"];

function isSharpName(name: string): boolean {
  const n = name.toLowerCase();
  return SHARP_NAMES.some((s) => n.includes(s));
}

function devigTwoWay(
  oddA: number,
  oddB: number,
): { pA: number; pB: number; marginPct: number } | null {
  if (oddA <= 1.01 || oddB <= 1.01) return null;
  const sum = 1 / oddA + 1 / oddB;
  if (!Number.isFinite(sum) || sum <= 0) return null;
  return {
    pA: 1 / oddA / sum,
    pB: 1 / oddB / sum,
    marginPct: Math.round((sum - 1) * 1000) / 10,
  };
}

export function quarterKellyPct(probability: number, odd: number): number {
  const b = odd - 1;
  if (b <= 0) return 0;
  const f = (b * probability - (1 - probability)) / b;
  if (f <= 0) return 0;
  return Math.round(Math.min(0.05, f * 0.25) * 1000) / 10;
}

/**
 * RebelBetting-style manual or automated sharp-vs-soft de-vig edge check.
 */
export function evaluateManualSharpVsSoft(input: {
  mode: "2way" | "3way";
  sharpOdds: number[];
  targetIndex: number;
  softOdd: number;
}): {
  trueProb: number;
  fairOdd: number;
  sharpMarginPct: number;
  edgePct: number;
  evPer10: number;
  quarterKellyPct: number;
} | null {
  const { mode, sharpOdds, targetIndex, softOdd } = input;
  if (!Number.isFinite(softOdd) || softOdd <= 1.01) return null;

  let trueProb = 0;
  let sharpMarginPct = 0;

  if (mode === "3way") {
    const [h, d, a] = sharpOdds;
    if (!h || !d || !a) return null;
    const shin = shinProbabilities(h, d, a);
    if (!shin) return null;
    trueProb = targetIndex === 0 ? shin.home : targetIndex === 1 ? shin.draw : shin.away;
    sharpMarginPct = Math.round((shin.overround - 1) * 1000) / 10;
  } else {
    const [a, b] = sharpOdds;
    if (!a || !b) return null;
    const dv = devigTwoWay(a, b);
    if (!dv) return null;
    trueProb = targetIndex === 0 ? dv.pA : dv.pB;
    sharpMarginPct = dv.marginPct;
  }

  const { edgePct, evPer10 } = computeEdgeAndEv10(trueProb, softOdd);
  return {
    trueProb,
    fairOdd: fairOddFromProb(trueProb),
    sharpMarginPct,
    edgePct,
    evPer10,
    quarterKellyPct: quarterKellyPct(trueProb, softOdd),
  };
}

/**
 * Scans all fixtures that have multi-bookmaker odds (e.g. API-Football `books[]`).
 * Prefers sharp books as the reference; otherwise uses lowest-margin bookmaker.
 */
export function scanBookmakerAnomalies(fixtures: Fixture[], minEdgePct = 1.5): SharpAnomalyRow[] {
  const rows: SharpAnomalyRow[] = [];

  for (const f of fixtures) {
    const books: BookOdds[] = f.books ?? [];
    if (books.length < 2) continue;

    // Pick sharp reference book (sharp name first, then lowest 1X2 margin)
    const threeWayBooks = books
      .map((b) => {
        if (!b.odds.home || !b.odds.draw || !b.odds.away) return null;
        const fair = shinProbabilities(b.odds.home, b.odds.draw, b.odds.away);
        if (!fair) return null;
        return { book: b, fair, sharp: isSharpName(b.name), margin: fair.overround - 1 };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => Number(b.sharp) - Number(a.sharp) || a.margin - b.margin);

    const ref = threeWayBooks[0];
    if (ref) {
      for (const side of ["home", "draw", "away"] as const) {
        const trueProb = ref.fair[side];
        const sharpOdd = ref.book.odds[side]!;
        for (const other of books) {
          if (other.name === ref.book.name) continue;
          const softOdd = other.odds[side];
          if (!softOdd || softOdd <= sharpOdd) continue;
          const { edgePct, evPer10 } = computeEdgeAndEv10(trueProb, softOdd);
          if (edgePct < minEdgePct) continue;
          rows.push({
            id: `${f.id}-${side}-${other.name}`,
            fixtureId: f.id,
            match: `${f.home} – ${f.away}`,
            league: f.league,
            market: MARKET_ODDS_LABELS[side] ?? side,
            sharpBook: ref.book.name,
            softBook: other.name,
            sharpOdd,
            softOdd,
            trueProb,
            fairOdd: fairOddFromProb(trueProb),
            sharpMarginPct: Math.round(ref.margin * 1000) / 10,
            edgePct,
            evPer10,
            quarterKellyPct: quarterKellyPct(trueProb, softOdd),
          });
        }
      }
    }

    // Also scan 2-way pairs: BTTS and O/U 2.5
    const twoWayPairs: { a: keyof Odds; b: keyof Odds }[] = [
      { a: "bttsYes", b: "bttsNo" },
      { a: "over25", b: "under25" },
    ];
    for (const pair of twoWayPairs) {
      const refTwo = books
        .map((b) => {
          const oa = b.odds[pair.a];
          const ob = b.odds[pair.b];
          if (!oa || !ob) return null;
          const dv = devigTwoWay(oa, ob);
          if (!dv) return null;
          return { book: b, dv, sharp: isSharpName(b.name) };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null)
        .sort((a, b) => Number(b.sharp) - Number(a.sharp) || a.dv.marginPct - b.dv.marginPct)[0];

      if (!refTwo) continue;
      for (const side of [
        { key: pair.a, prob: refTwo.dv.pA },
        { key: pair.b, prob: refTwo.dv.pB },
      ]) {
        const sharpOdd = refTwo.book.odds[side.key]!;
        for (const other of books) {
          if (other.name === refTwo.book.name) continue;
          const softOdd = other.odds[side.key];
          if (!softOdd || softOdd <= sharpOdd) continue;
          const { edgePct, evPer10 } = computeEdgeAndEv10(side.prob, softOdd);
          if (edgePct < minEdgePct) continue;
          rows.push({
            id: `${f.id}-${side.key}-${other.name}`,
            fixtureId: f.id,
            match: `${f.home} – ${f.away}`,
            league: f.league,
            market: MARKET_ODDS_LABELS[side.key] ?? side.key,
            sharpBook: refTwo.book.name,
            softBook: other.name,
            sharpOdd,
            softOdd,
            trueProb: side.prob,
            fairOdd: fairOddFromProb(side.prob),
            sharpMarginPct: refTwo.dv.marginPct,
            edgePct,
            evPer10,
            quarterKellyPct: quarterKellyPct(side.prob, softOdd),
          });
        }
      }
    }
  }

  return rows.sort((a, b) => b.edgePct - a.edgePct);
}

/**
 * Arbworld-inspired Moneyway signal classifier.
 * Distinguishes real liquidity-backed steam from low-volume fake odds drops.
 */
export function assessMoneywaySignal(input: {
  marketVolumeEur: number;
  sideSharePct: number;
  openingOdd: number;
  currentOdd: number;
}): MoneywayAssessment {
  const volume = Math.max(0, Number.isFinite(input.marketVolumeEur) ? input.marketVolumeEur : 0);
  const share = Math.min(
    100,
    Math.max(0, Number.isFinite(input.sideSharePct) ? input.sideSharePct : 0),
  );
  const open = Math.max(1.01, input.openingOdd);
  const curr = Math.max(1.01, input.currentOdd);

  const dropPct = Math.round(((open - curr) / open) * 1000) / 10;
  const impliedShiftPct = Math.round((1 / curr - 1 / open) * 1000) / 10;
  const estimatedStakeOnSide = Math.round((volume * share) / 100);

  if (dropPct >= 8 && volume < 15_000) {
    return {
      verdict: "fake-drop",
      labelEn: "Low-Volume Trap (Fake Drop)",
      labelHr: "Lažni pad (mali promet)",
      reasonEn:
        "Price fell sharply on thin exchange liquidity (< €15k). One or two medium stakes can distort odds without real smart money.",
      reasonHr:
        "Kvota je naglo pala na malom prometu (< 15.000 €). Nekoliko srednjih uplata lako pomakne cijenu bez stvarnog velikog novca.",
      dropPct,
      impliedShiftPct,
      estimatedStakeOnSide,
      confidenceScore: Math.max(15, Math.min(45, Math.round(volume / 400))),
    };
  }

  if (volume >= 40_000 && share >= 60 && dropPct >= 4) {
    return {
      verdict: "smart-money",
      labelEn: "Confirmed Moneyway Signal",
      labelHr: "Potvrđeni signal novca",
      reasonEn:
        "High liquidity, dominant money share (60%+), and a confirming odds drop. Still not a guarantee—check if current odd still beats fair price.",
      reasonHr:
        "Visok promet, dominantan udio uplata (60%+) i potvrđeni pad kvote. I dalje nije jamstvo — provjeri ima li trenutna kvota još vrijednost.",
      dropPct,
      impliedShiftPct,
      estimatedStakeOnSide,
      confidenceScore: Math.min(
        92,
        Math.round(58 + Math.min(20, volume / 10_000) + Math.min(14, dropPct)),
      ),
    };
  }

  if (share >= 65 && dropPct < 3) {
    return {
      verdict: "public-crowd",
      labelEn: "Public Crowd Share (No Steam)",
      labelHr: "Javni promet bez pada kvote",
      reasonEn:
        "Many bets sit on this side, yet sharp odds barely moved. Exchanges absorb recreational money when sharp accounts disagree.",
      reasonHr:
        "Velik udio uplata je na ovoj strani, ali kvota jedva miruje. Burza lako upije rekreativni novac kad oštri igrači ne prate.",
      dropPct,
      impliedShiftPct,
      estimatedStakeOnSide,
      confidenceScore: 42,
    };
  }

  return {
    verdict: "neutral",
    labelEn: "Neutral / Mixed Flow",
    labelHr: "Neutralan / miješan tok",
    reasonEn:
      "Volume, share, and price movement do not show a clear liquidity imbalance. Avoid forcing a narrative onto normal market noise.",
    reasonHr:
      "Promet, udio novca i kretanje kvote ne pokazuju jasnu neravnotežu. Ne traži signal u uobičajenom šumu tržišta.",
    dropPct,
    impliedShiftPct,
    estimatedStakeOnSide,
    confidenceScore: 30,
  };
}

export function gradeOddPulseRecord(
  record: OddPulseLogRecord,
  actualFT: string,
): OddPulseLogRecord {
  const match = /^\s*(\d{1,2})\s*[-–:]\s*(\d{1,2})\s*$/.exec(actualFT);
  if (!match) return record;
  const h = Number(match[1]);
  const a = Number(match[2]);
  const total = h + a;

  let won: boolean | null = null;
  switch (record.market) {
    case "home":
      won = h > a;
      break;
    case "draw":
      won = h === a;
      break;
    case "away":
      won = h < a;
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
    case "bttsYes":
      won = h > 0 && a > 0;
      break;
    case "bttsNo":
      won = h === 0 || a === 0;
      break;
    case "over05":
      won = total >= 1;
      break;
    case "under05":
      won = total === 0;
      break;
    case "over15":
      won = total >= 2;
      break;
    case "under15":
      won = total <= 1;
      break;
    case "over25":
      won = total >= 3;
      break;
    case "under25":
      won = total <= 2;
      break;
    case "over35":
      won = total >= 4;
      break;
    case "under35":
      won = total <= 3;
      break;
    case "homeToScore":
      won = h > 0;
      break;
    default:
      won = null; // 1H Over 0.5 needs HT score, leave pending unless marked manually
  }

  return {
    ...record,
    actualFT: `${h}-${a}`,
    status: won === null ? "pending" : won ? "hit" : "miss",
  };
}

export function computeOddPulseStats(records: OddPulseLogRecord[]): {
  total: number;
  settled: number;
  hits: number;
  misses: number;
  hitRatePct: number | null;
  flatPnlEur: number;
  yieldPct: number | null;
  brierScore: number | null;
  avgClvPct: number | null;
} {
  const settledRows = records.filter((r) => r.status === "hit" || r.status === "miss");
  const hits = settledRows.filter((r) => r.status === "hit").length;
  const misses = settledRows.filter((r) => r.status === "miss").length;

  const flatPnlEur =
    Math.round(
      settledRows.reduce((sum, r) => sum + (r.status === "hit" ? (r.takenOdd - 1) * 10 : -10), 0) *
        100,
    ) / 100;

  const brierScore =
    settledRows.length > 0
      ? Math.round(
          (settledRows.reduce((sum, r) => {
            const y = r.status === "hit" ? 1 : 0;
            return sum + (r.modelProb - y) ** 2;
          }, 0) /
            settledRows.length) *
            1000,
        ) / 1000
      : null;

  const clvRows = records.filter((r) => typeof r.closingOdd === "number" && r.closingOdd > 1.01);
  const avgClvPct =
    clvRows.length > 0
      ? Math.round(
          (clvRows.reduce((sum, r) => sum + (r.takenOdd / r.closingOdd! - 1) * 100, 0) /
            clvRows.length) *
            10,
        ) / 10
      : null;

  return {
    total: records.length,
    settled: settledRows.length,
    hits,
    misses,
    hitRatePct: settledRows.length > 0 ? Math.round((hits / settledRows.length) * 1000) / 10 : null,
    flatPnlEur: Object.is(flatPnlEur, -0) ? 0 : flatPnlEur,
    yieldPct:
      settledRows.length > 0
        ? Math.round((flatPnlEur / (settledRows.length * 10)) * 1000) / 10
        : null,
    brierScore,
    avgClvPct,
  };
}

export type GoalsMarketDecision = "bttsYes" | "bttsNo" | "over25" | "under25" | "skip";

export type GoalsSideCall = {
  decision: GoalsMarketDecision;
  labelEn: string;
  labelHr: string;
  probability: number;
  fairOdd: number;
  bookOdd: number | null;
  minValueOdd: number;
  edgePct: number | null;
  evPer10: number | null;
  strength: "strong" | "lean" | "value" | "skip";
  reasonEn: string;
  reasonHr: string;
};

export type MatchGoalsVerdict = {
  fixture: Fixture;
  summary: MonteCarloSummary;
  btts: GoalsSideCall;
  ou25: GoalsSideCall;
  bestPick: GoalsSideCall;
  over35Prob: number;
  leakyDefense: boolean;
  h2hBttsPct: number | null;
  chaosAlertEn?: string | undefined;
  chaosAlertHr?: string | undefined;
};

export type GoalsBoardFilter = "all" | "bttsYes" | "bttsNo" | "over25" | "under25" | "value";

function minValueOddFor(prob: number): number {
  const safe = Math.max(0.05, Math.min(0.95, prob));
  return Math.ceil((1.02 / safe) * 100) / 100;
}

export function summarizeGoalsVerdict(
  fixture: Fixture,
  summary: MonteCarloSummary,
): MatchGoalsVerdict {
  const byKey = new Map(summary.markets.map((m) => [m.key, m]));
  const mYes = byKey.get("bttsYes")!;
  const mNo = byKey.get("bttsNo")!;
  const mOver = byKey.get("over25")!;
  const mUnder = byKey.get("under25")!;
  const mOver35 = byKey.get("over35");
  const over35Prob = mOver35?.probability ?? 0;
  const h2hMeta = parseH2hGoalMeta(fixture.h2h);
  const leakyDefense = Boolean(
    fixture.homeAvgAgainst !== undefined &&
    fixture.awayAvgAgainst !== undefined &&
    fixture.homeAvgAgainst >= 1.35 &&
    fixture.awayAvgAgainst >= 1.35,
  );
  const h2hBttsPct = h2hMeta ? Math.round(h2hMeta.bttsRate * 100) : null;

  // 1. BTTS verdict
  const yesEdge = mYes.edgePct ?? -999;
  const noEdge = mNo.edgePct ?? -999;
  let btts: GoalsSideCall;

  if (yesEdge >= 2 && mYes.probability >= 0.45 && yesEdge >= noEdge) {
    btts = {
      decision: "bttsYes",
      labelEn: "BTTS · Yes (+EV)",
      labelHr: "BTTS · Da (+EV)",
      probability: mYes.probability,
      fairOdd: mYes.fairOdd,
      bookOdd: mYes.bookOdd,
      minValueOdd: minValueOddFor(mYes.probability),
      edgePct: mYes.edgePct,
      evPer10: mYes.evPer10,
      strength: "value",
      reasonEn: `Both teams threaten (${summary.expectedHome.toFixed(2)}–${summary.expectedAway.toFixed(2)} xG) and bookie odd beats fair price (${mYes.fairOdd.toFixed(2)}).`,
      reasonHr: `Oba napada prijete (xG ${summary.expectedHome.toFixed(2)}–${summary.expectedAway.toFixed(2)}), a kvota nadmašuje fer cijenu (${mYes.fairOdd.toFixed(2)}).`,
    };
  } else if (noEdge >= 2 && mNo.probability >= 0.45) {
    btts = {
      decision: "bttsNo",
      labelEn: "BTTS · No (+EV)",
      labelHr: "BTTS · Ne (+EV)",
      probability: mNo.probability,
      fairOdd: mNo.fairOdd,
      bookOdd: mNo.bookOdd,
      minValueOdd: minValueOddFor(mNo.probability),
      edgePct: mNo.edgePct,
      evPer10: mNo.evPer10,
      strength: "value",
      reasonEn: `Low-scoring profile on one side (xG ${summary.expectedHome.toFixed(2)}–${summary.expectedAway.toFixed(2)}) with positive odd edge.`,
      reasonHr: `Jedna strana teško zabija (xG ${summary.expectedHome.toFixed(2)}–${summary.expectedAway.toFixed(2)}) uz pozitivnu kvotu.`,
    };
  } else if (mYes.probability >= 0.56) {
    const minOdd = minValueOddFor(mYes.probability);
    btts = {
      decision: "bttsYes",
      labelEn: "BTTS · Yes",
      labelHr: "BTTS · Da",
      probability: mYes.probability,
      fairOdd: mYes.fairOdd,
      bookOdd: mYes.bookOdd,
      minValueOdd: minOdd,
      edgePct: mYes.edgePct,
      evPer10: mYes.evPer10,
      strength: mYes.probability >= 0.62 ? "strong" : "lean",
      reasonEn: `Both teams carry xG (${summary.expectedHome.toFixed(2)} vs ${summary.expectedAway.toFixed(2)}). Play Yes only at odd ≥ ${minOdd.toFixed(2)}.`,
      reasonHr: `Oba tima imaju napadački potencijal (${summary.expectedHome.toFixed(2)} vs ${summary.expectedAway.toFixed(2)}). Uzmi DA ako je kvota ≥ ${minOdd.toFixed(2)}.`,
    };
  } else if (mNo.probability >= 0.56) {
    const minOdd = minValueOddFor(mNo.probability);
    btts = {
      decision: "bttsNo",
      labelEn: "BTTS · No",
      labelHr: "BTTS · Ne",
      probability: mNo.probability,
      fairOdd: mNo.fairOdd,
      bookOdd: mNo.bookOdd,
      minValueOdd: minOdd,
      edgePct: mNo.edgePct,
      evPer10: mNo.evPer10,
      strength: mNo.probability >= 0.62 ? "strong" : "lean",
      reasonEn: `Tighter matchup or lopsided xG (${summary.expectedHome.toFixed(2)} vs ${summary.expectedAway.toFixed(2)}). Play No only at odd ≥ ${minOdd.toFixed(2)}.`,
      reasonHr: `Tvrda utakmica ili slab napad gosta/domaćina (${summary.expectedHome.toFixed(2)} vs ${summary.expectedAway.toFixed(2)}). Uzmi NE ako je kvota ≥ ${minOdd.toFixed(2)}.`,
    };
  } else {
    const fav = mYes.probability >= mNo.probability ? mYes : mNo;
    btts = {
      decision: "skip",
      labelEn: "Skip BTTS (Coin Flip)",
      labelHr: "Preskoči BTTS (50/50)",
      probability: fav.probability,
      fairOdd: fav.fairOdd,
      bookOdd: fav.bookOdd,
      minValueOdd: minValueOddFor(fav.probability),
      edgePct: fav.edgePct,
      evPer10: fav.evPer10,
      strength: "skip",
      reasonEn: `Yes ${(mYes.probability * 100).toFixed(0)}% vs No ${(mNo.probability * 100).toFixed(0)}% is too close without +EV bookie odd.`,
      reasonHr: `Omjer Da ${(mYes.probability * 100).toFixed(0)}% / Ne ${(mNo.probability * 100).toFixed(0)}% je preblizu 50/50 bez +EV kvote.`,
    };
  }

  // 2. O/U 2.5 Goals verdict
  const overEdge = mOver.edgePct ?? -999;
  const underEdge = mUnder.edgePct ?? -999;
  let ou25: GoalsSideCall;

  if (overEdge >= 2 && mOver.probability >= 0.45 && overEdge >= underEdge) {
    ou25 = {
      decision: "over25",
      labelEn: "Over 2.5 (+EV)",
      labelHr: "Više 2.5 (+EV)",
      probability: mOver.probability,
      fairOdd: mOver.fairOdd,
      bookOdd: mOver.bookOdd,
      minValueOdd: minValueOddFor(mOver.probability),
      edgePct: mOver.edgePct,
      evPer10: mOver.evPer10,
      strength: "value",
      reasonEn: `Total xG ${summary.expectedTotal.toFixed(2)} supports goals, and offered odd beats fair ${mOver.fairOdd.toFixed(2)}.`,
      reasonHr: `Ukupni xG ${summary.expectedTotal.toFixed(2)} gura prema 3+ gola, a ponuđena kvota je iznad fer ${mOver.fairOdd.toFixed(2)}.`,
    };
  } else if (underEdge >= 2 && mUnder.probability >= 0.45) {
    ou25 = {
      decision: "under25",
      labelEn: "Under 2.5 (+EV)",
      labelHr: "Manje 2.5 (+EV)",
      probability: mUnder.probability,
      fairOdd: mUnder.fairOdd,
      bookOdd: mUnder.bookOdd,
      minValueOdd: minValueOddFor(mUnder.probability),
      edgePct: mUnder.edgePct,
      evPer10: mUnder.evPer10,
      strength: "value",
      reasonEn: `Projected total xG ${summary.expectedTotal.toFixed(2)} favors ≤2 goals with positive odd edge.`,
      reasonHr: `Procijenjeni xG ${summary.expectedTotal.toFixed(2)} ide u prilog 0–2 gola uz pozitivnu kvotu.`,
    };
  } else if (mOver.probability >= 0.56) {
    const minOdd = minValueOddFor(mOver.probability);
    ou25 = {
      decision: "over25",
      labelEn: "Over 2.5 Goals",
      labelHr: "Više od 2.5 gola",
      probability: mOver.probability,
      fairOdd: mOver.fairOdd,
      bookOdd: mOver.bookOdd,
      minValueOdd: minOdd,
      edgePct: mOver.edgePct,
      evPer10: mOver.evPer10,
      strength: mOver.probability >= 0.62 ? "strong" : "lean",
      reasonEn: `High expected tempo (${summary.expectedTotal.toFixed(2)} total xG). Play Over 2.5 only at odd ≥ ${minOdd.toFixed(2)}.`,
      reasonHr: `Otvoren tempo utakmice (ukupni xG ${summary.expectedTotal.toFixed(2)}). Uzmi Više 2.5 ako je kvota ≥ ${minOdd.toFixed(2)}.`,
    };
  } else if (mUnder.probability >= 0.56) {
    const minOdd = minValueOddFor(mUnder.probability);
    ou25 = {
      decision: "under25",
      labelEn: "Under 2.5 Goals",
      labelHr: "Manje od 2.5 gola",
      probability: mUnder.probability,
      fairOdd: mUnder.fairOdd,
      bookOdd: mUnder.bookOdd,
      minValueOdd: minOdd,
      edgePct: mUnder.edgePct,
      evPer10: mUnder.evPer10,
      strength: mUnder.probability >= 0.62 ? "strong" : "lean",
      reasonEn: `Controlled tempo (${summary.expectedTotal.toFixed(2)} total xG). Play Under 2.5 only at odd ≥ ${minOdd.toFixed(2)}.`,
      reasonHr: `Sporiji ritam (ukupni xG ${summary.expectedTotal.toFixed(2)}). Uzmi Manje 2.5 ako je kvota ≥ ${minOdd.toFixed(2)}.`,
    };
  } else {
    const fav = mOver.probability >= mUnder.probability ? mOver : mUnder;
    ou25 = {
      decision: "skip",
      labelEn: "Skip O/U 2.5 (Too Close)",
      labelHr: "Preskoči 2.5 (Preblizu)",
      probability: fav.probability,
      fairOdd: fav.fairOdd,
      bookOdd: fav.bookOdd,
      minValueOdd: minValueOddFor(fav.probability),
      edgePct: fav.edgePct,
      evPer10: fav.evPer10,
      strength: "skip",
      reasonEn: `O2.5 ${(mOver.probability * 100).toFixed(0)}% vs U2.5 ${(mUnder.probability * 100).toFixed(0)}% lacks clear separation without +EV odd.`,
      reasonHr: `Omjer Više ${(mOver.probability * 100).toFixed(0)}% / Manje ${(mUnder.probability * 100).toFixed(0)}% nema dovoljno odstupanje bez +EV kvote.`,
    };
  }

  const scoreCall = (c: GoalsSideCall) =>
    (c.decision === "skip" ? 0 : 100) +
    ((c.edgePct ?? 0) >= 2 ? 40 + (c.edgePct ?? 0) : 0) +
    c.probability * 100;

  const bestPick = scoreCall(btts) >= scoreCall(ou25) ? btts : ou25;
  const o35Pct = Math.round(over35Prob * 100);
  let chaosAlertEn: string | undefined;
  let chaosAlertHr: string | undefined;
  if (leakyDefense) {
    chaosAlertEn = `Open-goal alert: both defenses concede ≥1.35/g (${fixture.homeAvgAgainst?.toFixed(2)} & ${fixture.awayAvgAgainst?.toFixed(2)}) · Over 3.5 at ${o35Pct}%.`;
    chaosAlertHr = `Upozorenje na otvorene obrane: obje primaju ≥1,35 gola (${fixture.homeAvgAgainst?.toFixed(2)} i ${fixture.awayAvgAgainst?.toFixed(2)}) · Više 3,5 na ${o35Pct}%.`;
  } else if (
    (h2hBttsPct !== null && h2hBttsPct >= 60 && (h2hMeta?.avgGoals ?? 0) >= 2.5) ||
    over35Prob >= 0.3
  ) {
    chaosAlertEn = `High-variance goal profile: Over 3.5 at ${o35Pct}%${h2hBttsPct !== null ? ` · H2H BTTS ${h2hBttsPct}%` : ""}.`;
    chaosAlertHr = `Profil visokih golova: Više 3,5 na ${o35Pct}%${h2hBttsPct !== null ? ` · H2H BTTS ${h2hBttsPct}%` : ""}.`;
  }

  return {
    fixture,
    summary,
    btts,
    ou25,
    bestPick,
    over35Prob,
    leakyDefense,
    h2hBttsPct,
    ...(chaosAlertEn ? { chaosAlertEn } : {}),
    ...(chaosAlertHr ? { chaosAlertHr } : {}),
  };
}

export function buildGoalsDailyBoard(
  fixtures: Fixture[],
  sims: Map<string, MonteCarloSummary>,
  filter: GoalsBoardFilter = "all",
): MatchGoalsVerdict[] {
  const rows = fixtures
    .map((f) => {
      const sim = sims.get(f.id) ?? runMonteCarloMatch(f, 10_000);
      return summarizeGoalsVerdict(f, sim);
    })
    .filter((row) => {
      if (filter === "bttsYes") return row.btts.decision === "bttsYes";
      if (filter === "bttsNo") return row.btts.decision === "bttsNo";
      if (filter === "over25") return row.ou25.decision === "over25";
      if (filter === "under25") return row.ou25.decision === "under25";
      if (filter === "value") {
        return (row.btts.edgePct ?? 0) >= 2 || (row.ou25.edgePct ?? 0) >= 2;
      }
      return true;
    });

  return rows.sort((a, b) => {
    const rank = (v: MatchGoalsVerdict) => {
      const active =
        filter === "bttsYes" || filter === "bttsNo"
          ? v.btts
          : filter === "over25" || filter === "under25"
            ? v.ou25
            : v.bestPick;
      const nonSkip = active.decision !== "skip" ? 1 : 0;
      const hasEv = (active.edgePct ?? 0) >= 2 ? 1 : 0;
      return nonSkip * 1000 + hasEv * 200 + active.probability * 100 + (active.edgePct ?? 0);
    };
    return rank(b) - rank(a);
  });
}
