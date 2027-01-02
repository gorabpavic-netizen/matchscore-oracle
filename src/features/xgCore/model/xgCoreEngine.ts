import {
  DEFAULT_HUMAN_FACTOR,
  type BoxscoreStats,
  type CategorizedGame,
  type ExactScoreAdvice,
  type ExactScoreCell,
  type FourMatchBuckets,
  type GoalRegimeInfo,
  type HistoricalTeamResult,
  type HumanFactorAdjustment,
  type MatchAnomaly,
  type MotivationLevel,
  type PoissonScoreMatrixResult,
  type PrimaryPick,
  type StreakKind,
  type TeamStreakItem,
  type ValueBetComparison,
  type XgCoreMatchAnalysis,
  type XgCoreRawMatch,
  type XgCoreRawOdds,
} from "./types";

export const XG_CORE_MIN_DATE = "2026-01-01";
export const ZAGREB_TZ = "Europe/Zagreb";

export function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function formatZagrebDate(dateInput: Date | string): string {
  const dt = typeof dateInput === "string" ? new Date(dateInput) : dateInput;
  if (!Number.isFinite(dt.getTime())) return XG_CORE_MIN_DATE;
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

export function americanToDecimal(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  const str = String(raw).trim().toUpperCase();
  if (!str) return null;
  if (str === "EVEN" || str === "EV") return 2.0;
  const num = Number(str.replace(/[^\d.+-]/g, ""));
  if (!Number.isFinite(num) || num === 0) return null;
  if (num > 0) return Number((1 + num / 100).toFixed(2));
  return Number((1 + 100 / Math.abs(num)).toFixed(2));
}

/**
 * Estimates proxy xG from real ESPN boxscore shooting statistics when official Opta xG is absent.
 */
export function computeProxyXg(stats: BoxscoreStats): number | null {
  if (stats.totalShots === null && stats.shotsOnTarget === null) return null;
  const sot = Math.max(0, stats.shotsOnTarget ?? 0);
  const total = Math.max(sot, stats.totalShots ?? sot);
  const offTarget = Math.max(0, total - sot);
  const corners = Math.max(0, stats.wonCorners ?? 0);
  const pens = Math.max(0, stats.penaltyKickShots ?? 0);
  // Empirical shooting value approximation: SOT ~0.27, off-target ~0.055, corner ~0.028, pen ~0.76
  const nonPenSot = Math.max(0, sot - pens);
  const raw = nonPenSot * 0.27 + offTarget * 0.055 + corners * 0.028 + pens * 0.76;
  return Number(clamp(raw, 0.08, 5.2).toFixed(2));
}

function parseWinPctFromRecord(rec: string | null): number {
  if (!rec) return 0.5;
  const parts = rec.split("-").map((x) => Number(x.trim()));
  const w = parts[0] ?? 0;
  const d = parts[1] ?? 0;
  const l = parts[2] ?? 0;
  const n = w + d + l;
  if (!Number.isFinite(n) || n <= 0) return 0.5;
  return clamp((w + 0.5 * d) / n, 0.1, 0.9);
}

function competitionWeight(label: string): number {
  const low = label.toLowerCase();
  if (
    low.includes("champions") ||
    low.includes("premier") ||
    low.includes("liga") ||
    low.includes("serie a") ||
    low.includes("bundesliga")
  ) {
    return 1.1;
  }
  if (low.includes("friendly") || low.includes("prijatelj")) return 0.55;
  if (low.includes("cup") || low.includes("kup")) return 0.88;
  return 1.0;
}

/**
 * Step 1 + Step 2: Categorizes historical matches into 4 buckets and assigns neural-style weights
 * based on date recency (35-day half-life), competition prestige, and opponent quality.
 */
export function categorizeFourBuckets(match: XgCoreRawMatch): FourMatchBuckets {
  const refMs = new Date(match.kickoffIso).getTime();
  const homeTier = parseWinPctFromRecord(match.homeRecord);
  const awayTier = parseWinPctFromRecord(match.awayRecord);

  const decorate = (
    g: XgCoreRawMatch["homeGamesRaw"][number],
    targetTier: number,
  ): CategorizedGame => {
    const gMs = new Date(g.dateIso).getTime();
    const ageDays =
      Number.isFinite(gMs) && Number.isFinite(refMs) ? Math.max(1, (refMs - gMs) / 86_400_000) : 21;
    const recencyW = Math.pow(0.5, ageDays / 35);
    const compW = competitionWeight(g.competitionLabel);
    const xgBonus = g.proxyXgFor !== null && g.proxyXgAgainst !== null ? 1.18 : 1.0;
    const weight = Number(clamp(recencyW * compW * xgBonus, 0.08, 1.4).toFixed(3));
    const estimatedOppTier =
      g.goalsFor - g.goalsAgainst >= 2 ? 0.35 : g.goalsAgainst - g.goalsFor >= 2 ? 0.72 : 0.5;
    return {
      id: g.id,
      dateIso: g.dateIso,
      dateZagreb: formatZagrebDate(g.dateIso),
      opponentName: g.opponentName,
      isHome: g.isHome,
      goalsFor: g.goalsFor,
      goalsAgainst: g.goalsAgainst,
      proxyXgFor: g.proxyXgFor,
      proxyXgAgainst: g.proxyXgAgainst,
      weight,
      competitionLabel: g.competitionLabel,
      tierDiff: Number(Math.abs(estimatedOppTier - targetTier).toFixed(2)),
    };
  };

  const homeDecorated = match.homeGamesRaw.map((g) => decorate(g, awayTier));
  const awayDecorated = match.awayGamesRaw.map((g) => decorate(g, homeTier));

  const homeAtHome = homeDecorated.filter((g) => g.isHome).slice(0, 6);
  const awayAtAway = awayDecorated.filter((g) => !g.isHome).slice(0, 6);

  const h2h: CategorizedGame[] = match.h2hRaw.slice(0, 6).map((g) => {
    const gMs = new Date(g.dateIso).getTime();
    const ageDays =
      Number.isFinite(gMs) && Number.isFinite(refMs)
        ? Math.max(1, (refMs - gMs) / 86_400_000)
        : 120;
    return {
      id: g.id,
      dateIso: g.dateIso,
      dateZagreb: formatZagrebDate(g.dateIso),
      opponentName: g.opponentName,
      isHome: g.isHome,
      goalsFor: g.goalsFor,
      goalsAgainst: g.goalsAgainst,
      proxyXgFor: null,
      proxyXgAgainst: null,
      weight: Number(clamp(Math.pow(0.5, ageDays / 180) * 1.05, 0.15, 1.1).toFixed(3)),
      competitionLabel: g.competitionLabel,
      tierDiff: 0,
    };
  });

  const similarTier = [...homeDecorated, ...awayDecorated]
    .sort((a, b) => a.tierDiff - b.tierDiff || b.weight - a.weight)
    .slice(0, 6);

  return {
    homeAtHome: homeAtHome.length > 0 ? homeAtHome : homeDecorated.slice(0, 4),
    awayAtAway: awayAtAway.length > 0 ? awayAtAway : awayDecorated.slice(0, 4),
    h2h,
    similarTier,
  };
}

function weightedBucketAverages(
  games: CategorizedGame[],
  priorFor: number,
  priorAg: number,
  shrink = 2.5,
): { atk: number; def: number; wSum: number } {
  let wSum = 0;
  let wFor = 0;
  let wAg = 0;
  for (const g of games) {
    // Neural-style blend of actual goals (60%) and proxy xG (40%) when xG exists
    const effFor = g.proxyXgFor !== null ? g.goalsFor * 0.55 + g.proxyXgFor * 0.45 : g.goalsFor;
    const effAg =
      g.proxyXgAgainst !== null ? g.goalsAgainst * 0.55 + g.proxyXgAgainst * 0.45 : g.goalsAgainst;
    wSum += g.weight;
    wFor += g.weight * effFor;
    wAg += g.weight * effAg;
  }
  return {
    atk: (wFor + shrink * priorFor) / (wSum + shrink),
    def: (wAg + shrink * priorAg) / (wSum + shrink),
    wSum,
  };
}

export function devigThreeWay(
  homeOdd: number | null,
  drawOdd: number | null,
  awayOdd: number | null,
): { home: number; draw: number; away: number } | null {
  if (!homeOdd || !drawOdd || !awayOdd || homeOdd <= 1.01 || drawOdd <= 1.01 || awayOdd <= 1.01) {
    return null;
  }
  const pH = 1 / homeOdd;
  const pD = 1 / drawOdd;
  const pA = 1 / awayOdd;
  const s = pH + pD + pA;
  return s > 0 ? { home: pH / s, draw: pD / s, away: pA / s } : null;
}

export function devigTwoWay(
  oddA: number | null,
  oddB: number | null,
): { a: number; b: number } | null {
  if (!oddA || !oddB || oddA <= 1.01 || oddB <= 1.01) return null;
  const pA = 1 / oddA;
  const pB = 1 / oddB;
  const s = pA + pB;
  return s > 0 ? { a: pA / s, b: pB / s } : null;
}

function poissonPmf(lambda: number, maxK: number): number[] {
  const safe = clamp(lambda, 0.05, 7.5);
  const out = new Array<number>(maxK + 1).fill(0);
  out[0] = Math.exp(-safe);
  for (let k = 1; k <= maxK; k += 1) {
    out[k] = (out[k - 1] ?? 0) * (safe / k);
  }
  const sum = out.reduce((a, b) => a + b, 0);
  return sum > 0 ? out.map((v) => v / sum) : out;
}

function dixonColesTau(h: number, a: number, lh: number, la: number, rho: number): number {
  if (h === 0 && a === 0) return clamp(1 - lh * la * rho, 0.5, 1.5);
  if (h === 0 && a === 1) return clamp(1 + lh * rho, 0.5, 1.5);
  if (h === 1 && a === 0) return clamp(1 + la * rho, 0.5, 1.5);
  if (h === 1 && a === 1) return clamp(1 - rho, 0.5, 1.5);
  return 1;
}

function motivationMultiplier(level: MotivationLevel): number {
  if (level === "high") return 1.08;
  if (level === "low") return 0.9;
  return 1.0;
}

/**
 * Step 3: Applies human factor adjustments (injuries, suspensions, motivation, momentum).
 */
export function applyHumanFactor(
  baseLh: number,
  baseLa: number,
  factor: HumanFactorAdjustment,
): { lambdaHome: number; lambdaAway: number } {
  const hInj = 1 - clamp(factor.homeInjuryPenaltyPct, 0, 30) / 100;
  const aInj = 1 - clamp(factor.awayInjuryPenaltyPct, 0, 30) / 100;
  const hMot = motivationMultiplier(factor.homeMotivation);
  const aMot = motivationMultiplier(factor.awayMotivation);
  const hMom = 1 + clamp(factor.homeMomentumPct, -15, 15) / 100;
  const aMom = 1 + clamp(factor.awayMomentumPct, -15, 15) / 100;

  // Missing attackers reduce own xG; missing defenders slightly lift opponent xG
  const lh = clamp(baseLh * hInj * hMot * hMom * (1 + (1 - aInj) * 0.35), 0.25, 4.5);
  const la = clamp(baseLa * aInj * aMot * aMom * (1 + (1 - hInj) * 0.35), 0.2, 4.0);
  return {
    lambdaHome: Number(lh.toFixed(2)),
    lambdaAway: Number(la.toFixed(2)),
  };
}

function overProbForLine(matrix: PoissonScoreMatrixResult, line: number): number | null {
  if (Math.abs(line - 1.5) < 0.05) return matrix.over15;
  if (Math.abs(line - 2.5) < 0.05) return matrix.over25;
  if (Math.abs(line - 3.5) < 0.05) return matrix.over35;
  if (Math.abs(line - 4.5) < 0.05) return matrix.over45;
  return null;
}

/**
 * Step 4: Full bivariate Dixon-Coles Poisson distribution matrix (0..7 x 0..7, UI exposes 0..5 x 0..5).
 */
export function buildPoissonScoreMatrix(
  lambdaHome: number,
  lambdaAway: number,
  rho = -0.025,
): PoissonScoreMatrixResult {
  const MAX_CALC = 7;
  const pH = poissonPmf(lambdaHome, MAX_CALC);
  const pA = poissonPmf(lambdaAway, MAX_CALC);

  const raw: number[][] = [];
  let sum = 0;
  for (let h = 0; h <= MAX_CALC; h += 1) {
    const row: number[] = [];
    for (let a = 0; a <= MAX_CALC; a += 1) {
      const val = (pH[h] ?? 0) * (pA[a] ?? 0) * dixonColesTau(h, a, lambdaHome, lambdaAway, rho);
      row.push(val);
      sum += val;
    }
    raw.push(row);
  }

  const allCells: ExactScoreCell[] = [];
  const grid: number[][] = [];
  let homeWin = 0;
  let draw = 0;
  let awayWin = 0;
  let over15 = 0;
  let over25 = 0;
  let over35 = 0;
  let over45 = 0;
  let bttsYes = 0;
  let ahMinus15 = 0;
  let ahMinus05 = 0;
  let ahPlus05 = 0;
  let ahPlus15 = 0;

  for (let h = 0; h <= MAX_CALC; h += 1) {
    const gRow: number[] = [];
    for (let a = 0; a <= MAX_CALC; a += 1) {
      const p = (raw[h]?.[a] ?? 0) / (sum || 1);
      if (h <= 5 && a <= 5) gRow.push(Number(p.toFixed(4)));
      const tot = h + a;
      const diff = h - a;
      if (diff > 0) homeWin += p;
      else if (diff === 0) draw += p;
      else awayWin += p;
      if (tot >= 2) over15 += p;
      if (tot >= 3) over25 += p;
      if (tot >= 4) over35 += p;
      if (tot >= 5) over45 += p;
      if (h >= 1 && a >= 1) bttsYes += p;
      if (diff > 1.5) ahMinus15 += p;
      if (diff > 0.5) ahMinus05 += p;
      if (diff > -0.5) ahPlus05 += p;
      if (diff > -1.5) ahPlus15 += p;
      allCells.push({
        home: h,
        away: a,
        score: `${h}:${a}`,
        prob: Number(p.toFixed(4)),
        fairOdd: Number(clamp(1 / Math.max(0.01, p), 1.05, 80).toFixed(2)),
      });
    }
    if (h <= 5) grid.push(gRow);
  }

  allCells.sort((x, y) => y.prob - x.prob);
  const topScores = allCells.slice(0, 8);
  const pureModalScore = topScores[0] ?? {
    home: 1,
    away: 1,
    score: "1:1",
    prob: 0.12,
    fairOdd: 8.33,
  };

  // Independent Poisson's raw mode is floor(λ), which artificially collapses most league matches
  // onto 1:1 (or 1:0/2:1) regardless of total expected goals (1.8 vs 4.0) or clean-sheet probability.
  // Pick a deterministic, expected-goal- & BTTS-coherent exact score aligned with the favored 1X2
  // outcome, while exposing the untouched Poisson probability matrix, topScores, and pureModalScore.
  const expectedTotal = Number((lambdaHome + lambdaAway).toFixed(2));
  let predictedOutcome: "1" | "X" | "2" = "X";
  if (homeWin >= awayWin + 0.09 && homeWin >= 0.41) {
    predictedOutcome = "1";
  } else if (awayWin >= homeWin + 0.09 && awayWin >= 0.41) {
    predictedOutcome = "2";
  }

  let targetH = pureModalScore.home;
  let targetA = pureModalScore.away;

  if (predictedOutcome === "X") {
    if (expectedTotal < 2.15) {
      targetH = 0;
      targetA = 0;
    } else if (expectedTotal >= 3.2 || (expectedTotal >= 3.02 && bttsYes >= 0.6)) {
      targetH = 2;
      targetA = 2;
    } else {
      targetH = 1;
      targetA = 1;
    }
  } else if (predictedOutcome === "1") {
    let h = Math.round(lambdaHome);
    let a = Math.round(lambdaAway);
    // Clean-sheet awareness: when underdog λ < 1.02 and BTTS < 55%, P(0) rivals/exceeds P(1)
    if (a === 1 && lambdaAway < 1.02 && bttsYes < 0.55) a = 0;
    // Dominant attacking output (λ >= 2.20, clear xG margin >= 1.0) supports 3-goal ceiling
    if (h === 2 && lambdaHome >= 2.2 && lambdaHome - lambdaAway >= 1.0) h = 3;
    if (h <= a) {
      if (expectedTotal < 2.6 && a > 0) {
        a = Math.max(0, h - 1);
      } else {
        h = a + 1;
      }
    }
    if (h <= a) h = a + 1;
    targetH = clamp(h, 1, 5);
    targetA = clamp(a, 0, 4);
  } else {
    let h = Math.round(lambdaHome);
    let a = Math.round(lambdaAway);
    if (h === 1 && lambdaHome < 1.02 && bttsYes < 0.55) h = 0;
    if (a === 2 && lambdaAway >= 2.2 && lambdaAway - lambdaHome >= 1.0) a = 3;
    if (a <= h) {
      if (expectedTotal < 2.6 && h > 0) {
        h = Math.max(0, a - 1);
      } else {
        a = h + 1;
      }
    }
    if (a <= h) a = h + 1;
    targetA = clamp(a, 1, 5);
    targetH = clamp(h, 0, 4);
  }

  const pickedCell = allCells.find((c) => c.home === targetH && c.away === targetA);
  const topScore = pickedCell ?? pureModalScore;

  return {
    lambdaHome,
    lambdaAway,
    expectedTotal,
    predictedOutcome,
    topScore,
    pureModalScore,
    topScores,
    grid,
    homeWin: Number(homeWin.toFixed(4)),
    draw: Number(draw.toFixed(4)),
    awayWin: Number(awayWin.toFixed(4)),
    over15: Number(over15.toFixed(4)),
    under15: Number((1 - over15).toFixed(4)),
    over25: Number(over25.toFixed(4)),
    under25: Number((1 - over25).toFixed(4)),
    over35: Number(over35.toFixed(4)),
    under35: Number((1 - over35).toFixed(4)),
    over45: Number(over45.toFixed(4)),
    under45: Number((1 - over45).toFixed(4)),
    bttsYes: Number(bttsYes.toFixed(4)),
    bttsNo: Number((1 - bttsYes).toFixed(4)),
    ahMinus15: Number(ahMinus15.toFixed(4)),
    ahMinus05: Number(ahMinus05.toFixed(4)),
    ahPlus05: Number(ahPlus05.toFixed(4)),
    ahPlus15: Number(ahPlus15.toFixed(4)),
  };
}

function fitLambdasFromOdds(
  targetH: number,
  targetD: number,
  targetA: number,
  overLine: number | null,
  targetOver: number | null,
): { lh: number; la: number } {
  const lineBoost =
    overLine !== null && targetOver !== null
      ? (overLine - 2.5) * 0.45 + (targetOver - 0.5) * 0.4
      : 0;
  let lh = clamp(1.45 + lineBoost * 0.55 + (targetH - targetA) * 1.25, 0.35, 3.8);
  let la = clamp(1.16 + lineBoost * 0.45 + (targetA - targetH) * 1.2, 0.3, 3.4);
  const err = (x: number, y: number): number => {
    const m = buildPoissonScoreMatrix(x, y);
    let e = (m.homeWin - targetH) ** 2 + (m.draw - targetD) ** 2 + (m.awayWin - targetA) ** 2;
    if (overLine !== null && targetOver !== null) {
      const modelOver = overProbForLine(m, overLine);
      if (modelOver !== null) {
        e += (modelOver - targetOver) ** 2 * 1.4;
      }
    }
    return e;
  };
  let best = err(lh, la);
  for (const step of [0.4, 0.18, 0.08, 0.03]) {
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
        const nx = clamp(lh + dx, 0.25, 4.4);
        const ny = clamp(la + dy, 0.2, 4.0);
        const ne = err(nx, ny);
        if (ne < best - 1e-7) {
          lh = nx;
          la = ny;
          best = ne;
          moved = true;
        }
      }
      if (!moved) break;
    }
  }
  return { lh, la };
}

