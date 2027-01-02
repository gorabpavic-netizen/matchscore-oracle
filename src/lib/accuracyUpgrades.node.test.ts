import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  adjustedLambdas,
  calculatePrediction,
  resolveMarketLambdas,
  shotsToXgProxy,
  type Odds,
} from "./calculationEngine";
import { evaluateExactScoreMatch } from "./exactScoreEngine";
import { fitCalibrationProfile } from "./calibration";
import { resolveConsensusOdds } from "./marketSharpness";
import {
  buildStatisticalCouncil,
  computeCouncilAgentWeights,
  computeCouncilConsensus,
  type CouncilRecord,
} from "./council";
import { evaluateGoalMatrix } from "./goalMatrixEngine";
import { buildMasterTicketFromFixtures } from "../features/ticketBuilder/ticketBuilderService";
import type { Entry, Fixture } from "./appData";

describe("Phase 1–3 accuracy upgrades", () => {
  it("resolveMarketLambdas varies smoothly across 1.89 vs 1.91 (no step jump)", () => {
    const a = resolveMarketLambdas({ home: 1.89, draw: 3.5, away: 4.1 });
    const b = resolveMarketLambdas({ home: 1.91, draw: 3.5, away: 4.1 });
    assert.ok(
      Math.abs(a.home - b.home) < 0.05,
      `Expected smooth home lambda diff < 0.05, got ${a.home} vs ${b.home}`,
    );
  });

  it("exactScoreEngine avoids synthetic EV/Kelly and orders pure Top-3 monotonically", () => {
    const fixture: Fixture = {
      id: "t-1",
      home: "Arsenal",
      away: "Chelsea",
      league: "Premier League",
      kickoff: new Date().toISOString(),
      odds: { home: 1.85, draw: 3.6, away: 4.3, over25: 1.8, under25: 2.0 },
      homeAvgFor: 2.0,
      homeAvgAgainst: 0.9,
      awayAvgFor: 1.3,
      awayAvgAgainst: 1.2,
      homeForm: "WWDWW",
      awayForm: "LDWDL",
      formBlended: true,
    };
    const ev = evaluateExactScoreMatch(fixture, "realistic", { scoreSelection: "pure" });
    assert.equal(ev.selectedScore.marketOdd, null);
    assert.equal(ev.selectedScore.evPct, null);
    assert.equal(ev.selectedScore.quarterKellyPct, 0);
    assert.ok(ev.selectedScore.probability >= ev.altScore1.probability);
    assert.ok(ev.altScore1.probability >= ev.altScore2.probability);
    assert.ok(ev.dataQuality === "full");
    assert.ok((ev.top3Coverage ?? 0) > 0.2);
  });

  it("exactScoreEngine removes double-counted home advantage on real-odds fixtures", () => {
    const balanced: Fixture = {
      id: "t-2",
      home: "Team A",
      away: "Team B",
      league: "MLS",
      kickoff: new Date().toISOString(),
      odds: { home: 2.55, draw: 3.3, away: 2.55 },
      homeAvgFor: 1.5,
      homeAvgAgainst: 1.5,
      awayAvgFor: 1.5,
      awayAvgAgainst: 1.5,
    };
    const ev = evaluateExactScoreMatch(balanced);
    // With perfectly symmetric odds & goal averages, home lambda should stay close to away lambda (not inflated by 1.19x).
    assert.ok(
      Math.abs(ev.lambdaHome - ev.lambdaAway) < 0.15,
      `Expected nearly symmetric lambdas, got ${ev.lambdaHome} vs ${ev.lambdaAway}`,
    );
  });

  it("shotsToXgProxy nudges goals only when real xG is missing", () => {
    assert.ok(shotsToXgProxy(5) >= 0.25 && shotsToXgProxy(5) <= 3.8);
    const withShots = adjustedLambdas(1.4, 1.2, { stats: { homeShots: 8, awayShots: 2 } });
    assert.ok(withShots.home > 1.4 && withShots.away < 1.2);
    const withRealXg = adjustedLambdas(1.4, 1.2, {
      stats: { homeXg: 1.1, awayXg: 1.5, homeShots: 8, awayShots: 2 },
    });
    const withoutShots = adjustedLambdas(1.4, 1.2, { stats: { homeXg: 1.1, awayXg: 1.5 } });
    assert.equal(withRealXg.home, withoutShots.home);
    assert.equal(withRealXg.away, withoutShots.away);
  });

  it("resolveConsensusOdds weights sharp / lower-margin bookmakers higher", () => {
    const base: Odds = { home: 2.1, draw: 3.4, away: 3.5, over25: 1.85, under25: 1.95 };
    const cons = resolveConsensusOdds(base, [
      { name: "Pinnacle", odds: { home: 2.0, draw: 3.5, away: 3.9 } },
      { name: "SoftBook", odds: { home: 1.9, draw: 3.2, away: 3.3 } },
    ]);
    assert.equal(cons.consensusApplied, true);
    assert.equal(cons.odds.over25, 1.85);
    assert.equal(cons.odds.under25, 1.95);
    assert.ok(cons.odds.home > 1.9 && cons.odds.home < 2.25);
  });

  it("calculatePrediction supports pure vs aligned scoreMode and closed-loop calibration", () => {
    const odds: Odds = { home: 2.0, draw: 3.4, away: 3.8, over25: 1.85, under25: 1.95 };
    const purePred = calculatePrediction(odds, { scoreMode: "pure", league: "Bundesliga" });
    assert.equal(purePred.predictedScore.home, purePred.pureBestScore?.home);
    assert.equal(purePred.predictedScore.away, purePred.pureBestScore?.away);

    const cal = calculatePrediction(odds, {
      calibration: { temperature: 1.15, rhoAdjust: -0.02, sampleSize: 40, active: true },
    });
    assert.equal(cal.calibrationApplied, true);
    assert.ok(Math.abs(cal.homeWin + cal.draw + cal.awayWin - 1) < 0.002);
  });

  it("fitCalibrationProfile stays inactive under 15 matches and fits bounded params above 15", () => {
    const mkEntry = (idx: number, actual: string): Entry => {
      const odds: Odds = { home: 2.0, draw: 3.4, away: 3.8 };
      return {
        id: `e-${idx}`,
        time: new Date().toISOString(),
        odds,
        result: calculatePrediction(odds),
        favorite: false,
        options: {},
        actual,
      };
    };
    const small = fitCalibrationProfile([mkEntry(1, "2-1"), mkEntry(2, "1-1")]);
    assert.equal(small.active, false);
    assert.equal(small.temperature, 1);

    const bigEntries: Entry[] = Array.from({ length: 20 }, (_, i) =>
      mkEntry(i, i % 3 === 0 ? "1-0" : i % 3 === 1 ? "1-1" : "0-1"),
    );
    const big = fitCalibrationProfile(bigEntries);
    assert.equal(big.active, true);
    assert.ok(big.temperature >= 0.75 && big.temperature <= 1.45);
    assert.ok(big.rhoAdjust >= -0.04 && big.rhoAdjust <= 0.04);
  });

  it("computeCouncilAgentWeights stays empty below 10 settled and rewards lower Brier above 10", () => {
    const mkRec = (i: number): CouncilRecord => ({
      id: `cr-${i}`,
      fixtureId: `c-${i}`,
      odds: { home: 1.8, draw: 3.6, away: 4.5 },
      home: "H",
      away: "A",
      league: "L",
      kickoff: new Date().toISOString(),
      analyzedAt: new Date().toISOString(),
      actual: "2-0",
      verdicts: [
        {
          agentId: "market",
          modelLabel: "M",
          source: "statistical",
          outcome: "1",
          homeProb: 0.75,
          drawProb: 0.15,
          awayProb: 0.1,
          predictedScore: "2–0",
          confidence: 75,
          reasoningEn: "",
          reasoningHr: "",
          keyFactors: [],
        },
        {
          agentId: "auditor",
          modelLabel: "A",
          source: "statistical",
          outcome: "2",
          homeProb: 0.2,
          drawProb: 0.2,
          awayProb: 0.6,
          predictedScore: "0–2",
          confidence: 60,
          reasoningEn: "",
          reasoningHr: "",
          keyFactors: [],
        },
      ],
      consensus: {
        outcome: "1",
        homeProb: 0.5,
        drawProb: 0.2,
        awayProb: 0.3,
        confidenceScore: 50,
        confidenceTier: "medium",
        agreementCount: 1,
        totalAgents: 2,
        predictedScore: "1–0",
        allModelsScore: "1–0",
        avgHomeGoals: 1,
        avgAwayGoals: 0,
        bttsYes: false,
        bttsAgentsYes: 0,
        over25Yes: false,
        summaryEn: "",
        summaryHr: "",
        mode: "statistical",
        sources: [],
      },
    });
    assert.deepEqual(computeCouncilAgentWeights([mkRec(1)]), {});
    const weights = computeCouncilAgentWeights(Array.from({ length: 12 }, (_, i) => mkRec(i)));
    assert.ok((weights.market ?? 0) > (weights.auditor ?? 0));
  });

  it("Council & GoalMatrix maintain outcome-vs-score coherence and TicketBuilder excludes settled matches", () => {
    const favFixture: Fixture = {
      id: "coh-1",
      home: "Real Madrid",
      away: "Getafe",
      league: "La Liga",
      kickoff: "2027-01-03T18:00:00Z",
      status: "NS",
      odds: {
        home: 1.38,
        draw: 4.8,
        away: 8.5,
        over25: 1.68,
        under25: 2.15,
        bttsYes: 1.95,
        bttsNo: 1.85,
      },
      homeAvgFor: 2.4,
      homeAvgAgainst: 0.7,
      awayAvgFor: 0.8,
      awayAvgAgainst: 1.6,
      homeForm: "WWWWW",
      awayForm: "LDLLL",
    };
    const agents = buildStatisticalCouncil(favFixture);
    assert.equal(agents.length, 5);
    for (const ag of agents) {
      const [h, a] = ag.predictedScore.split(/[–:-]/).map(Number);
      const res = h! > a! ? "1" : a! > h! ? "2" : "X";
      assert.equal(
        res,
        ag.outcome,
        `Agent ${ag.agentId} score ${ag.predictedScore} contradicted ${ag.outcome}`,
      );
    }
    const consensus = computeCouncilConsensus(agents, favFixture.home, favFixture.away);
    const [ch, ca] = consensus.predictedScore.split(/[–:-]/).map(Number);
    const cRes = ch! > ca! ? "1" : ca! > ch! ? "2" : "X";
    assert.equal(cRes, consensus.outcome);

    const gm = evaluateGoalMatrix(favFixture);
    assert.ok(gm.topExactScore.home > gm.topExactScore.away);

    const finishedFixture: Fixture = {
      ...favFixture,
      id: "coh-ft",
      status: "FT",
      actual: "2-0",
    };
    const ticket = buildMasterTicketFromFixtures([finishedFixture, favFixture], "2027-01-03");
    assert.equal(ticket.legs.length, 1);
    assert.equal(ticket.legs[0]?.fixture.id, "coh-1");
    assert.ok(ticket.legs[0]!.probability >= 0.45 && ticket.legs[0]!.probability <= 0.97);
  });
});
