import type { HoopsTotalsCalculation, HoopsTotalsInput } from "./types";

export const HOOPS_TOTALS_MIN_DATE = "2026-01-01";
export const ZAGREB_TZ = "Europe/Zagreb";

export function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function formatZagrebDate(dateInput: Date | string): string {
  const dt = typeof dateInput === "string" ? new Date(dateInput) : dateInput;
  if (!Number.isFinite(dt.getTime())) return HOOPS_TOTALS_MIN_DATE;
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
 * Standard normal CDF Φ(z), matching Excel's NORM.DIST(x, mean, sd, TRUE) to ~1.5e-7 precision.
 */
export function erf(x: number): number {
  const sign = x >= 0 ? 1 : -1;
  const ax = Math.abs(x);
  const a1 = 0.254829592;
  const a2 = -0.284496736;
  const a3 = 1.421413741;
  const a4 = -1.453152027;
  const a5 = 1.061405429;
  const p = 0.3275911;
  const t = 1 / (1 + p * ax);
  const y = 1 - ((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t * Math.exp(-ax * ax);
  return sign * y;
}

export function normalCdf(x: number, mean: number, sd: number): number {
  const safeSd = Math.max(0.5, sd);
  const z = (x - mean) / safeSd;
  return clamp(0.5 * (1 + erf(z / Math.SQRT2)), 0.0001, 0.9999);
}

/**
 * Estimates Overtime Probability (P_OT) from point spread:
 * - Close matchup (|spread| <= 2.5): ~0.080 (8.0%)
 * - Average matchup (2.5 < |spread| <= 6.5): ~0.055 (5.5%)
 * - Moderate favorite (6.5 < |spread| <= 11.5): ~0.035 (3.5%)
 * - Big favorite (|spread| > 11.5): ~0.020 (2.0%)
 */
export function estimateOtProbFromSpread(spread: number | null): number {
  if (spread === null || !Number.isFinite(spread)) return 0.055;
  const abs = Math.abs(spread);
  if (abs <= 2.5) return 0.08;
  if (abs <= 6.5) return 0.055;
  if (abs <= 11.5) return 0.035;
  return 0.02;
}

/**
 * Core 5-step Basketball Totals (+ OT) calculation following the exact Excel / Google Sheets formulas:
 * 1) POS = (Pace_D * Pace_G) / Pace_L
 * 2) Poeni_D = (POS / 100) * ((ORtg_D * DRtg_G) / ORtg_L)
 *    Poeni_G = (POS / 100) * ((ORtg_G * DRtg_D) / ORtg_L)
 *    Reg_Zbroj = Poeni_D + Poeni_G
 * 3) OT_dodatak = Reg_Zbroj * (5 / Min_Reg) * P_OT
 * 4) Proj_OT = Reg_Zbroj + OT_dodatak
 * 5) P_Over = 1 - NORM.DIST(Linija, Proj_OT, SD, TRUE); P_Under = 1 - P_Over
 */
export function computeHoopsTotals(input: HoopsTotalsInput): HoopsTotalsCalculation {
  const paceH = clamp(input.paceHome, 45, 130);
  const paceA = clamp(input.paceAway, 45, 130);
  const paceL = clamp(input.paceLeague, 45, 130);
  const ortgH = clamp(input.ortgHome, 60, 150);
  const drtgH = clamp(input.drtgHome, 60, 150);
  const ortgA = clamp(input.ortgAway, 60, 150);
  const drtgA = clamp(input.drtgAway, 60, 150);
  const ortgL = clamp(input.ortgLeague, 60, 150);
  const minReg = input.minReg === 40 ? 40 : 48;
  const pOt = clamp(input.pOt, 0, 0.25);
  const sd = clamp(input.sd, 5, 35);
  const line = clamp(input.line, 80, 320);

  // Step 1
  const pos = (paceH * paceA) / paceL;

  // Step 2
  const ptsHomeReg = (pos / 100) * ((ortgH * drtgA) / ortgL);
  const ptsAwayReg = (pos / 100) * ((ortgA * drtgH) / ortgL);
  const regTotal = ptsHomeReg + ptsAwayReg;

  // Step 3
  const otAddition = regTotal * (5 / minReg) * pOt;

  // Step 4
  const projOt = regTotal + otAddition;

  // Step 5
  const zScore = (line - projOt) / sd;
  const pOver = clamp(1 - normalCdf(line, projOt, sd), 0.005, 0.995);
  const pUnder = clamp(1 - pOver, 0.005, 0.995);

  const modelFairOddOver = Number((1 / pOver).toFixed(2));
  const modelFairOddUnder = Number((1 / pUnder).toFixed(2));

  const validOver =
    input.oddOver !== null && Number.isFinite(input.oddOver) && input.oddOver > 1.01
      ? input.oddOver
      : null;
  const validUnder =
    input.oddUnder !== null && Number.isFinite(input.oddUnder) && input.oddUnder > 1.01
      ? input.oddUnder
      : null;

  const impOver = validOver !== null ? 1 / validOver : null;
  const impUnder = validUnder !== null ? 1 / validUnder : null;
  const bothImplied = impOver !== null && impUnder !== null ? impOver + impUnder : null;

  const fairOverBook =
    impOver !== null && bothImplied !== null && bothImplied > 0 ? impOver / bothImplied : null;
  const fairUnderBook =
    impUnder !== null && bothImplied !== null && bothImplied > 0 ? impUnder / bothImplied : null;
  const marginPct = bothImplied !== null ? Number(((bothImplied - 1) * 100).toFixed(2)) : null;

  const evOver = validOver !== null ? pOver * validOver - 1 : null;
  const evUnder = validUnder !== null ? pUnder * validUnder - 1 : null;

  const edgeOverPct =
    fairOverBook !== null
      ? Number(((pOver - fairOverBook) * 100).toFixed(1))
      : impOver !== null
        ? Number(((pOver - impOver) * 100).toFixed(1))
        : null;
  const edgeUnderPct =
    fairUnderBook !== null
      ? Number(((pUnder - fairUnderBook) * 100).toFixed(1))
      : impUnder !== null
        ? Number(((pUnder - impUnder) * 100).toFixed(1))
        : null;

  let recommendedSide: "OVER" | "UNDER" | "PASS" = "PASS";
  let recommendedEvPct: number | null = null;
  let recommendedStakePct = 0;

  if (evOver !== null || evUnder !== null) {
    const ovVal = evOver ?? -999;
    const unVal = evUnder ?? -999;
    if (ovVal >= unVal && ovVal > 0.015 && validOver !== null) {
      recommendedSide = "OVER";
      recommendedEvPct = Number((ovVal * 100).toFixed(1));
      const fullKelly = (pOver * validOver - 1) / (validOver - 1);
      recommendedStakePct = Number(clamp(fullKelly * 25, 1.0, 5.0).toFixed(1));
    } else if (unVal > ovVal && unVal > 0.015 && validUnder !== null) {
      recommendedSide = "UNDER";
      recommendedEvPct = Number((unVal * 100).toFixed(1));
      const fullKelly = (pUnder * validUnder - 1) / (validUnder - 1);
      recommendedStakePct = Number(clamp(fullKelly * 25, 1.0, 5.0).toFixed(1));
    }
  } else {
    // No bookmaker odds: directional signal only if clear model gap >= 4%
    if (pOver >= 0.54) recommendedSide = "OVER";
    else if (pUnder >= 0.54) recommendedSide = "UNDER";
  }

  return {
    pos: Number(pos.toFixed(2)),
    ptsHomeReg: Number(ptsHomeReg.toFixed(2)),
    ptsAwayReg: Number(ptsAwayReg.toFixed(2)),
    regTotal: Number(regTotal.toFixed(2)),
    otAddition: Number(otAddition.toFixed(2)),
    projOt: Number(projOt.toFixed(2)),
    zScore: Number(zScore.toFixed(3)),
    pOver: Number(pOver.toFixed(4)),
    pUnder: Number(pUnder.toFixed(4)),
    modelFairOddOver,
    modelFairOddUnder,
    impOver: impOver !== null ? Number(impOver.toFixed(4)) : null,
    impUnder: impUnder !== null ? Number(impUnder.toFixed(4)) : null,
    fairOverBook: fairOverBook !== null ? Number(fairOverBook.toFixed(4)) : null,
    fairUnderBook: fairUnderBook !== null ? Number(fairUnderBook.toFixed(4)) : null,
    marginPct,
    evOver: evOver !== null ? Number(evOver.toFixed(4)) : null,
    evUnder: evUnder !== null ? Number(evUnder.toFixed(4)) : null,
    edgeOverPct,
    edgeUnderPct,
    recommendedSide,
    recommendedEvPct,
    recommendedStakePct,
    diffFromLine: Number((projOt - line).toFixed(2)),
  };
}

/**
 * Dean Oliver possessions estimate from ESPN per-game averages:
 * Poss ≈ FGA - ORB + TOV + 0.44 * FTA
 */
export function computePossessionsFromBox(stats: {
  fga: number | null;
  orb: number | null;
  tov: number | null;
  fta: number | null;
}): number | null {
  if (stats.fga === null || stats.fga <= 20) return null;
  const orb = stats.orb ?? stats.fga * 0.14;
  const tov = stats.tov ?? 13.0;
  const fta = stats.fta ?? 20.0;
  return Number(clamp(stats.fga - orb + tov + 0.44 * fta, 52, 118).toFixed(2));
}

export const HOOPS_PRESETS: Record<
  "nba" | "fiba",
  Omit<HoopsTotalsInput, "homeTeamName" | "awayTeamName" | "leagueName">
> = {
  nba: {
    paceHome: 100.8,
    paceAway: 98.6,
    paceLeague: 99.2,
    ortgHome: 116.4,
    drtgHome: 113.2,
    ortgAway: 114.5,
    drtgAway: 114.9,
    ortgLeague: 114.8,
    minReg: 48,
    pOt: 0.055,
    sd: 18.0,
    line: 228.5,
    oddOver: 1.91,
    oddUnder: 1.91,
  },
  fiba: {
    paceHome: 74.2,
    paceAway: 72.5,
    paceLeague: 73.0,
    ortgHome: 114.0,
    drtgHome: 108.5,
    ortgAway: 110.5,
    drtgAway: 111.0,
    ortgLeague: 110.0,
    minReg: 40,
    pOt: 0.055,
    sd: 15.0,
    line: 164.5,
    oddOver: 1.9,
    oddUnder: 1.9,
  },
};
