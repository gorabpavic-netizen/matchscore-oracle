import {
  calculatePrediction,
  dixonColesFactor,
  effectiveFixtureOdds,
  fixtureModelOptions,
  poisson,
  removeMargin,
  type Odds,
} from "./calculationEngine";
import {
  computeTabularMetaEnsemble,
  extractTimeDecayedFormStats,
  rankedProbabilityScore,
} from "./syndicateEngine";
import { buildUnifiedScoreMatrix } from "./unifiedEngine";
import { shinProbabilities } from "./marketSharpness";
import type { Fixture } from "./appData";

export type Outcome1X2 = "1" | "X" | "2";
export type ConfidenceTier = "high" | "medium" | "low";
export type CouncilMode = "statistical" | "ai-live" | "hybrid";

export type CouncilAgentId = "market" | "tactical" | "scout" | "quant" | "auditor";

export type CouncilAgentMeta = {
  id: CouncilAgentId;
  nameEn: string;
  nameHr: string;
  roleEn: string;
  roleHr: string;
  providerBadge: string;
  defaultFocusEn: string;
  defaultFocusHr: string;
  searchAngle: string;
};

/**
 * Five independent roles modeled on a blind multi-agent panel.
 * No agent sees another agent's prediction while evaluating a match.
 */
export const COUNCIL_AGENTS: readonly CouncilAgentMeta[] = [
  {
    id: "market",
    nameEn: "Market Architect",
    nameHr: "Arhitekt tržišta",
    roleEn: "Shin de-vig & odds sharpness",
    roleHr: "Shin uklanjanje marže i oštrina kvota",
    providerBadge: "Free AI / Shin",
    defaultFocusEn: "Market-implied probabilities, overround, odds movement, and line balance.",
    defaultFocusHr: "Tržišne vjerojatnosti, marža kladionice, kretanje kvota i ravnoteža linija.",
    searchAngle: "odds betting preview line movement",
  },
  {
    id: "tactical",
    nameEn: "Tactical Form Analyst",
    nameHr: "Taktički analitičar forme",
    roleEn: "Dixon–Coles, tactics & form",
    roleHr: "Dixon–Coles, taktika i forma",
    providerBadge: "Gemini Free / DC",
    defaultFocusEn: "Last-5 form trends, formations, home/away edges, and low-score correlation.",
    defaultFocusHr: "Zadnjih 5 utakmica, formacije, prednost domaćeg terena i taktički tempo.",
    searchAngle: "tactics predicted lineup formation form",
  },
  {
    id: "scout",
    nameEn: "Live News Scout",
    nameHr: "Skaut vijesti uživo",
    roleEn: "Injuries, morale & team news",
    roleHr: "Ozljede, moral i vijesti iz kluba",
    providerBadge: "Groq Free / Web",
    defaultFocusEn: "Latest squad news, injuries, suspensions, manager updates, and team morale.",
    defaultFocusHr: "Svježe vijesti, ozljede, suspenzije, trenerske promjene i moral momčadi.",
    searchAngle: "injuries suspensions team news morale",
  },
  {
    id: "quant",
    nameEn: "xG & Goals Quant",
    nameHr: "xG i golovi kvant",
    roleEn: "Bivariate Poisson, H2H & fatigue",
    roleHr: "Bivarijatni Poisson, H2H i umor",
    providerBadge: "DeepSeek Free / xG",
    defaultFocusEn: "Expected goals balance, scoring streaks, H2H tempo, and schedule fatigue.",
    defaultFocusHr: "Očekivani golovi (xG), napadački učinak, H2H tempo i umor od rasporeda.",
    searchAngle: "xG head to head stats fixture congestion",
  },
  {
    id: "auditor",
    nameEn: "Contrarian Risk Auditor",
    nameHr: "Revizor rizika i uvjeta",
    roleEn: "Weather, stakes & upset audit",
    roleHr: "Vrijeme, ulog i provjera iznenađenja",
    providerBadge: "OpenRouter Free / Audit",
    defaultFocusEn:
      "Weather, pitch conditions, match stakes, draw risk, favorite bias, and variance.",
    defaultFocusHr: "Vremenski uvjeti, teren, ulog utakmice, rizik remija i zamke kod favorita.",
    searchAngle: "weather pitch stakes upset referee preview",
  },
] as const;

export type AgentVerdict = {
  agentId: CouncilAgentId;
  modelLabel: string;
  source: "ai" | "statistical";
  outcome: Outcome1X2;
  homeProb: number;
  drawProb: number;
  awayProb: number;
  predictedScore: string;
  confidence: number;
  reasoningEn: string;
  reasoningHr: string;
  keyFactors: string[];
};

export type CouncilConsensus = {
  outcome: Outcome1X2;
  homeProb: number;
  drawProb: number;
  awayProb: number;
  /** Raw mean probability of the winning 1X2 outcome (0–100 integer). */
  confidenceScore: number;
  confidenceTier: ConfidenceTier;
  agreementCount: number;
  totalAgents: number;
  /** Rounded average of predicted goals among agents aligned with the consensus 1X2 call. */
  predictedScore: string;
  /** Rounded average of predicted goals across ALL 5 agents (transparent raw average). */
  allModelsScore: string;
  /** Decimal mean goals across ALL 5 agents before rounding. */
  avgHomeGoals: number;
  avgAwayGoals: number;
  /** Derived directly from `predictedScore` (home >= 1 && away >= 1 -> true). */
  bttsYes: boolean;
  /** How many of the 5 individual agents' exact scores imply BTTS Yes. */
  bttsAgentsYes: number;
  /** Derived directly from `predictedScore` (home + away >= 3 -> true). */
  over25Yes: boolean;
  /** Unified 11×11 matrix Top-4 exact score cluster coverage (0–1). */
  unifiedTop4ClusterProb?: number | undefined;
  /** Unified 11×11 matrix Over 3.5 heavy-tail probability (0–1). */
  unifiedOver35Prob?: number | undefined;
  /** True when consensus 1X2 & unified matrix pass no-arbitrage monotonicity checks. */
  noArbitrageOk?: boolean | undefined;
  summaryEn: string;
  summaryHr: string;
  mode: CouncilMode;
  sources: { title: string; url: string }[];
};

export type CouncilRecord = {
  id: string;
  fixtureId: string;
  home: string;
  away: string;
  league: string;
  kickoff: string;
  analyzedAt: string;
  odds: Odds | null;
  verdicts: AgentVerdict[];
  consensus: CouncilConsensus;
  actual?: string | undefined;
};

export type LeaderboardWindow = 7 | 14 | 30 | 0;

export type AgentAccuracyRow = {
  id: CouncilAgentId | "consensus";
  labelEn: string;
  labelHr: string;
  evaluated: number;
  hits1X2: number;
  hitRate: number;
  dcHits: number;
  dcRate: number;
  exactHits: number;
  exactRate: number;
  bttsHits: number;
  bttsRate: number;
  avgBrier: number;
  avgRps: number;
};

