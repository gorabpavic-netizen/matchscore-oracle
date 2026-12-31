import { describe, expect, it } from "vitest";
import {
  computeHoopsTotals,
  computePossessionsFromBox,
  estimateOtProbFromSpread,
  normalCdf,
} from "./hoopsTotalsEngine";

describe("hoopsTotalsEngine", () => {
  it("normalCdf matches standard normal distribution quantiles accurately", () => {
    expect(Math.abs(normalCdf(100, 100, 15) - 0.5)).toBeLessThan(1e-6);
    expect(Math.abs(normalCdf(115, 100, 15) - 0.8413447)).toBeLessThan(1e-5);
    expect(Math.abs(normalCdf(85, 100, 15) - 0.1586553)).toBeLessThan(1e-5);
  });

  it("computeHoopsTotals matches exact 5-step Excel formulas for FIBA 40 min", () => {
    const calc = computeHoopsTotals({
      paceHome: 74,
      paceAway: 72,
      paceLeague: 73,
      ortgHome: 114,
      drtgHome: 108,
      ortgAway: 110,
      drtgAway: 112,
      ortgLeague: 110,
      minReg: 40,
      pOt: 0.055,
      sd: 15,
      line: 160.5,
      oddOver: 1.9,
      oddUnder: 1.9,
    });

    const expPos = (74 * 72) / 73;
    const expHome = (expPos / 100) * ((114 * 112) / 110);
    const expAway = (expPos / 100) * ((110 * 108) / 110);
    const expReg = expHome + expAway;
    const expOtAdd = expReg * (5 / 40) * 0.055;
    const expProjOt = expReg + expOtAdd;

    expect(Math.abs(calc.pos - expPos)).toBeLessThan(0.02);
    expect(Math.abs(calc.regTotal - expReg)).toBeLessThan(0.02);
    expect(Math.abs(calc.otAddition - expOtAdd)).toBeLessThan(0.02);
    expect(Math.abs(calc.projOt - expProjOt)).toBeLessThan(0.02);
    expect(calc.pOver).toBeGreaterThan(0.5);
    expect(Math.abs(calc.pOver + calc.pUnder - 1)).toBeLessThan(1e-3);
    expect(calc.fairOverBook).toBeCloseTo(0.5, 3);
    expect(calc.evOver).toBeGreaterThan(0);
    expect(calc.recommendedSide).toBe("OVER");
  });

  it("removes overtime bonus cleanly when P_OT = 0", () => {
    const calc = computeHoopsTotals({
      paceHome: 100,
      paceAway: 98,
      paceLeague: 99,
      ortgHome: 115,
      drtgHome: 114,
      ortgAway: 112,
      drtgAway: 113,
      ortgLeague: 114,
      minReg: 48,
      pOt: 0,
      sd: 18,
      line: 225.5,
      oddOver: 1.91,
      oddUnder: 1.91,
    });
    expect(calc.otAddition).toBe(0);
    expect(calc.projOt).toBe(calc.regTotal);
  });

  it("estimateOtProbFromSpread maps tight games to 8% and blowouts to 2%", () => {
    expect(estimateOtProbFromSpread(-1.5)).toBe(0.08);
    expect(estimateOtProbFromSpread(5.0)).toBe(0.055);
    expect(estimateOtProbFromSpread(-9.5)).toBe(0.035);
    expect(estimateOtProbFromSpread(15.5)).toBe(0.02);
    expect(estimateOtProbFromSpread(null)).toBe(0.055);
  });

  it("computePossessionsFromBox estimates Dean Oliver possessions accurately", () => {
    const poss = computePossessionsFromBox({
      fga: 88,
      orb: 10.5,
      tov: 13.5,
      fta: 22,
    });
    expect(poss).not.toBeNull();
    expect(Math.abs((poss ?? 0) - 100.68)).toBeLessThan(0.02);
  });
});
