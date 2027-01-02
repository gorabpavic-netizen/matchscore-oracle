import type { Fixture } from "./appData";
import {
  dixonColesFactor,
  effectiveFixtureOdds,
  parseH2H,
  poisson,
  resolveMarketLambdas,
} from "./calculationEngine";
import { resolveLeagueProfile } from "./leagueProfiles";

export type GoalMarketKey =
  "bttsYes" | "bttsNo" | "over25" | "under25" | "over15" | "under15" | "over35" | "under35";

export type GoalMarketEvaluation = {
  key: GoalMarketKey;
  labelHr: string;
  labelEn: string;
  probability: number;
  fairOdd: number;
  bookOdd: number | null;
  evPct: number | null;
  edgePct: number | null;
  quarterKellyPct: number;
  isValue: boolean;
};

export type GoalSubModelResult = {
  id: "poisson" | "dixon_coles" | "market" | "elo_context";
  nameHr: string;
  nameEn: string;
  weight: number;
  lambdaHome: number;
  lambdaAway: number;
  bttsYes: number;
  over25: number;
  bttsPick: "DA" | "NE";
  ou25Pick: "OVER" | "UNDER";
  active: boolean;
};

export type GoalMatrixCell = {
  home: number;
  away: number;
  probability: number;
};

export type GoalMatrixEvaluation = {
  fixtureId: string;
  home: string;
  away: string;
  league: string;
  kickoff: string;
  status: string;
  actual?: string;

  // Step A: Expected Goals (λ) & Ratings
  lambdaHome: number;
  lambdaAway: number;
  expectedTotal: number;
  leagueAvgHome: number;
  leagueAvgAway: number;
  leagueRho: number;
  homeAttackIndex: number;
  homeDefenseIndex: number;
  awayAttackIndex: number;
  awayDefenseIndex: number;
  eloHomeProxy: number;
  eloAwayProxy: number;

  // FootyStats-style derived team percentages (strictly model-derived from Poisson rates)
  homeCleanSheetPct: number;
  awayCleanSheetPct: number;
  homeFailedToScorePct: number;
  awayFailedToScorePct: number;

  // Step B & C: Exact matrix & summed market probabilities
  matrix6x6: GoalMatrixCell[];
  under25Breakdown: { score: string; probability: number }[];
  bttsYes: number;
  bttsNo: number;
  over15: number;
  under15: number;
  over25: number;
  under25: number;
  over35: number;
  under35: number;
  topExactScore: GoalMatrixCell;
  markets: GoalMarketEvaluation[];

  // Step D: 4-model consensus (ScoreGPT/Predict AI style, 100% free & deterministic)
  subModels: GoalSubModelResult[];
  bttsConsensus: "YES" | "NO";
  bttsAgreementCount: number;
  ou25Consensus: "OVER" | "UNDER";
  ou25AgreementCount: number;
  modelSpreadBtts: number;
  modelSpreadOu25: number;

  // Best pick summary & quality flags
  primaryPick: GoalMarketEvaluation;
  confidence: number;
  volatility: "low" | "medium" | "high";
  dataQuality: "full" | "odds" | "estimated";
  dataQualityHr: string;
  dataQualityEn: string;
  hasRealBookOdds: boolean;
  isVipCandidate: boolean;
};

export type GoalMatrixTrackedTip = {
  id: string;
  fixtureId: string;
  home: string;
  away: string;
  league: string;
  kickoff: string;
  market: GoalMarketKey;
  labelHr: string;
  labelEn: string;
  probability: number;
  fairOdd: number;
  bookOdd: number | null;
  evPct: number | null;
  confidence: number;
  actualScore?: string;
  status: "pending" | "won" | "lost";
  savedAt: string;
};

export type GoalMatrixLeagueStat = {
  league: string;
  settled: number;
  won: number;
  hitRatePct: number;
};

export type GoalMatrixTrackStats = {
  totalSaved: number;
  settled: number;
  won: number;
  lost: number;
  pending: number;
  hitRatePct: number;
  avgBrier: number;
  bttsHitRatePct: number;
  bttsSettled: number;
  ou25HitRatePct: number;
  ou25Settled: number;
  byLeague: GoalMatrixLeagueStat[];
};

