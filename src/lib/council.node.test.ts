import assert from "node:assert/strict";
import { test } from "node:test";
import {
  COUNCIL_AGENTS,
  buildProjectedLeagueTables,
  buildStatisticalCouncil,
  computeAgentLeaderboard,
  computeCouncilConsensus,
  parseAgentJson,
  runQuickAsk,
  type AgentVerdict,
  type CouncilRecord,
} from "./council";
import type { Fixture } from "./appData";

const sampleFixture: Fixture = {
  id: "espn-999",
  home: "Arsenal",
  away: "Fulham",
  league: "Premier League",
  kickoff: new Date(Date.now() + 86400_000).toISOString(),
  odds: { home: 1.45, draw: 4.5, away: 7.2, over25: 1.72, under25: 2.15 },
  oddsSource: "bet365",
  estimated: false,
  homeForm: "WWWDW",
  awayForm: "LDWLW",
  homeRecord: "12-4-2 (40 pts)",
  awayRecord: "6-5-7 (23 pts)",
  h2h: "2-1, 2-2, 1-0",
  homeAvgFor: 2.2,
  homeAvgAgainst: 0.9,
  awayAvgFor: 1.2,
  awayAvgAgainst: 1.5,
};

const closeFixture: Fixture = {
  id: "espn-1000",
  home: "Brighton",
  away: "Brentford",
  league: "Premier League",
  kickoff: new Date(Date.now() + 172800_000).toISOString(),
  odds: { home: 2.55, draw: 3.35, away: 2.75, over25: 1.85, under25: 2.0 },
  oddsSource: "bet365",
  estimated: false,
  homeForm: "DWLDW",
  awayForm: "WLDLD",
  homeRecord: "8-6-4 (30 pts)",
  awayRecord: "7-6-5 (27 pts)",
  homeAvgFor: 1.5,
  homeAvgAgainst: 1.4,
  awayAvgFor: 1.4,
  awayAvgAgainst: 1.5,
};

test("COUNCIL_AGENTS each defines a unique focused web searchAngle", () => {
  assert.equal(COUNCIL_AGENTS.length, 5);
  const angles = new Set(COUNCIL_AGENTS.map((a) => a.searchAngle));
  assert.equal(angles.size, 5);
});

test("buildStatisticalCouncil returns 5 distinct independent verdicts summing to ~1", () => {
  const verdicts = buildStatisticalCouncil(sampleFixture);
  assert.equal(verdicts.length, 5);
  const ids = new Set(verdicts.map((v) => v.agentId));
  assert.equal(ids.size, 5);
  for (const v of verdicts) {
    const sum = v.homeProb + v.drawProb + v.awayProb;
    assert.ok(sum > 0.99 && sum < 1.01, `bad prob sum ${sum}`);
    assert.match(v.predictedScore, /^\d+–\d+$/);
  }
});

test("computeCouncilConsensus computes strict math mean, aligned vs all-5 scores, and score-derived BTTS/O2.5", () => {
  const synthetic: AgentVerdict[] = [
    {
      agentId: "market",
      modelLabel: "M1",
      source: "ai",
      outcome: "1",
      homeProb: 0.55,
      drawProb: 0.25,
      awayProb: 0.2,
      predictedScore: "2–0",
      confidence: 55,
      reasoningEn: "",
      reasoningHr: "",
      keyFactors: [],
    },
    {
      agentId: "tactical",
      modelLabel: "M2",
      source: "ai",
      outcome: "1",
      homeProb: 0.5,
      drawProb: 0.25,
      awayProb: 0.25,
      predictedScore: "2–0",
      confidence: 50,
      reasoningEn: "",
      reasoningHr: "",
      keyFactors: [],
    },
    {
      agentId: "scout",
      modelLabel: "M3",
      source: "ai",
      outcome: "1",
      homeProb: 0.48,
      drawProb: 0.28,
      awayProb: 0.24,
      predictedScore: "2–0",
      confidence: 48,
      reasoningEn: "",
      reasoningHr: "",
      keyFactors: [],
    },
    {
      agentId: "quant",
      modelLabel: "M4",
      source: "ai",
      outcome: "X",
      homeProb: 0.3,
      drawProb: 0.42,
      awayProb: 0.28,
      predictedScore: "2–2",
      confidence: 42,
      reasoningEn: "",
      reasoningHr: "",
      keyFactors: [],
    },
    {
      agentId: "auditor",
      modelLabel: "M5",
      source: "ai",
      outcome: "2",
      homeProb: 0.22,
      drawProb: 0.3,
      awayProb: 0.48,
      predictedScore: "1–3",
      confidence: 48,
      reasoningEn: "",
      reasoningHr: "",
      keyFactors: [],
    },
  ];
  const c = computeCouncilConsensus(synthetic, "Home", "Away");
  // Pure mean: home = (0.55+0.5+0.48+0.3+0.22)/5 = 0.41
  assert.equal(c.outcome, "1");
  assert.equal(c.confidenceScore, 41);
  assert.equal(c.agreementCount, 3);
  assert.equal(c.mode, "ai-live");
  // Aligned models (3 backing "1") all picked 2–0 -> aligned score = 2–0
  assert.equal(c.predictedScore, "2–0");
  // All-5 raw mean: home=(2+2+2+2+1)/5=1.8 -> 2, away=(0+0+0+2+3)/5=1.0 -> 1 => 2–1
  assert.equal(c.allModelsScore, "2–1");
  assert.equal(c.avgHomeGoals, 1.8);
  assert.equal(c.avgAwayGoals, 1);
  // BTTS & O/U 2.5 MUST derive strictly from aligned consensus exact score 2–0!
  assert.equal(c.bttsYes, false);
  assert.equal(c.over25Yes, false);
  // While transparently counting individual agents scoring BTTS Yes (2 of 5: 2–2 and 1–3)
  assert.equal(c.bttsAgentsYes, 2);
});

