import assert from "node:assert/strict";
import test from "node:test";
import type { Fixture } from "./appData";
import {
  evaluateExactScoreMatch,
  getScoreMacroCluster,
  gradeExactScorePrediction,
  computeExactScoreHitRates,
  type PublishedExactScorePrediction,
} from "./exactScoreEngine";

const DEFENSIVE_FIXTURE: Fixture = {
  id: "test-def-1",
  home: "Genoa",
  away: "Torino",
  league: "Serie A",
  kickoff: "2026-04-20T15:00:00Z",
  status: "NS",
  odds: null,
  homeAvgFor: 0.85,
  awayAvgFor: 0.75,
  homeForm: "LDWDL",
  awayForm: "DDLLW",
  h2h: "0-0, 1-1, 1-0",
  homeInjuries: 1,
  awayInjuries: 2,
  estimated: true,
};

const ATTACKING_FIXTURE: Fixture = {
  id: "test-att-2",
  home: "Bayer Leverkusen",
  away: "Bayern Munich",
  league: "Bundesliga",
  kickoff: "2026-04-20T17:30:00Z",
  status: "NS",
  odds: null,
  homeAvgFor: 1.95,
  awayAvgFor: 1.90,
  homeForm: "WWWDW",
  awayForm: "WWLWW",
  h2h: "2-2, 3-0, 1-2",
  estimated: true,
};

const DOMINANT_FIXTURE: Fixture = {
  id: "test-dom-3",
  home: "Real Madrid",
  away: "Cadiz",
  league: "La Liga",
  kickoff: "2026-04-20T20:00:00Z",
  status: "NS",
  odds: null,
  homeAvgFor: 2.30,
  awayAvgFor: 0.80,
  homeForm: "WWWWW",
  awayForm: "LLDLL",
  h2h: "3-0, 2-0, 0-0",
  estimated: true,
};

test("MacroCluster classification maps scores accurately", () => {
  assert.equal(getScoreMacroCluster(1, 0), "home_under");
  assert.equal(getScoreMacroCluster(2, 1), "home_over");
  assert.equal(getScoreMacroCluster(0, 0), "draw_low");
  assert.equal(getScoreMacroCluster(1, 1), "draw_low");
  assert.equal(getScoreMacroCluster(2, 2), "draw_high");
  assert.equal(getScoreMacroCluster(0, 1), "away_under");
  assert.equal(getScoreMacroCluster(1, 2), "away_over");
});

test("EaglePredict 5-pillar analysis computes form, H2H, goal splits, xG, and injuries", () => {
  const res = evaluateExactScoreMatch(DEFENSIVE_FIXTURE);
  assert.equal(res.dataReady, true);

  // Pillar 1: Form
  assert.equal(res.pillars.formHome.sequence, "LDWDL");
  assert.ok(res.pillars.formHome.points > 0);

  // Pillar 2: H2H (low weight)
  assert.equal(res.pillars.h2hMatchesAnalyzed, 3);
  assert.equal(res.pillars.h2hWeightPct, 10);

  // Pillar 3: Home/Away goal splits
  assert.equal(res.pillars.homeAtHomeAvgFor, 0.85);

  // Pillar 4: xG
  assert.ok(res.pillars.attackStrengthHome > 0);
  assert.ok(res.pillars.defenseVulnerabilityAway > 0);

  // Pillar 5: Injuries
  assert.equal(res.pillars.injuriesHome, 1);
  assert.equal(res.pillars.injuriesAway, 2);
  assert.equal(res.pillars.realDataAvailable, true);

  // 1 Primary Score + Exactly 2 Alternatives
  assert.ok(res.selectedScore.probability > 0);
  assert.ok(res.altScore1.probability > 0);
  assert.ok(res.altScore2.probability > 0);
  assert.notDeepEqual(
    `${res.selectedScore.home}:${res.selectedScore.away}`,
    `${res.altScore1.home}:${res.altScore1.away}`,
  );
  assert.notDeepEqual(
    `${res.selectedScore.home}:${res.selectedScore.away}`,
    `${res.altScore2.home}:${res.altScore2.away}`,
  );

  // Short explanation & Main Tip
  assert.ok(res.shortExplanationHr.includes(res.mainTip.titleHr));
  assert.ok(res.mainTip.probability > 0.50);
});