export type QuickAskId = "top3" | "consensus" | "btts" | "low-scoring" | "disagreement";

export type QuickAskItem = {
  fixture: Fixture;
  consensus: CouncilConsensus;
  verdicts: AgentVerdict[];
  reasonEn: string;
  reasonHr: string;
};

export type ProjectedTableRow = {
  team: string;
  played: number;
  currentPts: number;
  wins: number;
  draws: number;
  losses: number;
  upcomingMatches: number;
  projectedAddPts: number;
  projectedTotalPts: number;
  projectedAvgScoreDiff: number;
  hasRealRecord: boolean;
};

const round4 = (n: number) => Math.round(n * 10000) / 10000;
const round2 = (n: number) => Math.round(n * 100) / 100;
const round1 = (n: number) => Math.round(n * 10) / 10;

export function pickOutcome(homeProb: number, drawProb: number, awayProb: number): Outcome1X2 {
  if (homeProb >= drawProb && homeProb >= awayProb) return "1";
  if (awayProb >= homeProb && awayProb >= drawProb) return "2";
  return "X";
}

export function normalizeTriplet(h: number, d: number, a: number): [number, number, number] {
  const safeH = Number.isFinite(h) && h > 0 ? h : 0;
  const safeD = Number.isFinite(d) && d > 0 ? d : 0;
  const safeA = Number.isFinite(a) && a > 0 ? a : 0;
  const sum = safeH + safeD + safeA;
  if (sum <= 0) return [0.34, 0.32, 0.34];
  return [round4(safeH / sum), round4(safeD / sum), round4(safeA / sum)];
}

export function parseScorePair(score: string): [number, number] | null {
  const m = /^\s*(\d+)\s*[-–:]\s*(\d+)\s*$/.exec(score);
  if (!m) return null;
  const h = Number(m[1]);
  const a = Number(m[2]);
  if (!Number.isFinite(h) || !Number.isFinite(a)) return null;
  return [h, a];
}

function outcomeFromScore(score: string): Outcome1X2 | null {
  const pair = parseScorePair(score);
  if (!pair) return null;
  if (pair[0] > pair[1]) return "1";
  if (pair[1] > pair[0]) return "2";
  return "X";
}

function buildPoissonMatrix(lh: number, la: number, maxGoals = 6): number[][] {
  const m: number[][] = [];
  for (let i = 0; i <= maxGoals; i++) {
    const row: number[] = [];
    const ph = poisson(i, lh);
    for (let j = 0; j <= maxGoals; j++) row.push(ph * poisson(j, la));
    m.push(row);
  }
  return m;
}

function buildDixonColesMatrix(lh: number, la: number, rho = -0.1, maxGoals = 6): number[][] {
  const m: number[][] = [];
  for (let i = 0; i <= maxGoals; i++) {
    const row: number[] = [];
    const ph = poisson(i, lh);
    for (let j = 0; j <= maxGoals; j++) {
      row.push(Math.max(0, ph * poisson(j, la) * dixonColesFactor(i, j, lh, la, rho)));
    }
    m.push(row);
  }
  return m;
}

function buildBivariateMatrix(lh: number, la: number, l3 = 0.08, maxGoals = 6): number[][] {
  const l1 = Math.max(0.05, lh - l3);
  const l2 = Math.max(0.05, la - l3);
  const m: number[][] = [];
  for (let i = 0; i <= maxGoals; i++) {
    const row: number[] = [];
    for (let j = 0; j <= maxGoals; j++) {
      let sum = 0;
      const limit = Math.min(i, j);
      for (let k = 0; k <= limit; k++) {
        sum += poisson(i - k, l1) * poisson(j - k, l2) * poisson(k, l3);
      }
      row.push(sum);
    }
    m.push(row);
  }
  return m;
}

function pickCoherentScoreForOutcome(
  matrix: number[][],
  outcome: Outcome1X2,
  expH: number,
  expA: number,
): { h: number; a: number; score: string; prob: number } {
  const candidates: Array<{ h: number; a: number; p: number }> = [];
  for (let i = 0; i < matrix.length; i++) {
    const row = matrix[i];
    if (!row) continue;
    for (let j = 0; j < row.length; j++) {
      if (outcome === "1" && i <= j) continue;
      if (outcome === "2" && j <= i) continue;
      if (outcome === "X" && i !== j) continue;
      const p = row[j] ?? 0;
      if (p > 0) candidates.push({ h: i, a: j, p });
    }
  }
  candidates.sort((x, y) => y.p - x.p);
  let chosen =
    candidates[0] ??
    (outcome === "1"
      ? { h: 1, a: 0, p: 0.1 }
      : outcome === "2"
        ? { h: 0, a: 1, p: 0.1 }
        : { h: 1, a: 1, p: 0.1 });

  const expTotal = expH + expA;
  if (outcome === "X") {
    const c00 = candidates.find((c) => c.h === 0 && c.a === 0);
    const c11 = candidates.find((c) => c.h === 1 && c.a === 1);
    const c22 = candidates.find((c) => c.h === 2 && c.a === 2);
    if (expTotal <= 2.08 && c00 && (!c11 || c00.p >= c11.p * 0.72)) {
      chosen = c00;
    } else if (expTotal >= 3.15 && c22 && (!c11 || c22.p >= c11.p * 0.56)) {
      chosen = c22;
    }
  } else if (expTotal >= 2.85 && chosen.h + chosen.a <= 2) {
    // High-tempo win: avoid collapsing high-scoring matches to 1-0/0-1 when 2-1/2-0/3-1 closely trails
    const higher = candidates.find((c) => c.h + c.a >= 3 && c.p >= chosen.p * 0.72);
    if (higher) chosen = higher;
  }

  return {
    h: chosen.h,
    a: chosen.a,
    score: `${chosen.h}–${chosen.a}`,
    prob: Math.max(chosen.p, 0),
  };
}

function summarizeMatrix(
  matrix: number[][],
  expH = 1.3,
  expA = 1.1,
): {
  h: number;
  d: number;
  a: number;
  outcome: Outcome1X2;
  score: string;
  topProb: number;
} {
  let h = 0;
  let d = 0;
  let a = 0;
  for (let i = 0; i < matrix.length; i++) {
    const row = matrix[i];
    if (!row) continue;
    for (let j = 0; j < row.length; j++) {
      const p = row[j] ?? 0;
      if (i > j) h += p;
      else if (i === j) d += p;
      else a += p;
    }
  }
  const [nh, nd, na] = normalizeTriplet(h, d, a);
  const outcome = pickOutcome(nh, nd, na);
  const coh = pickCoherentScoreForOutcome(matrix, outcome, expH, expA);
  return { h: nh, d: nd, a: na, outcome, score: coh.score, topProb: coh.prob };
}

