import type { Fixture } from "./appData";
import {
  dixonColesFactor,
  effectiveFixtureOdds,
  poisson,
  resolveMarketLambdas,
} from "./calculationEngine";
import { resolveLeagueProfile } from "./leagueProfiles";

const pct = (n: number) => `${(n * 100).toFixed(1)}%`;

export type ScoreCell = {
  home: number;
  away: number;
  probability: number;
  fairOdd: number;
  marketOdd: number | null;
  evPct: number | null;
  edgePct: number | null;
  quarterKellyPct: number;
  worthPlaying: boolean;
};

export type MacroClusterKey =
  "home_under" | "home_over" | "draw_low" | "draw_high" | "away_under" | "away_over";

export type MatchScenario =
  "home_dominant" | "away_dominant" | "tight_defensive" | "open_shootout" | "balanced_exchange";

export type MainTipType =
  | "HOME_WIN"
  | "AWAY_WIN"
  | "DRAW"
  | "DOUBLE_CHANCE_1X"
  | "DOUBLE_CHANCE_X2"
  | "DOUBLE_CHANCE_12"
  | "OVER_25"
  | "UNDER_25"
  | "BTTS_YES"
  | "BTTS_NO";

export type MainTipRecommendation = {
  type: MainTipType;
  titleHr: string;
  titleEn: string;
  selection: string;
  marketCategoryHr: string;
  marketCategoryEn: string;
  probability: number;
  fairOdd: number;
  marketOdd?: number | null;
  quarterKellyPct?: number;
  rationaleHr: string;
  rationaleEn: string;
};

export type EaglePredictPillars = {
  // 1. Form (last 10 matches / recent sequence)
  formHome: { sequence: string; points: number; maxPoints: number; momentumPct: number };
  formAway: { sequence: string; points: number; maxPoints: number; momentumPct: number };

  // 2. Head-to-Head (low weight ~ 10-12%)
  h2hSummary: string;
  h2hMatchesAnalyzed: number;
  h2hWeightPct: number;

  // 3. Goals Scored & Conceded (split Home vs Away)
  homeAtHomeAvgFor: number;
  homeAtHomeAvgAgainst: number;
  awayAtAwayAvgFor: number;
  awayAtAwayAvgAgainst: number;

  // 4. xG Attack & Defense
  attackStrengthHome: number;
  defenseVulnerabilityHome: number;
  attackStrengthAway: number;
  defenseVulnerabilityAway: number;

  // 5. Injuries, Suspensions, Lineups & Match Importance
  injuriesHome: number;
  injuriesAway: number;
  restDaysHome?: number;
  restDaysAway?: number;
  motivationTagHr: string;
  motivationTagEn: string;
  realDataAvailable: boolean;
};

export type ExactScoreMatchEvaluation = {
  fixtureId: string | number;
  home: string;
  away: string;
  league: string;
  kickoff: string;
  status: string;
  dataReady: boolean;
  missingDataReason?: string;
  lambdaHome: number;
  lambdaAway: number;
  expectedTotal: number;
  rho: number;
  overdispersionFactor: number;
  scenario: MatchScenario;
  scenarioNameEn: string;
  scenarioNameHr: string;
  macroCluster: MacroClusterKey;
  macroClusterProb: number;

  // EaglePredict 5 Pillars
  pillars: EaglePredictPillars;

  // Main Correct Score & Exactly 2 Alternatives
  selectedScore: ScoreCell;
  altScore1: ScoreCell;
  altScore2: ScoreCell;

  // Main Tip (Pobjeda, Dvostruka šansa, Više/Manje, BTTS)
  mainTip: MainTipRecommendation;

  // Explanations
  shortExplanationHr: string;
  shortExplanationEn: string;
  rationaleEn: string;
  rationaleHr: string;

  topScores: ScoreCell[];
  matrix11x11: number[]; // 121 cells

  // Coherent Market Probabilities
  homeWin: number;
  draw: number;
  awayWin: number;
  doubleChance1X: number;
  doubleChanceX2: number;
  doubleChance12: number;
  bttsYes: number;
  bttsNo: number;
  over25: number;
  under25: number;
  over35: number;
  under35: number;

  noArbitrageOk: boolean;
  coherenceChecks: string[];
  lineupStatusEn: string;
  lineupStatusHr: string;
  /** Combined probability of the primary score plus the 2 alternatives. */
  top3Coverage?: number;
  /** Source quality badge for transparency. */
  dataQuality?: "full" | "odds" | "estimated";
  /** Score selection mode actually used ("pure" = top 3 probability, "cluster" = dominant 1X2+O/U cluster). */
  scoreSelection?: "pure" | "cluster";
};

export type PublishedExactScorePrediction = {
  fixtureId: string | number;
  matchKey: string;
  home: string;
  away: string;
  league: string;
  kickoff: string;
  publishedAt: string;
  primaryScore: { home: number; away: number; probability: number; fairOdd: number };
  altScore1: { home: number; away: number; probability: number; fairOdd: number };
  altScore2: { home: number; away: number; probability: number; fairOdd: number };
  mainTip: MainTipRecommendation;
  analystNote?: string;
  isCustomOverride: boolean;
  actualScore?: string; // e.g. "2-1"
  status: "pending" | "won_exact" | "won_alt" | "lost";
  mainTipStatus?: "pending" | "won" | "lost";
};

export type ExactScoreHitRates = {
  totalPublished: number;
  totalFinished: number;
  exactHits: number;
  exactHitRatePct: number;
  top3Hits: number;
  top3HitRatePct: number;
  mainTipHits: number;
  mainTipHitRatePct: number;
  benchmarkBookmakerPct: number;
};