/**
 * Own probabilities vs Bookmaker odds with Value Bet detection (edge >= 5%) & 1-5% Kelly stake.
 */
export function evaluateValueBets(
  matrix: PoissonScoreMatrixResult,
  odds: XgCoreRawOdds,
): ValueBetComparison[] {
  const activeLine =
    odds.overLine !== null && overProbForLine(matrix, odds.overLine) !== null ? odds.overLine : 2.5;
  const lineStr = activeLine.toFixed(1);
  const modelOver = overProbForLine(matrix, activeLine) ?? matrix.over25;
  const modelUnder = Number((1 - modelOver).toFixed(4));
  const matchesOfferedLine = odds.overLine !== null && Math.abs(odds.overLine - activeLine) < 0.05;

  const items: Array<{
    key: string;
    labelHr: string;
    labelEn: string;
    prob: number;
    bookOdd: number | null;
  }> = [
    {
      key: "1",
      labelHr: "1 (Domaćin)",
      labelEn: "1 (Home)",
      prob: matrix.homeWin,
      bookOdd: odds.homeOdd,
    },
    {
      key: "X",
      labelHr: "X (Neriješeno)",
      labelEn: "X (Draw)",
      prob: matrix.draw,
      bookOdd: odds.drawOdd,
    },
    {
      key: "2",
      labelHr: "2 (Gost)",
      labelEn: "2 (Away)",
      prob: matrix.awayWin,
      bookOdd: odds.awayOdd,
    },
    {
      key: `O${lineStr}`,
      labelHr: `Više od ${lineStr} gola`,
      labelEn: `Over ${lineStr} goals`,
      prob: modelOver,
      bookOdd: matchesOfferedLine ? odds.overOdd : null,
    },
    {
      key: `U${lineStr}`,
      labelHr: `Manje od ${lineStr} gola`,
      labelEn: `Under ${lineStr} goals`,
      prob: modelUnder,
      bookOdd: matchesOfferedLine ? odds.underOdd : null,
    },
    {
      key: "BTTS+",
      labelHr: "Oba daju gol (DA)",
      labelEn: "BTTS Yes",
      prob: matrix.bttsYes,
      bookOdd: null,
    },
    {
      key: "BTTS-",
      labelHr: "Oba daju gol (NE)",
      labelEn: "BTTS No",
      prob: matrix.bttsNo,
      bookOdd: null,
    },
  ];

  return items.map((it) => {
    const fairOdd = Number(clamp(1 / Math.max(0.02, it.prob), 1.04, 50).toFixed(2));
    const impliedProb = it.bookOdd && it.bookOdd > 1.01 ? 1 / it.bookOdd : null;
    const edgePct = impliedProb !== null ? (it.prob - impliedProb) * 100 : null;
    const isValue = edgePct !== null && edgePct >= 5.0;
    const evPct = it.bookOdd && it.bookOdd > 1.01 ? (it.prob * it.bookOdd - 1) * 100 : null;
    // Quarter-Kelly strictly capped between 1% and 5% for qualifying Value Bets
    let recommendedStakePct = 0;
    if (isValue && it.bookOdd && it.bookOdd > 1.01) {
      const fullKelly = (it.prob * it.bookOdd - 1) / (it.bookOdd - 1);
      recommendedStakePct = Number(clamp(fullKelly * 25, 1.0, 5.0).toFixed(1));
    }
    return {
      marketKey: it.key,
      labelHr: it.labelHr,
      labelEn: it.labelEn,
      modelProb: Number(it.prob.toFixed(3)),
      fairOdd,
      bookOdd: it.bookOdd,
      impliedProb: impliedProb !== null ? Number(impliedProb.toFixed(3)) : null,
      edgePct: edgePct !== null ? Number(edgePct.toFixed(1)) : null,
      isValue,
      recommendedStakePct,
      evPct: evPct !== null ? Number(evPct.toFixed(1)) : null,
    };
  });
}