function formPoints(form?: string): number | null {
  if (!form || !form.length) return null;
  const clean = form
    .toUpperCase()
    .replace(/[^WDL]/g, "")
    .slice(0, 5);
  if (!clean.length) return null;
  let pts = 0;
  for (const ch of clean) pts += ch === "W" ? 3 : ch === "D" ? 1 : 0;
  return pts / (clean.length * 3);
}

function parseH2HStats(
  h2h?: string,
): { homeGoals: number; awayGoals: number; count: number } | null {
  if (!h2h) return null;
  const pairs = h2h
    .split(",")
    .map((s) => parseScorePair(s))
    .filter((p): p is [number, number] => p !== null);
  if (!pairs.length) return null;
  let hg = 0;
  let ag = 0;
  for (const [h, a] of pairs) {
    hg += h;
    ag += a;
  }
  return { homeGoals: hg / pairs.length, awayGoals: ag / pairs.length, count: pairs.length };
}

function labelOutcome(outcome: Outcome1X2, home: string, away: string, hr: boolean): string {
  if (outcome === "1") return hr ? `pobjedu domaćina (${home})` : `a home win (${home})`;
  if (outcome === "2") return hr ? `pobjedu gosta (${away})` : `an away win (${away})`;
  return hr ? "remi (X)" : "a draw (X)";
}

/**
 * Pure statistical 5-model blind panel. Runs instantaneously offline with zero API keys
 * and produces 5 genuinely distinct core packages (1X2, call, exact score, confidence, rationale).
 */