const SIZE = 11;
const EPS = 1e-12;
const round2 = (n: number) => Math.round(n * 100) / 100;
const round4 = (n: number) => Math.round(n * 10000) / 10000;
const round1 = (n: number) => Math.round(n * 10) / 10;
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

const MARKET_META: Record<GoalMarketKey, { hr: string; en: string }> = {
  bttsYes: { hr: "BTTS: DA (Oba daju gol)", en: "BTTS: Yes" },
  bttsNo: { hr: "BTTS: NE (Barem jedan bez gola)", en: "BTTS: No" },
  over25: { hr: "Over 2.5 (3+ golova)", en: "Over 2.5 goals" },
  under25: { hr: "Under 2.5 (0–2 gola)", en: "Under 2.5 goals" },
  over15: { hr: "Over 1.5 (2+ golova)", en: "Over 1.5 goals" },
  under15: { hr: "Under 1.5 (0–1 gol)", en: "Under 1.5 goals" },
  over35: { hr: "Over 3.5 (4+ golova)", en: "Over 3.5 goals" },
  under35: { hr: "Under 3.5 (0–3 gola)", en: "Under 3.5 goals" },
};

function parseRecordPpg(record?: string): number | null {
  if (!record) return null;
  const m = /(\d+)\s*-\s*(\d+)\s*-\s*(\d+)/.exec(record);
  if (!m) return null;
  const w = Number(m[1]);
  const d = Number(m[2]);
  const l = Number(m[3]);
  const total = w + d + l;
  if (!total) return null;
  return (w * 3 + d) / (total * 3);
}

function parseFormMomentum(form?: string): number | null {
  if (!form) return null;
  const chars = form
    .toUpperCase()
    .replace(/[^WDL]/g, "")
    .slice(0, 5);
  if (!chars.length) return null;
  let wSum = 0;
  let pts = 0;
  for (let i = 0; i < chars.length; i++) {
    const w = Math.pow(0.84, i);
    wSum += w;
    pts += w * (chars[i] === "W" ? 1 : chars[i] === "D" ? 0.33 : 0);
  }
  return pts / wSum;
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
  const norm = Math.max(sum, EPS);
  for (let i = 0; i < out.length; i++) out[i] = (out[i] ?? 0) / norm;
  return out;
}

function summarizeMatrix(matrix: number[]) {
  let bttsYes = 0;
  let over15 = 0;
  let over25 = 0;
  let over35 = 0;
  let homeCs = 0;
  let awayCs = 0;
  let topScore: GoalMatrixCell = { home: 1, away: 1, probability: 0 };

  for (let h = 0; h < SIZE; h++) {
    for (let a = 0; a < SIZE; a++) {
      const p = matrix[h * SIZE + a] ?? 0;
      if (h >= 1 && a >= 1) bttsYes += p;
      if (h + a >= 2) over15 += p;
      if (h + a >= 3) over25 += p;
      if (h + a >= 4) over35 += p;
      if (a === 0) homeCs += p;
      if (h === 0) awayCs += p;
      if (p > topScore.probability) topScore = { home: h, away: a, probability: p };
    }
  }
  return {
    bttsYes: round4(clamp(bttsYes, 0, 1)),
    bttsNo: round4(clamp(1 - bttsYes, 0, 1)),
    over15: round4(clamp(over15, 0, 1)),
    under15: round4(clamp(1 - over15, 0, 1)),
    over25: round4(clamp(over25, 0, 1)),
    under25: round4(clamp(1 - over25, 0, 1)),
    over35: round4(clamp(over35, 0, 1)),
    under35: round4(clamp(1 - over35, 0, 1)),
    homeCleanSheetPct: round1(clamp(homeCs * 100, 0, 100)),
    awayFailedToScorePct: round1(clamp(homeCs * 100, 0, 100)),
    awayCleanSheetPct: round1(clamp(awayCs * 100, 0, 100)),
    homeFailedToScorePct: round1(clamp(awayCs * 100, 0, 100)),
    topExactScore: topScore,
  };
}