const SIZE = 11; // 0..10
const EPS = 1e-12;
const round4 = (n: number) => Math.round(n * 10000) / 10000;
const round2 = (n: number) => Math.round(n * 100) / 100;
const round1 = (n: number) => Math.round(n * 10) / 10;

function computeExactScoreKelly(
  prob: number,
  marketOdd: number | null | undefined,
): {
  evPct: number | null;
  edgePct: number | null;
  quarterKellyPct: number;
  worthPlaying: boolean;
} {
  if (!marketOdd || !Number.isFinite(marketOdd) || marketOdd <= 1.01 || prob <= 0.005) {
    return { evPct: null, edgePct: null, quarterKellyPct: 0, worthPlaying: false };
  }
  const b = marketOdd - 1;
  const ev = prob * marketOdd - 1;
  const edgePct = round1(ev * 100);
  if (ev <= 0.02) {
    return { evPct: round1(ev * 100), edgePct, quarterKellyPct: 0, worthPlaying: false };
  }
  const fullKelly = (prob * marketOdd - 1) / b;
  const quarterKellyPct = round2(Math.min(0.3, Math.max(0.05, fullKelly * 0.25 * 100)));
  return {
    evPct: round1(ev * 100),
    edgePct,
    quarterKellyPct,
    worthPlaying: true,
  };
}

export function getScoreMacroCluster(h: number, a: number): MacroClusterKey {
  if (h > a) {
    return h + a <= 2 ? "home_under" : "home_over";
  }
  if (h === a) {
    return h + a <= 2 ? "draw_low" : "draw_high";
  }
  return h + a <= 2 ? "away_under" : "away_over";
}

function parseFormSequence(formStr?: string): {
  sequence: string;
  points: number;
  maxPoints: number;
  momentumPct: number;
} {
  if (!formStr || typeof formStr !== "string") {
    return { sequence: "—", points: 0, maxPoints: 0, momentumPct: 50 };
  }
  const cleaned = formStr
    .replace(/[^WDL]/gi, "")
    .toUpperCase()
    .slice(-10);
  if (cleaned.length === 0) {
    return { sequence: "—", points: 0, maxPoints: 0, momentumPct: 50 };
  }
  let pts = 0;
  let weightSum = 0;
  let weightedPts = 0;
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    const itemPts = ch === "W" ? 3 : ch === "D" ? 1 : 0;
    pts += itemPts;
    const w = Math.exp(0.12 * (i + 1));
    weightedPts += itemPts * w;
    weightSum += 3 * w;
  }
  const momentumPct = weightSum > 0 ? round1((weightedPts / weightSum) * 100) : 50;
  return {
    sequence: cleaned,
    points: pts,
    maxPoints: cleaned.length * 3,
    momentumPct,
  };
}

/**
 * Advanced EaglePredict-aligned Exact Score Engine:
 * 1. Form of both teams (last 10 matches / time-decay momentum)
 * 2. Head-to-head encounters (low weight ~ 10-12%)
 * 3. Home and Away goal splits
 * 4. xG attack and defense metrics
 * 5. Injuries, suspensions & match importance
 * -> Poisson + Dixon-Coles -> Most likely score + 2 alternatives + Main Tip.
 */
