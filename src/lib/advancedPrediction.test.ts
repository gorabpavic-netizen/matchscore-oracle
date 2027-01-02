import { describe, it, expect } from "vitest";
import {
  adjustedLambdas,
  parseH2H,
  confidenceMetrics,
  calculatePrediction,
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
describe("Advanced prediction rules", () => {
  it("keeps odds-only lambdas when xG is absent", () =>
    expect(adjustedLambdas(1.5, 1.2)).toEqual({ home: 1.5, away: 1.2 }));
  it("blends 65% home xG with 35% market home goals", () =>
    expect(adjustedLambdas(1.5, 1.2, { stats: { homeXg: 1.85 } }).home).toBeCloseTo(
      0.65 * 1.85 + 0.35 * 1.5,
    ));
  it("blends 65% away xG with 35% market away goals", () =>
    expect(adjustedLambdas(1.5, 1.2, { stats: { awayXg: 1.42 } }).away).toBeCloseTo(
      0.65 * 1.42 + 0.35 * 1.2,
    ));
  it("uses xG zero as real data, clamped cleanly above 0", () =>
    expect(adjustedLambdas(1.5, 1.2, { stats: { homeXg: 0 } }).home).toBeCloseTo(
      0.65 * 0.1 + 0.35 * 1.5,
    ));
  it("parses H2H in current-home-first orientation and averages goals", () =>
    expect(parseH2H("2-1, 1-1, 3-0")).toEqual({ home: 2, away: 2 / 3, count: 3, draws: 1 / 3 }));
  it("scales H2H blend weight gently with sample size", () => {
    const p = adjustedLambdas(1.5, 1.2, { stats: { h2h: "2-1, 1-1, 3-0" } });
    expect(p.home).toBeCloseTo(1.5 * 0.85 + 2 * 0.15);
    expect(p.away).toBeCloseTo(1.2 * 0.85 + (2 / 3) * 0.15);
  });
  it("rejects malformed H2H and more than five scores", () => {
    expect(() => parseH2H("2-1, garbage")).toThrow();
    expect(() => parseH2H("1-0,1-0,1-0,1-0,1-0,1-0")).toThrow();
  });
  it("reduces home lambda 15% for missing home player", () =>
    expect(adjustedLambdas(2, 1, { context: { homeMissing: true } })).toEqual({
      home: 1.7,
      away: 1,
    }));
  it("reduces away lambda 15% for missing away player", () =>
    expect(adjustedLambdas(2, 1, { context: { awayMissing: true } })).toEqual({
      home: 2,
      away: 0.85,
    }));
  it("keeps derby matches slightly tighter (6% fewer goals)", () =>
    expect(adjustedLambdas(2, 1, { context: { derby: true } })).toEqual({
      home: 1.88,
      away: 0.94,
    }));
  it("reduces total goals 10% for cup final", () =>
    expect(adjustedLambdas(2, 1, { context: { final: true } })).toEqual({ home: 1.8, away: 0.9 }));
  it.each(["homeManager", "awayManager"] as const)(
    "raises selected team lambda 5% for %s",
    (key) => {
      const p = adjustedLambdas(2, 1, { context: { [key]: true } });
      expect(key === "homeManager" ? p.home : p.away).toBeCloseTo(
        (key === "homeManager" ? 2 : 1) * 1.05,
      );
    },
  );
  it.each(["homeFatigue", "awayFatigue"] as const)(
    "reduces selected team lambda 8% for %s",
    (key) => {
      const p = adjustedLambdas(2, 1, { context: { [key]: true } });
      expect(key === "homeFatigue" ? p.home : p.away).toBeCloseTo(
        (key === "homeFatigue" ? 2 : 1) * 0.92,
      );
    },
  );
  it("reduces both lambdas 8% for bad weather", () =>
    expect(adjustedLambdas(2, 1, { context: { weather: true } })).toEqual({
      home: 1.84,
      away: 0.92,
    }));
  it("combines all adjustments multiplicatively after xG and H2H", () =>
    expect(
      adjustedLambdas(2, 1, {
        stats: { homeXg: 3, h2h: "1-0" },
        context: {
          homeMissing: true,
          derby: true,
          final: true,
          weather: true,
          homeManager: true,
          homeFatigue: true,
        },
      }).home,
    ).toBeCloseTo(
      (0.95 * (0.65 * 3 + 0.35 * 2) + 0.05 * 1) * 0.85 * 1.05 * 0.92 * 0.94 * 0.9 * 0.92,
    ));
  it("confidence improves as overround approaches 105%", () => {
    const optimal = { ...odds, home: 2 / 1.05, draw: 4 / 1.05, away: 4 / 1.05 };
    expect(confidenceMetrics(optimal, 0.03).score).toBeGreaterThan(
      confidenceMetrics({ ...optimal, home: 1.2 }, 0.03).score,
    );
  });
  it("confidence improves with market consistency", () =>
    expect(confidenceMetrics(odds, 0.01).score).toBeGreaterThan(
      confidenceMetrics(odds, 0.15).score,
    ));
  it("confidence improves with more valid fields", () =>
    expect(
      confidenceMetrics(odds, 0.01, {
        homeXg: 1.85,
        awayXg: 1.42,
        homeXga: 1,
        awayXga: 1.2,
        homeShots: 5,
      }).score,
    ).toBeGreaterThan(confidenceMetrics(odds, 0.01).score));
  it("rejects invalid supporting stats", () =>
    expect(() => adjustedLambdas(1, 1, { stats: { homeShots: -1 } })).toThrow());
  it("advanced engine changes lambdas and still returns one normalized score distribution", () => {
    const base = calculatePrediction(odds);
    const p = calculatePrediction(odds, { stats: { homeXg: 3 } });
    expect(p.lambdaHome).toBeCloseTo(0.65 * 3 + 0.35 * base.lambdaHome);
    expect(p.matrix.reduce((s, c) => s + c.probability, 0) + p.tailMass).toBeCloseTo(1);
    expect(p.confidence).toBeGreaterThanOrEqual(0);
    expect(p.confidence).toBeLessThanOrEqual(100);
  });
});
