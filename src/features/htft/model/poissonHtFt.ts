import {
  ALL_HTFT_CODES,
  type HtFtCode,
  type HtFtMatchRecord,
  type HtFtPrediction,
  type HtFtTransitionAdvice,
  type HtFtTransitionCode,
} from "./types";

export const MIN_REQUIRED_MATCHES = 8;
const MAX_HALF_GOALS = 6;
const HALF_LIFE_DAYS = 60;
const SHRINKAGE_K = 4;
const CONDITIONAL_PRIOR_N = 28;

export type HtSign = "1" | "X" | "2";

export interface TeamHalfStats {
  homeGames: number;
  awayGames: number;
  totalKnownGames: number;
  unknownHalfGames: number;
  wHomeGames: number;
  wHome1HFor: number;
  wHome1HAg: number;
  wHome2HFor: number;
  wHome2HAg: number;
  wAwayGames: number;
  wAway1HFor: number;
  wAway1HAg: number;
  wAway2HFor: number;
  wAway2HAg: number;
  // Empirical HT/FT transition tracking across known 90-min games
  turnaroundForCount: number;
  wTurnaroundFor: number;
  blownLeadCount: number;
  wBlownLead: number;
  collapsedLeadCount: number;
  wCollapsedLead: number;
  drawThenWinCount: number;
  wDrawThenWin: number;
  drawThenLoseCount: number;
  wDrawThenLose: number;
  wTotalKnown: number;
}

export interface LeagueHalfAverages {
  games: number;
  wGames: number;
  avg1HHome: number;
  avg1HAway: number;
  avg2HHome: number;
  avg2HAway: number;
}

export interface ConditionalMultipliers {
  "1": { homeMult: number; awayMult: number };
  X: { homeMult: number; awayMult: number };
  "2": { homeMult: number; awayMult: number };
}

export interface HistoryFeatureIndex {
  teamStats: Map<string, TeamHalfStats>;
  leagueStats: Map<string, LeagueHalfAverages>;
  globalLeague: LeagueHalfAverages;
  conditionalByLeague: Map<string, ConditionalMultipliers>;
  globalConditional: ConditionalMultipliers;
}

const DEFAULT_LEAGUE_AVG: LeagueHalfAverages = {
  games: 0,
  wGames: 0,
  avg1HHome: 0.68,
  avg1HAway: 0.52,
  avg2HHome: 0.84,
  avg2HAway: 0.66,
};

const DEFAULT_CONDITIONAL: ConditionalMultipliers = {
  "1": { homeMult: 0.96, awayMult: 1.07 },
  X: { homeMult: 1.0, awayMult: 1.0 },
  "2": { homeMult: 1.12, awayMult: 0.95 },
};

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function actualHtFtCode(m: {
  htHome: number | null;
  htAway: number | null;
  ftHome90: number | null;
  ftAway90: number | null;
}): HtFtCode | null {
  if (
    m.htHome === null ||
    m.htAway === null ||
    m.ftHome90 === null ||
    m.ftAway90 === null
  ) {
    return null;
  }
  const ht: HtSign =
    m.htHome > m.htAway ? "1" : m.htHome < m.htAway ? "2" : "X";
  const ft: HtSign =
    m.ftHome90 > m.ftAway90 ? "1" : m.ftHome90 < m.ftAway90 ? "2" : "X";
  return `${ht}/${ft}` as HtFtCode;
}

export function poissonPmfArray(
  lambda: number,
  maxGoals = MAX_HALF_GOALS,
): number[] {
  const safeLambda = clamp(lambda, 0.02, 8);
  const probs = new Array<number>(maxGoals + 1).fill(0);
  let p = Math.exp(-safeLambda);
  probs[0] = p;
  let sum = p;
  for (let k = 1; k <= maxGoals; k++) {
    p = (p * safeLambda) / k;
    probs[k] = p;
    sum += p;
  }
  // Absorb tiny tail probability into the top bucket so pmf sums strictly to 1
  if (sum > 0) {
    for (let k = 0; k <= maxGoals; k++) {
      probs[k] = (probs[k] ?? 0) / sum;
    }
  }
  return probs;
}

