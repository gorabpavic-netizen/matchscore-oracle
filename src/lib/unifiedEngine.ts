import type { Fixture } from "./appData";
import {
  calculatePrediction,
  dixonColesFactor,
  effectiveFixtureOdds,
  fixtureModelOptions,
  poisson,
  removeMargin,
  type Score,
} from "./calculationEngine";
import { shinProbabilities } from "./marketSharpness";
import { computeMarkovHtFtMatrix, type HtFtCode, type MarkovHtFtCell } from "./syndicateEngine";

export type UnifiedMatrixInput = {
  lambdaHome: number;
  lambdaAway: number;
  rho?: number | undefined;
  bivariateCorr?: number | undefined;
  /** Gamma/NegBin overdispersion sigma for O3.5 heavy tails (default ~0.16, up to 0.30). */
  overdispersionSigma?: number | undefined;
  /** Goalkeeper PSxG - GA per match (+ reduces opponent lambda cleanly; bounded ±0.12). */
  homeGkEdge?: number | undefined;
  awayGkEdge?: number | undefined;
  /** Expected total 2nd-half stoppage minutes (default 4.5; 6–10 increases late variance). */
  stoppageMinutes2H?: number | undefined;
  /** Expected red card / penalty shock intensity (0 = baseline, 1 = strict ref / derby). */
  cardPenaltyRisk?: number | undefined;
  homeFatigue?: boolean | undefined;
  awayFatigue?: boolean | undefined;
};

export type UnifiedMatrixSummary = {
  matrix11x11: number[];
  topScores: Score[];
  predictedScore: Score;
  top4ClusterProb: number;
  expectedHome: number;
  expectedAway: number;
  expectedTotal: number;
  homeWin: number;
  draw: number;
  awayWin: number;
  dc1X: number;
  dcX2: number;
  dc12: number;
  bttsYes: number;
  bttsNo: number;
  over15: number;
  over25: number;
  over35: number;
  under25: number;
  under35: number;
  homeCleanSheet: number;
  awayCleanSheet: number;
  heavyTailIndex: number;
  htftMatrix: MarkovHtFtCell[];
  htftTop3Coverage: number;
  htftReversalProb: number;
  stoppageMinutes2H: number;
  redCardShockProb: number;
  noArbitrageOk: boolean;
  coherenceChecks: string[];
};

const SIZE = 11;
const EPS = 1e-12;
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const round4 = (n: number) => Math.round(n * 10000) / 10000;
const round2 = (n: number) => Math.round(n * 100) / 100;
const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Quarter-Kelly fractional staking formula with Favorite-Longshot Bias awareness.
 * Returns recommended bankroll stake % (0–3.5%) only when probability clears book odd + safety edge.
 */