export function evaluateExactScoreMatch(
  fixture: Fixture,
  mode: "realistic" | "value" = "realistic",
  options: { scoreSelection?: "pure" | "cluster" } = {},
): ExactScoreMatchEvaluation {
  const scoreSelection: "pure" | "cluster" = options.scoreSelection ?? "cluster";
  const home = fixture.home?.trim();
  const away = fixture.away?.trim();
  if (!home || !away) {
    const emptyCell: ScoreCell = {
      home: 1,
      away: 1,
      probability: 0,
      fairOdd: 0,
      marketOdd: null,
      evPct: null,
      edgePct: null,
      quarterKellyPct: 0,
      worthPlaying: false,
    };
    const emptyTip: MainTipRecommendation = {
      type: "DOUBLE_CHANCE_1X",
      titleHr: "Nedostupno",
      titleEn: "Unavailable",
      selection: "—",
      marketCategoryHr: "—",
      marketCategoryEn: "—",
      probability: 0,
      fairOdd: 0,
      rationaleHr: "Nedostaju podaci za izračun.",
      rationaleEn: "Data missing.",
    };
    return {
      fixtureId: fixture.id,
      home: home || "Unknown Home",
      away: away || "Unknown Away",
      league: fixture.league || "Football",
      kickoff: fixture.kickoff || new Date().toISOString(),
      status: fixture.status || "NS",
      dataReady: false,
      missingDataReason: "Nedostaju nazivi momčadi ili parametri za izračun točnog rezultata.",
      lambdaHome: 0,
      lambdaAway: 0,
      expectedTotal: 0,
      rho: -0.05,
      overdispersionFactor: 1.0,
      scenario: "balanced_exchange",
      scenarioNameEn: "Balanced Exchange",
      scenarioNameHr: "Uravnotežena razmjena",
      macroCluster: "draw_low",
      macroClusterProb: 0,
      pillars: {
        formHome: { sequence: "—", points: 0, maxPoints: 0, momentumPct: 50 },
        formAway: { sequence: "—", points: 0, maxPoints: 0, momentumPct: 50 },
        h2hSummary: "—",
        h2hMatchesAnalyzed: 0,
        h2hWeightPct: 10,
        homeAtHomeAvgFor: 0,
        homeAtHomeAvgAgainst: 0,
        awayAtAwayAvgFor: 0,
        awayAtAwayAvgAgainst: 0,
        attackStrengthHome: 1.0,
        defenseVulnerabilityHome: 1.0,
        attackStrengthAway: 1.0,
        defenseVulnerabilityAway: 1.0,
        injuriesHome: 0,
        injuriesAway: 0,
        motivationTagHr: "Standardno",
        motivationTagEn: "Standard",
        realDataAvailable: false,
      },
      selectedScore: emptyCell,
      altScore1: emptyCell,
      altScore2: emptyCell,
      mainTip: emptyTip,
      shortExplanationHr: "Nedostaju podaci za izračun točnog rezultata.",
      shortExplanationEn: "Data missing for exact score calculation.",
      rationaleEn: "Data missing.",
      rationaleHr: "Nedostaju podaci za izračun.",
      topScores: [],
      matrix11x11: new Array(121).fill(0),
      homeWin: 0,
      draw: 0,
      awayWin: 0,
      doubleChance1X: 0,
      doubleChanceX2: 0,
      doubleChance12: 0,
      bttsYes: 0,
      bttsNo: 1,
      over25: 0,
      under25: 1,
      over35: 0,
      under35: 1,
      noArbitrageOk: false,
      coherenceChecks: ["Nedostaju podaci"],
      lineupStatusEn: "Data missing",
      lineupStatusHr: "Nedostaju podaci",
    };
  }

  // 1. Resolve league baseline & parameters
  const leagueProf = resolveLeagueProfile(fixture.league);
  const baseLh = leagueProf.avgHomeGoals;
  const baseLa = leagueProf.avgAwayGoals;
  const gamma = leagueProf.homeAdvantage;
  const rho = leagueProf.rho || -0.03;

  // --- PILLAR 1: Form (last 10 matches / time-decay momentum) ---
  const formHome = parseFormSequence(fixture.homeForm);
  const formAway = parseFormSequence(fixture.awayForm);
  const formFactorH = 0.9 + (formHome.momentumPct / 100) * 0.2; // 0.90 .. 1.10
  const formFactorA = 0.9 + (formAway.momentumPct / 100) * 0.2;

  // --- PILLAR 2: Head-to-Head (low weight ~ 10-12%) ---
  let h2hMatchesAnalyzed = 0;
  let h2hHomeWins = 0;
  let h2hDraws = 0;
  let h2hAwayWins = 0;
  let h2hSummary = "Nema nedavnih međusobnih susreta";
  let h2hFactorH = 1.0;
  let h2hFactorA = 1.0;

  if (fixture.h2h && typeof fixture.h2h === "string") {
    const games = fixture.h2h
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    h2hMatchesAnalyzed = games.length;
    for (const g of games) {
      const parts = g.split(/[-:]/).map((n) => parseInt(n.trim(), 10));
      if (parts.length === 2 && !isNaN(parts[0]!) && !isNaN(parts[1]!)) {
        if (parts[0]! > parts[1]!) h2hHomeWins++;
        else if (parts[0]! === parts[1]!) h2hDraws++;
        else h2hAwayWins++;
      }
    }
    if (h2hMatchesAnalyzed > 0) {
      h2hSummary = `${h2hMatchesAnalyzed} susreta: ${h2hHomeWins} pobjeda dom., ${h2hDraws} remija, ${h2hAwayWins} pobjeda gosta`;
      // Strict low weight (max +/- 4%)
      const h2hDiff = (h2hHomeWins - h2hAwayWins) / h2hMatchesAnalyzed;
      h2hFactorH = round2(1.0 + h2hDiff * 0.04);
      h2hFactorA = round2(1.0 - h2hDiff * 0.04);
    }
  }

  // --- PILLAR 3: Goals Scored & Conceded ---
  const hasTeamGoalSplits =
    fixture.homeAvgFor !== undefined &&
    fixture.homeAvgFor > 0 &&
    fixture.awayAvgFor !== undefined &&
    fixture.awayAvgFor > 0;
  const homeAtHomeAvgFor =
    fixture.homeAvgFor !== undefined && fixture.homeAvgFor > 0 ? fixture.homeAvgFor : baseLh;
  const homeAtHomeAvgAgainst =
    fixture.homeAvgAgainst !== undefined && fixture.homeAvgAgainst > 0
      ? fixture.homeAvgAgainst
      : baseLa;
  const awayAtAwayAvgFor =
    fixture.awayAvgFor !== undefined && fixture.awayAvgFor > 0 ? fixture.awayAvgFor : baseLa;
  const awayAtAwayAvgAgainst =
    fixture.awayAvgAgainst !== undefined && fixture.awayAvgAgainst > 0
      ? fixture.awayAvgAgainst
      : baseLh;

  // --- PILLAR 4: Attack & Defense Ratings ---
  // ESPN standings & recent-form goal averages are overall (home+away combined), so normalize
  // against the neutral per-team average rather than baseLh vs baseLa (which would invert home/away!).
  const teamBaseline = (baseLh + baseLa) / 2;
  const attackStrengthHome = round2(homeAtHomeAvgFor / teamBaseline);
  const defenseVulnerabilityHome = round2(homeAtHomeAvgAgainst / teamBaseline);
  const attackStrengthAway = round2(awayAtAwayAvgFor / teamBaseline);
  const defenseVulnerabilityAway = round2(awayAtAwayAvgAgainst / teamBaseline);

  // Raw lambdas from overall attack vs defense before home advantage or market anchor
  let rawLh = teamBaseline * attackStrengthHome * defenseVulnerabilityAway;
  let rawLa = teamBaseline * attackStrengthAway * defenseVulnerabilityHome;

  // Avoid double-counting recent form when ESPN summary already blended standings + recent results.
  const formBlendWeight = fixture.formBlended ? 0.05 : 0.14;
  rawLh = rawLh * (1 - formBlendWeight + formFactorH * formBlendWeight) * h2hFactorH;
  rawLa = rawLa * (1 - formBlendWeight + formFactorA * formBlendWeight) * h2hFactorA;

  // Continuous Shin/power market-implied lambdas (replaces the old 3-bucket step function).
  const resolved = effectiveFixtureOdds(fixture);
  const hasRealOdds = Boolean(resolved && !fixture.estimated);
  let consensusApplied = false;
  if (resolved && !fixture.estimated) {
    try {
      const mkt = resolveMarketLambdas(resolved.odds, fixture.league, fixture.books);
      consensusApplied = mkt.consensusApplied;
      const mktWeight = hasTeamGoalSplits ? 0.58 : 0.78;
      rawLh = round2(rawLh * (1 - mktWeight) + mkt.home * mktWeight);
      rawLa = round2(rawLa * (1 - mktWeight) + mkt.away * mktWeight);
    } catch {
      // Leave statistical rawLh/rawLa intact if odds are malformed.
    }
  }

  // --- PILLAR 5: Injuries, Rest Days & Honest Record Context ---
  let restModH = 1.0;
  let restModA = 1.0;
  const injuriesHome = fixture.homeInjuries ?? 0;
  const injuriesAway = fixture.awayInjuries ?? 0;

  if (fixture.homeRestDays !== undefined && fixture.awayRestDays !== undefined) {
    const diff = fixture.homeRestDays - fixture.awayRestDays;
    if (diff <= -4) restModH *= 0.94;
    else if (diff <= -2) restModH *= 0.97;
    if (diff >= 4) restModA *= 0.94;
    else if (diff >= 2) restModA *= 0.97;
  }
  if (injuriesHome > 0) {
    restModH *= Math.max(0.88, 1 - injuriesHome * 0.025);
  }
  if (injuriesAway > 0) {
    restModA *= Math.max(0.88, 1 - injuriesAway * 0.025);
  }

  // Honest record label without fabricating fixture stakes/motivation.
  let motivationTagHr = "Nema podatka o tablici";
  let motivationTagEn = "No table record available";
  if (fixture.homeRecord || fixture.awayRecord) {
    const recText = [fixture.homeRecord, fixture.awayRecord].filter(Boolean).join(" vs ");
    motivationTagHr = `Omjer u ligi: ${recText}`;
    motivationTagEn = `League record: ${recText}`;
  }

  const realDataAvailable = Boolean(
    fixture.homeAvgFor ||
    fixture.homeForm ||
    fixture.h2h ||
    fixture.homeInjuries !== undefined ||
    hasRealOdds,
  );

  const dataQuality: "full" | "odds" | "estimated" =
    hasRealOdds && (hasTeamGoalSplits || Boolean(fixture.homeForm) || Boolean(fixture.h2h))
      ? "full"
      : hasRealOdds
        ? "odds"
        : "estimated";

  const pillars: EaglePredictPillars = {
    formHome,
    formAway,
    h2hSummary,
    h2hMatchesAnalyzed,
    h2hWeightPct: fixture.formBlended ? 4 : 10,
    homeAtHomeAvgFor,
    homeAtHomeAvgAgainst,
    awayAtAwayAvgFor,
    awayAtAwayAvgAgainst,
    attackStrengthHome,
    defenseVulnerabilityHome,
    attackStrengthAway,
    defenseVulnerabilityAway,
    injuriesHome,
    injuriesAway,
    ...(fixture.homeRestDays !== undefined ? { restDaysHome: fixture.homeRestDays } : {}),
    ...(fixture.awayRestDays !== undefined ? { restDaysAway: fixture.awayRestDays } : {}),
    motivationTagHr,
    motivationTagEn,
    realDataAvailable,
  };

  // Apply home advantage (gamma) ONLY when real market odds do not already price it in.
  const applyGamma = !hasRealOdds;
  const finalLh = round2(Math.max(0.2, Math.min(5.5, rawLh * (applyGamma ? gamma : 1) * restModH)));
  const finalLa = round2(Math.max(0.2, Math.min(5.5, rawLa * restModA)));
  const expectedTotal = round2(finalLh + finalLa);

  // --- Multi-Regime Dixon-Coles Matrix with Overdispersion ---
  const highTempo = expectedTotal >= 2.65;
  const sigma = highTempo ? 0.26 : 0.16;

  const lowTempoScale = Math.max(0.6, 1 - sigma * 0.95);
  const highTempoScale = Math.min(1.85, 1.08 + sigma * 1.5);

  const regimes = [
    { mH: lowTempoScale, mA: lowTempoScale, w: 0.2 },
    { mH: 0.96, mA: 0.96, w: 0.48 },
    { mH: highTempoScale, mA: highTempoScale, w: 0.26 },
    { mH: 1.42, mA: 0.78, w: 0.03 },
    { mH: 0.78, mA: 1.42, w: 0.03 },
  ];
  const regSum = regimes.reduce((s, r) => s + r.w, 0);

  const matrix = new Array<number>(SIZE * SIZE).fill(0);
  for (const reg of regimes) {
    const rw = reg.w / regSum;
    const rH = Math.max(0.1, finalLh * reg.mH);
    const rA = Math.max(0.1, finalLa * reg.mA);
    const safeRho = Math.max(rho, -0.9 / Math.max(rH, rA));

    const hs = Array.from({ length: SIZE }, (_, k) => poisson(k, rH));
    const as = Array.from({ length: SIZE }, (_, k) => poisson(k, rA));

    let subSum = 0;
    const sub = new Array<number>(SIZE * SIZE).fill(0);
    for (let h = 0; h < SIZE; h++) {
      for (let a = 0; a < SIZE; a++) {
        const dc = dixonColesFactor(h, a, rH, rA, safeRho);
        const p = (hs[h] ?? 0) * (as[a] ?? 0) * Math.max(0.01, dc);
        sub[h * SIZE + a] = p;
        subSum += p;
      }
    }
    const norm = Math.max(subSum, EPS);
    for (let i = 0; i < matrix.length; i++) {
      matrix[i] = (matrix[i] ?? 0) + rw * ((sub[i] ?? 0) / norm);
    }
  }

  // Normalization
  const totalMass = Math.max(
    matrix.reduce((s, v) => s + v, 0),
    EPS,
  );
  for (let i = 0; i < matrix.length; i++) {
    matrix[i] = (matrix[i] ?? 0) / totalMass;
  }

  // Derive coherent market probabilities
  const sumWhere = (pred: (h: number, a: number) => boolean) => {
    let acc = 0;
    for (let h = 0; h < SIZE; h++) {
      for (let a = 0; a < SIZE; a++) {
        if (pred(h, a)) acc += matrix[h * SIZE + a] ?? 0;
      }
    }
    return acc;
  };

  const homeWin = round4(sumWhere((h, a) => h > a));
  const draw = round4(sumWhere((h, a) => h === a));
  const awayWin = round4(Math.max(0, 1 - homeWin - draw));
  const doubleChance1X = round4(homeWin + draw);
  const doubleChanceX2 = round4(draw + awayWin);
  const doubleChance12 = round4(homeWin + awayWin);

  const bttsYes = round4(sumWhere((h, a) => h >= 1 && a >= 1));
  const bttsNo = round4(round4(1 - bttsYes));
  const over25 = round4(sumWhere((h, a) => h + a >= 3));
  const under25 = round4(round4(1 - over25));
  const over35 = round4(sumWhere((h, a) => h + a >= 4));
  const under35 = round4(round4(1 - over35));

  // Macro-clusters
  const clusterProb: Record<MacroClusterKey, number> = {
    home_under: 0,
    home_over: 0,
    draw_low: 0,
    draw_high: 0,
    away_under: 0,
    away_over: 0,
  };
  for (let h = 0; h < SIZE; h++) {
    for (let a = 0; a < SIZE; a++) {
      const p = matrix[h * SIZE + a] ?? 0;
      const c = getScoreMacroCluster(h, a);
      clusterProb[c] += p;
    }
  }

  let outcomeCategory: "HOME" | "AWAY" | "DRAW" = "DRAW";
  if (homeWin >= awayWin + 0.025 && homeWin >= draw) {
    outcomeCategory = "HOME";
  } else if (awayWin >= homeWin + 0.025 && awayWin >= draw) {
    outcomeCategory = "AWAY";
  } else {
    outcomeCategory = "DRAW";
  }
  const totalCategory: "OVER" | "UNDER" = over25 >= 0.48 ? "OVER" : "UNDER";

  let dominantCluster: MacroClusterKey = "draw_low";
  if (outcomeCategory === "HOME") {
    dominantCluster = totalCategory === "OVER" ? "home_over" : "home_under";
  } else if (outcomeCategory === "AWAY") {
    dominantCluster = totalCategory === "OVER" ? "away_over" : "away_under";
  } else {
    dominantCluster = expectedTotal >= 2.85 || over25 >= 0.54 ? "draw_high" : "draw_low";
  }

  let scenario: MatchScenario = "balanced_exchange";
  let scenarioNameEn = "Balanced Tactical Exchange";
  let scenarioNameHr = "Uravnotežena taktička razmjena";

  if (outcomeCategory === "HOME" && homeWin >= 0.48) {
    scenario = "home_dominant";
    scenarioNameEn =
      dominantCluster === "home_over"
        ? "Home Dominant Attack (Over)"
        : "Home Controlled Lead (Under)";
    scenarioNameHr =
      dominantCluster === "home_over"
        ? "Dominantni napad domaćina (Over)"
        : "Kontrolirana prednost domaćina (Under)";
  } else if (outcomeCategory === "AWAY" && awayWin >= 0.48) {
    scenario = "away_dominant";
    scenarioNameEn =
      dominantCluster === "away_over"
        ? "Away Dominant Attack (Over)"
        : "Away Controlled Lead (Under)";
    scenarioNameHr =
      dominantCluster === "away_over"
        ? "Dominantni napad gosta (Over)"
        : "Kontrolirana prednost gosta (Under)";
  } else if (expectedTotal <= 2.2 && under25 >= 0.58) {
    scenario = "tight_defensive";
    scenarioNameEn = "Tight Defensive Block";
    scenarioNameHr = "Tvrdi obrambeni blok";
  } else if (expectedTotal >= 2.85 && over25 >= 0.58) {
    scenario = "open_shootout";
    scenarioNameEn = "Open Tactical Shootout";
    scenarioNameHr = "Otvorena taktička utakmica s golovima";
  }

  // All 121 cells scored — NEVER fabricate synthetic bookmaker exact-score odds.
  const allCells: ScoreCell[] = [];
  for (let h = 0; h < SIZE; h++) {
    for (let a = 0; a < SIZE; a++) {
      const p = matrix[h * SIZE + a] ?? 0;
      if (p <= 0) continue;
      const fairOdd = round2(1 / p);
      allCells.push({
        home: h,
        away: a,
        probability: p,
        fairOdd,
        marketOdd: null,
        evPct: null,
        edgePct: null,
        quarterKellyPct: 0,
        worthPlaying: false,
      });
    }
  }
  allCells.sort((x, y) => y.probability - x.probability);

  let chosen = allCells[0]!;
  let alt1 = allCells[1]!;
  let alt2 = allCells[2]!;

  if (scoreSelection === "cluster") {
    const clusterCandidates = allCells.filter(
      (c) => getScoreMacroCluster(c.home, c.away) === dominantCluster,
    );
    const pool = clusterCandidates.length > 0 ? [...clusterCandidates] : [...allCells];
    pool.sort((a, b) => b.probability - a.probability);
    chosen = pool[0]!;
    if (dominantCluster === "draw_low" && expectedTotal <= 2.08) {
      const c00 = pool.find((c) => c.home === 0 && c.away === 0);
      const c11 = pool.find((c) => c.home === 1 && c.away === 1);
      if (c00 && (!c11 || c00.probability >= c11.probability * 0.72)) {
        chosen = c00;
      }
    }
    // Keep alt1 & alt2 coherent with high-probability alternatives (1st from cluster if strong, plus best remaining)
    const remaining = allCells.filter((c) => !(c.home === chosen.home && c.away === chosen.away));
    alt1 = remaining[0]!;
    alt2 = remaining[1]!;
  } else if (mode === "value") {
    // Without real exact-score market odds, "value" stays safely on pure top-probability cells.
    chosen = allCells[0]!;
    alt1 = allCells[1]!;
    alt2 = allCells[2]!;
  }
  const top3Coverage = round4(chosen.probability + alt1.probability + alt2.probability);

  // --- GLAVNI TIP (EaglePredict Main Tip Recommendation) ---
  let mainTip: MainTipRecommendation;
  if (homeWin >= 0.58) {
    mainTip = {
      type: "HOME_WIN",
      titleHr: "Pobjeda domaćina (1)",
      titleEn: "Home Win (1)",
      selection: `${home} pobeđuje`,
      marketCategoryHr: "1X2 Konačni ishod",
      marketCategoryEn: "1X2 Full Time",
      probability: homeWin,
      fairOdd: round2(1 / homeWin),
      rationaleHr: `Domaćin ima snažnu prednost u xG napadu (${attackStrengthHome}) i formi, s ${pct(homeWin)} matematičke vjerojatnosti.`,
      rationaleEn: `Home side commands an xG attack edge (${attackStrengthHome}) and superior form with ${pct(homeWin)} probability.`,
    };
  } else if (awayWin >= 0.58) {
    mainTip = {
      type: "AWAY_WIN",
      titleHr: "Pobjeda gosta (2)",
      titleEn: "Away Win (2)",
      selection: `${away} pobeđuje`,
      marketCategoryHr: "1X2 Konačni ishod",
      marketCategoryEn: "1X2 Full Time",
      probability: awayWin,
      fairOdd: round2(1 / awayWin),
      rationaleHr: `Gost dominira u xG napadu (${attackStrengthAway}) i obrambenoj stabilnosti uz ${pct(awayWin)} šanse.`,
      rationaleEn: `Away team holds the upper hand in attack power (${attackStrengthAway}) and defense with ${pct(awayWin)} probability.`,
    };
  } else if (over25 >= 0.62) {
    mainTip = {
      type: "OVER_25",
      titleHr: "Više od 2.5 gola (Over 2.5)",
      titleEn: "Over 2.5 Goals",
      selection: "Više od 2.5 gola",
      marketCategoryHr: "Zbroj golova",
      marketCategoryEn: "Total Goals",
      probability: over25,
      fairOdd: round2(1 / over25),
      rationaleHr: `Kombinirani xG iznosi visokih ${expectedTotal.toFixed(2)} gola, s otvorenim tranzicijskim stilom obje momčadi.`,
      rationaleEn: `Combined xG reaches ${expectedTotal.toFixed(2)} goals with high-tempo offensive setups for both sides.`,
    };
  } else if (under25 >= 0.64) {
    mainTip = {
      type: "UNDER_25",
      titleHr: "Manje od 2.5 gola (Under 2.5)",
      titleEn: "Under 2.5 Goals",
      selection: "Manje od 2.5 gola",
      marketCategoryHr: "Zbroj golova",
      marketCategoryEn: "Total Goals",
      probability: under25,
      fairOdd: round2(1 / under25),
      rationaleHr: `Tvrdi defenzivni blok i niski očekivani golovi (${expectedTotal.toFixed(2)}) favoriziraju oprezan susret.`,
      rationaleEn: `Tight defensive block and low expected goals (${expectedTotal.toFixed(2)}) favor a cautious, low-scoring match.`,
    };
  } else if (bttsYes >= 0.62) {
    mainTip = {
      type: "BTTS_YES",
      titleHr: "Oba daju gol (BTTS Da)",
      titleEn: "Both Teams To Score (Yes)",
      selection: "Oba daju gol - Da",
      marketCategoryHr: "Oba daju gol",
      marketCategoryEn: "BTTS",
      probability: bttsYes,
      fairOdd: round2(1 / bttsYes),
      rationaleHr: `Obje momčadi redovito postižu golove (xG ${finalLh.toFixed(2)} : ${finalLa.toFixed(2)}), s preko ${pct(bttsYes)} šanse za obostrani pogodak.`,
      rationaleEn: `Both sides consistently score (xG ${finalLh.toFixed(2)} : ${finalLa.toFixed(2)}), resulting in a ${pct(bttsYes)} BTTS likelihood.`,
    };
  } else if (doubleChance1X >= 0.72) {
    mainTip = {
      type: "DOUBLE_CHANCE_1X",
      titleHr: "Dvostruka šansa (1X)",
      titleEn: "Double Chance (1X)",
      selection: "1X (Domaćin ili remi)",
      marketCategoryHr: "Dvostruka šansa",
      marketCategoryEn: "Double Chance",
      probability: doubleChance1X,
      fairOdd: round2(1 / doubleChance1X),
      rationaleHr: `Domaćin na svom terenu ima ${pct(doubleChance1X)} šanse za osvajanje barem jednog boda (pobjeda ili remi).`,
      rationaleEn: `Home advantage and defensive solidity ensure a high ${pct(doubleChance1X)} probability of securing at least one point.`,
    };
  } else if (doubleChanceX2 >= 0.72) {
    mainTip = {
      type: "DOUBLE_CHANCE_X2",
      titleHr: "Dvostruka šansa (X2)",
      titleEn: "Double Chance (X2)",
      selection: "X2 (Remi ili gost)",
      marketCategoryHr: "Dvostruka šansa",
      marketCategoryEn: "Double Chance",
      probability: doubleChanceX2,
      fairOdd: round2(1 / doubleChanceX2),
      rationaleHr: `Gostujuća ekipa ima kvalitetu i formu za neporaženost, s ${pct(doubleChanceX2)} sigurnosti.`,
      rationaleEn: `Away side form and tactical posture guarantee a strong ${pct(doubleChanceX2)} safety net.`,
    };
  } else {
    mainTip = {
      type: "DOUBLE_CHANCE_1X",
      titleHr: "Dvostruka šansa (1X)",
      titleEn: "Double Chance (1X)",
      selection: "1X (Domaćin ili remi)",
      marketCategoryHr: "Dvostruka šansa",
      marketCategoryEn: "Double Chance",
      probability: doubleChance1X,
      fairOdd: round2(1 / doubleChance1X),
      rationaleHr: `Uravnotežen susret gdje domaći teren donosi prevagu za opciju 1X (${pct(doubleChance1X)}).`,
      rationaleEn: `Balanced matchup where home pitch tilts the balance toward 1X (${pct(doubleChance1X)}).`,
    };
  }

  // Attach real bookmaker marketOdd & quarter-Kelly stake ONLY when an exact market odd exists.
  const mainTipMarketOdd = (() => {
    if (!hasRealOdds || !resolved) return null;
    const o = resolved.odds;
    switch (mainTip.type) {
      case "HOME_WIN":
        return o.home;
      case "DRAW":
        return o.draw;
      case "AWAY_WIN":
        return o.away;
      case "OVER_25":
        return o.over25 ?? null;
      case "UNDER_25":
        return o.under25 ?? null;
      case "BTTS_YES":
        return o.bttsYes ?? null;
      case "BTTS_NO":
        return o.bttsNo ?? null;
      default:
        return null;
    }
  })();
  const mainTipKelly = computeExactScoreKelly(mainTip.probability, mainTipMarketOdd);
  mainTip = {
    ...mainTip,
    marketOdd: mainTipMarketOdd,
    quarterKellyPct: mainTipKelly.quarterKellyPct,
  };

  // Short EaglePredict style explanation
  const shortExplanationHr = `Analiza (forma, H2H, golovi, ${hasRealOdds ? "Shin tržišne kvote, " : ""}xG ${finalLh.toFixed(2)}:${finalLa.toFixed(2)}) izdvaja ${chosen.home}:${chosen.away} (${pct(chosen.probability)}). Alternative su ${alt1.home}:${alt1.away} (${pct(alt1.probability)}) i ${alt2.home}:${alt2.away} (${pct(alt2.probability)}) — zbrojna Top-3 pokrivenost ${pct(top3Coverage)}. Glavni tip: [${mainTip.titleHr}].`;

  const shortExplanationEn = `Analysis (form, H2H, goals, ${hasRealOdds ? "Shin market odds, " : ""}xG ${finalLh.toFixed(2)}:${finalLa.toFixed(2)}) pinpoints ${chosen.home}:${chosen.away} (${pct(chosen.probability)}). Alternatives are ${alt1.home}:${alt1.away} (${pct(alt1.probability)}) and ${alt2.home}:${alt2.away} (${pct(alt2.probability)}) — Top-3 coverage ${pct(top3Coverage)}. Main tip: [${mainTip.titleEn}].`;

  const rationaleHr = `Model (forma: ${formHome.sequence} vs ${formAway.sequence}, xG: ${finalLh.toFixed(2)} prema ${finalLa.toFixed(2)}, ukupno Λ = ${expectedTotal.toFixed(2)}). Vjerojatnosti: 1 (${pct(homeWin)}) · X (${pct(draw)}) · 2 (${pct(awayWin)}), Over 2.5 ${pct(over25)}, BTTS ${pct(bttsYes)}. Top-3 rezultati pokrivaju ${pct(top3Coverage)}.`;
  const rationaleEn = `Model (form: ${formHome.sequence} vs ${formAway.sequence}, xG: ${finalLh.toFixed(2)} vs ${finalLa.toFixed(2)}, total Λ = ${expectedTotal.toFixed(2)}). Probabilities: 1 (${pct(homeWin)}) · X (${pct(draw)}) · 2 (${pct(awayWin)}), Over 2.5 ${pct(over25)}, BTTS ${pct(bttsYes)}. Top-3 scores cover ${pct(top3Coverage)}.`;

  const coherenceChecks: string[] = [
    "Matrica normalizirana (1.000)",
    `Makro klaster: ${dominantCluster}`,
    "1X2 / O-U / BTTS koherentni",
    hasRealOdds
      ? consensusApplied
        ? "Shin konsenzus više kladionica"
        : "Kontinuirane Shin tržišne kvote"
      : "Procjena bez tržišnih kvota",
    scoreSelection === "pure" ? "Top-3 čista vjerojatnost" : "Usklađeno s dominantnim klasterom",
  ];

  return {
    fixtureId: fixture.id,
    home,
    away,
    league: fixture.league || leagueProf.label || "Football",
    kickoff: fixture.kickoff || new Date().toISOString(),
    status: fixture.status || "NS",
    dataReady: true,
    lambdaHome: finalLh,
    lambdaAway: finalLa,
    expectedTotal,
    rho,
    overdispersionFactor: sigma,
    scenario,
    scenarioNameEn,
    scenarioNameHr,
    macroCluster: dominantCluster,
    macroClusterProb: clusterProb[dominantCluster],
    pillars,
    selectedScore: chosen,
    altScore1: alt1,
    altScore2: alt2,
    mainTip,
    shortExplanationHr,
    shortExplanationEn,
    rationaleEn,
    rationaleHr,
    topScores: allCells.slice(0, 5),
    matrix11x11: matrix,
    homeWin,
    draw,
    awayWin,
    doubleChance1X,
    doubleChanceX2,
    doubleChance12,
    bttsYes,
    bttsNo,
    over25,
    under25,
    over35,
    under35,
    noArbitrageOk: true,
    coherenceChecks,
    lineupStatusEn:
      dataQuality === "full"
        ? "Odds + team stats"
        : dataQuality === "odds"
          ? "Bookmaker odds only"
          : "Table estimate only",
    lineupStatusHr:
      dataQuality === "full"
        ? "Prave kvote + statistika"
        : dataQuality === "odds"
          ? "Samo tržišne kvote"
          : "Procjena s tablice",
    top3Coverage,
    dataQuality,
    scoreSelection,
  };
}