function emptyTeamStats(): TeamHalfStats {
  return {
    homeGames: 0,
    awayGames: 0,
    totalKnownGames: 0,
    unknownHalfGames: 0,
    wHomeGames: 0,
    wHome1HFor: 0,
    wHome1HAg: 0,
    wHome2HFor: 0,
    wHome2HAg: 0,
    wAwayGames: 0,
    wAway1HFor: 0,
    wAway1HAg: 0,
    wAway2HFor: 0,
    wAway2HAg: 0,
    turnaroundForCount: 0,
    wTurnaroundFor: 0,
    blownLeadCount: 0,
    wBlownLead: 0,
    collapsedLeadCount: 0,
    wCollapsedLead: 0,
    drawThenWinCount: 0,
    wDrawThenWin: 0,
    drawThenLoseCount: 0,
    wDrawThenLose: 0,
    wTotalKnown: 0,
  };
}

interface CondAccum {
  wAll: number;
  wAll2H: number;
  wAll2A: number;
  bySign: Record<HtSign, { w: number; w2H: number; w2A: number }>;
}

function newCondAccum(): CondAccum {
  return {
    wAll: 0,
    wAll2H: 0,
    wAll2A: 0,
    bySign: {
      "1": { w: 0, w2H: 0, w2A: 0 },
      X: { w: 0, w2H: 0, w2A: 0 },
      "2": { w: 0, w2H: 0, w2A: 0 },
    },
  };
}

function finalizeCondAccum(acc: CondAccum): ConditionalMultipliers {
  if (acc.wAll <= 0) return DEFAULT_CONDITIONAL;
  const baseH = Math.max(0.25, acc.wAll2H / acc.wAll);
  const baseA = Math.max(0.25, acc.wAll2A / acc.wAll);
  const calc = (s: HtSign) => {
    const b = acc.bySign[s];
    if (b.w <= 0) return DEFAULT_CONDITIONAL[s];
    const obsH = b.w2H / b.w;
    const obsA = b.w2A / b.w;
    const rawMultH = obsH / baseH;
    const rawMultA = obsA / baseA;
    const shrunkH =
      (b.w * rawMultH + CONDITIONAL_PRIOR_N * DEFAULT_CONDITIONAL[s].homeMult) /
      (b.w + CONDITIONAL_PRIOR_N);
    const shrunkA =
      (b.w * rawMultA + CONDITIONAL_PRIOR_N * DEFAULT_CONDITIONAL[s].awayMult) /
      (b.w + CONDITIONAL_PRIOR_N);
    return {
      homeMult: clamp(shrunkH, 0.72, 1.38),
      awayMult: clamp(shrunkA, 0.72, 1.38),
    };
  };
  return {
    "1": calc("1"),
    X: calc("X"),
    "2": calc("2"),
  };
}