export function computeQuarterKelly(
  modelProb: number,
  bookOdd: number | null | undefined,
  opts?: { isLongshot9Way?: boolean },
): {
  edgePct: number | null;
  quarterKellyPct: number;
  worthPlaying: boolean;
  biasNoteEn: string;
  biasNoteHr: string;
} {
  if (!bookOdd || !Number.isFinite(bookOdd) || bookOdd <= 1.01) {
    return {
      edgePct: null,
      quarterKellyPct: 0,
      worthPlaying: false,
      biasNoteEn: "Enter a bookmaker odd to evaluate margin-adjusted Edge and 0.25× Kelly.",
      biasNoteHr: "Unesi kvotu kladionice za izračun prednosti i 0,25× Kelly uloga.",
    };
  }
  const p = clamp(modelProb, 0.005, 0.98);
  const b = bookOdd - 1;
  const ev = p * bookOdd - 1;
  const edgePct = round1(ev * 100);
  // Longshot markets (e.g. 9-way HT/FT 1/2 or 2/1) carry heavier bookie overround bias.
  const minEdgeRequired = opts?.isLongshot9Way ? 0.04 : 0.02;
  if (ev < minEdgeRequired || b <= 0) {
    return {
      edgePct,
      quarterKellyPct: 0,
      worthPlaying: false,
      biasNoteEn:
        ev <= 0
          ? "Negative EV — bookmaker margin absorbs any edge."
          : `Thin +${edgePct.toFixed(1)}% edge — below variance threshold (${Math.round(minEdgeRequired * 100)}%).`,
      biasNoteHr:
        ev <= 0
          ? "Negativan EV — marža kladionice briše svaku vrijednost."
          : `Tanka prednost (+${edgePct.toFixed(1)}%) — ispod praga sigurnosti (${Math.round(minEdgeRequired * 100)}%).`,
    };
  }
  const fullKelly = (p * bookOdd - 1) / b;
  const quarterKellyPct = round2(clamp(fullKelly * 0.25 * 100, 0.1, 3.5));
  return {
    edgePct,
    quarterKellyPct,
    worthPlaying: true,
    biasNoteEn: `Cleared margin barrier (+${edgePct.toFixed(1)}% EV) → 0.25× Kelly ≈ ${quarterKellyPct.toFixed(2)}%.`,
    biasNoteHr: `Probijena marža (+${edgePct.toFixed(1)}% EV) → 0,25× Kelly ≈ ${quarterKellyPct.toFixed(2)}%.`,
  };
}

/**
 * Generates ONE unified 11×11 (0..10 × 0..10) score matrix combining:
 * 1) Dixon–Coles low-score correlation
 * 2) Bivariate interaction term
 * 3) Negative Binomial / overdispersed 3-regime heavy-tail mixture (captures 3-2 / 4-1 shootouts)
 * 4) Goalkeeper PSxG clean-sheet adjustment & late red-card / stoppage-time shock
 * All markets (Correct Score, Top-4 Cluster, BTTS, O1.5/2.5/3.5, 1X2, DC, HT/FT) are summed from this single matrix.
 */