test("Attacking and Dominant matches yield appropriate main tips and over/under markers", () => {
  const attRes = evaluateExactScoreMatch(ATTACKING_FIXTURE);
  const domRes = evaluateExactScoreMatch(DOMINANT_FIXTURE);

  // Attacking fixture favors Over 2.5 or BTTS
  assert.ok(
    attRes.mainTip.type === "OVER_25" ||
      attRes.mainTip.type === "BTTS_YES" ||
      attRes.mainTip.type === "DOUBLE_CHANCE_1X",
  );

  // Dominant fixture favors Home Win (1) or 1X
  assert.ok(
    domRes.mainTip.type === "HOME_WIN" || domRes.mainTip.type === "DOUBLE_CHANCE_1X",
  );
  assert.ok(domRes.selectedScore.home > domRes.selectedScore.away);
});

test("gradeExactScorePrediction accurately grades exact hit, alt hit, and main tip hit", () => {
  const dummyPred: PublishedExactScorePrediction = {
    fixtureId: "f1",
    matchKey: "Real Madrid vs Cadiz",
    home: "Real Madrid",
    away: "Cadiz",
    league: "La Liga",
    kickoff: "2026-04-20T20:00:00Z",
    publishedAt: new Date().toISOString(),
    primaryScore: { home: 2, away: 0, probability: 0.14, fairOdd: 7.14 },
    altScore1: { home: 3, away: 0, probability: 0.11, fairOdd: 9.09 },
    altScore2: { home: 2, away: 1, probability: 0.10, fairOdd: 10.0 },
    mainTip: {
      type: "HOME_WIN",
      titleHr: "Pobjeda domaćina (1)",
      titleEn: "Home Win (1)",
      selection: "Real Madrid",
      marketCategoryHr: "1X2",
      marketCategoryEn: "1X2",
      probability: 0.75,
      fairOdd: 1.33,
      rationaleHr: "xG dominacija",
      rationaleEn: "xG dominance",
    },
    isCustomOverride: false,
    status: "pending",
  };

  // Exact Hit: 2-0
  const hitExact = gradeExactScorePrediction(dummyPred, "2-0");
  assert.equal(hitExact.status, "won_exact");
  assert.equal(hitExact.mainTipStatus, "won");

  // Alt Hit: 3-0
  const hitAlt = gradeExactScorePrediction(dummyPred, "3-0");
  assert.equal(hitAlt.status, "won_alt");
  assert.equal(hitAlt.mainTipStatus, "won");

  // Lost Exact, Won Tip: 1-0
  const lostScore = gradeExactScorePrediction(dummyPred, "1-0");
  assert.equal(lostScore.status, "lost");
  assert.equal(lostScore.mainTipStatus, "won");

  // Complete Loss: 0-1
  const lostAll = gradeExactScorePrediction(dummyPred, "0-1");
  assert.equal(lostAll.status, "lost");
  assert.equal(lostAll.mainTipStatus, "lost");

  // Aggregate stats
  const rates = computeExactScoreHitRates([hitExact, hitAlt, lostScore, lostAll]);
  assert.equal(rates.totalFinished, 4);
  assert.equal(rates.exactHits, 1);
  assert.equal(rates.exactHitRatePct, 25.0);
  assert.equal(rates.top3Hits, 2);
  assert.equal(rates.top3HitRatePct, 50.0);
  assert.equal(rates.mainTipHits, 3);
  assert.equal(rates.mainTipHitRatePct, 75.0);
});
