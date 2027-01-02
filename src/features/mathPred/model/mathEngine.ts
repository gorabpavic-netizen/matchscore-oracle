import {
  ALL_HTFT_CODES,
  type HistoricalBacktestRecord,
  type HistoricalOutcomeSample,
  type HtFtCode,
  type MarketOption,
  type MarketPick,
  type MathMarket,
  type MathPredMatchRow,
  type RawSoccerMatch,
  type TeamRecentResult,
  type WinRateMetric,
} from "./types";

export const MATH_PRED_MIN_DATE = "2026-01-01";
export const ZAGREB_TZ = "Europe/Zagreb";

const MAX_HALF_GOALS = 5;
const MAX_FT_GOALS = 7;

export function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function formatZagrebDate(dateInput: Date | string): string {
  const dt = typeof dateInput === "string" ? new Date(dateInput) : dateInput;
  if (!Number.isFinite(dt.getTime())) return MATH_PRED_MIN_DATE;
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
  const sum = pH + pD + pA;
  if (!Number.isFinite(sum) || sum <= 0) return null;
  return { home: pH / sum, draw: pD / sum, away: pA / sum };
}

export function devigTwoWay(
  overOdd: number | null,
  underOdd: number | null,
): { over: number; under: number } | null {
  if (!overOdd || !underOdd || overOdd <= 1.01 || underOdd <= 1.01) return null;
  const pO = 1 / overOdd;
  const pU = 1 / underOdd;
  const sum = pO + pU;
  if (!Number.isFinite(sum) || sum <= 0) return null;
  return { over: pO / sum, under: pU / sum };
}

function poissonPmf(lambda: number, maxK: number): number[] {
  const safe = clamp(lambda, 0.05, 8);
  const out = new Array<number>(maxK + 1).fill(0);
  out[0] = Math.exp(-safe);
  for (let k = 1; k <= maxK; k += 1) {
    out[k] = (out[k - 1] ?? 0) * (safe / k);
  }
  const sum = out.reduce((a, b) => a + b, 0);
  return sum > 0 ? out.map((v) => v / sum) : out;
}

function signFromDiff(diff: number): "1" | "X" | "2" {
  if (diff > 0) return "1";
  if (diff < 0) return "2";
  return "X";
}

export function computeActualHtFt(
  htHome: number | null,
  htAway: number | null,
  scoreHome: number | null,
  scoreAway: number | null,
): HtFtCode | null {
  if (htHome === null || htAway === null || scoreHome === null || scoreAway === null) {
    return null;
  }
  return `${signFromDiff(htHome - htAway)}/${signFromDiff(scoreHome - scoreAway)}` as HtFtCode;
}

function dixonColesTau(x: number, y: number, lh: number, la: number, rho = -0.06): number {
  if (x === 0 && y === 0) return clamp(1 - lh * la * rho, 0.5, 1.5);
  if (x === 0 && y === 1) return clamp(1 + lh * rho, 0.5, 1.5);
  if (x === 1 && y === 0) return clamp(1 + la * rho, 0.5, 1.5);
  if (x === 1 && y === 1) return clamp(1 - rho, 0.5, 1.5);
  return 1;
}

/**
 * Computes full 90-min Dixon-Coles matrix and summary probabilities from (lh, la).
 */
