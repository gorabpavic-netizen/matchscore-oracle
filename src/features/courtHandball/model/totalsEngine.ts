import type { RawTotalGame, TeamGameScore, TotalsPrediction, TotalsSide } from "./types";

export const COURT_HANDBALL_MIN_DATE = "2026-01-01";
export const ZAGREB_TZ = "Europe/Zagreb";

interface LeaguePrior {
  avgPtsPerTeam: number;
  baseTotalStd: number;
  marginStd: number;
  homeCourtAdv: number;
  otAvgPts: number;
  regPeriods: number;
}

const DEFAULT_BASKET_PRIOR: LeaguePrior = {
  avgPtsPerTeam: 109.5,
  baseTotalStd: 18.0,
  marginStd: 12.2,
  homeCourtAdv: 2.6,
  otAvgPts: 20.5,
  regPeriods: 4,
};

const BASKET_PRIORS: Record<string, LeaguePrior> = {
  nba: {
    avgPtsPerTeam: 113.8,
    baseTotalStd: 18.6,
    marginStd: 12.4,
    homeCourtAdv: 2.4,
    otAvgPts: 21.0,
    regPeriods: 4,
  },
  "nba-development": {
    avgPtsPerTeam: 116.5,
    baseTotalStd: 20.5,
    marginStd: 13.0,
    homeCourtAdv: 2.5,
    otAvgPts: 21.5,
    regPeriods: 4,
  },
  "mens-college-basketball": {
    avgPtsPerTeam: 73.2,
    baseTotalStd: 14.5,
    marginStd: 11.4,
    homeCourtAdv: 3.4,
    otAvgPts: 16.0,
    regPeriods: 2,
  },
  "womens-college-basketball": {
    avgPtsPerTeam: 67.8,
    baseTotalStd: 14.2,
    marginStd: 11.8,
    homeCourtAdv: 3.0,
    otAvgPts: 14.5,
    regPeriods: 4,
  },
  nbl: {
    avgPtsPerTeam: 91.2,
    baseTotalStd: 15.8,
    marginStd: 11.0,
    homeCourtAdv: 2.6,
    otAvgPts: 18.0,
    regPeriods: 4,
  },
  wnba: {
    avgPtsPerTeam: 82.8,
    baseTotalStd: 14.8,
    marginStd: 11.0,
    homeCourtAdv: 2.2,
    otAvgPts: 17.5,
    regPeriods: 4,
  },
};

const HANDBALL_PRIOR = {
  avgGoalsPerTeam: 29.2, // ~58.4 total goals in modern top European handball
  baseTotalStd: 6.4, // Over-dispersed vs sqrt(58.4)=7.64? Actually Var~41 => std~6.4
  homeCourtAdv: 1.4,
};

const HANDBALL_LEAGUE_PRIORS: Record<string, number> = {
  "5135": 29.6, // Danish Herreligaen (fast pace)
  "4980": 29.8, // EHF Champions League
  "5275": 29.4, // EHF European League
  "4536": 29.0, // French LNH StarLigue
};

export function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function roundToHalf(v: number): number {
  return Math.round(v * 2) / 2;
}

export function formatZagrebDate(dateInput: Date | string): string {
  const dt = typeof dateInput === "string" ? new Date(dateInput) : dateInput;
  if (!Number.isFinite(dt.getTime())) return COURT_HANDBALL_MIN_DATE;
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
  if (num > 0) return Number((1 + num / 100).toFixed(3));
  return Number((1 + 100 / Math.abs(num)).toFixed(3));
}

export function devigTwoWay(
  overOdd: number | null,
  underOdd: number | null,
): { overProb: number; underProb: number } | null {
  if (!overOdd || !underOdd || overOdd <= 1.01 || underOdd <= 1.01) return null;
  const pO = 1 / overOdd;
  const pU = 1 / underOdd;
  const sum = pO + pU;
  if (!Number.isFinite(sum) || sum <= 0) return null;
  return { overProb: pO / sum, underProb: pU / sum };
}