export function classifyGoalRegime(matrix: PoissonScoreMatrixResult): GoalRegimeInfo {
  const tot = matrix.expectedTotal;
  if (tot >= 3.25 || matrix.over35 >= 0.42 || matrix.over25 >= 0.65) {
    return {
      kind: "goalfest",
      labelHr: "GOLIJADA",
      labelEn: "GOAL-FEST",
      rangeHr: "3–5+ golova",
      rangeEn: "3–5+ goals",
      adviceHr:
        "Visoka varijanca golova — točan rezultat je lutrija. Prednost daj O2.5 / BTTS tipu.",
      adviceEn:
        "High-variance scoring — exact score is volatile. Prefer O2.5 / BTTS goals markets.",
    };
  }
  if (tot >= 2.78 && matrix.over25 >= 0.54) {
    return {
      kind: "open",
      labelHr: "VIŠE GOLOVA",
      labelEn: "OPEN / GOALS",
      rangeHr: "2–4 gola",
      rangeEn: "2–4 goals",
      adviceHr:
        "Otvorena utakmica — sigurniji je glavni tip na golove ili ishod nego točan rezultat.",
      adviceEn: "Open match — main goals or result market is safer than chasing an exact score.",
    };
  }
  if (tot < 2.28 || matrix.under25 >= 0.58) {
    return {
      kind: "low",
      labelHr: "TVRDO",
      labelEn: "LOW-SCORING",
      rangeHr: "0–2 gola",
      rangeEn: "0–2 goals",
      adviceHr: "Malo golova — točni rezultati (0:0, 1:0, 0:1) ovdje imaju najveću realnu šansu.",
      adviceEn:
        "Tight low-scoring game — exact scores (0:0, 1:0, 0:1) hold much higher accuracy here.",
    };
  }
  return {
    kind: "standard",
    labelHr: "STANDARDNO",
    labelEn: "BALANCED",
    rangeHr: "2–3 gola",
    rangeEn: "2–3 goals",
    adviceHr:
      "Uravnotežena utakmica — drži se glavnog tipa, točan rezultat koristi kao sekundarni scenarij.",
    adviceEn: "Balanced game — stick to the main pick; treat exact score as a secondary scenario.",
  };
}

