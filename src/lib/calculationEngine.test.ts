import { describe, it, expect } from "vitest";
import {
  removeMargin,
  dixonColesFactor,
  poisson,
  bayesianFusion,
  calculatePrediction,
  valueBet,
} from "./calculationEngine";
const odds = {
  home: 2.1,
  draw: 3.4,
  away: 3.25,
  bttsYes: 1.75,
  bttsNo: 2.05,
  over25: 1.8,
  under25: 2,
};
describe("ScoreOracle engine", () => {
  it("removes the bookmaker margin", () => {
    const p = removeMargin([2, 4, 4]);
    expect(p).toEqual([0.5, 0.25, 0.25]);
    expect(removeMargin([2.1, 3.4, 3.25]).reduce((a, b) => a + b)).toBeCloseTo(1, 12);
  });
  it("rejects invalid and out-of-range odds", () => {
    for (const x of [1, 101, NaN, Infinity])
      expect(() => calculatePrediction({ ...odds, home: x })).toThrow();
  });
  it("uses canonical Dixon–Coles factors for all four low scores", () => {
    expect(dixonColesFactor(0, 0, 1.5, 1.2)).toBeCloseTo(1.234);
    expect(dixonColesFactor(1, 0, 1.5, 1.2)).toBeCloseTo(0.844);
    expect(dixonColesFactor(0, 1, 1.5, 1.2)).toBeCloseTo(0.805);
    expect(dixonColesFactor(1, 1, 1.5, 1.2)).toBeCloseTo(1.13);
    expect(dixonColesFactor(2, 1, 1.5, 1.2)).toBe(1);
  });
  it("preserves DC probability mass", () => {
    let delta = 0;
    for (let h = 0; h < 2; h++)
      for (let a = 0; a < 2; a++)
        delta += poisson(h, 1.5) * poisson(a, 1.2) * (dixonColesFactor(h, a, 1.5, 1.2) - 1);
    expect(delta).toBeCloseTo(0, 12);
  });
  it("retains agreement and dampens ensemble outliers", () => {
    expect(
      bayesianFusion(
        [
          [0.7, 0.3],
          [0.7, 0.3],
        ],
        [0.5, 0.5],
      )[0],
    ).toBeCloseTo(0.7);
    const p = bayesianFusion(
      [
        [0.5, 0.49, 0.01],
        [0.5, 0.01, 0.49],
      ],
      [0.5, 0.5],
    );
    expect(p[0]).toBeGreaterThan(0.5);
    expect(p.reduce((a, b) => a + b)).toBeCloseTo(1, 12);
  });
  it("returns ONE concrete most-likely score and 49 heatmap cells with complete mass accounting", () => {
    const p = calculatePrediction(odds);
    expect(p.predictedScore).toEqual(
      p.matrix.reduce((best, c) => (c.probability > best.probability ? c : best), p.matrix[0]!),
    );
    expect(p.topScores).toHaveLength(10);
    expect(p.matrix).toHaveLength(49);
    expect(p.matrix.reduce((s, c) => s + c.probability, 0) + p.tailMass).toBeCloseTo(1, 12);
    expect(p.homeWin + p.draw + p.awayWin).toBeCloseTo(1, 12);
    expect(p.lambdaHome).toBeGreaterThan(p.lambdaAway);
    expect(p.predictedScore.probability).toBeGreaterThan(0);
  });
  it("uses extra totals to adjust expected goals", () => {
    const low = calculatePrediction({ ...odds, over15: 4, under15: 1.2 });
    const high = calculatePrediction({ ...odds, over15: 1.2, under15: 4 });
    expect(high.lambdaHome + high.lambdaAway).toBeGreaterThan(low.lambdaHome + low.lambdaAway);
  });
  it("computes value from probability times odds less stake", () => {
    expect(valueBet(0.5, 2.2)).toBeCloseTo(0.1);
    expect(valueBet(0.4, 2)).toBeCloseTo(-0.2);
  });
});