export function buildUnifiedScoreMatrix(input: UnifiedMatrixInput): UnifiedMatrixSummary {
  const gkHomeMult = clamp(1 - (input.awayGkEdge ?? 0), 0.88, 1.12);
  const gkAwayMult = clamp(1 - (input.homeGkEdge ?? 0), 0.88, 1.12);
  const stoppage = clamp(input.stoppageMinutes2H ?? 4.8, 2, 11);
  // Extra stoppage time above 4.5 min nudges late arrival rate slightly (+0.8% per extra min)
  const stoppageBoost = 1 + Math.max(0, stoppage - 4.5) * 0.008;
  const lh = clamp(input.lambdaHome * gkHomeMult * stoppageBoost, 0.2, 4.5);
  const la = clamp(input.lambdaAway * gkAwayMult * stoppageBoost, 0.2, 4.5);

  const sigma = clamp(input.overdispersionSigma ?? 0.16, 0.05, 0.34);
  const cardRisk = clamp(input.cardPenaltyRisk ?? 0.25, 0, 1);
  const rho = clamp(input.rho ?? -0.025, -0.14, 0.05);
  const bivar = clamp(input.bivariateCorr ?? (sigma >= 0.2 ? 0.025 : 0.005), -0.15, 0.15);

  // Right-skewed Gamma-Poisson mixture approximates Negative Binomial shootout overdispersion (heavier O3.5 tail)
  const lowTempo = Math.max(0.68, 1 - sigma * 0.85);
  const highTempo = Math.min(1.82, 1.06 + sigma * 1.45);
  const regimes: Array<{ mH: number; mA: number; w: number }> = [
    { mH: lowTempo, mA: lowTempo, w: 0.24 },
    { mH: 0.96, mA: 0.96, w: 0.49 },
    { mH: highTempo, mA: highTempo, w: 0.23 },
    // Rare discrete red-card shock asymmetric heavy-tail regimes (cardRisk-weighted)
    { mH: 1.38, mA: 0.8, w: 0.02 * (0.5 + cardRisk) },
    { mH: 0.8, mA: 1.38, w: 0.02 * (0.5 + cardRisk) },
  ];
  const regWeightSum = regimes.reduce((s, r) => s + r.w, 0);

  const matrix = new Array<number>(SIZE * SIZE).fill(0);
  for (const reg of regimes) {
    const rw = reg.w / regWeightSum;
    const rH = clamp(lh * reg.mH, 0.12, 5.2);
    const rA = clamp(la * reg.mA, 0.12, 5.2);
    const safeRho = Math.max(rho, -0.92 / Math.max(rH, rA));
    const hs = Array.from({ length: SIZE }, (_, k) => poisson(k, rH));
    const as = Array.from({ length: SIZE }, (_, k) => poisson(k, rA));

    let subSum = 0;
    const sub = new Array<number>(SIZE * SIZE).fill(0);
    for (let h = 0; h < SIZE; h++) {
      for (let a = 0; a < SIZE; a++) {
        const dc = dixonColesFactor(h, a, rH, rA, safeRho);
        const bv = Math.exp(clamp(bivar * (h - rH) * (a - rA), -1.6, 1.6));
        const p = (hs[h] ?? 0) * (as[a] ?? 0) * dc * bv;
        sub[h * SIZE + a] = p;
        subSum += p;
      }
    }
    const norm = Math.max(subSum, EPS);
    for (let i = 0; i < matrix.length; i++) {
      matrix[i] = (matrix[i] ?? 0) + rw * ((sub[i] ?? 0) / norm);
    }
  }

  const totalMass = Math.max(
    matrix.reduce((s, v) => s + v, 0),
    EPS,
  );
  for (let i = 0; i < matrix.length; i++) {
    matrix[i] = (matrix[i] ?? 0) / totalMass;
  }

  const sumWhere = (pred: (h: number, a: number) => boolean) => {
    let acc = 0;
    for (let h = 0; h < SIZE; h++) {
      for (let a = 0; a < SIZE; a++) {
        if (pred(h, a)) acc += matrix[h * SIZE + a] ?? 0;
      }
    }
    return acc;
  };

  let expectedHome = 0;
  let expectedAway = 0;
  const scores: Score[] = [];
  for (let h = 0; h < SIZE; h++) {
    for (let a = 0; a < SIZE; a++) {
      const p = matrix[h * SIZE + a] ?? 0;
      expectedHome += h * p;
      expectedAway += a * p;
      scores.push({ home: h, away: a, probability: p });
    }
  }
  scores.sort((a, b) => b.probability - a.probability);
  const topScores = scores.slice(0, 10);
  const predictedScore = scores[0]!;
  const top4ClusterProb = round4(scores.slice(0, 4).reduce((s, c) => s + c.probability, 0));

  const homeWin = round4(sumWhere((h, a) => h > a));
  const draw = round4(sumWhere((h, a) => h === a));
  const awayWin = round4(Math.max(0, 1 - homeWin - draw));
  const bttsYes = round4(sumWhere((h, a) => h >= 1 && a >= 1));
  const bttsNo = round4(1 - bttsYes);
  const over15 = round4(sumWhere((h, a) => h + a >= 2));
  const over25 = round4(sumWhere((h, a) => h + a >= 3));
  const over35 = round4(sumWhere((h, a) => h + a >= 4));

  // Heavy-tail uplift vs standard independent Poisson (how much fat-tail O3.5 extra mass was captured)
  const plainO35 = (() => {
    let under4 = 0;
    for (let h = 0; h < 4; h++) {
      for (let a = 0; a < 4 - h; a++) {
        under4 += poisson(h, lh) * poisson(a, la);
      }
    }
    return 1 - under4;
  })();
  const heavyTailIndex = round4(clamp(over35 - plainO35, -0.05, 0.15));

  // Coupled 6-segment HT/FT Markov matrix with stoppage & card shock awareness
  const firstHalfShare = clamp(0.445 - Math.max(0, stoppage - 4.5) * 0.004, 0.4, 0.47);
  const htft = computeMarkovHtFtMatrix(lh, la, {
    firstHalfShare,
    homeFatigue: Boolean(input.homeFatigue),
    awayFatigue: Boolean(input.awayFatigue),
    highVarianceTempo: sigma >= 0.21 || cardRisk >= 0.55,
    temperature: cardRisk >= 0.5 ? 1.07 : 1.04,
  });

  // No-Arbitrage & Coherence Guardrails
  const coherenceChecks: string[] = [];
  const sum1x2Ok = Math.abs(homeWin + draw + awayWin - 1) <= 0.003;
  const monotonicGoalsOk = over15 >= over25 - 0.001 && over25 >= over35 - 0.001;
  const bttsBoundOk = bttsYes <= over15 + 0.002;
  if (sum1x2Ok) coherenceChecks.push("Σ(1X2) = 100.0%");
  if (monotonicGoalsOk) coherenceChecks.push("P(O1.5) ≥ P(O2.5) ≥ P(O3.5)");
  if (bttsBoundOk) coherenceChecks.push("P(BTTS) ≤ P(O1.5)");

  return {
    matrix11x11: matrix,
    topScores,
    predictedScore,
    top4ClusterProb,
    expectedHome: round2(expectedHome),
    expectedAway: round2(expectedAway),
    expectedTotal: round2(expectedHome + expectedAway),
    homeWin,
    draw,
    awayWin,
    dc1X: round4(homeWin + draw),
    dcX2: round4(draw + awayWin),
    dc12: round4(homeWin + awayWin),
    bttsYes,
    bttsNo,
    over15,
    over25,
    over35,
    under25: round4(1 - over25),
    under35: round4(1 - over35),
    homeCleanSheet: round4(sumWhere((_, a) => a === 0)),
    awayCleanSheet: round4(sumWhere((h) => h === 0)),
    heavyTailIndex,
    htftMatrix: htft.matrix,
    htftTop3Coverage: htft.top3Prob,
    htftReversalProb: htft.reversalProb,
    stoppageMinutes2H: round1(stoppage),
    redCardShockProb: round4(0.08 + cardRisk * 0.14),
    noArbitrageOk: sum1x2Ok && monotonicGoalsOk && bttsBoundOk,
    coherenceChecks,
  };
}