export function buildStatisticalCouncil(fixture: Fixture): AgentVerdict[] {
  const resolved = effectiveFixtureOdds(fixture);
  if (!resolved) {
    return COUNCIL_AGENTS.map((meta) => ({
      agentId: meta.id,
      modelLabel: `${meta.nameEn} · Base Rate`,
      source: "statistical",
      outcome: "1",
      homeProb: 0.42,
      drawProb: 0.28,
      awayProb: 0.3,
      predictedScore: "1–0",
      confidence: 42,
      reasoningEn:
        "No live odds or team averages were available yet; showing neutral home-edge base rates.",
      reasoningHr:
        "Trenutno nema dostupnih kvota ni prosjeka momčadi; prikazane su neutralne bazne vjerojatnosti.",
      keyFactors: ["Base rate only"],
    }));
  }

  const odds = resolved.odds;
  const opts = fixtureModelOptions(fixture);
  const base = calculatePrediction(odds, {
    ...opts,
    estimated: resolved.estimated,
    estimatedMarkets: resolved.estimatedMarkets,
  });

  const margin = (1 / odds.home + 1 / odds.draw + 1 / odds.away - 1) * 100;
  const h2h = parseH2HStats(fixture.h2h);
  const homeFormScore = formPoints(fixture.homeForm);
  const awayFormScore = formPoints(fixture.awayForm);

  // 1) Market Architect — True Shin de-vig vs bookmaker implied probabilities (fallback: power de-vig)
  const shinRes = shinProbabilities(odds.home, odds.draw, odds.away);
  const shin = shinRes
    ? [shinRes.home, shinRes.draw, shinRes.away]
    : removeMargin([odds.home, odds.draw, odds.away]);
  const [mH, mD, mA] = normalizeTriplet(shin[0] ?? 0.4, shin[1] ?? 0.28, shin[2] ?? 0.32);
  const mOut = pickOutcome(mH, mD, mA);
  const mCoherent = pickCoherentScoreForOutcome(
    buildDixonColesMatrix(
      base.marketLambdaHome || base.expectedHome,
      base.marketLambdaAway || base.expectedAway,
    ),
    mOut,
    base.marketLambdaHome || base.expectedHome,
    base.marketLambdaAway || base.expectedAway,
  );
  const mScore = mCoherent.score;
  const marketVerdict: AgentVerdict = {
    agentId: "market",
    modelLabel: resolved.estimated ? "Team-Stats Prior" : "Shin De-Vig Model",
    source: "statistical",
    outcome: mOut,
    homeProb: mH,
    drawProb: mD,
    awayProb: mA,
    predictedScore: mScore,
    confidence: Math.round(Math.max(mH, mD, mA) * 100),
    reasoningEn: resolved.estimated
      ? `No live bookmaker odds yet; team goal averages & form price ${labelOutcome(mOut, fixture.home, fixture.away, false)} (${Math.round(Math.max(mH, mD, mA) * 100)}%).`
      : `After removing the ${margin.toFixed(1)}% bookmaker margin with Shin's method, sharp market pricing favors ${labelOutcome(mOut, fixture.home, fixture.away, false)} (${Math.round(Math.max(mH, mD, mA) * 100)}%).`,
    reasoningHr: resolved.estimated
      ? `Kvote još nisu objavljene; prosjeci golova i forma daju prednost za ${labelOutcome(mOut, fixture.home, fixture.away, true)} (${Math.round(Math.max(mH, mD, mA) * 100)}%).`
      : `Nakon uklanjanja marže od ${margin.toFixed(1)}% Shin metodom, čisto tržište favorizira ${labelOutcome(mOut, fixture.home, fixture.away, true)} (${Math.round(Math.max(mH, mD, mA) * 100)}%).`,
    keyFactors: resolved.estimated
      ? ["Stat-derived prior", `Est. ${odds.home}/${odds.draw}/${odds.away}`]
      : [`Margin ${margin.toFixed(1)}%`, `1X2 ${odds.home}/${odds.draw}/${odds.away}`],
  };

  // 2) Tactical Form Analyst — Dixon–Coles shifted by exponential Time-Decayed Form & Fatigue
  const homeDecay = extractTimeDecayedFormStats({
    form: fixture.homeForm,
    record: fixture.homeRecord,
    avgFor: fixture.homeAvgFor,
    avgAgainst: fixture.homeAvgAgainst,
    recentGames: fixture.homeRecentGames,
  });
  const awayDecay = extractTimeDecayedFormStats({
    form: fixture.awayForm,
    record: fixture.awayRecord,
    avgFor: fixture.awayAvgFor,
    avgAgainst: fixture.awayAvgAgainst,
    recentGames: fixture.awayRecentGames,
  });
  const formDelta =
    (homeDecay.weightedWinRate - awayDecay.weightedWinRate) * 0.24 +
    (homeDecay.momentumDelta - awayDecay.momentumDelta) * 0.12;
  const dcLH = Math.max(0.25, Math.min(4.2, base.expectedHome * (1 + formDelta * 0.58)));
  const dcLA = Math.max(0.25, Math.min(4.2, base.expectedAway * (1 - formDelta * 0.58)));
  const dcSum = summarizeMatrix(buildDixonColesMatrix(dcLH, dcLA), dcLH, dcLA);
  const dcOut = dcSum.outcome;
  const tacticalVerdict: AgentVerdict = {
    agentId: "tactical",
    modelLabel: "Dixon–Coles + Time Decay",
    source: "statistical",
    outcome: dcOut,
    homeProb: dcSum.h,
    drawProb: dcSum.d,
    awayProb: dcSum.a,
    predictedScore: dcSum.score,
    confidence: Math.round(Math.max(dcSum.h, dcSum.d, dcSum.a) * 100),
    reasoningEn:
      homeFormScore !== null && awayFormScore !== null
        ? `Dixon–Coles with exponential time-decay weighting (${fixture.homeForm} vs ${fixture.awayForm}, Elo ${Math.round(homeDecay.estimatedElo)} vs ${Math.round(awayDecay.estimatedElo)}) points to ${labelOutcome(dcOut, fixture.home, fixture.away, false)} (${dcSum.score}).`
        : `Dixon–Coles low-score correlation with Elo (${Math.round(homeDecay.estimatedElo)} vs ${Math.round(awayDecay.estimatedElo)}) points to ${labelOutcome(dcOut, fixture.home, fixture.away, false)} (${dcSum.score}).`,
    reasoningHr:
      homeFormScore !== null && awayFormScore !== null
        ? `Dixon–Coles uz eksponencijalno vremensko ponderiranje (${fixture.homeForm} protiv ${fixture.awayForm}, Elo ${Math.round(homeDecay.estimatedElo)} vs ${Math.round(awayDecay.estimatedElo)}) bira ${labelOutcome(dcOut, fixture.home, fixture.away, true)} (${dcSum.score}).`
        : `Dixon–Coles model s korelacijom malih rezultata i Elo rejtingom (${Math.round(homeDecay.estimatedElo)} vs ${Math.round(awayDecay.estimatedElo)}) bira ${labelOutcome(dcOut, fixture.home, fixture.away, true)} (${dcSum.score}).`,
    keyFactors: [
      `Elo ${Math.round(homeDecay.estimatedElo)}/${Math.round(awayDecay.estimatedElo)}`,
      ...(fixture.homeForm ? [`Home ${fixture.homeForm}`] : []),
      ...(fixture.awayForm ? [`Away ${fixture.awayForm}`] : []),
      `λ ${dcLH.toFixed(2)}–${dcLA.toFixed(2)}`,
    ],
  };

  // 3) Tabular Meta-Ensemble (Elo + Shin + Decayed Form + Rest/Injury GBDT-style features)
  const tabular = computeTabularMetaEnsemble({
    homeOdd: odds.home,
    drawOdd: odds.draw,
    awayOdd: odds.away,
    homeElo: homeDecay.estimatedElo,
    awayElo: awayDecay.estimatedElo,
    homeDecayedForm: homeDecay.weightedWinRate,
    awayDecayedForm: awayDecay.weightedWinRate,
    lambdaHome: base.expectedHome,
    lambdaAway: base.expectedAway,
    homeRestDays: fixture.homeRestDays,
    awayRestDays: fixture.awayRestDays,
    homeInjuries: fixture.homeInjuries,
    awayInjuries: fixture.awayInjuries,
  });
  const sLH = tabular.adjustedLambdaHome;
  const sLA = tabular.adjustedLambdaAway;
  const pMat = buildPoissonMatrix(sLH, sLA);
  const pSum = summarizeMatrix(pMat, sLH, sLA);
  const [tabH, tabD, tabA] = normalizeTriplet(
    tabular.homeProb * 0.72 + pSum.h * 0.28,
    tabular.drawProb * 0.72 + pSum.d * 0.28,
    tabular.awayProb * 0.72 + pSum.a * 0.28,
  );
  const pOut = pickOutcome(tabH, tabD, tabA);
  const pCoherent = pickCoherentScoreForOutcome(pMat, pOut, sLH, sLA);
  const scoutVerdict: AgentVerdict = {
    agentId: "scout",
    modelLabel: "Elo + Tabular Ensemble",
    source: "statistical",
    outcome: pOut,
    homeProb: tabH,
    drawProb: tabD,
    awayProb: tabA,
    predictedScore: pCoherent.score,
    confidence: Math.round(Math.max(tabH, tabD, tabA) * 100),
    reasoningEn: `Tabular meta-ensemble (Elo ${Math.round(homeDecay.estimatedElo)} vs ${Math.round(awayDecay.estimatedElo)}, rest ${fixture.homeRestDays ?? "?"}d/${fixture.awayRestDays ?? "?"}d, injuries ${fixture.homeInjuries ?? 0}/${fixture.awayInjuries ?? 0}) projects ${labelOutcome(pOut, fixture.home, fixture.away, false)} (${pCoherent.score}).`,
    reasoningHr: `Tablični meta-ansambl (Elo ${Math.round(homeDecay.estimatedElo)} vs ${Math.round(awayDecay.estimatedElo)}, odmor ${fixture.homeRestDays ?? "?"}d/${fixture.awayRestDays ?? "?"}d, izostanci ${fixture.homeInjuries ?? 0}/${fixture.awayInjuries ?? 0}) bira ${labelOutcome(pOut, fixture.home, fixture.away, true)} (${pCoherent.score}).`,
    keyFactors: [
      ...(fixture.homeRecord ? [fixture.homeRecord] : []),
      ...(fixture.homeRestDays || fixture.awayRestDays
        ? [`Rest ${fixture.homeRestDays ?? "-"}d/${fixture.awayRestDays ?? "-"}d`]
        : []),
      ...(fixture.homeInjuries || fixture.awayInjuries
        ? [`Inj ${fixture.homeInjuries ?? 0}/${fixture.awayInjuries ?? 0}`]
        : []),
      `λ ${sLH.toFixed(2)}–${sLA.toFixed(2)}`,
    ],
  };

  // 4) xG & Goals Quant — Bivariate Poisson + H2H scoring rate blend
  const bLH = h2h
    ? Math.max(0.25, Math.min(4.2, base.expectedHome * 0.78 + h2h.homeGoals * 0.22))
    : base.expectedHome;
  const bLA = h2h
    ? Math.max(0.25, Math.min(4.2, base.expectedAway * 0.78 + h2h.awayGoals * 0.22))
    : base.expectedAway;
  const bSum = summarizeMatrix(buildBivariateMatrix(bLH, bLA, 0.08), bLH, bLA);
  const bOut = bSum.outcome;
  const quantVerdict: AgentVerdict = {
    agentId: "quant",
    modelLabel: "Bivariate Poisson + H2H",
    source: "statistical",
    outcome: bOut,
    homeProb: bSum.h,
    drawProb: bSum.d,
    awayProb: bSum.a,
    predictedScore: bSum.score,
    confidence: Math.round(Math.max(bSum.h, bSum.d, bSum.a) * 100),
    reasoningEn: h2h
      ? `Bivariate scoring correlation blended with ${h2h.count} H2H meetings (${h2h.homeGoals.toFixed(1)}–${h2h.awayGoals.toFixed(1)} avg) supports ${labelOutcome(bOut, fixture.home, fixture.away, false)} with exact score ${bSum.score}.`
      : `Bivariate Poisson model projects xG ${bLH.toFixed(2)}–${bLA.toFixed(2)}, leaning ${labelOutcome(bOut, fixture.home, fixture.away, false)} (${bSum.score}).`,
    reasoningHr: h2h
      ? `Bivarijatna korelacija golova uz ${h2h.count} H2H utakmica (${h2h.homeGoals.toFixed(1)}–${h2h.awayGoals.toFixed(1)} prosjek) podržava ${labelOutcome(bOut, fixture.home, fixture.away, true)} (${bSum.score}).`
      : `Bivarijatni Poisson projicira xG ${bLH.toFixed(2)}–${bLA.toFixed(2)}, naginjući na ${labelOutcome(bOut, fixture.home, fixture.away, true)} (${bSum.score}).`,
    keyFactors: [`xG ${bLH.toFixed(2)}–${bLA.toFixed(2)}`, `H2H ${h2h?.count ?? 0}`],
  };

  // 5) Contrarian Risk Auditor — Bayesian shrinkage toward historical base rates (draw protection)
  const shrink = margin > 7.5 || fixture.estimated ? 0.24 : 0.16;
  const [aH, aD, aA] = normalizeTriplet(
    base.homeWin * (1 - shrink) + 0.42 * shrink,
    base.draw * (1 - shrink) + 0.28 * shrink,
    base.awayWin * (1 - shrink) + 0.3 * shrink,
  );
  const aOut = pickOutcome(aH, aD, aA);
  const aScore = pickCoherentScoreForOutcome(
    buildDixonColesMatrix(base.expectedHome, base.expectedAway),
    aOut,
    base.expectedHome,
    base.expectedAway,
  ).score;
  const auditorVerdict: AgentVerdict = {
    agentId: "auditor",
    modelLabel: "Bayesian Base-Rate Audit",
    source: "statistical",
    outcome: aOut,
    homeProb: aH,
    drawProb: aD,
    awayProb: aA,
    predictedScore: aScore,
    confidence: Math.round(Math.max(aH, aD, aA) * 100),
    reasoningEn:
      margin > 7.5
        ? `High bookmaker margin (${margin.toFixed(1)}%) increases upset noise; shrinking ${Math.round(shrink * 100)}% toward base rates yields ${labelOutcome(aOut, fixture.home, fixture.away, false)} (${Math.round(Math.max(aH, aD, aA) * 100)}%).`
        : `Favorite-bias check trims ${Math.round(shrink * 100)}% toward historical 42/28/30 base rates, landing on ${labelOutcome(aOut, fixture.home, fixture.away, false)} (${aScore}).`,
    reasoningHr:
      margin > 7.5
        ? `Visoka marža (${margin.toFixed(1)}%) povećava rizik iznenađenja; regresija od ${Math.round(shrink * 100)}% prema baznim stopama daje ${labelOutcome(aOut, fixture.home, fixture.away, true)} (${Math.round(Math.max(aH, aD, aA) * 100)}%).`
        : `Provjera pristranosti prema favoritu radi korekciju od ${Math.round(shrink * 100)}% prema bazi 42/28/30 i bira ${labelOutcome(aOut, fixture.home, fixture.away, true)} (${aScore}).`,
    keyFactors: [`Shrinkage ${Math.round(shrink * 100)}%`, `Draw ${Math.round(aD * 100)}%`],
  };

  return [marketVerdict, tacticalVerdict, scoutVerdict, quantVerdict, auditorVerdict];
}