/** Computes Value / EV% and conservative 0.25× Kelly stake ONLY when a real market odd exists. */
export function computeGoalValue(
  probability: number,
  bookOdd: number | null | undefined,
): { evPct: number | null; edgePct: number | null; quarterKellyPct: number; isValue: boolean } {
  if (!bookOdd || !Number.isFinite(bookOdd) || bookOdd <= 1.01 || probability <= 0.01) {
    return { evPct: null, edgePct: null, quarterKellyPct: 0, isValue: false };
  }
  const ev = probability * bookOdd - 1;
  const edge = probability - 1 / bookOdd;
  if (ev <= 0) {
    return {
      evPct: round1(ev * 100),
      edgePct: round1(edge * 100),
      quarterKellyPct: 0,
      isValue: false,
    };
  }
  const fullKelly = ev / (bookOdd - 1);
  const qKelly = round2(Math.min(2.0, Math.max(0.1, fullKelly * 0.25 * 100)));
  return {
    evPct: round1(ev * 100),
    edgePct: round1(edge * 100),
    quarterKellyPct: qKelly,
    isValue: ev >= 0.02,
  };
}

/**
 * Evaluates a fixture across all BTTS & Over/Under markets using 4 distinct mathematical models:
 * 1. Pure Poisson (Attack × Defense)
 * 2. Dixon–Coles (League rho + Recency Form)
 * 3. Shin Market-Implied (Real 1X2 + O/U + BTTS odds)
 * 4. Elo-Strength & Context (PPG record + H2H + Rest + Injuries)
 */