export function buildFullTimeMatrix(
  lh: number,
  la: number,
): {
  homeWin: number;
  draw: number;
  awayWin: number;
  over15: number;
  over25: number;
  under25: number;
  over35: number;
  over45: number;
  bttsYes: number;
  bttsNo: number;
  spreadProbs: Record<string, number>;
  exactScores: Array<{ score: string; prob: number }>;
  coherentExact: { score: string; prob: number };
} {
  const pH = poissonPmf(lh, MAX_FT_GOALS);
  const pA = poissonPmf(la, MAX_FT_GOALS);
  let total = 0;
  const grid: number[][] = [];
  for (let h = 0; h <= MAX_FT_GOALS; h += 1) {
    const row: number[] = [];
    for (let a = 0; a <= MAX_FT_GOALS; a += 1) {
      const val = (pH[h] ?? 0) * (pA[a] ?? 0) * dixonColesTau(h, a, lh, la);
      row.push(val);
      total += val;
    }
    grid.push(row);
  }

  let homeWin = 0;
  let draw = 0;
  let awayWin = 0;
  let over15 = 0;
  let over25 = 0;
  let over35 = 0;
  let over45 = 0;
  let bttsYes = 0;
  let hMinus15 = 0;
  let hMinus05 = 0;
  let hPlus05 = 0;
  let hPlus15 = 0;
  const exactCells: Array<{ h: number; a: number; score: string; prob: number }> = [];

  for (let h = 0; h <= MAX_FT_GOALS; h += 1) {
    for (let a = 0; a <= MAX_FT_GOALS; a += 1) {
      const p = (grid[h]?.[a] ?? 0) / (total || 1);
      const diff = h - a;
      const tot = h + a;
      if (diff > 0) homeWin += p;
      else if (diff === 0) draw += p;
      else awayWin += p;
      if (tot >= 2) over15 += p;
      if (tot >= 3) over25 += p;
      if (tot >= 4) over35 += p;
      if (tot >= 5) over45 += p;
      if (h >= 1 && a >= 1) bttsYes += p;
      if (diff > 1.5) hMinus15 += p;
      if (diff > 0.5) hMinus05 += p;
      if (diff > -0.5) hPlus05 += p;
      if (diff > -1.5) hPlus15 += p;
      exactCells.push({ h, a, score: `${h}-${a}`, prob: p });
    }
  }

  exactCells.sort((x, y) => y.prob - x.prob);
  const exactScores = exactCells.slice(0, 6).map(({ score, prob }) => ({ score, prob }));

  // Outcome-coherent, goal-tempo-aware exact score (eliminates raw Poisson 1-1 collapse)
  const expectedTotal = lh + la;
  const favored: "1" | "X" | "2" =
    homeWin >= awayWin + 0.055 && homeWin >= 0.39
      ? "1"
      : awayWin >= homeWin + 0.055 && awayWin >= 0.39
        ? "2"
        : "X";
  let th = 1;
  let ta = 1;
  if (favored === "X") {
    if (expectedTotal < 2.15) {
      th = 0;
      ta = 0;
    } else if (expectedTotal >= 3.15 || (expectedTotal >= 2.95 && bttsYes >= 0.6)) {
      th = 2;
      ta = 2;
    } else {
      th = 1;
      ta = 1;
    }
  } else if (favored === "1") {
    let h = Math.round(lh);
    let a = Math.round(la);
    if (a === 1 && la < 1.02 && bttsYes < 0.55) a = 0;
    if (h === 2 && lh >= 2.2 && lh - la >= 1.0) h = 3;
    if (h <= a) {
      if (expectedTotal < 2.6 && a > 0) a = Math.max(0, h - 1);
      else h = a + 1;
    }
    if (h <= a) h = a + 1;
    th = clamp(h, 1, 5);
    ta = clamp(a, 0, 4);
  } else {
    let h = Math.round(lh);
    let a = Math.round(la);
    if (h === 1 && lh < 1.02 && bttsYes < 0.55) h = 0;
    if (a === 2 && la >= 2.2 && la - lh >= 1.0) a = 3;
    if (a <= h) {
      if (expectedTotal < 2.6 && h > 0) h = Math.max(0, a - 1);
      else a = h + 1;
    }
    if (a <= h) a = h + 1;
    ta = clamp(a, 1, 5);
    th = clamp(h, 0, 4);
  }
  const pickedExact = exactCells.find((c) => c.h === th && c.a === ta) ??
    exactCells[0] ?? { score: "1-1", prob: 0.12 };

  return {
    homeWin: clamp(homeWin, 0.02, 0.96),
    draw: clamp(draw, 0.02, 0.8),
    awayWin: clamp(awayWin, 0.02, 0.96),
    over15: clamp(over15, 0.05, 0.99),
    over25: clamp(over25, 0.03, 0.97),
    under25: clamp(1 - over25, 0.03, 0.97),
    over35: clamp(over35, 0.01, 0.92),
    over45: clamp(over45, 0.005, 0.85),
    bttsYes: clamp(bttsYes, 0.03, 0.97),
    bttsNo: clamp(1 - bttsYes, 0.03, 0.97),
    spreadProbs: {
      "-1.5": clamp(hMinus15, 0.02, 0.95),
      "-0.5": clamp(hMinus05, 0.02, 0.95),
      "+0.5": clamp(hPlus05, 0.02, 0.95),
      "+1.5": clamp(hPlus15, 0.02, 0.95),
    },
    exactScores,
    coherentExact: { score: pickedExact.score, prob: pickedExact.prob },
  };
}

function matrixOverProbForLine(
  m: ReturnType<typeof buildFullTimeMatrix>,
  line: number | null,
): number | null {
  if (line === null) return null;
  if (Math.abs(line - 1.5) < 0.06) return m.over15;
  if (Math.abs(line - 2.5) < 0.06) return m.over25;
  if (Math.abs(line - 3.5) < 0.06) return m.over35;
  if (Math.abs(line - 4.5) < 0.06) return m.over45;
  return null;
}

/**
 * Calibrates (lh, la) to match devigged 1X2 & any offered O/U (1.5 / 2.5 / 3.5 / 4.5) market probabilities.
 */
function fitLambdasToMarket(
  targetHome: number,
  targetDraw: number,
  targetAway: number,
  overLine: number | null,
  targetOver: number | null,
): { lh: number; la: number } {
  const lineBoost =
    overLine !== null && targetOver !== null
      ? (overLine - 2.5) * 0.45 + (targetOver - 0.5) * 0.4
      : 0;
  let lh = clamp(1.42 + lineBoost * 0.55 + (targetHome - targetAway) * 1.2, 0.35, 3.8);
  let la = clamp(1.16 + lineBoost * 0.45 + (targetAway - targetHome) * 1.15, 0.3, 3.4);

  const loss = (x: number, y: number): number => {
    const m = buildFullTimeMatrix(x, y);
    let err =
      (m.homeWin - targetHome) ** 2 + (m.draw - targetDraw) ** 2 + (m.awayWin - targetAway) ** 2;
    const modelOver = matrixOverProbForLine(m, overLine);
    if (modelOver !== null && targetOver !== null) {
      err += (modelOver - targetOver) ** 2 * 1.3;
    }
    return err;
  };

  let bestLoss = loss(lh, la);
  for (const step of [0.35, 0.16, 0.07, 0.03, 0.015]) {
    for (let iter = 0; iter < 5; iter += 1) {
      let improved = false;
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
        const nl = loss(nx, ny);
        if (nl < bestLoss - 1e-7) {
          lh = nx;
          la = ny;
          bestLoss = nl;
          improved = true;
        }
      }
      if (!improved) break;
    }
  }
  return { lh, la };
}