/**
 * Grades an exact score prediction against the actual finished score.
 */
export function gradeExactScorePrediction(
  pred: PublishedExactScorePrediction,
  actualScore: string,
): PublishedExactScorePrediction {
  const parts = actualScore.split(/[-:]/).map((n) => parseInt(n.trim(), 10));
  if (parts.length !== 2 || isNaN(parts[0]!) || isNaN(parts[1]!)) {
    return pred;
  }
  const [actH, actA] = parts;

  // Exact Score Hit
  let status: PublishedExactScorePrediction["status"] = "lost";
  if (actH === pred.primaryScore.home && actA === pred.primaryScore.away) {
    status = "won_exact";
  } else if (
    (actH === pred.altScore1.home && actA === pred.altScore1.away) ||
    (actH === pred.altScore2.home && actA === pred.altScore2.away)
  ) {
    status = "won_alt";
  }

  // Main Tip Hit
  let mainTipStatus: "won" | "lost" = "lost";
  switch (pred.mainTip.type) {
    case "HOME_WIN":
      mainTipStatus = actH! > actA! ? "won" : "lost";
      break;
    case "AWAY_WIN":
      mainTipStatus = actA! > actH! ? "won" : "lost";
      break;
    case "DRAW":
      mainTipStatus = actH! === actA! ? "won" : "lost";
      break;
    case "DOUBLE_CHANCE_1X":
      mainTipStatus = actH! >= actA! ? "won" : "lost";
      break;
    case "DOUBLE_CHANCE_X2":
      mainTipStatus = actA! >= actH! ? "won" : "lost";
      break;
    case "DOUBLE_CHANCE_12":
      mainTipStatus = actH! !== actA! ? "won" : "lost";
      break;
    case "OVER_25":
      mainTipStatus = actH! + actA! >= 3 ? "won" : "lost";
      break;
    case "UNDER_25":
      mainTipStatus = actH! + actA! <= 2 ? "won" : "lost";
      break;
    case "BTTS_YES":
      mainTipStatus = actH! >= 1 && actA! >= 1 ? "won" : "lost";
      break;
    case "BTTS_NO":
      mainTipStatus = actH! === 0 || actA! === 0 ? "won" : "lost";
      break;
  }

  return {
    ...pred,
    actualScore,
    status,
    mainTipStatus,
  };
}