export function computePrimaryPick(
  matrix: PoissonScoreMatrixResult,
  regime: GoalRegimeInfo,
): PrimaryPick {
  const mk = (
    marketKey: string,
    labelHr: string,
    labelEn: string,
    prob: number,
    reasonHr: string,
    reasonEn: string,
  ): PrimaryPick => {
    const safeProb = clamp(prob, 0.05, 0.96);
    const confidence = safeProb >= 0.68 ? "high" : safeProb >= 0.56 ? "medium" : "caution";
    return {
      marketKey,
      labelHr,
      labelEn,
      prob: Number(safeProb.toFixed(3)),
      fairOdd: Number(clamp(1 / safeProb, 1.04, 20).toFixed(2)),
      confidence,
      reasonHr,
      reasonEn,
    };
  };

  // Clear dominant match winner beats secondary goal lines for clarity
  if (matrix.homeWin >= 0.58) {
    return mk(
      "1",
      "Pobjeda domaćina (1)",
      "Home Win (1)",
      matrix.homeWin,
      `Domaćin jasno dominira (xG ${matrix.lambdaHome.toFixed(2)} – ${matrix.lambdaAway.toFixed(2)}).`,
      `Clear home dominance (xG ${matrix.lambdaHome.toFixed(2)} – ${matrix.lambdaAway.toFixed(2)}).`,
    );
  }
  if (matrix.awayWin >= 0.58) {
    return mk(
      "2",
      "Pobjeda gosta (2)",
      "Away Win (2)",
      matrix.awayWin,
      `Gost jasno dominira (xG ${matrix.lambdaHome.toFixed(2)} – ${matrix.lambdaAway.toFixed(2)}).`,
      `Clear away dominance (xG ${matrix.lambdaHome.toFixed(2)} – ${matrix.lambdaAway.toFixed(2)}).`,
    );
  }

  // Goal-fest matches: always steer the user toward Goals/BTTS instead of risky exact scores
  if (regime.kind === "goalfest") {
    if (matrix.bttsYes >= matrix.over25 && matrix.bttsYes >= 0.62) {
      return mk(
        "BTTS+",
        "Oba daju gol (DA)",
        "BTTS Yes",
        matrix.bttsYes,
        `Golijada profil (xG ${matrix.expectedTotal.toFixed(2)}) — oba napada redovno zabijaju.`,
        `Goal-fest profile (xG ${matrix.expectedTotal.toFixed(2)}) — both attacks expected to score.`,
      );
    }
    return mk(
      "O2.5",
      "Više od 2.5 gola",
      "Over 2.5 goals",
      matrix.over25,
      `Očekuje se golijada (${matrix.expectedTotal.toFixed(2)} xG) — sigurnije od točnog rezultata.`,
      `High-scoring setup (${matrix.expectedTotal.toFixed(2)} xG) — far safer than exact score.`,
    );
  }

  // Low-scoring cagey games: steer clearly toward Under 2.5
  if (regime.kind === "low" && matrix.under25 >= 0.56) {
    return mk(
      "U2.5",
      "Manje od 2.5 gola",
      "Under 2.5 goals",
      matrix.under25,
      `Tvrda utakmica (${matrix.expectedTotal.toFixed(2)} xG) — niski rezultati dominiraju.`,
      `Tight defensive game (${matrix.expectedTotal.toFixed(2)} xG) — low scores dominate.`,
    );
  }

  // Strong 1X / X2 or Over 1.5 fallback so every card gives ONE decisive high-probability pick
  const double1x = matrix.homeWin + matrix.draw;
  const doubleX2 = matrix.awayWin + matrix.draw;
  if (matrix.homeWin >= 0.5) {
    return mk(
      "1X",
      "Domaćin ne gubi (1X)",
      "Home or Draw (1X)",
      double1x,
      `Domaćin ima jasnu prednost (${Math.round(matrix.homeWin * 100)}% pobjeda), 1X štiti od remija.`,
      `Home holds the edge (${Math.round(matrix.homeWin * 100)}% win); 1X protects against the draw.`,
    );
  }
  if (matrix.awayWin >= 0.5) {
    return mk(
      "X2",
      "Gost ne gubi (X2)",
      "Draw or Away (X2)",
      doubleX2,
      `Gost ima jasnu prednost (${Math.round(matrix.awayWin * 100)}% pobjeda), X2 štiti od remija.`,
      `Away holds the edge (${Math.round(matrix.awayWin * 100)}% win); X2 protects against the draw.`,
    );
  }
  if (matrix.over25 >= 0.58) {
    return mk(
      "O2.5",
      "Više od 2.5 gola",
      "Over 2.5 goals",
      matrix.over25,
      `Otvoren susret (${matrix.expectedTotal.toFixed(2)} xG) favorizira više golova.`,
      `Open fixture (${matrix.expectedTotal.toFixed(2)} xG) favors goals over picking a winner.`,
    );
  }
  if (double1x >= doubleX2) {
    return mk(
      "1X",
      "Domaćin ne gubi (1X)",
      "Home or Draw (1X)",
      double1x,
      `Izjednačen meč s blagom prednošću domaćina — 1X je najstabilniji pristup.`,
      `Tight fixture with slight home edge — 1X is the most stable analytical play.`,
    );
  }
  return mk(
    "X2",
    "Gost ne gubi (X2)",
    "Draw or Away (X2)",
    doubleX2,
    `Izjednačen meč s blagom prednošću gosta — X2 je najstabilniji pristup.`,
    `Tight fixture with slight away edge — X2 is the most stable analytical play.`,
  );
}