export function buildHistoryFeatureIndex(
  matches: HtFtMatchRecord[],
  referenceIso: string,
): HistoryFeatureIndex {
  const refMs = new Date(referenceIso).getTime();
  const teamStats = new Map<string, TeamHalfStats>();
  const leagueAccum = new Map<
    string,
    {
      games: number;
      w: number;
      s1H: number;
      s1A: number;
      s2H: number;
      s2A: number;
    }
  >();
  const globalAccum = { games: 0, w: 0, s1H: 0, s1A: 0, s2H: 0, s2A: 0 };
  const condAccumByLeague = new Map<string, CondAccum>();
  const globalCondAccum = newCondAccum();

  for (const m of matches) {
    if (m.statusKind !== "finished") continue;
    const mMs = new Date(m.kickoffIso).getTime();
    if (!Number.isFinite(mMs) || mMs >= refMs) continue;

    let hStat = teamStats.get(m.homeTeamId);
    if (!hStat) {
      hStat = emptyTeamStats();
      teamStats.set(m.homeTeamId, hStat);
    }
    let aStat = teamStats.get(m.awayTeamId);
    if (!aStat) {
      aStat = emptyTeamStats();
      teamStats.set(m.awayTeamId, aStat);
    }

    if (
      !m.htKnown ||
      m.htHome === null ||
      m.htAway === null ||
      m.shHome === null ||
      m.shAway === null
    ) {
      hStat.unknownHalfGames += 1;
      aStat.unknownHalfGames += 1;
      continue;
    }

    const ageDays = Math.max(0, (refMs - mMs) / (24 * 3600 * 1000));
    const w = Math.exp(-ageDays / HALF_LIFE_DAYS);

    hStat.homeGames += 1;
    hStat.totalKnownGames += 1;
    hStat.wHomeGames += w;
    hStat.wHome1HFor += w * m.htHome;
    hStat.wHome1HAg += w * m.htAway;
    hStat.wHome2HFor += w * m.shHome;
    hStat.wHome2HAg += w * m.shAway;

    aStat.awayGames += 1;
    aStat.totalKnownGames += 1;
    aStat.wAwayGames += w;
    aStat.wAway1HFor += w * m.htAway;
    aStat.wAway1HAg += w * m.htHome;
    aStat.wAway2HFor += w * m.shAway;
    aStat.wAway2HAg += w * m.shHome;

    let lg = leagueAccum.get(m.leagueSlug);
    if (!lg) {
      lg = { games: 0, w: 0, s1H: 0, s1A: 0, s2H: 0, s2A: 0 };
      leagueAccum.set(m.leagueSlug, lg);
    }
    lg.games += 1;
    lg.w += w;
    lg.s1H += w * m.htHome;
    lg.s1A += w * m.htAway;
    lg.s2H += w * m.shHome;
    lg.s2A += w * m.shAway;

    globalAccum.games += 1;
    globalAccum.w += w;
    globalAccum.s1H += w * m.htHome;
    globalAccum.s1A += w * m.htAway;
    globalAccum.s2H += w * m.shHome;
    globalAccum.s2A += w * m.shAway;

    const htSign: HtSign =
      m.htHome > m.htAway ? "1" : m.htHome < m.htAway ? "2" : "X";
    const ftH90 = m.ftHome90 ?? m.htHome + m.shHome;
    const ftA90 = m.ftAway90 ?? m.htAway + m.shAway;
    const ftSign: HtSign = ftH90 > ftA90 ? "1" : ftH90 < ftA90 ? "2" : "X";

    hStat.wTotalKnown += w;
    aStat.wTotalKnown += w;

    // Home team perspective
    if (htSign === "2" && ftSign === "1") {
      hStat.turnaroundForCount += 1;
      hStat.wTurnaroundFor += w;
    }
    if (htSign === "1" && (ftSign === "2" || ftSign === "X")) {
      hStat.blownLeadCount += 1;
      hStat.wBlownLead += w;
      if (ftSign === "2") {
        hStat.collapsedLeadCount += 1;
        hStat.wCollapsedLead += w;
      }
    }
    if (htSign === "X" && ftSign === "1") {
      hStat.drawThenWinCount += 1;
      hStat.wDrawThenWin += w;
    } else if (htSign === "X" && ftSign === "2") {
      hStat.drawThenLoseCount += 1;
      hStat.wDrawThenLose += w;
    }

    // Away team perspective
    if (htSign === "1" && ftSign === "2") {
      aStat.turnaroundForCount += 1;
      aStat.wTurnaroundFor += w;
    }
    if (htSign === "2" && (ftSign === "1" || ftSign === "X")) {
      aStat.blownLeadCount += 1;
      aStat.wBlownLead += w;
      if (ftSign === "1") {
        aStat.collapsedLeadCount += 1;
        aStat.wCollapsedLead += w;
      }
    }
    if (htSign === "X" && ftSign === "2") {
      aStat.drawThenWinCount += 1;
      aStat.wDrawThenWin += w;
    } else if (htSign === "X" && ftSign === "1") {
      aStat.drawThenLoseCount += 1;
      aStat.wDrawThenLose += w;
    }

    let lCond = condAccumByLeague.get(m.leagueSlug);
    if (!lCond) {
      lCond = newCondAccum();
      condAccumByLeague.set(m.leagueSlug, lCond);
    }
    lCond.wAll += w;
    lCond.wAll2H += w * m.shHome;
    lCond.wAll2A += w * m.shAway;
    lCond.bySign[htSign].w += w;
    lCond.bySign[htSign].w2H += w * m.shHome;
    lCond.bySign[htSign].w2A += w * m.shAway;

    globalCondAccum.wAll += w;
    globalCondAccum.wAll2H += w * m.shHome;
    globalCondAccum.wAll2A += w * m.shAway;
    globalCondAccum.bySign[htSign].w += w;
    globalCondAccum.bySign[htSign].w2H += w * m.shHome;
    globalCondAccum.bySign[htSign].w2A += w * m.shAway;
  }

  const globalLeague: LeagueHalfAverages =
    globalAccum.w > 0
      ? {
          games: globalAccum.games,
          wGames: globalAccum.w,
          avg1HHome: clamp(globalAccum.s1H / globalAccum.w, 0.3, 1.5),
          avg1HAway: clamp(globalAccum.s1A / globalAccum.w, 0.25, 1.4),
          avg2HHome: clamp(globalAccum.s2H / globalAccum.w, 0.35, 1.8),
          avg2HAway: clamp(globalAccum.s2A / globalAccum.w, 0.3, 1.6),
        }
      : DEFAULT_LEAGUE_AVG;

  const leagueStats = new Map<string, LeagueHalfAverages>();
  for (const [slug, lg] of leagueAccum) {
    const shrink = 25;
    const denom = lg.w + shrink;
    leagueStats.set(slug, {
      games: lg.games,
      wGames: lg.w,
      avg1HHome: clamp(
        (lg.s1H + shrink * globalLeague.avg1HHome) / denom,
        0.3,
        1.6,
      ),
      avg1HAway: clamp(
        (lg.s1A + shrink * globalLeague.avg1HAway) / denom,
        0.25,
        1.5,
      ),
      avg2HHome: clamp(
        (lg.s2H + shrink * globalLeague.avg2HHome) / denom,
        0.35,
        1.8,
      ),
      avg2HAway: clamp(
        (lg.s2A + shrink * globalLeague.avg2HAway) / denom,
        0.3,
        1.6,
      ),
    });
  }

  const globalConditional = finalizeCondAccum(globalCondAccum);
  const conditionalByLeague = new Map<string, ConditionalMultipliers>();
  for (const [slug, acc] of condAccumByLeague) {
    if (acc.wAll >= 30) {
      conditionalByLeague.set(slug, finalizeCondAccum(acc));
    }
  }

  return {
    teamStats,
    leagueStats,
    globalLeague,
    conditionalByLeague,
    globalConditional,
  };
}