function teamFormLambda(
  recent: TeamRecentResult[],
  fallbackFor: number,
  fallbackAgainst: number,
): {
  avgFor: number;
  avgAgainst: number;
  count: number;
} {
  if (recent.length === 0) {
    return { avgFor: fallbackFor, avgAgainst: fallbackAgainst, count: 0 };
  }
  let wSum = 0;
  let wF = 0;
  let wA = 0;
  for (let i = 0; i < recent.length; i += 1) {
    const g = recent[i];
    if (!g) continue;
    const w = Math.pow(0.84, i);
    wSum += w;
    wF += w * g.goalsFor;
    wA += w * g.goalsAgainst;
  }
  const shrink = 3.5;
  return {
    avgFor: (wF + shrink * fallbackFor) / (wSum + shrink),
    avgAgainst: (wA + shrink * fallbackAgainst) / (wSum + shrink),
    count: recent.length,
  };
}

function formBonus(formStr: string): number {
  let score = 0;
  const chars = formStr.toUpperCase().slice(0, 5);
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i];
    const w = 1 - i * 0.1;
    if (ch === "W") score += 0.08 * w;
    else if (ch === "L") score -= 0.08 * w;
  }
  return clamp(score, -0.25, 0.25);
}

/**
 * Computes exact 9-way HT/FT probabilities using correlated half-by-half Poisson convolution
 * with conditional 2nd-half lead/trailing multipliers.
 */