export function evaluateGoalMatrix(fixture: Fixture): GoalMatrixEvaluation {
  const leagueProf = resolveLeagueProfile(fixture.league);
  const baseLh = leagueProf.avgHomeGoals;
  const baseLa = leagueProf.avgAwayGoals;
  const teamBaseline = (baseLh + baseLa) / 2;
  const rho = leagueProf.rho ?? -0.02;

  const hasGoalAvgs =
    fixture.homeAvgFor !== undefined &&
    fixture.homeAvgFor > 0 &&
    fixture.awayAvgFor !== undefined &&
    fixture.awayAvgFor > 0;

  const hFor = hasGoalAvgs && fixture.homeAvgFor ? fixture.homeAvgFor : teamBaseline;
  const hAg =
    fixture.homeAvgAgainst !== undefined && fixture.homeAvgAgainst > 0
      ? fixture.homeAvgAgainst
      : teamBaseline;
  const aFor = hasGoalAvgs && fixture.awayAvgFor ? fixture.awayAvgFor : teamBaseline;
  const aAg =
    fixture.awayAvgAgainst !== undefined && fixture.awayAvgAgainst > 0
      ? fixture.awayAvgAgainst
      : teamBaseline;

  const homeAttackIndex = round2(hFor / teamBaseline);
  const homeDefenseIndex = round2(hAg / teamBaseline);
  const awayAttackIndex = round2(aFor / teamBaseline);
  const awayDefenseIndex = round2(aAg / teamBaseline);

  // Sub-model 1: Pure Poisson (overall attack × defense + league home advantage)
  const pLh = clamp(
    teamBaseline * homeAttackIndex * awayDefenseIndex * Math.sqrt(leagueProf.homeAdvantage),
    0.25,
    4.6,
  );
  const pLa = clamp(
    (teamBaseline * awayAttackIndex * homeDefenseIndex) / Math.sqrt(leagueProf.homeAdvantage),
    0.25,
    4.4,
  );
  const poissonMat = buildMatrix(pLh, pLa, 0);
  const poissonSum = summarizeMatrix(poissonMat);

  // Sub-model 2: Dixon-Coles + recency-weighted form (avoid double counting when formBlended=true)
  const hForm = parseFormMomentum(fixture.homeForm);
  const aForm = parseFormMomentum(fixture.awayForm);
  const formWeight = fixture.formBlended ? 0.05 : 0.14;
  const hFormMult = hForm !== null ? 1 - formWeight + (0.86 + hForm * 0.28) * formWeight : 1;
  const aFormMult = aForm !== null ? 1 - formWeight + (0.86 + aForm * 0.28) * formWeight : 1;
  const dcLh = clamp(pLh * hFormMult, 0.25, 4.6);
  const dcLa = clamp(pLa * aFormMult, 0.25, 4.4);
  const dcMat = buildMatrix(dcLh, dcLa, rho);
  const dcSum = summarizeMatrix(dcMat);

  // Sub-model 3: Shin Market-Implied (continuous lambdas from real bookmaker odds)
  const resolved = effectiveFixtureOdds(fixture);
  const hasRealBookOdds = Boolean(resolved && !fixture.estimated && !resolved.estimated);
  let mktLh = dcLh;
  let mktLa = dcLa;
  let marketActive = false;
  if (hasRealBookOdds && resolved) {
    try {
      const m = resolveMarketLambdas(resolved.odds, fixture.league, fixture.books);
      mktLh = clamp(m.home, 0.25, 4.8);
      mktLa = clamp(m.away, 0.25, 4.6);
      marketActive = true;
    } catch {
      marketActive = false;
    }
  }
  const mktMat = buildMatrix(mktLh, mktLa, rho);
  const mktSum = summarizeMatrix(mktMat);

  // Sub-model 4: Elo-Strength proxy (league PPG) + H2H + Rest + Injuries
  const homePpg = parseRecordPpg(fixture.homeRecord);
  const awayPpg = parseRecordPpg(fixture.awayRecord);
  const eloHomeProxy = Math.round(1500 + ((homePpg ?? 0.48) - 0.48) * 520);
  const eloAwayProxy = Math.round(1500 + ((awayPpg ?? 0.48) - 0.48) * 520);
  const eloShift = clamp((eloHomeProxy - eloAwayProxy) / 1400, -0.2, 0.2);

  let h2hH = 1;
  let h2hA = 1;
  if (fixture.h2h) {
    try {
      const parsed = parseH2H(fixture.h2h);
      if (parsed && parsed.count >= 2) {
        const w = Math.min(0.14, parsed.count * 0.03);
        const avgMatchH = parsed.home;
        const avgMatchA = parsed.away;
        h2hH = clamp(1 + ((avgMatchH - dcLh) / Math.max(dcLh, 0.8)) * w, 0.88, 1.14);
        h2hA = clamp(1 + ((avgMatchA - dcLa) / Math.max(dcLa, 0.8)) * w, 0.88, 1.14);
      }
    } catch {
      // Ignore malformed H2H string
    }
  }
  let ctxH = 1 + eloShift;
  let ctxA = 1 - eloShift;
  if (fixture.homeRestDays !== undefined && fixture.awayRestDays !== undefined) {
    const diff = fixture.homeRestDays - fixture.awayRestDays;
    if (diff <= -3) ctxH *= 0.94;
    if (diff >= 3) ctxA *= 0.94;
  }
  if (fixture.homeInjuries && fixture.homeInjuries > 0) {
    ctxH *= Math.max(0.88, 1 - fixture.homeInjuries * 0.025);
  }
  if (fixture.awayInjuries && fixture.awayInjuries > 0) {
    ctxA *= Math.max(0.88, 1 - fixture.awayInjuries * 0.025);
  }
  const baseForEloH = marketActive ? mktLh * 0.5 + dcLh * 0.5 : dcLh;
  const baseForEloA = marketActive ? mktLa * 0.5 + dcLa * 0.5 : dcLa;
  const eloLh = clamp(baseForEloH * ctxH * h2hH, 0.22, 4.8);
  const eloLa = clamp(baseForEloA * ctxA * h2hA, 0.22, 4.6);
  const eloMat = buildMatrix(eloLh, eloLa, rho);
  const eloSum = summarizeMatrix(eloMat);

  // Weighted fusion of matrices (real market odds carry strong weight when verified)
  const wPoisson = marketActive ? 0.14 : 0.3;
  const wDc = marketActive ? 0.22 : 0.38;
  const wMkt = marketActive ? 0.44 : 0;
  const wElo = marketActive ? 0.2 : 0.32;
  const wTotal = wPoisson + wDc + wMkt + wElo;

  const fusedMatrix = new Array<number>(SIZE * SIZE).fill(0);
  for (let i = 0; i < fusedMatrix.length; i++) {
    fusedMatrix[i] =
      ((poissonMat[i] ?? 0) * wPoisson +
        (dcMat[i] ?? 0) * wDc +
        (mktMat[i] ?? 0) * wMkt +
        (eloMat[i] ?? 0) * wElo) /
      wTotal;
  }
  const fusedSum = summarizeMatrix(fusedMatrix);
  const lambdaHome = round2((pLh * wPoisson + dcLh * wDc + mktLh * wMkt + eloLh * wElo) / wTotal);
  const lambdaAway = round2((pLa * wPoisson + dcLa * wDc + mktLa * wMkt + eloLa * wElo) / wTotal);
  const expectedTotal = round2(lambdaHome + lambdaAway);

  const subModels: GoalSubModelResult[] = [
    {
      id: "poisson",
      nameHr: "Čisti Poisson",
      nameEn: "Pure Poisson",
      weight: round2(wPoisson / wTotal),
      lambdaHome: round2(pLh),
      lambdaAway: round2(pLa),
      bttsYes: poissonSum.bttsYes,
      over25: poissonSum.over25,
      bttsPick: poissonSum.bttsYes >= 0.5 ? "DA" : "NE",
      ou25Pick: poissonSum.over25 >= 0.5 ? "OVER" : "UNDER",
      active: true,
    },
    {
      id: "dixon_coles",
      nameHr: "Dixon–Coles + forma",
      nameEn: "Dixon–Coles + form",
      weight: round2(wDc / wTotal),
      lambdaHome: round2(dcLh),
      lambdaAway: round2(dcLa),
      bttsYes: dcSum.bttsYes,
      over25: dcSum.over25,
      bttsPick: dcSum.bttsYes >= 0.5 ? "DA" : "NE",
      ou25Pick: dcSum.over25 >= 0.5 ? "OVER" : "UNDER",
      active: true,
    },
    {
      id: "market",
      nameHr: "Shin tržišne kvote",
      nameEn: "Shin market-implied",
      weight: round2(wMkt / wTotal),
      lambdaHome: round2(mktLh),
      lambdaAway: round2(mktLa),
      bttsYes: mktSum.bttsYes,
      over25: mktSum.over25,
      bttsPick: mktSum.bttsYes >= 0.5 ? "DA" : "NE",
      ou25Pick: mktSum.over25 >= 0.5 ? "OVER" : "UNDER",
      active: marketActive,
    },
    {
      id: "elo_context",
      nameHr: "Elo + kontekst",
      nameEn: "Elo + context",
      weight: round2(wElo / wTotal),
      lambdaHome: round2(eloLh),
      lambdaAway: round2(eloLa),
      bttsYes: eloSum.bttsYes,
      over25: eloSum.over25,
      bttsPick: eloSum.bttsYes >= 0.5 ? "DA" : "NE",
      ou25Pick: eloSum.over25 >= 0.5 ? "OVER" : "UNDER",
      active: true,
    },
  ];

  const activeModels = subModels.filter((m) => m.active);
  const bttsConsensus: "YES" | "NO" = fusedSum.bttsYes >= 0.5 ? "YES" : "NO";
  const bttsAgreementCount = activeModels.filter((m) =>
    bttsConsensus === "YES" ? m.bttsPick === "DA" : m.bttsPick === "NE",
  ).length;
  const ou25Consensus: "OVER" | "UNDER" = fusedSum.over25 >= 0.5 ? "OVER" : "UNDER";
  const ou25AgreementCount = activeModels.filter((m) =>
    ou25Consensus === "OVER" ? m.ou25Pick === "OVER" : m.ou25Pick === "UNDER",
  ).length;

  const bttsVals = activeModels.map((m) => m.bttsYes);
  const ouVals = activeModels.map((m) => m.over25);
  const modelSpreadBtts = round4(Math.max(...bttsVals) - Math.min(...bttsVals));
  const modelSpreadOu25 = round4(Math.max(...ouVals) - Math.min(...ouVals));

  // Build market evaluations (real bookmaker odds ONLY — never fake odds)
  const rawOdds = hasRealBookOdds && resolved ? resolved.odds : null;
  const isEstMarket = (k: GoalMarketKey) =>
    Boolean(fixture.estimatedMarkets?.includes(k) || resolved?.estimatedMarkets?.includes(k));
  const bookPrice = (k: GoalMarketKey): number | null => {
    if (!rawOdds || isEstMarket(k)) return null;
    const v = rawOdds[k];
    return typeof v === "number" && Number.isFinite(v) && v > 1.01 ? round2(v) : null;
  };

  const makeMarket = (key: GoalMarketKey, prob: number): GoalMarketEvaluation => {
    const p = round4(clamp(prob, 0.001, 0.999));
    const odd = bookPrice(key);
    const val = computeGoalValue(p, odd);
    return {
      key,
      labelHr: MARKET_META[key].hr,
      labelEn: MARKET_META[key].en,
      probability: p,
      fairOdd: round2(1 / p),
      bookOdd: odd,
      evPct: val.evPct,
      edgePct: val.edgePct,
      quarterKellyPct: val.quarterKellyPct,
      isValue: val.isValue,
    };
  };

  const markets: GoalMarketEvaluation[] = [
    makeMarket("bttsYes", fusedSum.bttsYes),
    makeMarket("bttsNo", fusedSum.bttsNo),
    makeMarket("over25", fusedSum.over25),
    makeMarket("under25", fusedSum.under25),
    makeMarket("over15", fusedSum.over15),
    makeMarket("under15", fusedSum.under15),
    makeMarket("over35", fusedSum.over35),
    makeMarket("under35", fusedSum.under35),
  ];

  // Primary pick among core BTTS & O/U 2.5 markets (prefers positive EV or highest conviction)
  const coreMarkets = markets.slice(0, 4);
  const primaryPick = [...coreMarkets].sort((a, b) => {
    const aScore = a.probability + (a.isValue ? 0.06 : 0);
    const bScore = b.probability + (b.isValue ? 0.06 : 0);
    return bScore - aScore;
  })[0]!;

  // Volatility / oscillation indicator (Predict Football AI style)
  const maxSpread = Math.max(modelSpreadBtts, modelSpreadOu25);
  const volatility: "low" | "medium" | "high" =
    !hasRealBookOdds || maxSpread >= 0.16 || expectedTotal >= 3.85 || expectedTotal <= 1.75
      ? "high"
      : maxSpread >= 0.09
        ? "medium"
        : "low";

  // Confidence score (0–100) grounded in real data & cross-model agreement
  let conf = 22;
  if (hasRealBookOdds) conf += 24;
  if (hasGoalAvgs) conf += 18;
  if (fixture.homeForm && fixture.awayForm) conf += 12;
  if (fixture.h2h) conf += 8;
  const bestAgree = Math.max(bttsAgreementCount, ou25AgreementCount) / activeModels.length;
  conf += Math.round(bestAgree * 16);
  if (maxSpread >= 0.16) conf -= 12;
  if (!hasRealBookOdds) conf = Math.min(conf, 55);
  const confidence = clamp(Math.round(conf), 20, 96);

  const dataQuality: "full" | "odds" | "estimated" =
    hasRealBookOdds && (hasGoalAvgs || Boolean(fixture.homeForm) || Boolean(fixture.h2h))
      ? "full"
      : hasRealBookOdds
        ? "odds"
        : "estimated";

  const dataQualityHr =
    dataQuality === "full"
      ? "Prave kvote + statistika"
      : dataQuality === "odds"
        ? "Samo tržišne kvote"
        : "Procjena s tablice";
  const dataQualityEn =
    dataQuality === "full"
      ? "Real odds + team stats"
      : dataQuality === "odds"
        ? "Bookmaker odds only"
        : "Table estimate only";

  // 6x6 heatmap (0..5 goals each)
  const matrix6x6: GoalMatrixCell[] = [];
  for (let h = 0; h <= 5; h++) {
    for (let a = 0; a <= 5; a++) {
      matrix6x6.push({
        home: h,
        away: a,
        probability: round4(fusedMatrix[h * SIZE + a] ?? 0),
      });
    }
  }

  // Exact Under 2.5 cell breakdown (0:0, 1:0, 0:1, 2:0, 0:2, 1:1)
  const u25Coords: [number, number][] = [
    [0, 0],
    [1, 0],
    [0, 1],
    [2, 0],
    [0, 2],
    [1, 1],
  ];
  const under25Breakdown = u25Coords.map(([h, a]) => ({
    score: `${h}:${a}`,
    probability: round4(fusedMatrix[h * SIZE + a] ?? 0),
  }));

  const isVipCandidate =
    hasRealBookOdds &&
    volatility !== "high" &&
    confidence >= 62 &&
    primaryPick.probability >= 0.6 &&
    (bttsAgreementCount === activeModels.length ||
      ou25AgreementCount === activeModels.length ||
      primaryPick.isValue);

  // Coherent exact score aligned with 1X2 lean & expected goal tempo (avoids raw-Poisson 1:1 collapse)
  let gmHomeWin = 0;
  let gmDraw = 0;
  let gmAwayWin = 0;
  const allMatrixCells: GoalMatrixCell[] = [];
  for (let h = 0; h < SIZE; h++) {
    for (let a = 0; a < SIZE; a++) {
      const p = fusedMatrix[h * SIZE + a] ?? 0;
      if (h > a) gmHomeWin += p;
      else if (h === a) gmDraw += p;
      else gmAwayWin += p;
      if (p > 0) allMatrixCells.push({ home: h, away: a, probability: round4(p) });
    }
  }
  const lean: "1" | "2" | "X" =
    gmHomeWin >= gmAwayWin + 0.03 && gmHomeWin >= gmDraw
      ? "1"
      : gmAwayWin >= gmHomeWin + 0.03 && gmAwayWin >= gmDraw
        ? "2"
        : "X";
  const leanPool = allMatrixCells
    .filter((c) =>
      lean === "1" ? c.home > c.away : lean === "2" ? c.away > c.home : c.home === c.away,
    )
    .sort((a, b) => b.probability - a.probability);
  let coherentTopScore: GoalMatrixCell = leanPool[0] ?? fusedSum.topExactScore;
  if (lean === "X") {
    const c00 = leanPool.find((c) => c.home === 0 && c.away === 0);
    const c11 = leanPool.find((c) => c.home === 1 && c.away === 1);
    const c22 = leanPool.find((c) => c.home === 2 && c.away === 2);
    if (expectedTotal <= 2.1 && c00 && (!c11 || c00.probability >= c11.probability * 0.72)) {
      coherentTopScore = c00;
    } else if (
      expectedTotal >= 3.05 &&
      c22 &&
      (!c11 || c22.probability >= c11.probability * 0.56)
    ) {
      coherentTopScore = c22;
    }
  } else if (expectedTotal >= 2.85 && coherentTopScore.home + coherentTopScore.away <= 2) {
    const hi = leanPool.find(
      (c) => c.home + c.away >= 3 && c.probability >= coherentTopScore.probability * 0.72,
    );
    if (hi) coherentTopScore = hi;
  }

  return {
    fixtureId: String(fixture.id),
    home: fixture.home,
    away: fixture.away,
    league: fixture.league || leagueProf.label,
    kickoff: fixture.kickoff,
    status: fixture.status || "NS",
    ...(fixture.actual ? { actual: fixture.actual } : {}),
    lambdaHome,
    lambdaAway,
    expectedTotal,
    leagueAvgHome: baseLh,
    leagueAvgAway: baseLa,
    leagueRho: rho,
    homeAttackIndex,
    homeDefenseIndex,
    awayAttackIndex,
    awayDefenseIndex,
    eloHomeProxy,
    eloAwayProxy,
    homeCleanSheetPct: fusedSum.homeCleanSheetPct,
    awayCleanSheetPct: fusedSum.awayCleanSheetPct,
    homeFailedToScorePct: fusedSum.homeFailedToScorePct,
    awayFailedToScorePct: fusedSum.awayFailedToScorePct,
    matrix6x6,
    under25Breakdown,
    bttsYes: fusedSum.bttsYes,
    bttsNo: fusedSum.bttsNo,
    over15: fusedSum.over15,
    under15: fusedSum.under15,
    over25: fusedSum.over25,
    under25: fusedSum.under25,
    over35: fusedSum.over35,
    under35: fusedSum.under35,
    topExactScore: coherentTopScore,
    markets,
    subModels,
    bttsConsensus,
    bttsAgreementCount,
    ou25Consensus,
    ou25AgreementCount,
    modelSpreadBtts,
    modelSpreadOu25,
    primaryPick,
    confidence,
    volatility,
    dataQuality,
    dataQualityHr,
    dataQualityEn,
    hasRealBookOdds,
    isVipCandidate,
  };
}