test("runQuickAsk supports all 5 instant free prompts cleanly", () => {
  const items = [sampleFixture, closeFixture].map((fixture) => {
    const verdicts = buildStatisticalCouncil(fixture);
    const consensus = computeCouncilConsensus(verdicts, fixture.home, fixture.away);
    return { fixture, verdicts, consensus };
  });

  const top3 = runQuickAsk("top3", items);
  assert.equal(top3.length, 2);
  assert.equal(top3[0]?.fixture.id, sampleFixture.id);

  const consensus45 = runQuickAsk("consensus", items);
  assert.ok(consensus45.every((x) => x.consensus.agreementCount >= 4));

  const btts = runQuickAsk("btts", items);
  assert.ok(btts.length >= 1);

  const low = runQuickAsk("low-scoring", items);
  assert.equal(low.length, 2);

  const disagree = runQuickAsk("disagreement", items);
  assert.equal(disagree.length, 2);
  assert.equal(disagree[0]?.fixture.id, closeFixture.id);
});

test("buildProjectedLeagueTables combines real ESPN records with consensus xPts+", () => {
  const items = [sampleFixture, closeFixture].map((fixture) => {
    const verdicts = buildStatisticalCouncil(fixture);
    const consensus = computeCouncilConsensus(verdicts, fixture.home, fixture.away);
    return { fixture, consensus };
  });
  const tables = buildProjectedLeagueTables(items);
  assert.equal(tables.length, 1);
  const pl = tables[0]!;
  assert.equal(pl.league, "Premier League");
  assert.equal(pl.rows.length, 4);
  const arsenal = pl.rows.find((r) => r.team === "Arsenal")!;
  assert.equal(arsenal.currentPts, 40);
  assert.equal(arsenal.hasRealRecord, true);
  assert.equal(arsenal.upcomingMatches, 1);
  assert.ok(arsenal.projectedAddPts > 1.8 && arsenal.projectedAddPts <= 3);
  assert.equal(pl.rows[0]?.team, "Arsenal");
});

test("parseAgentJson parses fenced JSON and normalizes percentage scales", () => {
  const raw =
    '```json\n{"outcome":"2","homeProb":22,"drawProb":25,"awayProb":53,"score":"1-2","confidence":53,"reasoning":"Away team stronger.","keyFactors":["Form"]}\n```';
  const parsed = parseAgentJson(raw);
  assert.ok(parsed);
  assert.equal(parsed.outcome, "2");
  assert.equal(parsed.predictedScore, "1–2");
  assert.ok(Math.abs(parsed.awayProb - 0.53) < 0.01);
});

test("computeAgentLeaderboard grades 1X2, exact score %, BTTS %, and Brier across windows", () => {
  const verdicts = buildStatisticalCouncil(sampleFixture);
  const consensus = computeCouncilConsensus(verdicts, sampleFixture.home, sampleFixture.away);
  const now = Date.now();
  const records: CouncilRecord[] = [
    {
      id: "r1",
      fixtureId: "f1",
      home: "Arsenal",
      away: "Fulham",
      league: "Premier League",
      kickoff: new Date(now - 3 * 86400_000).toISOString(),
      analyzedAt: new Date(now - 3 * 86400_000).toISOString(),
      odds: sampleFixture.odds,
      verdicts,
      consensus,
      actual: consensus.predictedScore,
    },
    {
      id: "r2",
      fixtureId: "f2",
      home: "Team A",
      away: "Team B",
      league: "Premier League",
      kickoff: new Date(now - 20 * 86400_000).toISOString(),
      analyzedAt: new Date(now - 20 * 86400_000).toISOString(),
      odds: sampleFixture.odds,
      verdicts,
      consensus,
      actual: "0–1",
    },
  ];
  const board7 = computeAgentLeaderboard(records, 7, now);
  const cons7 = board7.find((r) => r.id === "consensus")!;
  assert.equal(cons7.evaluated, 1);
  assert.equal(cons7.hits1X2, 1);
  assert.equal(cons7.exactHits, 1);
  assert.equal(cons7.exactRate, 100);
  assert.equal(cons7.bttsHits, 1);
  assert.equal(cons7.bttsRate, 100);
  assert.equal(cons7.hitRate, 100);

  const board30 = computeAgentLeaderboard(records, 30, now);
  const cons30 = board30.find((r) => r.id === "consensus")!;
  assert.equal(cons30.evaluated, 2);
  assert.equal(cons30.hitRate, 50);
  assert.equal(cons30.exactRate, 50);
  assert.ok(cons30.avgBrier > 0 && cons30.avgBrier < 2);
});
