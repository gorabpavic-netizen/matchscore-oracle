import { describe, expect, it } from "vitest";
import {
  computeCorners,
  evaluateCornersSettlement,
  negBinCdf,
  poissonCdf,
  summarizeAccuracyLog,
} from "./cornersEngine";

describe("cornersEngine", () => {
  it("poissonCdf and negBinCdf respect tail dispersion behavior", () => {
    const mu = 10.0;
    const pOver12Po = 1 - poissonCdf(12, mu);
    const pOver12Nb = 1 - negBinCdf(12, mu, 12);
    expect(pOver12Nb).toBeGreaterThan(pOver12Po);

    const pUnder6Po = poissonCdf(6, mu);
    const pUnder6Nb = negBinCdf(6, mu, 12);
    expect(pUnder6Nb).toBeGreaterThan(pUnder6Po);
  });

  it("computeCorners implements exact opponent-adjusted Lambda_D and Lambda_G formulas", () => {
    const calc = computeCorners({
      cfHomeSeason: 6.0,
      cfHomeRecent: 6.0,
      caHomeSeason: 4.5,
      caHomeRecent: 4.5,
      cfAwaySeason: 4.8,
      cfAwayRecent: 4.8,
      caAwaySeason: 5.5,
      caAwayRecent: 5.5,
      seasonWeight: 0.65,
      leagueAvgHome: 5.3,
      leagueAvgAway: 4.6,
      gameState: "neutral",
      style: "balanced",
      weather: "normal",
      distribution: "poisson",
      dispersionR: 15,
      line: 9.5,
      oddOver: 1.9,
      oddUnder: 1.9,
    });

    const expD = (6.0 * 5.5) / 4.6;
    const expG = (4.8 * 4.5) / 5.3;
    expect(Math.abs(calc.lambdaHome - expD)).toBeLessThan(0.02);
    expect(Math.abs(calc.lambdaAway - expG)).toBeLessThan(0.02);
    expect(Math.abs(calc.lambdaTotal - (expD + expG))).toBeLessThan(0.02);
    expect(calc.isWholeLine).toBe(false);
    expect(calc.pPush).toBe(0);
    expect(Math.abs(calc.pOver + calc.pUnder - 1)).toBeLessThan(1e-3);
    expect(calc.lineTipSide).toBe("OVER");
  });

  it("computeCorners handles whole Asian line (9.0) with Push & refund EV formula", () => {
    const calc = computeCorners({
      cfHomeSeason: 5.6,
      cfHomeRecent: 5.6,
      caHomeSeason: 4.6,
      caHomeRecent: 4.6,
      cfAwaySeason: 4.6,
      cfAwayRecent: 4.6,
      caAwaySeason: 5.0,
      caAwayRecent: 5.0,
      seasonWeight: 0.65,
      leagueAvgHome: 5.3,
      leagueAvgAway: 4.6,
      gameState: "neutral",
      style: "balanced",
      weather: "normal",
      distribution: "negbin",
      dispersionR: 15,
      line: 9.0,
      oddOver: 2.0,
      oddUnder: 1.85,
    });

    expect(calc.isWholeLine).toBe(true);
    expect(calc.pPush).toBeGreaterThan(0.05);
    expect(Math.abs(calc.pOver + calc.pUnder + calc.pPush - 1)).toBeLessThan(2e-3);
    const expectedEvOver = calc.pOver * (2.0 - 1) - calc.pUnder;
    expect(Math.abs((calc.evOver ?? 0) - expectedEvOver)).toBeLessThan(1e-3);
  });

  it("Brier score settlement handles WIN, LOSS and PUSH accurately", () => {
    const push = evaluateCornersSettlement({
      line: 9.0,
      predictedSide: "OVER",
      pPredictedSide: 0.55,
      actualTotalCorners: 9,
    });
    expect(push.outcome).toBe("PUSH");
    expect(push.brierScore).toBeNull();

    const win = evaluateCornersSettlement({
      line: 9.5,
      predictedSide: "OVER",
      pPredictedSide: 0.7,
      actualTotalCorners: 11,
    });
    expect(win.outcome).toBe("WIN");
    expect(Math.abs((win.brierScore ?? 0) - 0.09)).toBeLessThan(1e-4);

    const summary = summarizeAccuracyLog([
      {
        id: "1",
        dateZagreb: "2026-12-31",
        matchLabel: "A - B",
        leagueName: "Premier League",
        line: 9.5,
        predictedSide: "OVER",
        pPredictedSide: 0.7,
        modelFairOdd: 1.43,
        closingOdd: 1.85,
        actualTotalCorners: 11,
        outcome: win.outcome,
        brierScore: win.brierScore,
      },
      {
        id: "2",
        dateZagreb: "2026-12-31",
        matchLabel: "C - D",
        leagueName: "La Liga",
        line: 9.0,
        predictedSide: "OVER",
        pPredictedSide: 0.55,
        modelFairOdd: 1.7,
        closingOdd: 1.9,
        actualTotalCorners: 9,
        outcome: push.outcome,
        brierScore: push.brierScore,
      },
    ]);
    expect(summary.total).toBe(2);
    expect(summary.settledNonPush).toBe(1);
    expect(summary.wins).toBe(1);
    expect(summary.hitRatePct).toBe(100);
    expect(summary.avgBrier).toBe(0.09);
  });
});