function roundAverageScore(pairs: Array<[number, number]>): {
  score: string;
  home: number;
  away: number;
  avgH: number;
  avgA: number;
} {
  if (!pairs.length) return { score: "1–1", home: 1, away: 1, avgH: 1, avgA: 1 };
  const avgH = pairs.reduce((s, p) => s + p[0], 0) / pairs.length;
  const avgA = pairs.reduce((s, p) => s + p[1], 0) / pairs.length;
  const home = Math.max(0, Math.round(avgH));
  const away = Math.max(0, Math.round(avgA));
  return { score: `${home}–${away}`, home, away, avgH: round2(avgH), avgA: round2(avgA) };
}

/**
 * Pure mathematical consensus — NO 6th judge model can override these numbers:
 * - 1X2: pure mean of all 5 agents' probabilities; highest mean = consensus call & confidence.
 * - Agreement Count: separated count of how many agents independently picked that outcome.
 * - Correct Score: rounded mean of goals (provides BOTH aligned-call mean AND all-5 raw mean).
 * - BTTS & O/U 2.5: derived strictly from the consensus exact score (never a separate model).
 */
export function computeCouncilConsensus(
  verdicts: AgentVerdict[],
  home: string,
  away: string,
  sources: { title: string; url: string }[] = [],
  agentWeights?: Partial<Record<CouncilAgentId, number>>,
): CouncilConsensus {
  if (!verdicts.length) {
    return {
      outcome: "1",
      homeProb: 0.34,
      drawProb: 0.32,
      awayProb: 0.34,
      confidenceScore: 34,
      confidenceTier: "low",
      agreementCount: 0,
      totalAgents: 0,
      predictedScore: "1–1",
      allModelsScore: "1–1",
      avgHomeGoals: 1,
      avgAwayGoals: 1,
      bttsYes: true,
      bttsAgentsYes: 0,
      over25Yes: false,
      summaryEn: "No agent verdicts available yet.",
      summaryHr: "Još nema dostupnih procjena agenata.",
      mode: "statistical",
      sources: [],
    };
  }

  const total = verdicts.length;
  const weights = verdicts.map((v) => {
    const w = agentWeights?.[v.agentId];
    return typeof w === "number" && Number.isFinite(w) && w > 0 ? w : 1;
  });
  const wSum = weights.reduce((s, w) => s + w, 0) || total;
  const rawH = verdicts.reduce((s, v, i) => s + v.homeProb * (weights[i] ?? 1), 0) / wSum;
  const rawD = verdicts.reduce((s, v, i) => s + v.drawProb * (weights[i] ?? 1), 0) / wSum;
  const rawA = verdicts.reduce((s, v, i) => s + v.awayProb * (weights[i] ?? 1), 0) / wSum;
  const [homeProb, drawProb, awayProb] = normalizeTriplet(rawH, rawD, rawA);
  const outcome = pickOutcome(homeProb, drawProb, awayProb);
  const topProb = Math.max(homeProb, drawProb, awayProb);
  const confidenceScore = Math.round(topProb * 100);
  const agreementCount = verdicts.filter((v) => v.outcome === outcome).length;

  const confidenceTier: ConfidenceTier =
    confidenceScore >= 58 && agreementCount >= Math.min(4, total)
      ? "high"
      : confidenceScore >= 44 && agreementCount >= Math.min(3, total)
        ? "medium"
        : "low";

  // All-5 raw average score
  const allPairs = verdicts
    .map((v) => parseScorePair(v.predictedScore))
    .filter((p): p is [number, number] => p !== null);
  const allAvg = roundAverageScore(allPairs);

  // Aligned average score (only models supporting the consensus 1X2 call)
  const alignedPairs = verdicts
    .filter((v) => v.outcome === outcome)
    .map((v) => parseScorePair(v.predictedScore))
    .filter((p): p is [number, number] => p !== null);
  let alignedAvg = roundAverageScore(alignedPairs.length ? alignedPairs : allPairs);

  // Guarantee mathematical coherence between consensus 1X2 outcome and consensus exact score
  const alignedMismatch =
    (outcome === "1" && alignedAvg.home <= alignedAvg.away) ||
    (outcome === "2" && alignedAvg.away <= alignedAvg.home) ||
    (outcome === "X" && alignedAvg.home !== alignedAvg.away);
  if (alignedMismatch) {
    const coh = pickCoherentScoreForOutcome(
      buildDixonColesMatrix(
        Math.max(0.35, alignedAvg.avgH || 1.25),
        Math.max(0.35, alignedAvg.avgA || 1.05),
      ),
      outcome,
      alignedAvg.avgH || 1.25,
      alignedAvg.avgA || 1.05,
    );
    alignedAvg = {
      ...alignedAvg,
      home: coh.h,
      away: coh.a,
      score: coh.score,
    };
  }

  // Ensure derived BTTS & O/U 2.5 read strictly off the consensus exact score
  const bttsYes = alignedAvg.home >= 1 && alignedAvg.away >= 1;
  const bttsAgentsYes = allPairs.filter(([h, a]) => h >= 1 && a >= 1).length;
  const over25Yes = alignedAvg.home + alignedAvg.away >= 3;

  const aiCount = verdicts.filter((v) => v.source === "ai").length;
  const mode: CouncilMode = aiCount === total ? "ai-live" : aiCount > 0 ? "hybrid" : "statistical";

  const diffNoteEn =
    alignedAvg.score !== allAvg.score ? ` (all-5 raw average: ${allAvg.score}).` : `.`;
  const diffNoteHr =
    alignedAvg.score !== allAvg.score ? ` (sirovi prosjek svih 5: ${allAvg.score}).` : `.`;

  const summaryEn = `Consensus calls ${labelOutcome(outcome, home, away, false)} at ${confidenceScore}% average probability (${agreementCount} of ${total} agents agree). Average score: ${alignedAvg.score}${diffNoteEn} Derived from score → BTTS ${bttsYes ? "Yes" : "No"}, Total ${over25Yes ? "Over 2.5" : "Under 2.5"}.`;
  const summaryHr = `Konsenzus bira ${labelOutcome(outcome, home, away, true)} uz ${confidenceScore}% prosječne vjerojatnosti (${agreementCount} od ${total} agenata se slaže). Prosječni rezultat: ${alignedAvg.score}${diffNoteHr} Izvedeno iz rezultata → Oba daju gol: ${bttsYes ? "Da" : "Ne"}, Golovi: ${over25Yes ? "Više 2.5" : "Manje 2.5"}.`;

  const unified = buildUnifiedScoreMatrix({
    lambdaHome: Math.max(0.25, allAvg.avgH || 1.3),
    lambdaAway: Math.max(0.25, allAvg.avgA || 1.1),
  });
  const noArbitrageOk =
    unified.noArbitrageOk && Math.abs(homeProb + drawProb + awayProb - 1) <= 0.005;

  return {
    outcome,
    homeProb,
    drawProb,
    awayProb,
    confidenceScore,
    confidenceTier,
    agreementCount,
    totalAgents: total,
    predictedScore: alignedAvg.score,
    allModelsScore: allAvg.score,
    avgHomeGoals: allAvg.avgH,
    avgAwayGoals: allAvg.avgA,
    bttsYes,
    bttsAgentsYes,
    over25Yes,
    unifiedTop4ClusterProb: unified.top4ClusterProb,
    unifiedOver35Prob: unified.over35,
    noArbitrageOk,
    summaryEn,
    summaryHr,
    mode,
    sources: sources.slice(0, 10),
  };
}

