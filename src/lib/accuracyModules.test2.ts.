import { describe, expect, it } from "vitest";
import {
  eloLambdaFactors,
  eloMatchProbabilities,
  expectedEloScore,
  updateElo,
} from "./eloRating";
import {
  DEFAULT_LEAGUE_PROFILE,
  resolveLeagueProfile,
  totalGoalsPrior,
} from "./leagueProfiles";
import {
  closingLineValue,
  detectOddsMove,
  shinProbabilities,
  weightedConsensusOdds,
} from "./marketSharpness";

describe("leagueProfiles", () => {
  it("resolves known leagues and falls back to the default profile", () => {
    expect(resolveLeagueProfile("Bundesliga").id).toBe("bundesliga");
    expect(resolveLeagueProfile("SuperSport HNL").id).toBe("hnl");
    expect(resolveLeagueProfile("Unknown Cup").id).toBe(DEFAULT_LEAGUE_PROFILE.id);
    expect(resolveLeagueProfile(null).id).toBe(DEFAULT_LEAGUE_PROFILE.id);
  });

  it("computes higher total-goal priors for higher-scoring leagues", () => {
    expect(totalGoalsPrior("Bundesliga")).toBeCloseTo(3.08, 2);
    expect(totalGoalsPrior("Serie A")).toBeCloseTo(2.63, 2);
    expect(totalGoalsPrior("Bundesliga")).toBeGreaterThan(totalGoalsPrior("Serie A"));
  });
});

describe("marketSharpness", () => {
  it("removes margin with Shin probabilities summing to 1", () => {
    const fair = shinProbabilities(1.85, 3.6, 4.4);
    expect(fair).not.toBeNull();
    expect(fair!.home + fair!.draw + fair!.away).toBeCloseTo(1, 5);
    expect(fair!.overround).toBeGreaterThan(1);
    expect(fair!.home).toBeGreaterThan(fair!.away);
    expect(fair!.z).toBeGreaterThanOrEqual(0);
  });

  it("rejects invalid 1X2 prices", () => {
    expect(shinProbabilities(1.0, 3.5, 4.0)).toBeNull();
    expect(shinProbabilities(Number.NaN, 3.5, 4.0)).toBeNull();
  });

  it("weights sharp, lower-margin bookmakers more heavily in consensus", () => {
    const consensus = weightedConsensusOdds([
      { name: "Pinnacle", odds: { home: 1.9, draw: 3.6, away: 4.3 } },
      { name: "SoftBook", odds: { home: 2.25, draw: 3.1, away: 2.9 } },
    ]);
    expect(consensus).not.toBeNull();
    expect(consensus!.bookCount).toBe(2);
    expect(consensus!.home).toBeGreaterThan(1.01);
    expect(consensus!.home).toBeLessThan(2.05);
    expect(consensus!.averageMargin).toBeGreaterThan(0);
  });

  it("calculates Closing Line Value accurately", () => {
    expect(closingLineValue(2.2, 0.5)).toBeCloseTo(0.1, 5);
    expect(closingLineValue(1.9, 0.5)).toBeCloseTo(-0.05, 5);
    expect(closingLineValue(1.0, 0.5)).toBeNull();
  });

  it("flags sharp pre-kickoff probability shifts as steam moves", () => {
    const moves = detectOddsMove(
      { home: 2.2, draw: 3.4, away: 3.4 },
      { home: 1.7, draw: 3.8, away: 5.2 },
      0.04,
    );
    const homeMove = moves.find((m) => m.side === "home");
    expect(homeMove).toBeDefined();
    expect(homeMove!.deltaProbability).toBeGreaterThan(0.04);
    expect(homeMove!.isSteamMove).toBe(true);
  });
});

describe("eloRating", () => {
  it("gives the home side an advantage when ratings are equal", () => {
    expect(expectedEloScore(1600, 1600, 65)).toBeGreaterThan(0.5);
  });

  it("updates ratings and rewards larger margins of victory", () => {
    const narrow = updateElo(1500, 1500, 1, 0);
    const wide = updateElo(1500, 1500, 3, 0);
    expect(narrow.home).toBeGreaterThan(1500);
    expect(narrow.away).toBeLessThan(1500);
    expect(wide.delta).toBeGreaterThan(narrow.delta);
  });

  it("produces normalized 1X2 probabilities with realistic draw bounds", () => {
    const probs = eloMatchProbabilities(1600, 1500);
    expect(probs.home + probs.draw + probs.away).toBeCloseTo(1, 3);
    expect(probs.draw).toBeGreaterThanOrEqual(0.1);
    expect(probs.draw).toBeLessThanOrEqual(0.32);
    expect(probs.home).toBeGreaterThan(probs.away);
  });

  it("returns bounded lambda multipliers favoring the stronger team", () => {
    const factors = eloLambdaFactors(1650, 1500);
    expect(factors.homeFactor).toBeGreaterThan(1);
    expect(factors.awayFactor).toBeLessThan(1);
    expect(factors.homeFactor).toBeLessThanOrEqual(1.4);
    expect(factors.awayFactor).toBeGreaterThanOrEqual(0.7);
  });
});