/** Ranks free TOP / VIP picks across the 7-day slate (BTTS & O/U 2.5). */
export function buildGoalMatrixTopPicks(
  evals: GoalMatrixEvaluation[],
  limit = 10,
): GoalMatrixEvaluation[] {
  return [...evals]
    .filter((e) => e.status === "NS")
    .sort((a, b) => {
      const score = (e: GoalMatrixEvaluation) => {
        let s = e.primaryPick.probability * 100 + e.confidence * 0.25;
        if (e.hasRealBookOdds) s += 14;
        if (e.isVipCandidate) s += 12;
        if (e.primaryPick.isValue && e.primaryPick.evPct) s += Math.min(10, e.primaryPick.evPct);
        if (e.volatility === "high") s -= 15;
        if (e.volatility === "medium") s -= 5;
        return s;
      };
      return score(b) - score(a);
    })
    .slice(0, limit);
}

/** Grades a saved GoalMatrix tip against an actual final score string like "2-1" or "2:1". */
export function gradeGoalMatrixTip(
  tip: GoalMatrixTrackedTip,
  actualScore: string,
): GoalMatrixTrackedTip {
  const parts = actualScore.split(/[-:]/).map((s) => parseInt(s.trim(), 10));
  if (parts.length !== 2 || Number.isNaN(parts[0]) || Number.isNaN(parts[1])) {
    return tip;
  }
  const h = parts[0]!;
  const a = parts[1]!;
  const total = h + a;
  let won = false;
  switch (tip.market) {
    case "bttsYes":
      won = h >= 1 && a >= 1;
      break;
    case "bttsNo":
      won = h === 0 || a === 0;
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
  }
  return {
    ...tip,
    actualScore: `${h}-${a}`,
    status: won ? "won" : "lost",
  };
}