export function computeScoreAdvice(matrix: PoissonScoreMatrixResult): ExactScoreAdvice {
  const p = matrix.topScore.prob;
  const alternativeScore = matrix.topScores.find((c) => c.score !== matrix.topScore.score) ?? null;
  if (p >= 0.125) {
    return {
      reliability: "solid",
      labelHr: `Solidna (${(p * 100).toFixed(1)}%) — tvrda utakmica`,
      labelEn: `Solid (${(p * 100).toFixed(1)}%) — tight match`,
      alternativeScore,
    };
  }
  if (p >= 0.095) {
    return {
      reliability: "moderate",
      labelHr: `Umjerena (${(p * 100).toFixed(1)}%) — mali ulog`,
      labelEn: `Moderate (${(p * 100).toFixed(1)}%) — small stake`,
      alternativeScore,
    };
  }
  return {
    reliability: "lottery",
    labelHr: `Niska (${(p * 100).toFixed(1)}%) — drži se glavnog tipa!`,
    labelEn: `Low (${(p * 100).toFixed(1)}%) — prefer main pick!`,
    alternativeScore,
  };
}

function teamXgGap(games: CategorizedGame[]): { gap: number; count: number } | null {
  const withXg = games.filter((g) => g.proxyXgFor !== null);
  if (withXg.length < 2) return null;
  const sum = withXg.reduce((acc, g) => acc + (g.goalsFor - (g.proxyXgFor ?? g.goalsFor)), 0);
  return { gap: Number((sum / withXg.length).toFixed(2)), count: withXg.length };
}