/**
 * Evaluates 7 / 14 / 30-day (or all-time when windowDays = 0) public track record
 * with NO deletion of misses: 1X2 hits, exact score hits, derived BTTS hits, and Brier score.
 */
export function computeAgentLeaderboard(
  records: CouncilRecord[],
  windowDays: LeaderboardWindow,
  nowMs = Date.now(),
): AgentAccuracyRow[] {
  const cutoff = windowDays > 0 ? nowMs - windowDays * 86400_000 : 0;
  const settled = records.filter((r) => {
    if (!r.actual || !outcomeFromScore(r.actual)) return false;
    if (windowDays > 0) {
      const t = Date.parse(r.kickoff || r.analyzedAt);
      if (Number.isFinite(t) && t < cutoff) return false;
    }
    return true;
  });

  const ids: Array<CouncilAgentId | "consensus"> = [
    "consensus",
    "market",
    "tactical",
    "scout",
    "quant",
    "auditor",
  ];

  return ids.map((id) => {
    const meta = COUNCIL_AGENTS.find((a) => a.id === id);
    let evaluated = 0;
    let hits1X2 = 0;
    let dcHits = 0;
    let exactHits = 0;
    let bttsHits = 0;
    let brierSum = 0;
    let rpsSum = 0;

    for (const rec of settled) {
      const actualPair = parseScorePair(rec.actual ?? "");
      if (!actualPair) continue;
      const actualScore = `${actualPair[0]}–${actualPair[1]}`;
      const actualOut: Outcome1X2 =
        actualPair[0] > actualPair[1] ? "1" : actualPair[1] > actualPair[0] ? "2" : "X";
      const actualBtts = actualPair[0] >= 1 && actualPair[1] >= 1;

      const pick =
        id === "consensus"
          ? {
              outcome: rec.consensus.outcome,
              homeProb: rec.consensus.homeProb,
              drawProb: rec.consensus.drawProb,
              awayProb: rec.consensus.awayProb,
              predictedScore: rec.consensus.predictedScore,
            }
          : rec.verdicts.find((v) => v.agentId === id);
      if (!pick) continue;

      const pickPair = parseScorePair(pick.predictedScore);
      const pickBtts = pickPair ? pickPair[0] >= 1 && pickPair[1] >= 1 : false;

      const dc1X = pick.homeProb + pick.drawProb;
      const dcX2 = pick.drawProb + pick.awayProb;
      const dc12 = pick.homeProb + pick.awayProb;
      const dcHit =
        dc1X >= dcX2 && dc1X >= dc12
          ? actualOut !== "2"
          : dcX2 >= dc1X && dcX2 >= dc12
            ? actualOut !== "1"
            : actualOut !== "X";

      evaluated++;
      if (pick.outcome === actualOut) hits1X2++;
      if (dcHit) dcHits++;
      if (pick.predictedScore.replace(/\s*[-:]\s*/, "–") === actualScore) exactHits++;
      if (pickBtts === actualBtts) bttsHits++;
      const y1 = actualOut === "1" ? 1 : 0;
      const yx = actualOut === "X" ? 1 : 0;
      const y2 = actualOut === "2" ? 1 : 0;
      brierSum += (pick.homeProb - y1) ** 2 + (pick.drawProb - yx) ** 2 + (pick.awayProb - y2) ** 2;
      rpsSum += rankedProbabilityScore(
        { home: pick.homeProb, draw: pick.drawProb, away: pick.awayProb },
        actualOut,
      );
    }

    return {
      id,
      labelEn: id === "consensus" ? "Consensus (5-Agent Avg)" : (meta?.nameEn ?? id),
      labelHr: id === "consensus" ? "Konsenzus (prosjek 5)" : (meta?.nameHr ?? id),
      evaluated,
      hits1X2,
      hitRate: evaluated ? round1((hits1X2 / evaluated) * 100) : 0,
      dcHits,
      dcRate: evaluated ? round1((dcHits / evaluated) * 100) : 0,
      exactHits,
      exactRate: evaluated ? round1((exactHits / evaluated) * 100) : 0,
      bttsHits,
      bttsRate: evaluated ? round1((bttsHits / evaluated) * 100) : 0,
      avgBrier: evaluated ? round4(brierSum / evaluated) : 0,
      avgRps: evaluated ? round4(rpsSum / evaluated) : 0,
    };
  });
}