/** Aggregates real hit-rate, Brier score, market breakdown, and league breakdown. */
export function computeGoalMatrixStats(tips: GoalMatrixTrackedTip[]): GoalMatrixTrackStats {
  const settled = tips.filter((t) => t.status === "won" || t.status === "lost");
  const won = settled.filter((t) => t.status === "won").length;
  const lost = settled.filter((t) => t.status === "lost").length;
  const pending = tips.length - settled.length;

  const brierSum = settled.reduce((acc, t) => {
    const y = t.status === "won" ? 1 : 0;
    return acc + (t.probability - y) ** 2;
  }, 0);

  const bttsRows = settled.filter((t) => t.market === "bttsYes" || t.market === "bttsNo");
  const bttsWon = bttsRows.filter((t) => t.status === "won").length;
  const ouRows = settled.filter((t) => t.market === "over25" || t.market === "under25");
  const ouWon = ouRows.filter((t) => t.status === "won").length;

  const leagueMap = new Map<string, { settled: number; won: number }>();
  for (const t of settled) {
    const cur = leagueMap.get(t.league) ?? { settled: 0, won: 0 };
    cur.settled++;
    if (t.status === "won") cur.won++;
    leagueMap.set(t.league, cur);
  }
  const byLeague: GoalMatrixLeagueStat[] = [...leagueMap.entries()]
    .map(([league, v]) => ({
      league,
      settled: v.settled,
      won: v.won,
      hitRatePct: round1((v.won / v.settled) * 100),
    }))
    .sort((a, b) => b.settled - a.settled);

  return {
    totalSaved: tips.length,
    settled: settled.length,
    won,
    lost,
    pending,
    hitRatePct: settled.length ? round1((won / settled.length) * 100) : 0,
    avgBrier: settled.length ? round4(brierSum / settled.length) : 0,
    bttsHitRatePct: bttsRows.length ? round1((bttsWon / bttsRows.length) * 100) : 0,
    bttsSettled: bttsRows.length,
    ou25HitRatePct: ouRows.length ? round1((ouWon / ouRows.length) * 100) : 0,
    ou25Settled: ouRows.length,
    byLeague,
  };
}
