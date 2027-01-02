import { describe, it, expect } from "vitest";
import { calculatePrediction, adjustedLambdas, confidenceMetrics } from "./calculationEngine";
import {
  accuracy,
  awaitingResult,
  exportCsv,
  importCsv,
  mergeEntries,
  type Entry,
} from "./appData";
const odds = { home: 2.1, draw: 3.4, away: 3.25 };
function entry(): Entry {
  return {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    time: "2026-12-26T12:00:00.000Z",
    odds,
    options: {},
    favorite: false,
    homeTeam: 'Test, "United"',
    result: calculatePrediction(odds),
  };
}
describe("upgrade product rules", () => {
  it("calculates using only required 1X2 odds", () => {
    const p = calculatePrediction(odds);
    expect(p.matrix).toHaveLength(49);
    expect(p.matrix.reduce((s, c) => s + c.probability, 0) + p.tailMass).toBeCloseTo(1, 12);
  });
  it("uses four models without xG and redistributes weights", () => {
    const p = calculatePrediction(odds);
    expect(p.models).toHaveLength(4);
    expect(p.models.reduce((s, m) => s + m.weight, 0)).toBeCloseTo(1);
    expect(p.models[0]?.weight).toBeCloseTo(0.25 / 0.75);
  });
  it("includes xG as a fifth ensemble model when supplied", () => {
    const p = calculatePrediction(odds, {
      stats: { homeXg: 1.85, awayXg: 1.42, homeXga: 0.95, awayXga: 1.18 },
    });
    expect(p.models).toHaveLength(5);
    expect(p.models[4]?.weight).toBeCloseTo(0.28 / 0.93);
  });
  it("blends home xG and opposing xGA using geometric mean without double-counting home advantage", () =>
    expect(adjustedLambdas(1.5, 1.2, { stats: { homeXg: 1.85, awayXga: 1.18 } }).home).toBeCloseTo(
      0.65 * Math.sqrt(1.85 * 1.18) + 0.35 * 1.5,
    ));
  it("blends away xG and opposing xGA using geometric mean without double-counting away penalty", () =>
    expect(adjustedLambdas(1.5, 1.2, { stats: { awayXg: 1.42, homeXga: 0.95 } }).away).toBeCloseTo(
      0.65 * Math.sqrt(1.42 * 0.95) + 0.35 * 1.2,
    ));
  it("fatigue reduces both expected goal values by 8%", () =>
    expect(adjustedLambdas(2, 1, { context: { fatigue: true } })).toEqual({
      home: 1.84,
      away: 0.92,
    }));
  it("confidence awards the specified factors, not win probability", () => {
    const full = { ...odds, bttsYes: 1.75, bttsNo: 2.05, over25: 1.8, under25: 2 };
    expect(
      confidenceMetrics(
        full,
        0.02,
        { homeXg: 1, awayXg: 1, homeXga: 1, awayXga: 1, h2h: "1-1" },
        { derby: true },
      ).score,
    ).toBe(100);
    expect(confidenceMetrics(odds, 0.02).score).toBe(35);
  });
  it("keeps context changes in final ensemble instead of refitting them away", () => {
    const base = calculatePrediction(odds);
    const missing = calculatePrediction(odds, { context: { homeMissing: true } });
    expect(missing.homeWin).toBeLessThan(base.homeWin);
  });
  it("round trips quoted CSV and full inputs", () => {
    const e = entry();
    const restored = importCsv(exportCsv([e]));
    expect(restored[0]?.homeTeam).toBe(e.homeTeam);
    expect(restored[0]?.odds).toEqual(odds);
    expect(restored[0]?.result.predictedScore).toEqual(e.result.predictedScore);
  });
  it("rejects malformed imports instead of adding corrupt history", () => {
    expect(() => importCsv("bad,data")).toThrow();
    expect(() => importCsv('input\n"broken')).toThrow();
  });
  it("merges imports by ID without duplicates", () =>
    expect(mergeEntries([entry()], [entry()])).toHaveLength(1));
  it("counts a correct outcome even when the exact score is missed", () => {
    const e = { ...entry(), odds: { home: 1.3, draw: 5.5, away: 10 } };
    const strong = { ...e, result: calculatePrediction(e.odds), actual: "9-0" };
    expect(accuracy([strong])).toMatchObject({ count: 1, correct: 0, outcomes: 1 });
  });
  it("asks for a real result only once a picked match should be over", () => {
    const kickoff = "2026-12-26T15:00:00Z";
    const e = { ...entry(), matchId: "1234", kickoff };
    expect(awaitingResult(e, Date.parse("2026-12-26T16:00:00Z"))).toBe(false);
    expect(awaitingResult(e, Date.parse("2026-12-26T17:30:00Z"))).toBe(true);
    expect(awaitingResult({ ...e, actual: "1-0" }, Date.parse("2026-12-27T00:00:00Z"))).toBe(false);
    expect(awaitingResult(entry(), Date.parse("2027-01-01T00:00:00Z"))).toBe(false);
  });
  it("counts only settled predictions and consecutive exact scores", () => {
    const e = entry();
    const correct = {
      ...e,
      actual: `${e.result.predictedScore.home}-${e.result.predictedScore.away}`,
    };
    expect(
      accuracy([
        correct,
        { ...e, id: "other", time: "2026-12-25T00:00:00.000Z", actual: "20-20" },
        { ...e, id: "pending" },
      ]),
    ).toMatchObject({ count: 2, correct: 1, streak: 1 });
  });
});