/**
 * Derives regularized per-agent consensus weights from settled Council records.
 * Returns empty (equal weights) until an agent has >= 10 settled matches.
 * Uses inverse-Brier weighting shrunk gently toward 1.0 so no agent is silenced.
 */
export function computeCouncilAgentWeights(
  records: CouncilRecord[],
  minSettled = 10,
): Partial<Record<CouncilAgentId, number>> {
  const board = computeAgentLeaderboard(records, 0);
  const eligible = board.filter(
    (r) => r.id !== "consensus" && r.evaluated >= minSettled && r.avgBrier > 0,
  );
  if (eligible.length < 2) return {};
  const meanBrier = eligible.reduce((s, r) => s + r.avgBrier, 0) / eligible.length;
  const out: Partial<Record<CouncilAgentId, number>> = {};
  for (const row of eligible) {
    const id = row.id as CouncilAgentId;
    const rawRatio = meanBrier / Math.max(row.avgBrier, 0.15);
    const shrink = Math.min(1, row.evaluated / 40);
    const weight = 1 + (rawRatio - 1) * shrink;
    out[id] = Math.round(Math.max(0.65, Math.min(1.45, weight)) * 100) / 100;
  }
  return out;
}

/**
 * Answers ready-made "Ask ScoreCouncil" quick prompts directly from the 5-agent consensus numbers.
 */
export function runQuickAsk(
  id: QuickAskId,
  items: Array<{ fixture: Fixture; verdicts: AgentVerdict[]; consensus: CouncilConsensus }>,
): QuickAskItem[] {
  if (!items.length) return [];

  if (id === "top3") {
    return [...items]
      .sort((a, b) => {
        if (b.consensus.agreementCount !== a.consensus.agreementCount) {
          return b.consensus.agreementCount - a.consensus.agreementCount;
        }
        return b.consensus.confidenceScore - a.consensus.confidenceScore;
      })
      .slice(0, 3)
      .map((x) => ({
        ...x,
        reasonEn: `Strongest blend: ${x.consensus.agreementCount}/5 agree · ${x.consensus.confidenceScore}% avg probability (${x.consensus.predictedScore}).`,
        reasonHr: `Najjači konsenzus: ${x.consensus.agreementCount}/5 se slaže · ${x.consensus.confidenceScore}% prosjek (${x.consensus.predictedScore}).`,
      }));
  }

  if (id === "consensus") {
    return [...items]
      .filter((x) => x.consensus.agreementCount >= 4)
      .sort((a, b) => b.consensus.confidenceScore - a.consensus.confidenceScore)
      .slice(0, 6)
      .map((x) => ({
        ...x,
        reasonEn: `${x.consensus.agreementCount}/5 models independently back ${x.consensus.outcome} (${x.consensus.confidenceScore}%).`,
        reasonHr: `${x.consensus.agreementCount}/5 modela neovisno bira ${x.consensus.outcome} (${x.consensus.confidenceScore}%).`,
      }));
  }

  if (id === "btts") {
    return [...items]
      .filter((x) => x.consensus.bttsYes || x.consensus.bttsAgentsYes >= 3)
      .sort((a, b) => {
        if (b.consensus.bttsAgentsYes !== a.consensus.bttsAgentsYes) {
          return b.consensus.bttsAgentsYes - a.consensus.bttsAgentsYes;
        }
        return (
          b.consensus.avgHomeGoals +
          b.consensus.avgAwayGoals -
          (a.consensus.avgHomeGoals + a.consensus.avgAwayGoals)
        );
      })
      .slice(0, 6)
      .map((x) => ({
        ...x,
        reasonEn: `Derived BTTS: ${x.consensus.bttsYes ? "Yes" : "No"} from ${x.consensus.predictedScore} (${x.consensus.bttsAgentsYes}/5 agents score BTTS Yes).`,
        reasonHr: `Izvedeni BTTS: ${x.consensus.bttsYes ? "Da" : "Ne"} iz ${x.consensus.predictedScore} (${x.consensus.bttsAgentsYes}/5 agenata daje oba daju gol).`,
      }));
  }

  if (id === "low-scoring") {
    return [...items]
      .sort(
        (a, b) =>
          a.consensus.avgHomeGoals +
          a.consensus.avgAwayGoals -
          (b.consensus.avgHomeGoals + b.consensus.avgAwayGoals),
      )
      .slice(0, 6)
      .map((x) => ({
        ...x,
        reasonEn: `Lowest projected tempo: ${(x.consensus.avgHomeGoals + x.consensus.avgAwayGoals).toFixed(2)} avg goals across 5 agents (${x.consensus.predictedScore}).`,
        reasonHr: `Najniži projicirani tempo: ${(x.consensus.avgHomeGoals + x.consensus.avgAwayGoals).toFixed(2)} prosj. golova kod 5 agenata (${x.consensus.predictedScore}).`,
      }));
  }

  // disagreement / upset alert
  return [...items]
    .sort((a, b) => {
      if (a.consensus.agreementCount !== b.consensus.agreementCount) {
        return a.consensus.agreementCount - b.consensus.agreementCount;
      }
      return a.consensus.confidenceScore - b.consensus.confidenceScore;
    })
    .slice(0, 6)
    .map((x) => ({
      ...x,
      reasonEn: `Split panel: only ${x.consensus.agreementCount}/5 agree (${x.consensus.confidenceScore}% avg) — consider skipping or hedging.`,
      reasonHr: `Podijeljen panel: samo ${x.consensus.agreementCount}/5 se slaže (${x.consensus.confidenceScore}% prosjek) — rizik ili preskočiti.`,
    }));
}