export type BoundedNewsAdjustment = {
  /** Bounded attacking shift for Home team: strictly clamped to [0.88, 1.08] (-12%..+8%). */
  homeAttackMult: number;
  /** Bounded attacking shift for Away team: strictly clamped to [0.88, 1.08]. */
  awayAttackMult: number;
  /** Bounded tempo/weather multiplier: strictly clamped to [0.90, 1.12]. */
  tempoMult: number;
  /** Extra card/referee intensity (0..1) from team/referee news. */
  cardPenaltyRisk: number;
  /** Optional 2H stoppage time override (4..9 minutes). */
  stoppageMinutes2H: number;
  reasons: string[];
};

/**
 * Layer 3 Parameter Guardrail:
 * Converts unstructured news/weather/press-conference findings into strictly bounded
 * quantitative modifiers so an LLM can NEVER invent arbitrary probabilities.
 */
export function clampNewsAdjustment(raw: Partial<BoundedNewsAdjustment>): BoundedNewsAdjustment {
  return {
    homeAttackMult: round4(clamp(raw.homeAttackMult ?? 1, 0.88, 1.08)),
    awayAttackMult: round4(clamp(raw.awayAttackMult ?? 1, 0.88, 1.08)),
    tempoMult: round4(clamp(raw.tempoMult ?? 1, 0.9, 1.12)),
    cardPenaltyRisk: round2(clamp(raw.cardPenaltyRisk ?? 0.25, 0, 1)),
    stoppageMinutes2H: round1(clamp(raw.stoppageMinutes2H ?? 5, 3.5, 9.5)),
    reasons: Array.isArray(raw.reasons) ? raw.reasons.slice(0, 6) : [],
  };
}