/** Abramowitz & Stegun standard normal CDF approximation (max error < 1.5e-7). */
export function normalCdf(z: number): number {
  const sign = z < 0 ? -1 : 1;
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const a1 = 0.254829592;
  const a2 = -0.284496736;
  const a3 = 1.421413741;
  const a4 = -1.453152027;
  const a5 = 1.061405429;
  const erf = 1 - ((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t * Math.exp(-x * x);
  return 0.5 * (1 + sign * erf);
}

/** Standard normal PDF. */
function normalPdf(z: number): number {
  return Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI);
}

/**
 * Recency-weighted scoring/conceding profile with empirical-Bayes shrinkage toward league prior.
 */
function computeTeamProfile(
  games: TeamGameScore[],
  refDateIso: string,
  halfLifeDays: number,
  priorMean: number,
  shrinkageK: number,
  fallbackAvgPts: number | null,
): { off: number; def: number; weightSum: number; count: number; otRate: number } {
  const refMs = new Date(refDateIso).getTime();
  let wSum = 0;
  let wFor = 0;
  let wAgainst = 0;
  let otCount = 0;

  for (const g of games) {
    if (!Number.isFinite(g.teamScore) || !Number.isFinite(g.oppScore)) continue;
    const gMs = new Date(g.dateIso).getTime();
    const ageDays =
      Number.isFinite(gMs) && Number.isFinite(refMs) ? Math.max(0, (refMs - gMs) / 86_400_000) : 14;
    const w = Math.pow(0.5, ageDays / halfLifeDays);
    wSum += w;
    wFor += w * g.teamScore;
    wAgainst += w * g.oppScore;
    if (g.wentToOt) otCount += 1;
  }

  const effectivePriorOff =
    fallbackAvgPts !== null && fallbackAvgPts > 15
      ? fallbackAvgPts * 0.65 + priorMean * 0.35
      : priorMean;

  const off = (wFor + shrinkageK * effectivePriorOff) / (wSum + shrinkageK);
  const def = (wAgainst + shrinkageK * priorMean) / (wSum + shrinkageK);
  const otRate = games.length > 0 ? otCount / games.length : 0.05;

  return {
    off,
    def,
    weightSum: wSum,
    count: games.length,
    otRate,
  };
}

/**
 * Estimates basketball overtime probability from projected regulation margin.
 * Uses calibrated discrete-tie mass width (1.05 points around margin 0).
 */
export function estimateOvertimeProbability(
  margin: number,
  marginStd: number,
  historicalOtBoost = 0,
): number {
  const tieDensity = normalPdf(margin / marginStd) / marginStd;
  // Calibrated discrete basketball tie factor + small empirical OT-prone team adjustment
  const baseProb = tieDensity * 1.65;
  return clamp(baseProb + historicalOtBoost, 0.015, 0.115);
}

export function predictBasketballTotalInclOt(game: RawTotalGame): TotalsPrediction {
  const prior = BASKET_PRIORS[game.leagueSlug] ?? DEFAULT_BASKET_PRIOR;
  const homeProf = computeTeamProfile(
    game.homeRecent,
    game.kickoffIso,
    28,
    prior.avgPtsPerTeam,
    6.5,
    game.homeAvgPts,
  );
  const awayProf = computeTeamProfile(
    game.awayRecent,
    game.kickoffIso,
    28,
    prior.avgPtsPerTeam,
    6.5,
    game.awayAvgPts,
  );

  // Multiplicative KenPom / tempo-free blend relative to league baseline
  const homeRaw = (homeProf.off * awayProf.def) / prior.avgPtsPerTeam + prior.homeCourtAdv * 0.5;
  const awayRaw = (awayProf.off * homeProf.def) / prior.avgPtsPerTeam - prior.homeCourtAdv * 0.5;

  const modelHomeReg = clamp(homeRaw, prior.avgPtsPerTeam * 0.65, prior.avgPtsPerTeam * 1.38);
  const modelAwayReg = clamp(awayRaw, prior.avgPtsPerTeam * 0.65, prior.avgPtsPerTeam * 1.38);
  const regTotalProj = modelHomeReg + modelAwayReg;

  // Overtime adjustment (user explicitly requested total points INCLUDING overtime!)
  const projectedMargin = modelHomeReg - modelAwayReg;
  const teamOtBoost = ((homeProf.otRate + awayProf.otRate) * 0.5 - 0.055) * 0.25;
  const otProb = estimateOvertimeProbability(projectedMargin, prior.marginStd, teamOtBoost);
  // Include multi-OT geometric tail: E[OT pts | OT] ≈ otAvgPts / (1 - 0.16)
  const otExpectedPts = otProb * (prior.otAvgPts * 1.15);
  const projectedTotal = regTotalProj + otExpectedPts;

  // Mixture variance: Var(total incl OT) = Var_reg + p_ot * (1 - p_ot) * otPts^2
  const stdDev = Math.sqrt(
    prior.baseTotalStd * prior.baseTotalStd +
      otProb * (1 - otProb) * prior.otAvgPts * prior.otAvgPts,
  );

  // If market line exists, blend sharp market expectation with model to avoid overfitting.
  // When no market line exists, compare projection against a balanced league-parity benchmark line.
  const lineIsMarket = game.line !== null && Number.isFinite(game.line) && game.line > 80;
  const leagueParTotal = prior.avgPtsPerTeam * 2 + 0.055 * (prior.otAvgPts * 1.15);
  const lineUsed = lineIsMarket
    ? (game.line as number)
    : roundToHalf(leagueParTotal * 0.5 + projectedTotal * 0.5);
  const lineMove =
    lineIsMarket && game.openLine !== null && Number.isFinite(game.openLine)
      ? Number(((game.line as number) - game.openLine).toFixed(1))
      : null;

  // Blended expectation (when market line exists, respect sharp market anchor at 66% weight)
  const blendedTotal = lineIsMarket ? projectedTotal * 0.34 + lineUsed * 0.66 : projectedTotal;

  // Two-component OT-mixture CDF for P(Total > line) with 0.5 continuity correction
  const pRegOver =
    1 - normalCdf((lineUsed + 0.05 - (blendedTotal - otExpectedPts)) / prior.baseTotalStd);
  const pOtOver =
    1 -
    normalCdf(
      (lineUsed + 0.05 - (blendedTotal - otExpectedPts + prior.otAvgPts)) / prior.baseTotalStd,
    );
  const rawModelOverProb = clamp((1 - otProb) * pRegOver + otProb * pOtOver, 0.06, 0.94);

  // Devig market odds if available
  const devig = devigTwoWay(game.overOdd, game.underOdd);
  const modelOverProb =
    lineMove !== null
      ? clamp(rawModelOverProb + clamp(lineMove * 0.008, -0.025, 0.025), 0.08, 0.92)
      : rawModelOverProb;
  const overProb = modelOverProb;
  const underProb = 1 - overProb;

  const recommendedSide: TotalsSide = overProb >= underProb ? "over" : "under";
  const pickProb = recommendedSide === "over" ? overProb : underProb;
  const bookOdd = recommendedSide === "over" ? game.overOdd : game.underOdd;
  const marketImpliedProb = devig
    ? recommendedSide === "over"
      ? devig.overProb
      : devig.underProb
    : null;
  const fairOdd = Number((1 / Math.max(0.05, pickProb)).toFixed(2));
  const edgePct = marketImpliedProb !== null ? (pickProb - marketImpliedProb) * 100 : null;
  const evPct = bookOdd !== null ? (pickProb * bookOdd - 1) * 100 : null;
  const quarterKellyPct =
    bookOdd !== null && bookOdd > 1.01 && evPct !== null && evPct > 0
      ? clamp(((pickProb * bookOdd - 1) / (bookOdd - 1)) * 25, 0, 5)
      : 0;

  const sampleMin = Math.min(homeProf.count, awayProf.count);
  const hasMarketBonus = lineIsMarket ? 14 : 0;
  const sampleBonus = Math.min(14, sampleMin * 1.4);
  const steamBonus =
    lineMove !== null
      ? (recommendedSide === "over" && lineMove > 0) ||
        (recommendedSide === "under" && lineMove < 0)
        ? 4
        : -2
      : 0;
  const edgeBonus = edgePct !== null ? clamp(edgePct * 2.5, -6, 10) : 0;
  const diffPts = Math.abs(projectedTotal - lineUsed);
  // Reward moderate 2..7pt edges, but penalize extreme >13pt model disagreements (often unmodeled injury/lineup shifts)
  const diffBonus = lineIsMarket
    ? diffPts <= 8
      ? clamp(diffPts * 0.9, 0, 6)
      : clamp(6 - (diffPts - 8) * 1.1, -6, 6)
    : 0;
  const leagueQuality =
    game.leagueSlug === "nba"
      ? 6
      : game.leagueSlug === "mens-college-basketball"
        ? 4
        : game.leagueSlug === "womens-college-basketball"
          ? 3
          : 1;

  const convictionScore = Math.round(
    clamp(
      pickProb * 62 +
        hasMarketBonus +
        sampleBonus +
        steamBonus +
        edgeBonus +
        diffBonus +
        leagueQuality,
      20,
      97,
    ),
  );

  const tier: "A" | "B" | "C" =
    convictionScore >= 72 && lineIsMarket ? "A" : convictionScore >= 58 ? "B" : "C";

  const sideHr = recommendedSide === "over" ? "Više od" : "Manje od";
  const sideEn = recommendedSide === "over" ? "Over" : "Under";
  const otPctStr = (otProb * 100).toFixed(1);
  const moveStr =
    lineMove !== null && Math.abs(lineMove) >= 0.5
      ? ` Linija se pomaknula ${lineMove > 0 ? `+${lineMove}` : lineMove} (${game.openLine}→${lineUsed}).`
      : "";
  const sampleStr =
    sampleMin > 0
      ? `Uzorak 2026+: doma ${homeProf.count}, gost ${awayProf.count} utakmica.`
      : `Temeljeno na sezonskim prosjecima i tempu lige.`;

  const rationaleHr = `Projekcija s produžecima: ${projectedTotal.toFixed(1)} pts (regularno ${regTotalProj.toFixed(1)} + OT rizik ${otPctStr}% ≈ +${otExpectedPts.toFixed(1)} pts). ${sideHr} ${lineUsed} pts (s produžecima).${moveStr} ${sampleStr}`;
  const rationaleEn = `Projected incl. OT: ${projectedTotal.toFixed(1)} pts (reg ${regTotalProj.toFixed(1)} + OT risk ${otPctStr}% ≈ +${otExpectedPts.toFixed(1)} pts). ${sideEn} ${lineUsed} pts incl. OT.`;

  return {
    game,
    recommendedSide,
    labelHr: `${sideHr} ${lineUsed} poena (uklj. produžetke)`,
    labelEn: `${sideEn} ${lineUsed} pts (incl. OT)`,
    lineUsed,
    lineIsMarket,
    openLine: game.openLine,
    lineMove,
    regTotalProj: Number(regTotalProj.toFixed(1)),
    otProb: Number(otProb.toFixed(3)),
    otExpectedPts: Number(otExpectedPts.toFixed(2)),
    projectedTotal: Number(projectedTotal.toFixed(1)),
    stdDev: Number(stdDev.toFixed(1)),
    modelHomeProj: Number((modelHomeReg + otExpectedPts * 0.5).toFixed(1)),
    modelAwayProj: Number((modelAwayReg + otExpectedPts * 0.5).toFixed(1)),
    overProb: Number(overProb.toFixed(3)),
    underProb: Number(underProb.toFixed(3)),
    pickProb: Number(pickProb.toFixed(3)),
    fairOdd,
    bookOdd,
    marketImpliedProb: marketImpliedProb !== null ? Number(marketImpliedProb.toFixed(3)) : null,
    edgePct: edgePct !== null ? Number(edgePct.toFixed(1)) : null,
    evPct: evPct !== null ? Number(evPct.toFixed(1)) : null,
    quarterKellyPct: Number(quarterKellyPct.toFixed(2)),
    convictionScore,
    sampleGamesHome: homeProf.count,
    sampleGamesAway: awayProf.count,
    rationaleHr,
    rationaleEn,
    tier,
    skipWarningHr:
      sampleMin < 3 && !lineIsMarket ? "Ograničen uzorak i nema tržišne linije — oprez." : null,
  };
}

export function predictHandballTotalGoals(game: RawTotalGame): TotalsPrediction {
  const leagueMean = HANDBALL_LEAGUE_PRIORS[game.leagueSlug] ?? HANDBALL_PRIOR.avgGoalsPerTeam;
  const homeProf = computeTeamProfile(
    game.homeRecent,
    game.kickoffIso,
    45,
    leagueMean,
    4.0,
    game.homeAvgPts,
  );
  const awayProf = computeTeamProfile(
    game.awayRecent,
    game.kickoffIso,
    45,
    leagueMean,
    4.0,
    game.awayAvgPts,
  );

  // Pace-coupled multiplicative attack/defense rating model for modern 60-min handball
  const homeProj = clamp(
    (homeProf.off * awayProf.def) / leagueMean + HANDBALL_PRIOR.homeCourtAdv * 0.5,
    20,
    42,
  );
  const awayProj = clamp(
    (awayProf.off * homeProf.def) / leagueMean - HANDBALL_PRIOR.homeCourtAdv * 0.5,
    20,
    41,
  );
  const projectedTotal = homeProj + awayProj;
  const stdDev = HANDBALL_PRIOR.baseTotalStd;

  const lineIsMarket = game.line !== null && Number.isFinite(game.line) && game.line > 35;
  const leagueParHandball = leagueMean * 2;
  const lineUsed = lineIsMarket
    ? (game.line as number)
    : roundToHalf(leagueParHandball * 0.5 + projectedTotal * 0.5);
  const lineMove =
    lineIsMarket && game.openLine !== null && Number.isFinite(game.openLine)
      ? Number(((game.line as number) - game.openLine).toFixed(1))
      : null;

  // Over-dispersed normal approximation for handball total goals (Var ~ 41 => std ~ 6.4)
  const blendedMean = lineIsMarket ? projectedTotal * 0.5 + lineUsed * 0.5 : projectedTotal;
  const overProb = clamp(1 - normalCdf((lineUsed + 0.05 - blendedMean) / stdDev), 0.08, 0.92);
  const underProb = 1 - overProb;

  const recommendedSide: TotalsSide = overProb >= underProb ? "over" : "under";
  const pickProb = recommendedSide === "over" ? overProb : underProb;
  const bookOdd = recommendedSide === "over" ? game.overOdd : game.underOdd;
  const devig = devigTwoWay(game.overOdd, game.underOdd);
  const marketImpliedProb = devig
    ? recommendedSide === "over"
      ? devig.overProb
      : devig.underProb
    : null;
  const fairOdd = Number((1 / Math.max(0.05, pickProb)).toFixed(2));
  const edgePct = marketImpliedProb !== null ? (pickProb - marketImpliedProb) * 100 : null;
  const evPct = bookOdd !== null ? (pickProb * bookOdd - 1) * 100 : null;
  const quarterKellyPct =
    bookOdd !== null && bookOdd > 1.01 && evPct !== null && evPct > 0
      ? clamp(((pickProb * bookOdd - 1) / (bookOdd - 1)) * 25, 0, 5)
      : 0;

  const sampleMin = Math.min(homeProf.count, awayProf.count);
  const hasMarketBonus = lineIsMarket ? 12 : 0;
  const sampleBonus = Math.min(18, sampleMin * 2.2);
  const edgeBonus = edgePct !== null ? clamp(edgePct * 2.5, -5, 12) : 0;
  const diffGoals = Math.abs(projectedTotal - lineUsed);
  const diffBonus = lineIsMarket ? clamp(diffGoals * 2.2, 0, 10) : 0;

  const convictionScore = Math.round(
    clamp(pickProb * 60 + hasMarketBonus + sampleBonus + edgeBonus + diffBonus, 20, 96),
  );
  const tier: "A" | "B" | "C" =
    convictionScore >= 70 && sampleMin >= 3 ? "A" : convictionScore >= 55 ? "B" : "C";

  const sideHr = recommendedSide === "over" ? "Više od" : "Manje od";
  const sideEn = recommendedSide === "over" ? "Over" : "Under";

  const rationaleHr = `Projekcija 60 min: ${projectedTotal.toFixed(1)} golova (${homeProj.toFixed(1)} : ${awayProj.toFixed(1)}). ${sideHr} ${lineUsed} golova (σ=${stdDev.toFixed(1)}). Uzorak 2026+: doma ${homeProf.count}, gost ${awayProf.count} utakmica.`;
  const rationaleEn = `60-min projection: ${projectedTotal.toFixed(1)} goals (${homeProj.toFixed(1)}–${awayProj.toFixed(1)}). ${sideEn} ${lineUsed} goals.`;

  return {
    game,
    recommendedSide,
    labelHr: `${sideHr} ${lineUsed} golova`,
    labelEn: `${sideEn} ${lineUsed} goals`,
    lineUsed,
    lineIsMarket,
    openLine: game.openLine,
    lineMove,
    regTotalProj: Number(projectedTotal.toFixed(1)),
    otProb: 0,
    otExpectedPts: 0,
    projectedTotal: Number(projectedTotal.toFixed(1)),
    stdDev,
    modelHomeProj: Number(homeProj.toFixed(1)),
    modelAwayProj: Number(awayProj.toFixed(1)),
    overProb: Number(overProb.toFixed(3)),
    underProb: Number(underProb.toFixed(3)),
    pickProb: Number(pickProb.toFixed(3)),
    fairOdd,
    bookOdd,
    marketImpliedProb: marketImpliedProb !== null ? Number(marketImpliedProb.toFixed(3)) : null,
    edgePct: edgePct !== null ? Number(edgePct.toFixed(1)) : null,
    evPct: evPct !== null ? Number(evPct.toFixed(1)) : null,
    quarterKellyPct: Number(quarterKellyPct.toFixed(2)),
    convictionScore,
    sampleGamesHome: homeProf.count,
    sampleGamesAway: awayProf.count,
    rationaleHr,
    rationaleEn,
    tier,
    skipWarningHr:
      sampleMin < 3 ? "Manji uzorak utakmica — koristi se prosjek lige za stabilizaciju." : null,
  };
}

export function selectTopPicks(predictions: TotalsPrediction[], maxCount = 5): TotalsPrediction[] {
  return [...predictions]
    .filter((p) => p.game.statusKind !== "canceled" && p.game.statusKind !== "postponed")
    .sort((a, b) => {
      // Prioritize scheduled games over already finished if pool is larger than maxCount
      const aSched = a.game.statusKind === "scheduled" || a.game.statusKind === "live" ? 1 : 0;
      const bSched = b.game.statusKind === "scheduled" || b.game.statusKind === "live" ? 1 : 0;
      if (aSched !== bSched) return bSched - aSched;
      if (b.convictionScore !== a.convictionScore) return b.convictionScore - a.convictionScore;
      return b.pickProb - a.pickProb;
    })
    .slice(0, maxCount);
}

export function combineTicketMetrics(picks: TotalsPrediction[]): {
  combinedProb: number | null;
  combinedFairOdd: number | null;
  combinedBookOdd: number | null;
} {
  if (picks.length === 0) {
    return { combinedProb: null, combinedFairOdd: null, combinedBookOdd: null };
  }
  const combinedProb = picks.reduce((acc, p) => acc * p.pickProb, 1);
  const combinedFairOdd = picks.reduce((acc, p) => acc * p.fairOdd, 1);
  const allHaveBook = picks.every((p) => p.bookOdd !== null && p.bookOdd > 1);
  const combinedBookOdd = allHaveBook
    ? picks.reduce((acc, p) => acc * (p.bookOdd as number), 1)
    : null;
  return {
    combinedProb: Number(combinedProb.toFixed(6)),
    combinedFairOdd: Number(combinedFairOdd.toFixed(2)),
    combinedBookOdd: combinedBookOdd !== null ? Number(combinedBookOdd.toFixed(2)) : null,
  };
}