export function detectMatchAnomalies(
  match: XgCoreRawMatch,
  buckets: FourMatchBuckets,
  matrix: PoissonScoreMatrixResult,
  bestValueBet: ValueBetComparison | null,
): MatchAnomaly[] {
  const out: MatchAnomaly[] = [];

  if (matrix.expectedTotal >= 3.25 && matrix.over35 >= 0.4) {
    out.push({
      kind: "goalfest_variance",
      severity: "high",
      badgeHr: "GOLIJADA RIZIK",
      badgeEn: "HIGH VARIANCE",
      detailHr: `Očekivano ${matrix.expectedTotal.toFixed(2)} golova (O3.5 ${Math.round(matrix.over35 * 100)}%). Veliki broj mogućih rezultata (2:2, 3:1, 3:2) — izbjegni čisti točan rezultat.`,
      detailEn: `Expected ${matrix.expectedTotal.toFixed(2)} goals (O3.5 ${Math.round(matrix.over35 * 100)}%). Wide score spread (2:2, 3:1, 3:2) — avoid chasing a single exact score.`,
    });
  }

  if (bestValueBet && bestValueBet.edgePct !== null) {
    if (bestValueBet.modelProb < 0.25) {
      out.push({
        kind: "longshot_value",
        severity: "medium",
        badgeHr: `AUTSAJDER VALUE +${bestValueBet.edgePct}%`,
        badgeEn: `LONGSHOT VALUE +${bestValueBet.edgePct}%`,
        detailHr: `Model vidi višu šansu (${Math.round(bestValueBet.modelProb * 100)}%) za ${bestValueBet.labelHr} @${bestValueBet.bookOdd?.toFixed(2)}, ali i dalje gubi većinu puta — samo mali ulog.`,
        detailEn: `Model prices ${bestValueBet.labelEn} higher (${Math.round(bestValueBet.modelProb * 100)}%) @${bestValueBet.bookOdd?.toFixed(2)}, but it still loses most times — tiny stake only.`,
      });
    } else {
      out.push({
        kind: "market_divergence",
        severity: bestValueBet.edgePct >= 7 ? "high" : "medium",
        badgeHr: `VALUE +${bestValueBet.edgePct}%`,
        badgeEn: `VALUE +${bestValueBet.edgePct}%`,
        detailHr: `Odstupanje od kladionice: ${bestValueBet.labelHr} ima ${Math.round(bestValueBet.modelProb * 100)}% u modelu vs kvota ${bestValueBet.bookOdd?.toFixed(2)} (fer ${bestValueBet.fairOdd.toFixed(2)}).`,
        detailEn: `Market divergence: ${bestValueBet.labelEn} is ${Math.round(bestValueBet.modelProb * 100)}% in model vs ${bestValueBet.bookOdd?.toFixed(2)} book odd (fair ${bestValueBet.fairOdd.toFixed(2)}).`,
      });
    }
  }

  const hGap = teamXgGap(buckets.homeAtHome);
  if (hGap && Math.abs(hGap.gap) >= 0.6) {
    out.push({
      kind: "xg_regression",
      severity: "medium",
      badgeHr: hGap.gap > 0 ? "DOM. IZNAD xG" : "DOM. ISPOD xG",
      badgeEn: hGap.gap > 0 ? "HOME OVER xG" : "HOME UNDER xG",
      detailHr:
        hGap.gap > 0
          ? `${match.homeTeamName} zabija +${hGap.gap.toFixed(2)} gola/utak. iznad xG-a (moguće hlađenje realizacije).`
          : `${match.homeTeamName} zabija ${hGap.gap.toFixed(2)} gola/utak. ispod xG-a (stvara šanse, moguća eksplozija golova).`,
      detailEn:
        hGap.gap > 0
          ? `${match.homeTeamName} scores +${hGap.gap.toFixed(2)}/g above proxy xG (regression risk).`
          : `${match.homeTeamName} scores ${hGap.gap.toFixed(2)}/g below proxy xG (creates chances, breakout potential).`,
    });
  }

  const aGap = teamXgGap(buckets.awayAtAway);
  if (aGap && Math.abs(aGap.gap) >= 0.6) {
    out.push({
      kind: "xg_regression",
      severity: "medium",
      badgeHr: aGap.gap > 0 ? "GOST IZNAD xG" : "GOST ISPOD xG",
      badgeEn: aGap.gap > 0 ? "AWAY OVER xG" : "AWAY UNDER xG",
      detailHr:
        aGap.gap > 0
          ? `${match.awayTeamName} zabija +${aGap.gap.toFixed(2)} gola/utak. iznad xG-a (moguće hlađenje realizacije).`
          : `${match.awayTeamName} zabija ${aGap.gap.toFixed(2)} gola/utak. ispod xG-a (stvara šanse, moguća eksplozija golova).`,
      detailEn:
        aGap.gap > 0
          ? `${match.awayTeamName} scores +${aGap.gap.toFixed(2)}/g above proxy xG (regression risk).`
          : `${match.awayTeamName} scores ${aGap.gap.toFixed(2)}/g below proxy xG (creates chances, breakout potential).`,
    });
  }

  if (buckets.h2h.length >= 2) {
    const h2hAvgGoals =
      buckets.h2h.reduce((s, g) => s + g.goalsFor + g.goalsAgainst, 0) / buckets.h2h.length;
    if (Math.abs(h2hAvgGoals - matrix.expectedTotal) >= 1.15) {
      out.push({
        kind: "h2h_clash",
        severity: "medium",
        badgeHr: `H2H ${h2hAvgGoals.toFixed(1)} GOL.`,
        badgeEn: `H2H ${h2hAvgGoals.toFixed(1)} GLS`,
        detailHr: `Međusobni omjeri prosječno nose ${h2hAvgGoals.toFixed(1)} golova, dok model očekuje ${matrix.expectedTotal.toFixed(1)} — provjeri sastave i motivaciju.`,
        detailEn: `Recent H2H averaged ${h2hAvgGoals.toFixed(1)} goals vs ${matrix.expectedTotal.toFixed(1)} model expectation — check lineups & tempo.`,
      });
    }
  }

  if (match.homeInjuriesDetected >= 2 || match.awayInjuriesDetected >= 2) {
    out.push({
      kind: "injuries",
      severity: "medium",
      badgeHr: "IZOSTANCI",
      badgeEn: "INJURIES",
      detailHr: `Otkriveni izostanci (domaćin: ${match.homeInjuriesDetected}, gost: ${match.awayInjuriesDetected}) — već uključeno u xG procjenu.`,
      detailEn: `Detected absences (home: ${match.homeInjuriesDetected}, away: ${match.awayInjuriesDetected}) — already factored into xG.`,
    });
  }

  return out;
}

function leagueXgBaseline(slug: string): { home: number; away: number } {
  const s = slug.toLowerCase();
  if (s === "ger.1" || s === "ned.1") return { home: 1.72, away: 1.32 };
  if (s === "uefa.champions") return { home: 1.66, away: 1.26 };
  if (s === "eng.1" || s === "ksa.1") return { home: 1.58, away: 1.24 };
  if (s === "esp.1" || s === "ita.1" || s === "por.1" || s === "cro.1") {
    return { home: 1.44, away: 1.08 };
  }
  return { home: 1.48, away: 1.16 };
}

function recordSignal(rec: string | null, form: string): { edge: number; wPct: number } {
  const hasRec = Boolean(rec && rec.includes("-"));
  const wPct = parseWinPctFromRecord(rec);
  const chars = form.toUpperCase().slice(0, 5);
  let formBias = 0;
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i];
    if (ch === "W") formBias += 0.04;
    else if (ch === "L") formBias -= 0.04;
  }
  const recWeight = hasRec ? 1.0 : 0;
  return {
    wPct,
    edge: (wPct - 0.5) * recWeight + clamp(formBias, -0.16, 0.16),
  };
}