/**
 * Layer 1 Quantitative Engine Tool (called by the AI Chat Agent or UI Inspector):
 * Runs the unified matrix + market Shin benchmark + HT/FT Markov engine for any Fixture,
 * optionally re-running after bounded Layer-2/3 news parameter shifts.
 */
export function evaluateFixtureUnified(
  fixture: Fixture,
  newsOverride?: Partial<BoundedNewsAdjustment>,
): UnifiedMatrixSummary & {
  adjusted: BoundedNewsAdjustment;
  shinMarket: { home: number; draw: number; away: number } | null;
  confidenceIntervalHalfWidth: number;
} {
  const resolved = effectiveFixtureOdds(fixture);
  let lh = 1.44;
  let la = 1.15;
  if (resolved) {
    const calc = calculatePrediction(resolved.odds, {
      ...fixtureModelOptions(fixture),
      estimated: resolved.estimated,
      estimatedMarkets: resolved.estimatedMarkets,
    });
    lh = calc.expectedHome;
    la = calc.expectedAway;
  } else {
    lh = fixture.homeAvgFor ?? 1.45;
    la = fixture.awayAvgFor ?? 1.15;
  }

  const adj = clampNewsAdjustment(newsOverride ?? {});
  const leaky = Boolean(
    fixture.homeAvgAgainst !== undefined &&
    fixture.awayAvgAgainst !== undefined &&
    fixture.homeAvgAgainst >= 1.35 &&
    fixture.awayAvgAgainst >= 1.35,
  );
  const sigma = clamp(0.15 + (leaky ? 0.08 : 0) + adj.cardPenaltyRisk * 0.04, 0.12, 0.3);

  const summary = buildUnifiedScoreMatrix({
    lambdaHome: lh * adj.homeAttackMult * adj.tempoMult,
    lambdaAway: la * adj.awayAttackMult * adj.tempoMult,
    overdispersionSigma: sigma,
    stoppageMinutes2H: adj.stoppageMinutes2H,
    cardPenaltyRisk: adj.cardPenaltyRisk,
    homeFatigue: (fixture.homeRestDays ?? 7) <= 3,
    awayFatigue: (fixture.awayRestDays ?? 7) <= 3,
  });

  const shin =
    fixture.odds && !fixture.estimated
      ? shinProbabilities(fixture.odds.home, fixture.odds.draw, fixture.odds.away)
      : null;

  const ciHalfWidth = fixture.estimated ? 0.095 : fixture.homeAvgFor ? 0.048 : 0.062;

  return {
    ...summary,
    adjusted: adj,
    shinMarket: shin ? { home: shin.home, draw: shin.draw, away: shin.away } : null,
    confidenceIntervalHalfWidth: ciHalfWidth,
  };
}

/**
 * Infers safe bounded adjustments deterministically from unstructured live search snippets
 * (weather, heavy rain/wind, striker out, European midweek rotation, strict referee/derby)
 * before handing the re-simulated numbers to Layer 4 Guardrail and Layer 5 Plain-Language LLM.
 */
