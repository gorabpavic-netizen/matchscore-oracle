import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computeMarkovHtFtMatrix,
  computeTabularMetaEnsemble,
  extractTimeDecayedFormStats,
  multiClassLogLoss,
  rankedProbabilityScore,
} from "./syndicateEngine";
import { evaluateMarketDesk } from "./marketDesk";
import { evaluateHalfTimeIq } from "./halftimeIq";
import { runMonteCarloMatch } from "./oddpulse";
import type { Fixture } from "./appData";

const sampleFixture: Fixture = {
  id: "test-casa-fam",
  home: "Casa Pia",
  away: "FC Famalicao",
  league: "Liga Portugal",
  kickoff: "2026-04-26T18:00:00Z",
  odds: {
    home: 3.1,
    draw: 3.2,
    away: 2.35,
    bttsYes: 1.82,
    bttsNo: 1.95,
    over25: 2.02,
    under25: 1.8,
  },
  estimated: false,
  homeForm: "LDWLL",
  awayForm: "WWDWL",
  homeAvgFor: 1.25,
  homeAvgAgainst: 1.48,
  awayAvgFor: 1.45,
  awayAvgAgainst: 1.38,
  homeRestDays: 3,
  awayRestDays: 6,
  homeInjuries: 2,
  awayInjuries: 0,
  h2h: "1-1, 2-1, 1-2",
};

describe("syndicateEngine scoring & feature engineering", () => {
  it("computes Ranked Probability Score (RPS) accurately with proper ordering sensitivity", () => {
    const confidentHome = { home: 0.7, draw: 0.2, away: 0.1 };
    const rpsHit = rankedProbabilityScore(confidentHome, "1");
    const rpsNearMiss = rankedProbabilityScore(confidentHome, "X");
    const rpsFarMiss = rankedProbabilityScore(confidentHome, "2");

    assert.ok(rpsHit < 0.1, `expected low RPS on hit, got ${rpsHit}`);
    assert.ok(
      rpsNearMiss < rpsFarMiss,
      `draw miss (${rpsNearMiss}) must score better than away miss (${rpsFarMiss})`,
    );
    assert.equal(rankedProbabilityScore({ home: 1 / 3, draw: 1 / 3, away: 1 / 3 }, "X"), 0.1111);
  });

  it("computes bounded multi-class log loss", () => {
    assert.ok(multiClassLogLoss([0.6, 0.25, 0.15], 0) < 0.55);
    assert.ok(multiClassLogLoss([0.6, 0.25, 0.15], 2) > 1.8);
  });

  it("weights most recent form matches exponentially higher than older matches", () => {
    const hotRecent = extractTimeDecayedFormStats({ form: "WWLLL", avgFor: 1.6, avgAgainst: 1.2 });
    const coldRecent = extractTimeDecayedFormStats({ form: "LLLWW", avgFor: 1.6, avgAgainst: 1.2 });

    assert.ok(hotRecent.weightedWinRate > coldRecent.weightedWinRate);
    assert.ok(hotRecent.momentumDelta > coldRecent.momentumDelta);
    assert.ok(hotRecent.estimatedElo > coldRecent.estimatedElo);
  });

  it("adjusts ensemble probabilities and expected goals for short rest and injuries", () => {
    const rested = computeTabularMetaEnsemble({
      homeOdd: 2.3,
      drawOdd: 3.3,
      awayOdd: 3.1,
      homeElo: 1520,
      awayElo: 1500,
      homeDecayedForm: 0.55,
      awayDecayedForm: 0.5,
      lambdaHome: 1.45,
      lambdaAway: 1.15,
      homeRestDays: 6,
      awayRestDays: 6,
      homeInjuries: 0,
      awayInjuries: 0,
    });
    const fatigued = computeTabularMetaEnsemble({
      homeOdd: 2.3,
      drawOdd: 3.3,
      awayOdd: 3.1,
      homeElo: 1520,
      awayElo: 1500,
      homeDecayedForm: 0.55,
      awayDecayedForm: 0.5,
      lambdaHome: 1.45,
      lambdaAway: 1.15,
      homeRestDays: 2,
      awayRestDays: 7,
      homeInjuries: 3,
      awayInjuries: 0,
    });

    assert.ok(fatigued.homeProb < rested.homeProb);
    assert.ok(fatigued.adjustedLambdaHome < rested.adjustedLambdaHome);
    assert.ok(fatigued.fatigueEdgeNoteEn && fatigued.fatigueEdgeNoteHr);
    assert.ok(Math.abs(fatigued.homeProb + fatigued.drawProb + fatigued.awayProb - 1) < 0.002);
  });
});

describe("6-segment Markov HT/FT matrix & downstream integration", () => {
  it("normalizes all 9 HT/FT cells cleanly and preserves realistic Top-3 coverage", () => {
    const res = computeMarkovHtFtMatrix(1.65, 1.05, { highVarianceTempo: false });
    const total = res.matrix.reduce((s, c) => s + c.probability, 0);
    assert.equal(res.matrix.length, 9);
    assert.ok(Math.abs(total - 1) < 0.002, `expected sum ~1.0, got ${total}`);
    assert.ok(res.top1.probability > 0.18 && res.top1.probability < 0.48);
    assert.ok(res.top3Prob >= 0.5 && res.top3Prob <= 0.82);
    assert.ok(res.reversalProb > 0.02 && res.reversalProb < 0.14);
  });

  it("shifts 2nd-half reversal / equalizer odds when favorite has short rest fatigue", () => {
    const fresh = computeMarkovHtFtMatrix(1.75, 0.95, { homeFatigue: false });
    const tired = computeMarkovHtFtMatrix(1.75, 0.95, { homeFatigue: true });
    const fresh11 = fresh.matrix.find((c) => c.code === "1/1")!.probability;
    const tired11 = tired.matrix.find((c) => c.code === "1/1")!.probability;
    assert.ok(
      tired11 < fresh11,
      `expected fatigued favorite 1/1 (${tired11}) < fresh (${fresh11})`,
    );
  });

  it("wires Top-3 coverage, reversal shrinkage, fatigue alerts, and 100k MC seamlessly", () => {
    const desk = evaluateMarketDesk(sampleFixture);
    assert.ok(desk.top3Coverage > desk.top2Prob && desk.top3Coverage <= 1);
    assert.ok(desk.reversalProb > 0 && desk.reversalProb < 0.2);

    const ht = evaluateHalfTimeIq(sampleFixture);
    assert.ok(ht.top3Coverage > 0.45 && ht.top3Coverage <= 0.85);
    assert.ok(ht.fatigueAlertEn && ht.fatigueAlertHr);

    const mc = runMonteCarloMatch(sampleFixture, 20_000, undefined, 42);
    assert.equal(mc.intervals.length, 6);
    assert.ok(mc.expectedHome > 0.4 && mc.expectedAway > 0.4);
  });
});