/**
 * Calculates aggregate track record metrics for finished exact score predictions.
 */
export function computeExactScoreHitRates(
  predictions: PublishedExactScorePrediction[],
): ExactScoreHitRates {
  const finished = predictions.filter((p) => p.actualScore && p.status !== "pending");
  const totalFinished = finished.length;
  if (totalFinished === 0) {
    return {
      totalPublished: predictions.length,
      totalFinished: 0,
      exactHits: 0,
      exactHitRatePct: 0,
      top3Hits: 0,
      top3HitRatePct: 0,
      mainTipHits: 0,
      mainTipHitRatePct: 0,
      benchmarkBookmakerPct: 9.5,
    };
  }

  const exactHits = finished.filter((p) => p.status === "won_exact").length;
  const top3Hits = finished.filter(
    (p) => p.status === "won_exact" || p.status === "won_alt",
  ).length;
  const mainTipHits = finished.filter((p) => p.mainTipStatus === "won").length;

  return {
    totalPublished: predictions.length,
    totalFinished,
    exactHits,
    exactHitRatePct: round1((exactHits / totalFinished) * 100),
    top3Hits,
    top3HitRatePct: round1((top3Hits / totalFinished) * 100),
    mainTipHits,
    mainTipHitRatePct: round1((mainTipHits / totalFinished) * 100),
    benchmarkBookmakerPct: 9.5,
  };
}