function parseRecordTuple(raw?: string): { w: number; d: number; l: number; pts: number } | null {
  if (!raw) return null;
  const m = /(\d+)-(\d+)-(\d+)/.exec(raw);
  if (!m) return null;
  const w = Number(m[1]);
  const d = Number(m[2]);
  const l = Number(m[3]);
  if (![w, d, l].every(Number.isFinite)) return null;
  const ptsMatch = /\((\d+)\s*pts?\)/i.exec(raw);
  const pts = ptsMatch ? Number(ptsMatch[1]) : w * 3 + d;
  return { w, d, l, pts };
}

/**
 * Builds projected league standings from real ESPN records plus upcoming 5-agent consensus
 * expected points (3 * P(win) + 1 * P(draw)) and goal differences.
 */
export function buildProjectedLeagueTables(
  items: Array<{ fixture: Fixture; consensus: CouncilConsensus }>,
): Array<{ league: string; rows: ProjectedTableRow[] }> {
  const byLeague = new Map<string, Map<string, ProjectedTableRow>>();

  const ensureTeam = (league: string, team: string, record?: string) => {
    let table = byLeague.get(league);
    if (!table) {
      table = new Map<string, ProjectedTableRow>();
      byLeague.set(league, table);
    }
    let row = table.get(team);
    if (!row) {
      const rec = parseRecordTuple(record);
      row = {
        team,
        played: rec ? rec.w + rec.d + rec.l : 0,
        currentPts: rec ? rec.pts : 0,
        wins: rec?.w ?? 0,
        draws: rec?.d ?? 0,
        losses: rec?.l ?? 0,
        upcomingMatches: 0,
        projectedAddPts: 0,
        projectedTotalPts: rec ? rec.pts : 0,
        projectedAvgScoreDiff: 0,
        hasRealRecord: Boolean(rec),
      };
      table.set(team, row);
    } else if (!row.hasRealRecord && record) {
      const rec = parseRecordTuple(record);
      if (rec) {
        row.played = rec.w + rec.d + rec.l;
        row.currentPts = rec.pts;
        row.wins = rec.w;
        row.draws = rec.d;
        row.losses = rec.l;
        row.projectedTotalPts = rec.pts + row.projectedAddPts;
        row.hasRealRecord = true;
      }
    }
    return row;
  };

  for (const { fixture, consensus } of items) {
    const league = fixture.league || "Other";
    const home = ensureTeam(league, fixture.home, fixture.homeRecord);
    const away = ensureTeam(league, fixture.away, fixture.awayRecord);
    const homeXPts = 3 * consensus.homeProb + consensus.drawProb;
    const awayXPts = 3 * consensus.awayProb + consensus.drawProb;
    const gd = consensus.avgHomeGoals - consensus.avgAwayGoals;

    home.upcomingMatches++;
    home.projectedAddPts = round2(home.projectedAddPts + homeXPts);
    home.projectedTotalPts = round2(home.currentPts + home.projectedAddPts);
    home.projectedAvgScoreDiff = round2(home.projectedAvgScoreDiff + gd);

    away.upcomingMatches++;
    away.projectedAddPts = round2(away.projectedAddPts + awayXPts);
    away.projectedTotalPts = round2(away.currentPts + away.projectedAddPts);
    away.projectedAvgScoreDiff = round2(away.projectedAvgScoreDiff - gd);
  }

  return [...byLeague.entries()]
    .map(([league, table]) => ({
      league,
      rows: [...table.values()].sort((a, b) => {
        if (b.projectedTotalPts !== a.projectedTotalPts) {
          return b.projectedTotalPts - a.projectedTotalPts;
        }
        return b.projectedAvgScoreDiff - a.projectedAvgScoreDiff;
      }),
    }))
    .sort((a, b) => b.rows.length - a.rows.length);
}

/**
 * Extracts strict JSON from a raw LLM response (handles markdown fences or surrounding text).
 */
export function parseAgentJson(raw: string): {
  outcome: Outcome1X2;
  homeProb: number;
  drawProb: number;
  awayProb: number;
  predictedScore: string;
  confidence: number;
  reasoning: string;
  keyFactors: string[];
} | null {
  const cleaned = raw
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const o = parsed as Record<string, unknown>;
  const hp = Number(o["homeProb"]);
  const dp = Number(o["drawProb"]);
  const ap = Number(o["awayProb"]);
  if (![hp, dp, ap].every((n) => Number.isFinite(n) && n >= 0)) return null;
  const scale = hp + dp + ap > 2 ? 0.01 : 1;
  const [nh, nd, na] = normalizeTriplet(hp * scale, dp * scale, ap * scale);
  const rawScore = typeof o["score"] === "string" ? o["score"] : "";
  const sm = /(\d+)\s*[-–:]\s*(\d+)/.exec(rawScore);
  const predictedScore = sm ? `${sm[1]}–${sm[2]}` : "1–1";
  const outcomeRaw = typeof o["outcome"] === "string" ? o["outcome"].toUpperCase() : "";
  const outcome: Outcome1X2 =
    outcomeRaw === "1" || outcomeRaw === "X" || outcomeRaw === "2"
      ? outcomeRaw
      : pickOutcome(nh, nd, na);
  const confRaw = Number(o["confidence"]);
  const confidence = Number.isFinite(confRaw)
    ? Math.max(10, Math.min(99, Math.round(confRaw <= 1 ? confRaw * 100 : confRaw)))
    : Math.round(Math.max(nh, nd, na) * 100);
  const reasoning =
    typeof o["reasoning"] === "string" && o["reasoning"].trim()
      ? o["reasoning"].trim().slice(0, 420)
      : "Independent AI evaluation completed.";
  const keyFactors = Array.isArray(o["keyFactors"])
    ? o["keyFactors"]
        .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
        .map((x) => x.trim().slice(0, 48))
        .slice(0, 4)
    : [];
  return {
    outcome,
    homeProb: nh,
    drawProb: nd,
    awayProb: na,
    predictedScore,
    confidence,
    reasoning,
    keyFactors,
  };
}
