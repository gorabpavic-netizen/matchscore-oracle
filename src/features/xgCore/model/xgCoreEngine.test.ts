import { describe, expect, it } from "vitest";
import {
  analyzeXgCoreMatch,
  applyHumanFactor,
  buildPoissonScoreMatrix,
  classifyGoalRegime,
  computeBookmakerMargin,
  computePrimaryPick,
  computeScoreAdvice,
  computeProxyXg,
  computeStreaksAndRoi,
  computeSurebet,
  evaluateValueBets,
} from "./xgCoreEngine";
import type { XgCoreRawMatch } from "./types";

function makeRawMatch(): XgCoreRawMatch {
  return {
    id: "xg-1",
    kickoffIso: "2027-01-01T19:00:00Z",
    dateZagreb: "2027-01-01",
    leagueSlug: "eng.1",
    leagueName: "Premier League",
    homeTeamId: "1",
    homeTeamName: "Arsenal",
    awayTeamId: "2",
    awayTeamName: "Everton",
    homeForm: "WWWWW",
    awayForm: "LDLLL",
    homeRecord: "14-3-1",
    awayRecord: "3-5-10",
    statusKind: "planned",
    scoreHome: null,
    scoreAway: null,
    odds: {
      homeOdd: 1.75,
      drawOdd: 3.9,
      awayOdd: 5.2,
      overLine: 2.5,
      overOdd: 1.9,
      underOdd: 1.9,
      spreadLine: -0.5,
      spreadHomeOdd: 1.75,
      spreadAwayOdd: 2.1,
      provider: "DraftKings",
    },
    h2hSummary: "ARS leads 3-1-1",
    homeGamesRaw: [
      {
        id: "h1",
        dateIso: "2026-12-26T15:00:00Z",
        opponentName: "Chelsea",
        isHome: true,
        goalsFor: 3,
        goalsAgainst: 1,
        proxyXgFor: 2.4,
        proxyXgAgainst: 0.8,
        competitionLabel: "Premier League",
      },
      {
        id: "h2",
        dateIso: "2026-12-19T15:00:00Z",
        opponentName: "Wolves",
        isHome: true,
        goalsFor: 2,
        goalsAgainst: 0,
        proxyXgFor: 2.1,
        proxyXgAgainst: 0.5,
        competitionLabel: "Premier League",
      },
    ],
    awayGamesRaw: [
      {
        id: "a1",
        dateIso: "2026-12-26T15:00:00Z",
        opponentName: "Liverpool",
        isHome: false,
        goalsFor: 0,
        goalsAgainst: 3,
        proxyXgFor: 0.6,
        proxyXgAgainst: 2.5,
        competitionLabel: "Premier League",
      },
      {
        id: "a2",
        dateIso: "2026-12-19T15:00:00Z",
        opponentName: "Brighton",
        isHome: false,
        goalsFor: 1,
        goalsAgainst: 2,
        proxyXgFor: 0.9,
        proxyXgAgainst: 1.9,
        competitionLabel: "Premier League",
      },
    ],
    h2hRaw: [
      {
        id: "hh1",
        dateIso: "2026-04-12T15:00:00Z",
        opponentName: "Everton",
        isHome: true,
        goalsFor: 2,
        goalsAgainst: 0,
        competitionLabel: "Premier League",
      },
    ],
    homeInjuriesDetected: 0,
    awayInjuriesDetected: 1,
  };
}