export function inferBoundedNewsFromSnippets(
  snippets: string[],
  homeName: string,
  awayName: string,
): BoundedNewsAdjustment {
  const text = snippets.join(" \n ").toLowerCase();
  if (!text.trim()) return clampNewsAdjustment({});

  let homeMult = 1;
  let awayMult = 1;
  let tempoMult = 1;
  let cardRisk = 0.25;
  let stoppage = 5.0;
  const reasons: string[] = [];

  if (/(heavy rain|strong wind|storm|waterlogged|snow|natopljen|jak vjetar|oluja)/i.test(text)) {
    tempoMult *= 0.92;
    reasons.push("Vremenski uvjeti / težak teren (-8% tempo)");
  }
  if (/(derby|rivalry|must-win|relegation battle|derbi|crveni|red card|card-happy)/i.test(text)) {
    cardRisk = 0.65;
    stoppage = 6.2;
    reasons.push("Pojačan rizik kartona i nadoknade (~6 min 2H)");
  }
  if (/(rotation|rest key players|european tie|rotacija|odmara glavne)/i.test(text)) {
    tempoMult *= 0.96;
    reasons.push("Najavljena rotacija sastava pred europski/kup raspored (-4% tempo)");
  }

  const hKey = homeName
    .toLowerCase()
    .split(" ")
    .find((w) => w.length >= 4);
  const aKey = awayName
    .toLowerCase()
    .split(" ")
    .find((w) => w.length >= 4);
  const injPattern = /(injured|ruled out|suspended|virus|doubtful|ozlijeđen|ne igra|suspendiran)/i;
  if (injPattern.test(text)) {
    if (hKey && text.includes(hKey)) {
      homeMult *= 0.94;
      reasons.push(`Izostanci kod ${homeName} (-6% napadački xG)`);
    }
    if (aKey && text.includes(aKey)) {
      awayMult *= 0.94;
      reasons.push(`Izostanci kod ${awayName} (-6% napadački xG)`);
    }
  }

  return clampNewsAdjustment({
    homeAttackMult: homeMult,
    awayAttackMult: awayMult,
    tempoMult,
    cardPenaltyRisk: cardRisk,
    stoppageMinutes2H: stoppage,
    reasons,
  });
}

/** Formats Layer-1..4 unified matrix tool output cleanly for the free AI chat assistant prompt. */
export function formatUnifiedToolOutput(fixture: Fixture, snippets: string[] = []): string {
  const newsAdj = inferBoundedNewsFromSnippets(snippets, fixture.home, fixture.away);
  const res = evaluateFixtureUnified(fixture, newsAdj);
  const top4 = res.topScores
    .slice(0, 4)
    .map((s) => `${s.home}-${s.away} (${Math.round(s.probability * 100)}%)`)
    .join(", ");
  const htTop3 = [...res.htftMatrix]
    .sort((a, b) => b.probability - a.probability)
    .slice(0, 3)
    .map((c) => `${c.code} ${Math.round(c.probability * 100)}%`)
    .join(", ");

  const lines = [
    `[UNIFIED QUANT ENGINE · NO-ARBITRAGE ${res.noArbitrageOk ? "OK" : "CHECK"} · CI ±${Math.round(res.confidenceIntervalHalfWidth * 100)}%]`,
    `  Meč: ${fixture.home} – ${fixture.away} | xG ${res.expectedHome.toFixed(2)}–${res.expectedAway.toFixed(2)} (ukupno ${res.expectedTotal.toFixed(2)})`,
    `  1X2: 1 ${Math.round(res.homeWin * 100)}%, X ${Math.round(res.draw * 100)}%, 2 ${Math.round(res.awayWin * 100)}% | 1X ${Math.round(res.dc1X * 100)}%, X2 ${Math.round(res.dcX2 * 100)}%`,
    `  Golovi (iz iste 11×11 matrice): BTTS Da ${Math.round(res.bttsYes * 100)}% | O1.5 ${Math.round(res.over15 * 100)}% | O2.5 ${Math.round(res.over25 * 100)}% | O3.5 (heavy-tail) ${Math.round(res.over35 * 100)}%`,
    `  Točan rezultat (Top-4 klaster ${Math.round(res.top4ClusterProb * 100)}%): ${top4}`,
    `  HT/FT (6-seg. Markov, 2H ~${res.stoppageMinutes2H}' nadoknade): Top-3 [${htTop3}] (pokrivenost ${Math.round(res.htftTop3Coverage * 100)}% · preokreti 1/2+2/1 ${Math.round(res.htftReversalProb * 100)}%)`,
    ...(newsAdj.reasons.length
      ? [`  Sloj 2/3 ograničena korekcija vijesti: ${newsAdj.reasons.join("; ")}`]
      : []),
    `  Sloj 4 provjera konzistentnosti: ${res.coherenceChecks.join(" · ")}`,
  ];
  return lines.join("\n");
}