export function analyzeXgCoreMatch(match: XgCoreRawMatch): XgCoreMatchAnalysis {
  const buckets = categorizeFourBuckets(match);

  const leagueBase = leagueXgBaseline(match.leagueSlug);
  const hSig = recordSignal(match.homeRecord, match.homeForm);
  const aSig = recordSignal(match.awayRecord, match.awayForm);

  const priorHFor = clamp(leagueBase.home * (1 + hSig.edge * 0.65), 0.6, 2.75);
  const priorHAg = clamp(leagueBase.away * (1 - hSig.edge * 0.55), 0.5, 2.4);
  const priorAFor = clamp(leagueBase.away * (1 + aSig.edge * 0.65), 0.5, 2.55);
  const priorAAg = clamp(leagueBase.home * (1 - aSig.edge * 0.55), 0.55, 2.55);

  // Weighted neural-style blend of home-at-home, away-at-away, H2H, and record/form priors
  const hHome = weightedBucketAverages(buckets.homeAtHome, priorHFor, priorHAg, 2.6);
  const aAway = weightedBucketAverages(buckets.awayAtAway, priorAFor, priorAAg, 2.6);
  const h2hAvg = weightedBucketAverages(buckets.h2h, priorHFor, priorHAg, 2.8);

  const strengthGap = hSig.edge - aSig.edge;
  let baseLh = clamp(
    (hHome.atk * aAway.def) / Math.max(0.75, leagueBase.home) + strengthGap * 0.3,
    0.35,
    3.8,
  );
  let baseLa = clamp(
    (aAway.atk * hHome.def) / Math.max(0.75, leagueBase.away) - strengthGap * 0.28,
    0.3,
    3.5,
  );

  if (buckets.h2h.length >= 2 && h2hAvg.wSum > 0.25) {
    const h2hWeight = clamp(h2hAvg.wSum / (h2hAvg.wSum + 10.0), 0.04, 0.12);
    baseLh = baseLh * (1 - h2hWeight) + h2hAvg.atk * h2hWeight;
    baseLa = baseLa * (1 - h2hWeight) + h2hAvg.def * h2hWeight;
  }

  // Blend with sharp market anchor across ALL offered O/U lines (1.5 / 2.5 / 3.5 / 4.5)
  const mkt1x2 = devigThreeWay(match.odds.homeOdd, match.odds.drawOdd, match.odds.awayOdd);
  const offeredLine =
    match.odds.overLine !== null &&
    (Math.abs(match.odds.overLine - 1.5) < 0.05 ||
      Math.abs(match.odds.overLine - 2.5) < 0.05 ||
      Math.abs(match.odds.overLine - 3.5) < 0.05 ||
      Math.abs(match.odds.overLine - 4.5) < 0.05)
      ? match.odds.overLine
      : null;
  const mktOu = offeredLine !== null ? devigTwoWay(match.odds.overOdd, match.odds.underOdd) : null;
  const hasMarketOdds = mkt1x2 !== null;

  if (mkt1x2) {
    const fitted = fitLambdasFromOdds(
      mkt1x2.home,
      mkt1x2.draw,
      mkt1x2.away,
      mktOu ? offeredLine : null,
      mktOu ? mktOu.a : null,
    );
    const effN = Math.min(hHome.wSum, aAway.wSum);
    const formWeight = clamp(effN / (effN + 8.0), 0.08, 0.22);
    baseLh = fitted.lh * (1 - formWeight) + baseLh * formWeight;
    baseLa = fitted.la * (1 - formWeight) + baseLa * formWeight;
  }

  baseLh = Number(clamp(baseLh, 0.35, 3.8).toFixed(2));
  baseLa = Number(clamp(baseLa, 0.3, 3.5).toFixed(2));

  const humanFactorDefaults: HumanFactorAdjustment = {
    ...DEFAULT_HUMAN_FACTOR,
    homeInjuryPenaltyPct: Math.min(18, match.homeInjuriesDetected * 4),
    awayInjuryPenaltyPct: Math.min(18, match.awayInjuriesDetected * 4),
  };

  const adj = applyHumanFactor(baseLh, baseLa, humanFactorDefaults);
  const matrix = buildPoissonScoreMatrix(adj.lambdaHome, adj.lambdaAway);
  const comparisons = evaluateValueBets(matrix, match.odds);
  const valueList = comparisons
    .filter((c) => c.isValue)
    .sort((a, b) => (b.edgePct ?? 0) - (a.edgePct ?? 0));
  const bestValueBet = valueList[0] ?? null;
  const goalRegime = classifyGoalRegime(matrix);
  const primaryPick = computePrimaryPick(matrix, goalRegime);
  const scoreAdvice = computeScoreAdvice(matrix);
  const anomalies = detectMatchAnomalies(match, buckets, matrix, bestValueBet);

  const dataBasisHr = hasMarketOdds
    ? `4 kategorije (${buckets.homeAtHome.length} dom., ${buckets.awayAtAway.length} gost., ${buckets.h2h.length} H2H) + ponderirani model + tržišni ${match.odds.provider ?? "DraftKings"} tečajevi.`
    : `4 kategorije (${buckets.homeAtHome.length} dom., ${buckets.awayAtAway.length} gost., ${buckets.h2h.length} H2H) + ponderirani Poisson model (bez kladioničarskih tečajeva).`;

  const dataBasisEn = hasMarketOdds
    ? `4 buckets (${buckets.homeAtHome.length} home, ${buckets.awayAtAway.length} away, ${buckets.h2h.length} H2H) + weighted model + ${match.odds.provider ?? "DraftKings"} odds.`
    : `4 buckets (${buckets.homeAtHome.length} home, ${buckets.awayAtAway.length} away, ${buckets.h2h.length} H2H) + weighted Poisson model.`;

  return {
    id: match.id,
    kickoffIso: match.kickoffIso,
    dateZagreb: match.dateZagreb,
    leagueSlug: match.leagueSlug,
    leagueName: match.leagueName,
    homeTeamName: match.homeTeamName,
    awayTeamName: match.awayTeamName,
    homeForm: match.homeForm,
    awayForm: match.awayForm,
    homeRecord: match.homeRecord,
    awayRecord: match.awayRecord,
    statusKind: match.statusKind,
    scoreHome: match.scoreHome,
    scoreAway: match.scoreAway,
    h2hSummary: match.h2hSummary,
    hasMarketOdds,
    oddsProvider: match.odds.provider,
    odds: match.odds,
    buckets,
    baseLambdaHome: baseLh,
    baseLambdaAway: baseLa,
    humanFactorDefaults,
    matrix,
    comparisons,
    bestValueBet,
    goalRegime,
    primaryPick,
    scoreAdvice,
    anomalies,
    dataBasisHr,
    dataBasisEn,
  };
}

// ---------- BUILT-IN PRO CALCULATORS (100% client-side, free) ----------

