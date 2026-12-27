import { describe, expect, it } from "vitest";
import { calculatePrediction } from "./calculationEngine";
import { evaluateCalibration } from "./calibration";
import { expectedGoalsFromForm, weightedForm } from "./formWeighting";
import { validateMarketOdds } from "./marketValidation";
import type { Entry } from "./appData";

describe("marketValidation", () => {
  it("flags incomplete pairs and extreme odds", () => {
    const check = validateMarketOdds({
      home: 1.8,
      draw: 3.6,
      away: 4.5,
      over25: 1.9,
    });
    expect(check.valid).toBe(true);
    expect(check.issues.some((i) => i.code === "incomplete_pair")).toBe(true);
  });

  it("rejects invalid 1X2 odds", () => {
    const check = validateMarketOdds({ home: 0.9, draw: 3.5, away: 4.2 });
    expect(check.valid).toBe(false);
    expect(check.issues[0]?.code).toBe("invalid_1x2");
  });
});

describe("formWeighting", () => {
  it("weights more recent matches higher and shrinks small samples", () => {
    const recent = weightedForm([
      { scored: 3, conceded: 0 },
      { scored: 2, conceded: 1 },
      { scored: 0, conceded: 2 },
    ]);
    expect(recent).not.toBeNull();
    expect(recent!.scoredPerGame).toBeGreaterThan(1.35);

    const xg = expectedGoalsFromForm(recent!, {
      scoredPerGame: 1.1,
      concededPerGame: 1.5,
      effectiveMatches: 3,
    });
    expect(xg.home).toBeGreaterThan(xg.away);
  });
});

describe("calibration", () => {
  it("scores settled predictions accurately", () => {
    const odds = { home: 1.9, draw: 3.5, away: 4.2 };
    const result = calculatePrediction(odds);
    const entry: Entry = {
      id: "t1",
      time: "2026-12-27T12:00:00.000Z",
      odds,
<<<<<<< HEAD
      options: {},
=======
>>>>>>> 7a4338f5fc9130980460887d1013c7d03c510844
      result,
      favorite: false,
      homeTeam: "Home",
      awayTeam: "Away",
      actual: `${result.predictedScore.home}-${result.predictedScore.away}`,
    };

    const report = evaluateCalibration([entry]);
    expect(report.settled).toBe(1);
    expect(report.exactScoreHitRate).toBe(1);
    expect(report.outcomeHitRate).toBe(1);
    expect(report.brierScore1X2).toBeGreaterThanOrEqual(0);
    expect(report.logLoss1X2).toBeGreaterThanOrEqual(0);
  });
});
<<<<<<< HEAD
=======

>>>>>>> 7a4338f5fc9130980460887d1013c7d03c510844