describe("xgCoreEngine", () => {
  it("estimates realistic attacking xG from shot stats", () => {
    const xg = computeProxyXg({
      totalShots: 14,
      shotsOnTarget: 6,
      wonCorners: 7,
      yellowCards: 2,
      redCards: 0,
      possessionPct: 58,
      penaltyKickShots: 0,
    });
    expect(xg).not.toBeNull();
    expect(xg!).toBeGreaterThan(1.8);
    expect(xg!).toBeLessThan(3.0);
  });

  it("returns coherent Poisson matrix probabilities summing to 1", () => {
    const m = buildPoissonScoreMatrix(1.75, 0.9);
    expect(Math.abs(m.homeWin + m.draw + m.awayWin - 1)).toBeLessThan(0.01);
    expect(Math.abs(m.over25 + m.under25 - 1)).toBeLessThan(0.005);
    expect(m.homeWin).toBeGreaterThan(m.awayWin);
    expect(m.topScores).toHaveLength(8);
  });

  it("applies human factor adjustments properly", () => {
    const base = applyHumanFactor(1.8, 1.0, {
      homeInjuryPenaltyPct: 0,
      awayInjuryPenaltyPct: 0,
      homeMotivation: "normal",
      awayMotivation: "normal",
      homeMomentumPct: 0,
      awayMomentumPct: 0,
    });
    const hurt = applyHumanFactor(1.8, 1.0, {
      homeInjuryPenaltyPct: 20,
      awayInjuryPenaltyPct: 0,
      homeMotivation: "low",
      awayMotivation: "high",
      homeMomentumPct: -5,
      awayMomentumPct: 5,
    });
    expect(hurt.lambdaHome).toBeLessThan(base.lambdaHome);
    expect(hurt.lambdaAway).toBeGreaterThan(base.lambdaAway);
  });

  it("marks Value Bets and caps Kelly stake at 1-5%", () => {
    const m = buildPoissonScoreMatrix(2.2, 0.8);
    const res = evaluateValueBets(m, {
      homeOdd: 1.95,
      drawOdd: 3.8,
      awayOdd: 4.5,
      overLine: 2.5,
      overOdd: 1.8,
      underOdd: 2.0,
      spreadLine: null,
      spreadHomeOdd: null,
      spreadAwayOdd: null,
      provider: "TestBook",
    });
    const home = res.find((r) => r.marketKey === "1");
    expect(home?.isValue).toBe(true);
    expect(home?.recommendedStakePct).toBeGreaterThanOrEqual(1);
    expect(home?.recommendedStakePct).toBeLessThanOrEqual(5);
  });

  it("computes margin and surebet arbitrage accurately", () => {
    const margin = computeBookmakerMargin([1.9, 3.4, 4.2]);
    expect(margin.valid).toBe(true);
    expect(margin.marginPct).toBeGreaterThan(5);
    expect(margin.marginPct).toBeLessThan(7);

    const sure = computeSurebet([2.1, 2.1], 100);
    expect(sure.isSurebet).toBe(true);
    expect(sure.stakes[0]).toBe(50);
    expect(sure.stakes[1]).toBe(50);

    expect(computeSurebet([1.85, 1.85], 100).isSurebet).toBe(false);
  });

  it("analyzes matches and detects active streaks", () => {
    const analysis = analyzeXgCoreMatch(makeRawMatch());
    expect(analysis.buckets.homeAtHome.length).toBeGreaterThanOrEqual(1);
    expect(analysis.buckets.awayAtAway.length).toBeGreaterThanOrEqual(1);
    expect(analysis.buckets.h2h).toHaveLength(1);
    expect(analysis.matrix.topScore.score).toContain(":");

    const streaks = computeStreaksAndRoi([
      {
        dateZagreb: "2026-12-29",
        leagueName: "EFL",
        homeTeamName: "City",
        awayTeamName: "A",
        scoreHome: 3,
        scoreAway: 1,
        homeOdd: 1.6,
        awayOdd: 5.0,
        drawOdd: 4.0,
        proxyXgHome: 2.2,
        proxyXgAway: 0.7,
      },
      {
        dateZagreb: "2026-12-26",
        leagueName: "EFL",
        homeTeamName: "City",
        awayTeamName: "B",
        scoreHome: 2,
        scoreAway: 2,
        homeOdd: 1.7,
        awayOdd: 4.5,
        drawOdd: 3.8,
        proxyXgHome: 1.9,
        proxyXgAway: 1.4,
      },
      {
        dateZagreb: "2026-12-22",
        leagueName: "EFL",
        homeTeamName: "C",
        awayTeamName: "City",
        scoreHome: 1,
        scoreAway: 3,
        homeOdd: 4.2,
        awayOdd: 1.8,
        drawOdd: 3.6,
        proxyXgHome: 0.8,
        proxyXgAway: 2.3,
      },
    ]);
    const city = streaks.find((s) => s.teamName === "City");
    expect(city?.length).toBe(3);
  });

  it("produces diverse football-realistic scores across xG regimes", () => {
    expect(buildPoissonScoreMatrix(0.95, 0.9).topScore.score).toBe("0:0");
    expect(buildPoissonScoreMatrix(1.4, 1.35).topScore.score).toBe("1:1");
    expect(buildPoissonScoreMatrix(2.0, 1.95).topScore.score).toBe("2:2");
    expect(buildPoissonScoreMatrix(1.38, 0.78).topScore.score).toBe("1:0");
    expect(buildPoissonScoreMatrix(1.75, 0.82).topScore.score).toBe("2:0");
    expect(buildPoissonScoreMatrix(1.9, 1.3).topScore.score).toBe("2:1");
    expect(buildPoissonScoreMatrix(2.65, 0.72).topScore.score).toBe("3:0");
    expect(buildPoissonScoreMatrix(0.8, 1.85).topScore.score).toBe("0:2");
    expect(buildPoissonScoreMatrix(1.15, 1.85).topScore.score).toBe("1:2");
  });

  it("supports OU3.5 lines in fitting and value bet evaluation", () => {
    const base = makeRawMatch();
    base.odds = {
      ...base.odds,
      homeOdd: 2.5,
      drawOdd: 3.7,
      awayOdd: 2.6,
      overLine: 3.5,
      overOdd: 1.77,
      underOdd: 2.0,
    };
    const analysis35 = analyzeXgCoreMatch(base);
    const o35Row = analysis35.comparisons.find((c) => c.marketKey === "O3.5");
    expect(o35Row?.bookOdd).toBe(1.77);
    expect(analysis35.matrix.expectedTotal).toBeGreaterThan(3.2);

    const base25 = makeRawMatch();
    base25.odds = {
      ...base25.odds,
      homeOdd: 2.5,
      drawOdd: 3.7,
      awayOdd: 2.6,
      overLine: 2.5,
      overOdd: 1.9,
      underOdd: 1.9,
    };
    const analysis25 = analyzeXgCoreMatch(base25);
    expect(analysis35.matrix.expectedTotal).toBeGreaterThan(analysis25.matrix.expectedTotal + 0.45);
  });

  it("classifies goal regimes, recommends ONE primary pick, and detects anomalies", () => {
    const goalfestMatrix = buildPoissonScoreMatrix(2.05, 2.0);
    const gfRegime = classifyGoalRegime(goalfestMatrix);
    expect(gfRegime.kind).toBe("goalfest");
    const gfPick = computePrimaryPick(goalfestMatrix, gfRegime);
    expect(["O2.5", "BTTS+"]).toContain(gfPick.marketKey);
    expect(computeScoreAdvice(goalfestMatrix).reliability).toBe("lottery");

    const lowMatrix = buildPoissonScoreMatrix(0.92, 0.72);
    const lowRegime = classifyGoalRegime(lowMatrix);
    expect(lowRegime.kind).toBe("low");
    expect(computePrimaryPick(lowMatrix, lowRegime).marketKey).toBe("U2.5");
    expect(computeScoreAdvice(lowMatrix).reliability).toBe("solid");

    const raw = makeRawMatch();
    raw.odds = {
      ...raw.odds,
      homeOdd: 2.5,
      drawOdd: 3.7,
      awayOdd: 2.6,
      overLine: 3.5,
      overOdd: 1.77,
      underOdd: 2.0,
    };
    const analyzed = analyzeXgCoreMatch(raw);
    expect(analyzed.goalRegime.kind).toBe("goalfest");
    expect(analyzed.anomalies.some((a) => a.kind === "goalfest_variance")).toBe(true);
    expect(analyzed.primaryPick.prob).toBeGreaterThan(0.5);
  });
});