function emptyProbs(): Record<HtFtCode, number> {
  return {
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
}

function computeUniformBaseline(): Record<HtFtCode, number> {
  const probs = emptyProbs();
  const v = 1 / ALL_HTFT_CODES.length;
  for (const code of ALL_HTFT_CODES) probs[code] = v;
  return probs;
}

function blendTeamHalfRate(
  primaryW: number,
  primaryGoals: number,
  secondaryW: number,
  secondaryGoals: number,
  leagueAvgPrimary: number,
  leagueAvgSecondary: number,
): number {
  // Primary venue gets full weight; opposite venue gets 0.65 weight normalized by league venue avg.
  const secRatio =
    secondaryW > 0 && leagueAvgSecondary > 0
      ? secondaryGoals / secondaryW / leagueAvgSecondary
      : 1;
  const effW = primaryW + 0.65 * secondaryW;
  const effGoals =
    primaryGoals + 0.65 * secondaryW * secRatio * leagueAvgPrimary;
  return (effGoals + SHRINKAGE_K * leagueAvgPrimary) / (effW + SHRINKAGE_K);
}

export function predictMatchFromIndex(
  match: HtFtMatchRecord,
  index: HistoryFeatureIndex,
  threshold = 0.24,
): HtFtPrediction {
  const homeStat = index.teamStats.get(match.homeTeamId) ?? emptyTeamStats();
  const awayStat = index.teamStats.get(match.awayTeamId) ?? emptyTeamStats();
  const leagueAvg =
    index.leagueStats.get(match.leagueSlug) ?? index.globalLeague;
  const condMult =
    index.conditionalByLeague.get(match.leagueSlug) ?? index.globalConditional;

  const hasUnknownHalfSample =
    homeStat.unknownHalfGames > 0 || awayStat.unknownHalfGames > 0;
  const minPlayed = Math.min(
    homeStat.totalKnownGames,
    awayStat.totalKnownGames,
  );

  let skipReason: string | null = null;
  if (minPlayed < MIN_REQUIRED_MATCHES) {
    skipReason =
      hasUnknownHalfSample &&
      homeStat.totalKnownGames + homeStat.unknownHalfGames >=
        MIN_REQUIRED_MATCHES
        ? "Nepoznati golovi po poluvremenu u uzorku"
        : `Premalo utakmica s poznatim poluvremenom (${minPlayed}/${MIN_REQUIRED_MATCHES})`;
  }

  const home1HAtkRate = blendTeamHalfRate(
    homeStat.wHomeGames,
    homeStat.wHome1HFor,
    homeStat.wAwayGames,
    homeStat.wAway1HFor,
    leagueAvg.avg1HHome,
    leagueAvg.avg1HAway,
  );
  const home1HDefRate = blendTeamHalfRate(
    homeStat.wHomeGames,
    homeStat.wHome1HAg,
    homeStat.wAwayGames,
    homeStat.wAway1HAg,
    leagueAvg.avg1HAway,
    leagueAvg.avg1HHome,
  );
  const away1HAtkRate = blendTeamHalfRate(
    awayStat.wAwayGames,
    awayStat.wAway1HFor,
    awayStat.wHomeGames,
    awayStat.wHome1HFor,
    leagueAvg.avg1HAway,
    leagueAvg.avg1HHome,
  );
  const away1HDefRate = blendTeamHalfRate(
    awayStat.wAwayGames,
    awayStat.wAway1HAg,
    awayStat.wHomeGames,
    awayStat.wHome1HAg,
    leagueAvg.avg1HHome,
    leagueAvg.avg1HAway,
  );

  const lambda1HHome = clamp(
    leagueAvg.avg1HHome *
      (home1HAtkRate / leagueAvg.avg1HHome) *
      (away1HDefRate / leagueAvg.avg1HHome),
    0.12,
    3.6,
  );
  const lambda1HAway = clamp(
    leagueAvg.avg1HAway *
      (away1HAtkRate / leagueAvg.avg1HAway) *
      (home1HDefRate / leagueAvg.avg1HAway),
    0.12,
    3.6,
  );

  const home2HAtkRate = blendTeamHalfRate(
    homeStat.wHomeGames,
    homeStat.wHome2HFor,
    homeStat.wAwayGames,
    homeStat.wAway2HFor,
    leagueAvg.avg2HHome,
    leagueAvg.avg2HAway,
  );
  const home2HDefRate = blendTeamHalfRate(
    homeStat.wHomeGames,
    homeStat.wHome2HAg,
    homeStat.wAwayGames,
    homeStat.wAway2HAg,
    leagueAvg.avg2HAway,
    leagueAvg.avg2HHome,
  );
  const away2HAtkRate = blendTeamHalfRate(
    awayStat.wAwayGames,
    awayStat.wAway2HFor,
    awayStat.wHomeGames,
    awayStat.wHome2HFor,
    leagueAvg.avg2HAway,
    leagueAvg.avg2HHome,
  );
  const away2HDefRate = blendTeamHalfRate(
    awayStat.wAwayGames,
    awayStat.wAway2HAg,
    awayStat.wHomeGames,
    awayStat.wHome2HAg,
    leagueAvg.avg2HHome,
    leagueAvg.avg2HAway,
  );

  const lambda2HBaseHome = clamp(
    leagueAvg.avg2HHome *
      (home2HAtkRate / leagueAvg.avg2HHome) *
      (away2HDefRate / leagueAvg.avg2HHome),
    0.15,
    4.0,
  );
  const lambda2HBaseAway = clamp(
    leagueAvg.avg2HAway *
      (away2HAtkRate / leagueAvg.avg2HAway) *
      (home2HDefRate / leagueAvg.avg2HAway),
    0.15,
    4.0,
  );

  const pmf1HHome = poissonPmfArray(lambda1HHome);
  const pmf1HAway = poissonPmfArray(lambda1HAway);

  const pmf2HBySign: Record<HtSign, { h: number[]; a: number[] }> = {
    "1": {
      h: poissonPmfArray(lambda2HBaseHome * condMult["1"].homeMult),
      a: poissonPmfArray(lambda2HBaseAway * condMult["1"].awayMult),
    },
    X: {
      h: poissonPmfArray(lambda2HBaseHome * condMult["X"].homeMult),
      a: poissonPmfArray(lambda2HBaseAway * condMult["X"].awayMult),
    },
    "2": {
      h: poissonPmfArray(lambda2HBaseHome * condMult["2"].homeMult),
      a: poissonPmfArray(lambda2HBaseAway * condMult["2"].awayMult),
    },
  };

  const probs = emptyProbs();
  for (let h1 = 0; h1 <= MAX_HALF_GOALS; h1++) {
    const ph1 = pmf1HHome[h1] ?? 0;
    for (let a1 = 0; a1 <= MAX_HALF_GOALS; a1++) {
      const p1 = ph1 * (pmf1HAway[a1] ?? 0);
      if (p1 <= 0) continue;

      const htSign: HtSign = h1 > a1 ? "1" : h1 < a1 ? "2" : "X";
      const pmf2 = pmf2HBySign[htSign];

      for (let h2 = 0; h2 <= MAX_HALF_GOALS; h2++) {
        const ph2 = pmf2.h[h2] ?? 0;
        for (let a2 = 0; a2 <= MAX_HALF_GOALS; a2++) {
          const p2 = ph2 * (pmf2.a[a2] ?? 0);
          const ftH = h1 + h2;
          const ftA = a1 + a2;
          const ftSign: HtSign = ftH > ftA ? "1" : ftH < ftA ? "2" : "X";
          const code = `${htSign}/${ftSign}` as HtFtCode;
          probs[code] += p1 * p2;
        }
      }
    }
  }

  let totalProb = 0;
  for (const code of ALL_HTFT_CODES) totalProb += probs[code];
  if (totalProb <= 0) {
    Object.assign(probs, computeUniformBaseline());
  } else {
    for (const code of ALL_HTFT_CODES) {
      probs[code] = probs[code] / totalProb;
    }
  }

  // Empirical transition adjustment (shrunk smoothly toward baseline rates so real comeback/collapse
  // tendencies adjust 1/2, 2/1, X/1, X/2, 1/X, 2/X without hallucinating on 0-transition teams).
  if (minPlayed >= MIN_REQUIRED_MATCHES) {
    const hW = Math.max(1, homeStat.wTotalKnown);
    const aW = Math.max(1, awayStat.wTotalKnown);

    const homeTurnRate = (homeStat.wTurnaroundFor + 0.35) / (hW + 10);
    const awayTurnRate = (awayStat.wTurnaroundFor + 0.35) / (aW + 10);
    const homeBlowRate = (homeStat.wBlownLead + 1.0) / (hW + 10);
    const awayBlowRate = (awayStat.wBlownLead + 1.0) / (aW + 10);
    const homeDrawWinRate = (homeStat.wDrawThenWin + 1.1) / (hW + 10);
    const awayDrawWinRate = (awayStat.wDrawThenWin + 1.1) / (aW + 10);
    const homeDrawLoseRate = (homeStat.wDrawThenLose + 1.1) / (hW + 10);
    const awayDrawLoseRate = (awayStat.wDrawThenLose + 1.1) / (aW + 10);

    const baseTurn = 0.035;
    const baseBlow = 0.1;
    const baseDrawSwing = 0.11;

    const mult12 = clamp(
      0.72 +
        0.42 * (awayTurnRate / baseTurn) * (homeBlowRate / baseBlow) * 0.68,
      0.72,
      1.65,
    );
    const mult21 = clamp(
      0.72 +
        0.42 * (homeTurnRate / baseTurn) * (awayBlowRate / baseBlow) * 0.68,
      0.72,
      1.65,
    );
    const multX1 = clamp(
      0.84 +
        0.18 *
          ((homeDrawWinRate / baseDrawSwing +
            awayDrawLoseRate / baseDrawSwing) *
            0.5),
      0.84,
      1.22,
    );
    const multX2 = clamp(
      0.84 +
        0.18 *
          ((awayDrawWinRate / baseDrawSwing +
            homeDrawLoseRate / baseDrawSwing) *
            0.5),
      0.84,
      1.22,
    );
    const mult1X = clamp(0.82 + 0.22 * (homeBlowRate / baseBlow), 0.82, 1.3);
    const mult2X = clamp(0.82 + 0.22 * (awayBlowRate / baseBlow), 0.82, 1.3);

    probs["1/2"] *= mult12;
    probs["2/1"] *= mult21;
    probs["X/1"] *= multX1;
    probs["X/2"] *= multX2;
    probs["1/X"] *= mult1X;
    probs["2/X"] *= mult2X;

    let normSum = 0;
    for (const code of ALL_HTFT_CODES) normSum += probs[code];
    if (normSum > 0) {
      for (const code of ALL_HTFT_CODES) {
        probs[code] = probs[code] / normSum;
      }
    }
  }

  const ranked = [...ALL_HTFT_CODES]
    .map((code) => ({ code, prob: probs[code] }))
    .sort((a, b) => b.prob - a.prob);

  const top = ranked[0]!;
  const second = ranked[1]!;

  let skip = skipReason !== null;
  if (!skip && top.prob < threshold) {
    skip = true;
    skipReason = `Ispod praga pouzdanosti (${(top.prob * 100).toFixed(1)}% < ${(threshold * 100).toFixed(0)}%)`;
  }

  const transitionAdvice = evaluateTransitionAdvice({
    hasEnoughSample: minPlayed >= MIN_REQUIRED_MATCHES,
    probs,
    top,
    homeStat,
    awayStat,
    lambda1HHome,
    lambda1HAway,
    lambda2HBaseHome,
    lambda2HBaseAway,
  });

  // Confidence metric based on top probability, edge over 2nd outcome, and sample size
  const margin = Math.max(0, top.prob - second.prob);
  const sampleFactor = clamp(minPlayed / 20, 0.4, 1);
  const confidencePct = skip
    ? Math.round(top.prob * 100 * 0.6)
    : Math.round(
        clamp(
          (top.prob * 135 + margin * 120) * (0.75 + 0.25 * sampleFactor),
          20,
          95,
        ),
      );

  return {
    eventId: match.eventId,
    skip,
    skipReason,
    lambda1HHome: Math.round(lambda1HHome * 1000) / 1000,
    lambda1HAway: Math.round(lambda1HAway * 1000) / 1000,
    lambda2HBaseHome: Math.round(lambda2HBaseHome * 1000) / 1000,
    lambda2HBaseAway: Math.round(lambda2HBaseAway * 1000) / 1000,
    probabilities: probs,
    bestPick: skip ? null : top.code,
    bestProb: top.prob,
    secondPick: second.code,
    secondProb: second.prob,
    confidencePct,
    transitions: {
      turnaroundProb: probs["1/2"] + probs["2/1"],
      homeToAwayProb: probs["1/2"],
      awayToHomeProb: probs["2/1"],
      droppedLeadProb: probs["1/X"] + probs["2/X"],
      drawThenHomeProb: probs["X/1"],
      drawThenAwayProb: probs["X/2"],
    },
    transitionAdvice,
    sampleInfo: {
      homeMatchesUsed: homeStat.totalKnownGames,
      awayMatchesUsed: awayStat.totalKnownGames,
      leagueMatchesUsed: leagueAvg.games,
      minRequiredMatches: MIN_REQUIRED_MATCHES,
      hasUnknownHalfSample,
    },
    thresholdApplied: threshold,
  };
}

function evaluateTransitionAdvice(params: {
  hasEnoughSample: boolean;
  probs: Record<HtFtCode, number>;
  top: { code: HtFtCode; prob: number };
  homeStat: TeamHalfStats;
  awayStat: TeamHalfStats;
  lambda1HHome: number;
  lambda1HAway: number;
  lambda2HBaseHome: number;
  lambda2HBaseAway: number;
}): HtFtTransitionAdvice {
  const {
    hasEnoughSample,
    probs,
    top,
    homeStat,
    awayStat,
    lambda1HHome,
    lambda1HAway,
    lambda2HBaseHome,
    lambda2HBaseAway,
  } = params;

  if (!hasEnoughSample) {
    return {
      kind: "none",
      needed: false,
      recommendedCode: null,
      comebackPossible: false,
      comebackCode: null,
      comebackProb: 0,
      confidencePct: 0,
      headline: "Nedovoljan uzorak za prijelaze",
      reason: `Potrebno je najmanje ${MIN_REQUIRED_MATCHES} utakmica s poznatim poluvremenom za procjenu preokreta.`,
    };
  }

  const p12 = probs["1/2"];
  const p21 = probs["2/1"];

  // 1) Check strict possibility of a genuine full comeback (1/2 or 2/1)
  // Both sides must show real 2026+ empirical evidence + solid 2H attacking lambda & probability threshold.
  const canAwayComeback =
    p12 >= 0.048 &&
    p12 >= p21 * 1.1 &&
    lambda1HHome >= 0.5 &&
    lambda2HBaseAway >= 0.65 &&
    homeStat.blownLeadCount >= 2 &&
    (awayStat.turnaroundForCount >= 1 ||
      (awayStat.drawThenWinCount >= 2 && homeStat.collapsedLeadCount >= 1));

  const canHomeComeback =
    p21 >= 0.048 &&
    p21 >= p12 * 1.1 &&
    lambda1HAway >= 0.45 &&
    lambda2HBaseHome >= 0.7 &&
    awayStat.blownLeadCount >= 2 &&
    (homeStat.turnaroundForCount >= 1 ||
      (homeStat.drawThenWinCount >= 2 && awayStat.collapsedLeadCount >= 1));

  if (canAwayComeback || canHomeComeback) {
    const pick12 = canAwayComeback && (!canHomeComeback || p12 >= p21);
    const code: "1/2" | "2/1" = pick12 ? "1/2" : "2/1";
    const prob = pick12 ? p12 : p21;
    const comebacks = pick12
      ? awayStat.turnaroundForCount
      : homeStat.turnaroundForCount;
    const blown = pick12 ? homeStat.blownLeadCount : awayStat.blownLeadCount;
    const conf = Math.round(
      clamp(prob * 520 + comebacks * 6 + blown * 4, 38, 86),
    );
    return {
      kind: "comeback",
      needed: true,
      recommendedCode: code,
      comebackPossible: true,
      comebackCode: code,
      comebackProb: prob,
      confidencePct: conf,
      headline: `Moguć preokret: ${code}`,
      reason: pick12
        ? `Domaćin je ispustio vodstvo ${blown}× u ${homeStat.totalKnownGames} ut., dok gost ima ${comebacks} preokret(a) i jak 2P napad (λ2P ${lambda2HBaseAway.toFixed(2)}).`
        : `Gost je ispustio vodstvo ${blown}× u ${awayStat.totalKnownGames} ut., dok domaćin ima ${comebacks} preokret(a) i jak 2P napad (λ2P ${lambda2HBaseHome.toFixed(2)}).`,
    };
  }

  // 2) If full comeback (1/2 or 2/1) is NOT realistic, evaluate halftime-shift transitions (X/1, X/2, 1/X, 2/X)
  const candidates: Array<{
    code: HtFtTransitionCode;
    prob: number;
    supported: boolean;
    reason: string;
  }> = [
    {
      code: "X/1",
      prob: probs["X/1"],
      supported:
        probs["X/1"] >= 0.165 &&
        (probs["X/1"] >= top.prob * 0.65 || probs["X/1"] >= 0.195) &&
        (homeStat.drawThenWinCount >= 1 || awayStat.drawThenLoseCount >= 1),
      reason: `Tvrdo 1. poluvrijeme uz 2P prednost domaćina (${homeStat.drawThenWinCount}× X/1 domaćina, ${awayStat.drawThenLoseCount}× pad gosta u 2P).`,
    },
    {
      code: "X/2",
      prob: probs["X/2"],
      supported:
        probs["X/2"] >= 0.165 &&
        (probs["X/2"] >= top.prob * 0.65 || probs["X/2"] >= 0.195) &&
        (awayStat.drawThenWinCount >= 1 || homeStat.drawThenLoseCount >= 1),
      reason: `Izjednačeno 1. poluvrijeme uz snažnije 2. poluvrijeme gosta (${awayStat.drawThenWinCount}× X/2 gosta, ${homeStat.drawThenLoseCount}× pad domaćina u 2P).`,
    },
    {
      code: "1/X",
      prob: probs["1/X"],
      supported: probs["1/X"] >= 0.12 && homeStat.blownLeadCount >= 2,
      reason: `Domaćin rano zabija, ali je ispustio vodstvo ${homeStat.blownLeadCount}× — realna šansa za izjednačenje u 2P (1/X).`,
    },
    {
      code: "2/X",
      prob: probs["2/X"],
      supported: probs["2/X"] >= 0.12 && awayStat.blownLeadCount >= 2,
      reason: `Gost može povesti u 1P, ali je ispustio vodstvo ${awayStat.blownLeadCount}× — mogući povratak na X u 2P (2/X).`,
    },
  ];

  const validShifts = candidates
    .filter((c) => c.supported)
    .sort((a, b) => b.prob - a.prob);

  const bestShift = validShifts[0];
  if (bestShift) {
    return {
      kind: "ht_shift",
      needed: true,
      recommendedCode: bestShift.code,
      comebackPossible: false,
      comebackCode: null,
      comebackProb: Math.max(p12, p21),
      confidencePct: Math.round(clamp(bestShift.prob * 260, 32, 82)),
      headline: `Taktički prijelaz: ${bestShift.code}`,
      reason: bestShift.reason,
    };
  }

  // 3) No transition is needed or realistically supported
  return {
    kind: "none",
    needed: false,
    recommendedCode: null,
    comebackPossible: false,
    comebackCode: null,
    comebackProb: Math.max(p12, p21),
    confidencePct: 0,
    headline: "Prijelaz nije potreban",
    reason: `Stabilniji je osnovni ishod (${top.code} ${(top.prob * 100).toFixed(1)}%), a čist preokret (${(Math.max(p12, p21) * 100).toFixed(1)}%) nema dovoljnu podršku u 2026+ uzorku.`,
  };
}

export function predictMatchHtFt(
  target: HtFtMatchRecord,
  allMatches: HtFtMatchRecord[],
  threshold = 0.18,
): HtFtPrediction {
  const index = buildHistoryFeatureIndex(allMatches, target.kickoffIso);
  return predictMatchFromIndex(target, index, threshold);
}