export function computeHtFtMatrix(
  l1H: number,
  l1A: number,
  l2H: number,
  l2A: number,
): Record<HtFtCode, number> {
  const p1H = poissonPmf(l1H, MAX_HALF_GOALS);
  const p1A = poissonPmf(l1A, MAX_HALF_GOALS);

  const probs: Record<HtFtCode, number> = {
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

  // Precompute conditional 2H distributions for HT states: home leading, draw, away leading
  const condMult: Record<"1" | "X" | "2", { h: number; a: number }> = {
    "1": { h: 0.96, a: 1.08 }, // leading team protects slightly, trailing chases
    X: { h: 1.0, a: 1.0 },
    "2": { h: 1.12, a: 0.94 },
  };
  const p2Cache: Record<"1" | "X" | "2", { h: number[]; a: number[] }> = {
    "1": {
      h: poissonPmf(l2H * condMult["1"].h, MAX_HALF_GOALS),
      a: poissonPmf(l2A * condMult["1"].a, MAX_HALF_GOALS),
    },
    X: {
      h: poissonPmf(l2H * condMult.X.h, MAX_HALF_GOALS),
      a: poissonPmf(l2A * condMult.X.a, MAX_HALF_GOALS),
    },
    "2": {
      h: poissonPmf(l2H * condMult["2"].h, MAX_HALF_GOALS),
      a: poissonPmf(l2A * condMult["2"].a, MAX_HALF_GOALS),
    },
  };

  for (let h1 = 0; h1 <= MAX_HALF_GOALS; h1 += 1) {
    for (let a1 = 0; a1 <= MAX_HALF_GOALS; a1 += 1) {
      const pHt = (p1H[h1] ?? 0) * (p1A[a1] ?? 0) * dixonColesTau(h1, a1, l1H, l1A, -0.05);
      if (pHt < 1e-8) continue;
      const htSign = signFromDiff(h1 - a1);
      const p2 = p2Cache[htSign];
      for (let h2 = 0; h2 <= MAX_HALF_GOALS; h2 += 1) {
        const ph2 = p2.h[h2] ?? 0;
        for (let a2 = 0; a2 <= MAX_HALF_GOALS; a2 += 1) {
          const p = pHt * ph2 * (p2.a[a2] ?? 0);
          const ftSign = signFromDiff(h1 + h2 - (a1 + a2));
          const key = `${htSign}/${ftSign}` as HtFtCode;
          probs[key] += p;
        }
      }
    }
  }

  let total = 0;
  for (const k of ALL_HTFT_CODES) total += probs[k];
  if (total > 0) {
    for (const k of ALL_HTFT_CODES) {
      probs[k] = Number((probs[k] / total).toFixed(4));
    }
  }
  return probs;
}

export function fairOddFromProb(prob: number, margin = 1.0): number {
  const safe = clamp(prob, 0.015, 0.96);
  return Number(clamp(1 / (safe * margin), 1.04, 45).toFixed(2));
}

function getRecordOutcomeInfo(
  rec: HistoricalBacktestRecord,
  market: MathMarket,
  code: string,
): { prob: number; actual: string; hit: boolean; odd: number } | null {
  if (market === "htft") {
    if (!rec.actualHtFt) return null;
    const p = rec.htftProbs[code as HtFtCode];
    if (p === undefined) return null;
    const odd = rec.sourceOddHtFt?.[code as HtFtCode] ?? fairOddFromProb(p, 1.07);
    return {
      prob: p,
      actual: rec.actualHtFt,
      hit: rec.actualHtFt === code,
      odd,
    };
  }
  if (market === "1x2") {
    const p = code === "1" ? rec.homeProb : code === "X" ? rec.drawProb : rec.awayProb;
    const odd = rec.sourceOdd1x2?.[code as "1" | "X" | "2"] ?? fairOddFromProb(p, 1.05);
    return {
      prob: p,
      actual: rec.actual1x2,
      hit: rec.actual1x2 === code,
      odd,
    };
  }
  if (market === "ou25") {
    const p = code === "O2.5" ? rec.over25Prob : 1 - rec.over25Prob;
    const odd = rec.sourceOddOu25?.[code as "O2.5" | "U2.5"] ?? fairOddFromProb(p, 1.05);
    return {
      prob: p,
      actual: rec.actualOu25,
      hit: rec.actualOu25 === code,
      odd,
    };
  }
  if (market === "btts") {
    const p = code === "BTTS+" ? rec.bttsProb : 1 - rec.bttsProb;
    return {
      prob: p,
      actual: rec.actualBtts,
      hit: rec.actualBtts === code,
      odd: fairOddFromProb(p, 1.06),
    };
  }
  if (market === "ah") {
    const diff = rec.scoreHome - rec.scoreAway;
    const lineNum = Number(code.replace(/[^\d.+-]/g, ""));
    if (!Number.isFinite(lineNum)) return null;
    const hit = diff + lineNum > 0;
    const p = code === "-0.5" ? rec.homeProb : code === "+0.5" ? rec.homeProb + rec.drawProb : 0.5;
    return {
      prob: clamp(p, 0.05, 0.95),
      actual: `${rec.scoreHome}:${rec.scoreAway}`,
      hit,
      odd: fairOddFromProb(clamp(p, 0.05, 0.95), 1.05),
    };
  }
  if (market === "exact") {
    const hit = rec.actualExact === code;
    return {
      prob: 0.11,
      actual: rec.actualExact,
      hit,
      odd: fairOddFromProb(0.11, 1.1),
    };
  }
  // Corners / cards do not have reliable historical totals in free ESPN scoreboard
  return null;
}

/**
 * Computes Ratingbet-style empirical WinRate by finding the closest 15 real completed
 * historical matches with similar odds / implied probability for the same market pick.
 */
export function computeWinRateFromHistory(
  market: MathMarket,
  code: string,
  targetOdd: number,
  targetProb: number,
  leagueSlug: string,
  historyPool: HistoricalBacktestRecord[],
  targetSample = 15,
): WinRateMetric {
  const impliedProb = clamp(1 / Math.max(1.01, targetOdd), 0.02, 0.96);

  if (market === "corners" || market === "cards" || historyPool.length === 0) {
    return {
      winRate: targetProb,
      impliedProb,
      deltaPct: Number(((targetProb - impliedProb) * 100).toFixed(1)),
      direction:
        targetProb - impliedProb >= 0.015
          ? "up"
          : targetProb - impliedProb <= -0.015
            ? "down"
            : "flat",
      sampleSize: 0,
      hits: 0,
      oddBucketMin: Number((targetOdd * 0.85).toFixed(2)),
      oddBucketMax: Number((targetOdd * 1.15).toFixed(2)),
      usedPoolLabelHr:
        market === "corners" || market === "cards"
          ? "Poisson procjena (besplatni ESPN nema arhivu kornera/kartona)"
          : "Nema dovoljno povijesnih utakmica u predmemoriji",
      usedPoolLabelEn:
        market === "corners" || market === "cards"
          ? "Poisson estimate (free ESPN lacks historical corners/cards)"
          : "Insufficient historical matches cached",
      recentMatches: [],
    };
  }

  const candidates: Array<{ dist: number; sample: HistoricalOutcomeSample; sameLeague: boolean }> =
    [];
  for (const rec of historyPool) {
    const info = getRecordOutcomeInfo(rec, market, code);
    if (!info) continue;
    const sameLeague = rec.leagueSlug === leagueSlug;
    // Distance based on log-odd / implied probability similarity
    const probDist = Math.abs(info.prob - targetProb);
    const oddDist = Math.abs(
      Math.log(Math.max(1.05, info.odd)) - Math.log(Math.max(1.05, targetOdd)),
    );
    const dist = probDist * 2.2 + oddDist * 0.8 + (sameLeague ? -0.04 : 0);

    candidates.push({
      dist,
      sameLeague,
      sample: {
        eventId: rec.eventId,
        dateZagreb: rec.dateZagreb,
        leagueName: rec.leagueName,
        homeTeamName: rec.homeTeamName,
        awayTeamName: rec.awayTeamName,
        scoreLabel:
          rec.htHome !== null && rec.htAway !== null
            ? `${rec.scoreHome}:${rec.scoreAway} (${rec.htHome}:${rec.htAway})`
            : `${rec.scoreHome}:${rec.scoreAway}`,
        outcomeCode: code,
        actualCode: info.actual,
        impliedProb: Number(info.prob.toFixed(3)),
        odd: Number(info.odd.toFixed(2)),
        hit: info.hit,
      },
    });
  }

  if (candidates.length === 0) {
    return {
      winRate: targetProb,
      impliedProb,
      deltaPct: Number(((targetProb - impliedProb) * 100).toFixed(1)),
      direction: "flat",
      sampleSize: 0,
      hits: 0,
      oddBucketMin: Number((targetOdd * 0.85).toFixed(2)),
      oddBucketMax: Number((targetOdd * 1.15).toFixed(2)),
      usedPoolLabelHr: "Čeka se dovršetak HT/FT baze za ovu ligu",
      usedPoolLabelEn: "Waiting for completed HT/FT history",
      recentMatches: [],
    };
  }

  candidates.sort((a, b) => a.dist - b.dist);
  const chosen = candidates.slice(0, targetSample).map((c) => c.sample);
  const hits = chosen.filter((s) => s.hit).length;
  const winRate = hits / chosen.length;
  const deltaPct = (winRate - impliedProb) * 100;
  const direction: "up" | "down" | "flat" =
    deltaPct >= 1.5 ? "up" : deltaPct <= -1.5 ? "down" : "flat";

  const oddsArr = chosen.map((c) => c.odd);
  const minOdd = Math.min(...oddsArr);
  const maxOdd = Math.max(...oddsArr);

  return {
    winRate: Number(winRate.toFixed(3)),
    impliedProb: Number(impliedProb.toFixed(3)),
    deltaPct: Number(deltaPct.toFixed(1)),
    direction,
    sampleSize: chosen.length,
    hits,
    oddBucketMin: Number(minOdd.toFixed(2)),
    oddBucketMax: Number(maxOdd.toFixed(2)),
    usedPoolLabelHr: `Zadnjih ${chosen.length} sličnih stvarnih utakmica (${minOdd.toFixed(2)}–${maxOdd.toFixed(2)})`,
    usedPoolLabelEn: `Last ${chosen.length} similar real matches (${minOdd.toFixed(2)}–${maxOdd.toFixed(2)})`,
    recentMatches: chosen,
  };
}

function parseRecordEdge(rec: string | null): { winPct: number; reliability: number } {
  if (!rec) return { winPct: 0.5, reliability: 0 };
  const parts = rec.split("-").map((x) => Number(x.trim()));
  const w = parts[0] ?? 0;
  const d = parts[1] ?? 0;
  const l = parts[2] ?? 0;
  const n = w + d + l;
  if (!Number.isFinite(n) || n <= 0) return { winPct: 0.5, reliability: 0 };
  return {
    winPct: clamp((w + 0.5 * d) / n, 0.12, 0.88),
    reliability: clamp(n / 12, 0, 1),
  };
}

function leagueGoalBaseline(slug: string): { home: number; away: number } {
  const s = slug.toLowerCase();
  if (s === "ger.1" || s === "ned.1") return { home: 1.72, away: 1.32 };
  if (s === "uefa.champions") return { home: 1.66, away: 1.26 };
  if (s === "eng.1" || s === "ksa.1") return { home: 1.58, away: 1.24 };
  if (s === "esp.1" || s === "ita.1" || s === "por.1" || s === "cro.1") {
    return { home: 1.44, away: 1.08 };
  }
  return { home: 1.48, away: 1.16 };
}

/**
 * Estimates expected match lambdas (FT + 1H/2H splits) from market odds and real team history/records.
 */
export function estimateMatchLambdas(match: RawSoccerMatch): {
  lh: number;
  la: number;
  l1H: number;
  l1A: number;
  l2H: number;
  l2A: number;
  hasMarketOdds: boolean;
} {
  const odds = match.odds ?? {
    homeOdd: null,
    drawOdd: null,
    awayOdd: null,
    overLine: null,
    overOdd: null,
    underOdd: null,
    spreadLine: null,
    spreadHomeOdd: null,
    spreadAwayOdd: null,
    provider: null,
  };
  const mkt1x2 = devigThreeWay(odds.homeOdd, odds.drawOdd, odds.awayOdd);
  const validOuLine =
    odds.overLine !== null &&
    (Math.abs(odds.overLine - 1.5) < 0.06 ||
      Math.abs(odds.overLine - 2.5) < 0.06 ||
      Math.abs(odds.overLine - 3.5) < 0.06 ||
      Math.abs(odds.overLine - 4.5) < 0.06)
      ? odds.overLine
      : null;
  const mktOu = validOuLine !== null ? devigTwoWay(odds.overOdd, odds.underOdd) : null;

  const base = leagueGoalBaseline(match.leagueSlug);
  const hRec = parseRecordEdge(match.homeRecord);
  const aRec = parseRecordEdge(match.awayRecord);
  const fBonusH = formBonus(match.homeForm);
  const fBonusA = formBonus(match.awayForm);

  const hEdge = (hRec.winPct - 0.5) * hRec.reliability + fBonusH * 0.45;
  const aEdge = (aRec.winPct - 0.5) * aRec.reliability + fBonusA * 0.45;

  const priorHFor = clamp(base.home * (1 + hEdge * 0.65), 0.6, 2.7);
  const priorHAg = clamp(base.away * (1 - hEdge * 0.55), 0.55, 2.4);
  const priorAFor = clamp(base.away * (1 + aEdge * 0.65), 0.5, 2.5);
  const priorAAg = clamp(base.home * (1 - aEdge * 0.55), 0.6, 2.5);

  const hProf = teamFormLambda(match.homeRecent, priorHFor, priorHAg);
  const aProf = teamFormLambda(match.awayRecent, priorAFor, priorAAg);
  const denomAway = Math.max(0.75, base.away);
  const denomHome = Math.max(0.75, base.home);

  const strengthGap = hEdge - aEdge;
  const formLh = clamp(
    ((hProf.avgFor * aProf.avgAgainst) / denomAway) * 0.65 + priorHFor * 0.35 + strengthGap * 0.32,
    0.35,
    3.5,
  );
  const formLa = clamp(
    ((aProf.avgFor * hProf.avgAgainst) / denomHome) * 0.65 + priorAFor * 0.35 - strengthGap * 0.28,
    0.3,
    3.2,
  );

  let lh = formLh;
  let la = formLa;
  const hasMarketOdds = mkt1x2 !== null;

  if (mkt1x2) {
    const fitted = fitLambdasToMarket(
      mkt1x2.home,
      mkt1x2.draw,
      mkt1x2.away,
      mktOu ? validOuLine : null,
      mktOu ? mktOu.over : null,
    );
    // Sharp market anchor blended with real form data when form sample exists
    const formWeight = hProf.count >= 3 && aProf.count >= 3 ? 0.2 : 0.08;
    lh = fitted.lh * (1 - formWeight) + formLh * formWeight;
    la = fitted.la * (1 - formWeight) + formLa * formWeight;
  }

  // Classic football half split: ~44% first half, ~56% second half
  const l1H = lh * 0.445;
  const l1A = la * 0.445;
  const l2H = lh * 0.555;
  const l2A = la * 0.555;

  return {
    lh: Number(lh.toFixed(3)),
    la: Number(la.toFixed(3)),
    l1H: Number(l1H.toFixed(3)),
    l1A: Number(l1A.toFixed(3)),
    l2H: Number(l2H.toFixed(3)),
    l2A: Number(l2A.toFixed(3)),
    hasMarketOdds,
  };
}

function buildSingleMarketPick(
  market: MathMarket,
  options: MarketOption[],
  oddsProvider: string | null,
  leagueSlug: string,
  historyPool: HistoricalBacktestRecord[],
  actualCode: string | null,
): MarketPick {
  const best = [...options].sort((a, b) => b.prob - a.prob)[0]!;
  const winRate = computeWinRateFromHistory(
    market,
    best.code,
    best.odd,
    best.prob,
    leagueSlug,
    historyPool,
    15,
  );
  return {
    market,
    code: best.code,
    labelHr: best.labelHr,
    labelEn: best.labelEn,
    probability: Number(best.prob.toFixed(3)),
    odd: best.odd,
    oddIsMarket: best.oddIsMarket,
    oddsProvider: best.oddIsMarket ? oddsProvider : null,
    winRate,
    options: options.map((o) => ({ ...o, prob: Number(o.prob.toFixed(3)) })),
    actualCode,
    isCorrect: actualCode !== null ? actualCode === best.code : null,
  };
}

export function evaluateSoccerMatch(
  match: RawSoccerMatch,
  historyPool: HistoricalBacktestRecord[],
): MathPredMatchRow {
  const odds = match.odds ?? {
    homeOdd: null,
    drawOdd: null,
    awayOdd: null,
    overLine: null,
    overOdd: null,
    underOdd: null,
    spreadLine: null,
    spreadHomeOdd: null,
    spreadAwayOdd: null,
    provider: null,
  };
  const { lh, la, l1H, l1A, l2H, l2A, hasMarketOdds } = estimateMatchLambdas(match);
  const ft = buildFullTimeMatrix(lh, la);
  const htftProbs = computeHtFtMatrix(l1H, l1A, l2H, l2A);
  const actualHtFt = computeActualHtFt(
    match.htHome,
    match.htAway,
    match.scoreHome,
    match.scoreAway,
  );
  const isFinished =
    match.statusKind === "finished" && match.scoreHome !== null && match.scoreAway !== null;
  const actual1x2 = isFinished
    ? signFromDiff((match.scoreHome ?? 0) - (match.scoreAway ?? 0))
    : null;
  const actualOu25 = isFinished
    ? (match.scoreHome ?? 0) + (match.scoreAway ?? 0) >= 3
      ? "O2.5"
      : "U2.5"
    : null;
  const actualBtts = isFinished
    ? (match.scoreHome ?? 0) >= 1 && (match.scoreAway ?? 0) >= 1
      ? "BTTS+"
      : "BTTS-"
    : null;
  const actualExact = isFinished ? `${match.scoreHome}-${match.scoreAway}` : null;

  // Market 1: HT/FT (9 codes)
  const htftOptions: MarketOption[] = ALL_HTFT_CODES.map((code) => ({
    code,
    labelHr: code,
    labelEn: code,
    prob: htftProbs[code],
    odd: fairOddFromProb(htftProbs[code], 1.07),
    oddIsMarket: false,
  }));

  // Market 2: 1X2
  const opt1x2: MarketOption[] = [
    {
      code: "1",
      labelHr: "1 (Domaćin)",
      labelEn: "1 (Home)",
      prob: ft.homeWin,
      odd: odds.homeOdd ?? fairOddFromProb(ft.homeWin, 1.05),
      oddIsMarket: odds.homeOdd !== null,
    },
    {
      code: "X",
      labelHr: "X (Neriješeno)",
      labelEn: "X (Draw)",
      prob: ft.draw,
      odd: odds.drawOdd ?? fairOddFromProb(ft.draw, 1.05),
      oddIsMarket: odds.drawOdd !== null,
    },
    {
      code: "2",
      labelHr: "2 (Gost)",
      labelEn: "2 (Away)",
      prob: ft.awayWin,
      odd: odds.awayOdd ?? fairOddFromProb(ft.awayWin, 1.05),
      oddIsMarket: odds.awayOdd !== null,
    },
  ];

  // Market 3: O/U 2.5
  const is25Line = odds.overLine === 2.5;
  const optOu25: MarketOption[] = [
    {
      code: "O2.5",
      labelHr: "Više od 2.5",
      labelEn: "Over 2.5",
      prob: ft.over25,
      odd: is25Line && odds.overOdd ? odds.overOdd : fairOddFromProb(ft.over25, 1.05),
      oddIsMarket: is25Line && odds.overOdd !== null,
    },
    {
      code: "U2.5",
      labelHr: "Manje od 2.5",
      labelEn: "Under 2.5",
      prob: ft.under25,
      odd: is25Line && odds.underOdd ? odds.underOdd : fairOddFromProb(ft.under25, 1.05),
      oddIsMarket: is25Line && odds.underOdd !== null,
    },
  ];

  // Market 4: BTTS
  const optBtts: MarketOption[] = [
    {
      code: "BTTS+",
      labelHr: "Oba daju gol (DA)",
      labelEn: "BTTS Yes",
      prob: ft.bttsYes,
      odd: fairOddFromProb(ft.bttsYes, 1.06),
      oddIsMarket: false,
    },
    {
      code: "BTTS-",
      labelHr: "Oba daju gol (NE)",
      labelEn: "BTTS No",
      prob: ft.bttsNo,
      odd: fairOddFromProb(ft.bttsNo, 1.06),
      oddIsMarket: false,
    },
  ];

  // Market 5: Asian Handicap (use ESPN spread line if available, else -0.5 / +0.5)
  const spLine = odds.spreadLine;
  const ahOptions: MarketOption[] = [
    {
      code: "-1.5",
      labelHr: "Domaćin -1.5",
      labelEn: "Home -1.5",
      prob: ft.spreadProbs["-1.5"] ?? 0.25,
      odd:
        spLine === -1.5 && odds.spreadHomeOdd
          ? odds.spreadHomeOdd
          : fairOddFromProb(ft.spreadProbs["-1.5"] ?? 0.25, 1.05),
      oddIsMarket: spLine === -1.5 && odds.spreadHomeOdd !== null,
    },
    {
      code: "-0.5",
      labelHr: "Domaćin -0.5",
      labelEn: "Home -0.5",
      prob: ft.spreadProbs["-0.5"] ?? ft.homeWin,
      odd:
        spLine === -0.5 && odds.spreadHomeOdd
          ? odds.spreadHomeOdd
          : fairOddFromProb(ft.spreadProbs["-0.5"] ?? ft.homeWin, 1.05),
      oddIsMarket: spLine === -0.5 && odds.spreadHomeOdd !== null,
    },
    {
      code: "+0.5",
      labelHr: "Domaćin +0.5",
      labelEn: "Home +0.5",
      prob: ft.spreadProbs["+0.5"] ?? ft.homeWin + ft.draw,
      odd:
        spLine === 0.5 && odds.spreadHomeOdd
          ? odds.spreadHomeOdd
          : fairOddFromProb(ft.spreadProbs["+0.5"] ?? ft.homeWin + ft.draw, 1.05),
      oddIsMarket: spLine === 0.5 && odds.spreadHomeOdd !== null,
    },
    {
      code: "+1.5",
      labelHr: "Domaćin +1.5",
      labelEn: "Home +1.5",
      prob: ft.spreadProbs["+1.5"] ?? 0.8,
      odd:
        spLine === 1.5 && odds.spreadHomeOdd
          ? odds.spreadHomeOdd
          : fairOddFromProb(ft.spreadProbs["+1.5"] ?? 0.8, 1.05),
      oddIsMarket: spLine === 1.5 && odds.spreadHomeOdd !== null,
    },
  ];
  // Select the most balanced Asian handicap line near 50-68% probability
  const ahBest = [...ahOptions].sort(
    (a, b) => Math.abs(a.prob - 0.58) - Math.abs(b.prob - 0.58),
  )[0]!;
  const ahWinRate = computeWinRateFromHistory(
    "ah",
    ahBest.code,
    ahBest.odd,
    ahBest.prob,
    match.leagueSlug,
    historyPool,
    15,
  );
  const ahPick: MarketPick = {
    market: "ah",
    code: ahBest.code,
    labelHr: ahBest.labelHr,
    labelEn: ahBest.labelEn,
    probability: Number(ahBest.prob.toFixed(3)),
    odd: ahBest.odd,
    oddIsMarket: ahBest.oddIsMarket,
    oddsProvider: ahBest.oddIsMarket ? odds.provider : null,
    winRate: ahWinRate,
    options: ahOptions.map((o) => ({ ...o, prob: Number(o.prob.toFixed(3)) })),
    actualCode: isFinished ? `${match.scoreHome}:${match.scoreAway}` : null,
    isCorrect: isFinished
      ? (match.scoreHome ?? 0) - (match.scoreAway ?? 0) + Number(ahBest.code) > 0
      : null,
  };

  // Market 6: Exact score (ensure coherent exact score is included & selected as top pick)
  const exactPool = [...ft.exactScores];
  if (!exactPool.some((s) => s.score === ft.coherentExact.score)) {
    exactPool.unshift(ft.coherentExact);
  }
  const exactOptions: MarketOption[] = exactPool.map((s) => ({
    code: s.score,
    labelHr: s.score.replace("-", ":"),
    labelEn: s.score.replace("-", ":"),
    prob: s.prob,
    odd: fairOddFromProb(s.prob, 1.1),
    oddIsMarket: false,
  }));
  const coherentOpt =
    exactOptions.find((o) => o.code === ft.coherentExact.score) ?? exactOptions[0]!;
  const exactWinRate = computeWinRateFromHistory(
    "exact",
    coherentOpt.code,
    coherentOpt.odd,
    coherentOpt.prob,
    match.leagueSlug,
    historyPool,
    15,
  );
  const pickExact: MarketPick = {
    market: "exact",
    code: coherentOpt.code,
    labelHr: coherentOpt.labelHr,
    labelEn: coherentOpt.labelEn,
    probability: Number(coherentOpt.prob.toFixed(3)),
    odd: coherentOpt.odd,
    oddIsMarket: false,
    oddsProvider: null,
    winRate: exactWinRate,
    options: exactOptions.map((o) => ({ ...o, prob: Number(o.prob.toFixed(3)) })),
    actualCode: actualExact,
    isCorrect: actualExact !== null ? actualExact === coherentOpt.code : null,
  };

  // Market 7: Corners O/U 9.5 (Poisson scaled by attacking pace)
  const expectedCorners = clamp(8.2 + (lh + la) * 0.72, 7.8, 12.8);
  const cornerPmf = poissonPmf(expectedCorners, 22);
  let under95 = 0;
  for (let k = 0; k <= 9; k += 1) under95 += cornerPmf[k] ?? 0;
  const over95 = clamp(1 - under95, 0.08, 0.92);
  const optCorners: MarketOption[] = [
    {
      code: "O9.5",
      labelHr: "Korneri +9.5",
      labelEn: "Corners O9.5",
      prob: over95,
      odd: fairOddFromProb(over95, 1.07),
      oddIsMarket: false,
    },
    {
      code: "U9.5",
      labelHr: "Korneri -9.5",
      labelEn: "Corners U9.5",
      prob: 1 - over95,
      odd: fairOddFromProb(1 - over95, 1.07),
      oddIsMarket: false,
    },
  ];

  // Market 8: Cards O/U 3.5 (tighter games tend to produce more cards)
  const closeness = Math.exp(-Math.abs(lh - la) * 0.65);
  const expectedCards = clamp(3.15 + closeness * 1.15, 2.8, 5.1);
  const cardPmf = poissonPmf(expectedCards, 12);
  let under35 = 0;
  for (let k = 0; k <= 3; k += 1) under35 += cardPmf[k] ?? 0;
  const over35 = clamp(1 - under35, 0.1, 0.92);
  const optCards: MarketOption[] = [
    {
      code: "O3.5",
      labelHr: "Kartoni +3.5",
      labelEn: "Cards O3.5",
      prob: over35,
      odd: fairOddFromProb(over35, 1.07),
      oddIsMarket: false,
    },
    {
      code: "U3.5",
      labelHr: "Kartoni -3.5",
      labelEn: "Cards U3.5",
      prob: 1 - over35,
      odd: fairOddFromProb(1 - over35, 1.07),
      oddIsMarket: false,
    },
  ];

  const htftPick = buildSingleMarketPick(
    "htft",
    htftOptions,
    odds.provider,
    match.leagueSlug,
    historyPool,
    actualHtFt,
  );
  const pick1x2 = buildSingleMarketPick(
    "1x2",
    opt1x2,
    odds.provider,
    match.leagueSlug,
    historyPool,
    actual1x2,
  );
  const pickOu25 = buildSingleMarketPick(
    "ou25",
    optOu25,
    odds.provider,
    match.leagueSlug,
    historyPool,
    actualOu25,
  );
  const pickBtts = buildSingleMarketPick(
    "btts",
    optBtts,
    odds.provider,
    match.leagueSlug,
    historyPool,
    actualBtts,
  );
  const pickCorners = buildSingleMarketPick(
    "corners",
    optCorners,
    odds.provider,
    match.leagueSlug,
    historyPool,
    null,
  );
  const pickCards = buildSingleMarketPick(
    "cards",
    optCards,
    odds.provider,
    match.leagueSlug,
    historyPool,
    null,
  );

  const explanationHr = `Očekivani golovi: ${lh.toFixed(2)} – ${la.toFixed(2)} (1. pol. ${l1H.toFixed(2)}–${l1A.toFixed(2)}, 2. pol. ${l2H.toFixed(2)}–${l2A.toFixed(2)}). Top HT/FT prijelaz je ${htftPick.code} (${Math.round(htftPick.probability * 100)}%). ${
    htftPick.winRate.sampleSize > 0
      ? `WinRate na zadnjih ${htftPick.winRate.sampleSize} sličnih utakmica iznosi ${Math.round(htftPick.winRate.winRate * 100)}% (${htftPick.winRate.direction === "up" ? "↑ iznad tečaja" : htftPick.winRate.direction === "down" ? "↓ ispod tečaja" : "≈ u skladu s tečajem"}).`
      : ""
  }`;
  const explanationEn = `Expected goals: ${lh.toFixed(2)} – ${la.toFixed(2)} (1H ${l1H.toFixed(2)}–${l1A.toFixed(2)}, 2H ${l2H.toFixed(2)}–${l2A.toFixed(2)}). Top HT/FT transition is ${htftPick.code} (${Math.round(htftPick.probability * 100)}%).`;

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
    statusDetail: match.statusDetail,
    scoreHome: match.scoreHome,
    scoreAway: match.scoreAway,
    htHome: match.htHome,
    htAway: match.htAway,
    actualHtFt,
    lambdaHome: lh,
    lambdaAway: la,
    lambda1HHome: l1H,
    lambda1HAway: l1A,
    lambda2HHome: l2H,
    lambda2HAway: l2A,
    hasMarketOdds,
    oddsProvider: odds.provider,
    explanationHr,
    explanationEn,
    markets: {
      htft: htftPick,
      "1x2": pick1x2,
      ou25: pickOu25,
      btts: pickBtts,
      ah: ahPick,
      exact: pickExact,
      corners: pickCorners,
      cards: pickCards,
    },
  };
}