export function computeBookmakerMargin(oddsList: number[]): {
  valid: boolean;
  overroundPct: number;
  marginPct: number;
  impliedProbs: number[];
  fairProbs: number[];
  fairOdds: number[];
} {
  const clean = oddsList.filter((o) => Number.isFinite(o) && o > 1.0);
  if (clean.length < 2) {
    return {
      valid: false,
      overroundPct: 0,
      marginPct: 0,
      impliedProbs: [],
      fairProbs: [],
      fairOdds: [],
    };
  }
  const impliedProbs = clean.map((o) => 1 / o);
  const sum = impliedProbs.reduce((a, b) => a + b, 0);
  const fairProbs = impliedProbs.map((p) => p / sum);
  const fairOdds = fairProbs.map((p) => Number((1 / p).toFixed(2)));
  return {
    valid: true,
    overroundPct: Number((sum * 100).toFixed(2)),
    marginPct: Number(((sum - 1) * 100).toFixed(2)),
    impliedProbs: impliedProbs.map((p) => Number((p * 100).toFixed(2))),
    fairProbs: fairProbs.map((p) => Number((p * 100).toFixed(2))),
    fairOdds,
  };
}

export function computeSurebet(
  oddsList: number[],
  totalStake: number,
): {
  valid: boolean;
  isSurebet: boolean;
  arbSumPct: number;
  profitPct: number;
  guaranteedProfit: number;
  stakes: number[];
  payouts: number[];
} {
  const clean = oddsList.filter((o) => Number.isFinite(o) && o > 1.0);
  const bank = Math.max(1, Number.isFinite(totalStake) ? totalStake : 100);
  if (clean.length < 2) {
    return {
      valid: false,
      isSurebet: false,
      arbSumPct: 0,
      profitPct: 0,
      guaranteedProfit: 0,
      stakes: [],
      payouts: [],
    };
  }
  const invSum = clean.reduce((acc, o) => acc + 1 / o, 0);
  const stakes = clean.map((o) => Number(((bank * (1 / o)) / invSum).toFixed(2)));
  const payouts = clean.map((o, i) => Number(((stakes[i] ?? 0) * o).toFixed(2)));
  const profitPct = (1 / invSum - 1) * 100;
  const guaranteedProfit = (payouts[0] ?? bank) - bank;
  return {
    valid: true,
    isSurebet: invSum < 1.0,
    arbSumPct: Number((invSum * 100).toFixed(2)),
    profitPct: Number(profitPct.toFixed(2)),
    guaranteedProfit: Number(guaranteedProfit.toFixed(2)),
    stakes,
    payouts,
  };
}

// ---------- REAL STREAKS & ROI SCANNER ----------

export function computeStreaksAndRoi(history: HistoricalTeamResult[]): TeamStreakItem[] {
  const byTeam = new Map<
    string,
    {
      leagueName: string;
      games: Array<{
        dateZagreb: string;
        goalsFor: number;
        goalsAgainst: number;
        win: boolean;
        draw: boolean;
        odd: number | null;
      }>;
    }
  >();

  const push = (
    name: string,
    leagueName: string,
    game: {
      dateZagreb: string;
      goalsFor: number;
      goalsAgainst: number;
      win: boolean;
      draw: boolean;
      odd: number | null;
    },
  ) => {
    const cur = byTeam.get(name) ?? { leagueName, games: [] };
    cur.games.push(game);
    byTeam.set(name, cur);
  };

  for (const h of history) {
    push(h.homeTeamName, h.leagueName, {
      dateZagreb: h.dateZagreb,
      goalsFor: h.scoreHome,
      goalsAgainst: h.scoreAway,
      win: h.scoreHome > h.scoreAway,
      draw: h.scoreHome === h.scoreAway,
      odd: h.homeOdd,
    });
    push(h.awayTeamName, h.leagueName, {
      dateZagreb: h.dateZagreb,
      goalsFor: h.scoreAway,
      goalsAgainst: h.scoreHome,
      win: h.scoreAway > h.scoreHome,
      draw: h.scoreHome === h.scoreAway,
      odd: h.awayOdd,
    });
  }

  const out: TeamStreakItem[] = [];
  const checkStreak = (
    games: Array<{ goalsFor: number; goalsAgainst: number; win: boolean; draw: boolean }>,
    pred: (g: { goalsFor: number; goalsAgainst: number; win: boolean; draw: boolean }) => boolean,
  ): number => {
    let s = 0;
    for (const g of games) {
      if (pred(g)) s += 1;
      else break;
    }
    return s;
  };

  for (const [teamName, info] of byTeam.entries()) {
    if (info.games.length < 2) continue;
    const sorted = [...info.games].sort((a, b) => b.dateZagreb.localeCompare(a.dateZagreb));
    const recentScores = sorted.slice(0, 5).map((g) => `${g.goalsFor}:${g.goalsAgainst}`);

    // Real 1u flat-stake ROI on team win if odds exist
    let bets = 0;
    let profit = 0;
    for (const g of sorted) {
      if (g.odd && g.odd > 1.01) {
        bets += 1;
        profit += g.win ? g.odd - 1 : -1;
      }
    }
    const roiPct = bets >= 1 ? Number(((profit / bets) * 100).toFixed(1)) : null;
    const profitUnits = bets >= 1 ? Number(profit.toFixed(2)) : null;

    const candidates: Array<{ kind: StreakKind; labelHr: string; labelEn: string; len: number }> = [
      {
        kind: "over25",
        labelHr: "Više od 2.5 gola u nizu",
        labelEn: "Over 2.5 streak",
        len: checkStreak(sorted, (g) => g.goalsFor + g.goalsAgainst >= 3),
      },
      {
        kind: "under25",
        labelHr: "Manje od 2.5 gola u nizu",
        labelEn: "Under 2.5 streak",
        len: checkStreak(sorted, (g) => g.goalsFor + g.goalsAgainst <= 2),
      },
      {
        kind: "btts",
        labelHr: "Oba daju gol u nizu",
        labelEn: "BTTS Yes streak",
        len: checkStreak(sorted, (g) => g.goalsFor >= 1 && g.goalsAgainst >= 1),
      },
      {
        kind: "win",
        labelHr: "Pobjede u nizu",
        labelEn: "Win streak",
        len: checkStreak(sorted, (g) => g.win),
      },
      {
        kind: "unbeaten",
        labelHr: "Bez poraza u nizu",
        labelEn: "Unbeaten streak",
        len: checkStreak(sorted, (g) => g.win || g.draw),
      },
    ];

    const best = candidates.sort((a, b) => b.len - a.len)[0];
    if (best && best.len >= 2) {
      out.push({
        teamName,
        leagueName: info.leagueName,
        kind: best.kind,
        labelHr: best.labelHr,
        labelEn: best.labelEn,
        length: best.len,
        sampleGames: sorted.length,
        recentScores,
        roiPct,
        profitUnits,
      });
    }
  }

  return out
    .sort((a, b) => b.length - a.length || (b.roiPct ?? -999) - (a.roiPct ?? -999))
    .slice(0, 24);
}
