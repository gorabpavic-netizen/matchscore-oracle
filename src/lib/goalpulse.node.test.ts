import assert from "node:assert/strict";
import { test } from "node:test";
import {
  GOALPULSE_WEIGHTS,
  buildGoalPulseLeagueAnalytics,
  buildGoalTimingBuckets,
  computeGoalPulseHub,
  evaluateGoalPulse,
  gradeGoalPulseRecord,
  layoutFormationPlayers,
  nextDailyRefreshUtc,
  parseLiveEventDiffs,
  poissonMarketProbs,
  type GoalPulseRecord,
  type LiveMatchSummary,
  type LiveTeamLineup,
} from "./goalpulse";
import type { Fixture } from "./appData";

const sampleFixture: Fixture = {
  id: "espn-777",
  home: "Liverpool",
  away: "Newcastle",
  league: "Premier League",
  kickoff: new Date(Date.now() + 86400_000).toISOString(),
  odds: {
    home: 1.6,
    draw: 4.1,
    away: 5.2,
    over15: 1.2,
    under15: 4.5,
    over25: 1.62,
    under25: 2.3,
    bttsYes: 1.68,
    bttsNo: 2.15,
  },
  oddsSource: "bet365",
  estimated: false,
  homeForm: "WWWDW",
  awayForm: "WDLWL",
  homeRecord: "13-3-1 (42 pts)",
  awayRecord: "8-5-4 (29 pts)",
  h2h: "2-1, 3-2, 1-1, 2-0",
  homeAvgFor: 2.4,
  homeAvgAgainst: 1.0,
  awayAvgFor: 1.6,
  awayAvgAgainst: 1.4,
};

test("GOALPULSE_WEIGHTS sums to exactly 1.00 for every market and enables H2H only on 1H O0.5", () => {
  for (const [id, w] of Object.entries(GOALPULSE_WEIGHTS)) {
    const sum = Object.values(w).reduce((s, n) => s + n, 0);
    assert.ok(Math.abs(sum - 1) < 1e-9, `${id} weight sum was ${sum}`);
    if (id === "htOver05") assert.ok(w.h2h > 0);
    else assert.equal(w.h2h, 0);
  }
});

test("poissonMarketProbs satisfies O1.5 >= O2.5 and valid probability bounds", () => {
  const p = poissonMarketProbs(1.8, 1.3);
  assert.ok(p.over15 > p.over25);
  assert.ok(p.over15 > 0.7 && p.over15 < 0.99);
  assert.ok(p.btts > 0.5 && p.btts < 0.95);
  assert.ok(p.htOver05 > 0.65 && p.htOver05 < 0.95);
});

test("evaluateGoalPulse redistributes unavailable shots weight cleanly and sums contributions to final prob", () => {
  const ev = evaluateGoalPulse(sampleFixture);
  assert.equal(ev.markets.length, 4);
  for (const m of ev.markets) {
    const effSum = m.factors.reduce((s, f) => s + f.effectiveWeight, 0);
    assert.ok(Math.abs(effSum - 1) < 0.01, `${m.id} effWeight sum ${effSum}`);
    const contribSum = m.factors.reduce((s, f) => s + f.contribution, 0);
    assert.ok(Math.abs(contribSum - m.probability) < 0.01, `${m.id} contrib mismatch`);
  }
  const ht = ev.markets.find((m) => m.id === "htOver05")!;
  const h2hFactor = ht.factors.find((f) => f.id === "h2h")!;
  assert.equal(h2hFactor.available, true);

  // Supplying real shots-on-target enables the shots factor at 100% active weight.
  const evWithShots = evaluateGoalPulse(sampleFixture, { homeSot: 6, awaySot: 4 });
  const o25 = evWithShots.markets.find((m) => m.id === "over25")!;
  assert.equal(o25.activeWeightRatio, 1);
  assert.equal(o25.factors.find((f) => f.id === "shots")?.available, true);
});

test("nextDailyRefreshUtc returns either 06:00 UTC or 10:00 UTC strictly in the future", () => {
  const at05 = Date.UTC(2026, 11, 29, 5, 15, 0);
  assert.equal(nextDailyRefreshUtc(at05).labelUtc, "06:00 UTC");
  const at07 = Date.UTC(2026, 11, 29, 7, 15, 0);
  assert.equal(nextDailyRefreshUtc(at07).labelUtc, "10:00 UTC");
  const at15 = Date.UTC(2026, 11, 29, 15, 0, 0);
  assert.equal(nextDailyRefreshUtc(at15).labelUtc, "06:00 UTC");
});

test("gradeGoalPulseRecord, computeGoalPulseHub, and league analytics grade all 4 markets accurately", () => {
  const rec: GoalPulseRecord = {
    id: "r1",
    fixtureId: "espn-777",
    home: "Liverpool",
    away: "Newcastle",
    league: "Premier League",
    kickoff: new Date().toISOString(),
    trackedAt: new Date().toISOString(),
    markets: { over15: 0.84, over25: 0.65, btts: 0.61, htOver05: 0.74 },
    actualFT: "2–1",
    actualHT: "1–0",
  };
  const g = gradeGoalPulseRecord(rec);
  assert.equal(g.over15, true);
  assert.equal(g.over25, true);
  assert.equal(g.btts, true);
  assert.equal(g.htOver05, true);

  const hub = computeGoalPulseHub([rec]);
  assert.equal(hub.length, 4);
  for (const row of hub) {
    assert.equal(row.graded, 1);
    assert.equal(row.hits, 1);
    assert.equal(row.hitRate, 100);
  }

  const ev = evaluateGoalPulse(sampleFixture);
  const analytics = buildGoalPulseLeagueAnalytics([ev], [rec]);
  assert.equal(analytics.length, 1);
  assert.equal(analytics[0]?.gradedCount, 4);
  assert.equal(analytics[0]?.hitRate, 100);
});

test("buildGoalTimingBuckets, parseLiveEventDiffs, and layoutFormationPlayers work cleanly", () => {
  const buckets = buildGoalTimingBuckets([
    { minute: "12'", minuteNum: 12, type: "Goal", text: "Goal", scoringPlay: true },
    { minute: "45+2'", minuteNum: 45, type: "Goal", text: "Goal", scoringPlay: true },
    { minute: "88'", minuteNum: 88, type: "Goal", text: "Goal", scoringPlay: true },
  ]);
  assert.equal(buckets[0]?.count, 1);
  assert.equal(buckets[2]?.count, 1);
  assert.equal(buckets[5]?.count, 1);

  const prev: LiveMatchSummary[] = [
    {
      id: "m1",
      eventId: "1",
      leagueId: 39,
      league: "Premier League",
      home: "A",
      away: "B",
      homeScore: 0,
      awayScore: 0,
      status: "pre",
      statusText: "Scheduled",
      clock: "",
      kickoff: "",
    },
  ];
  const next: LiveMatchSummary[] = [
    {
      ...prev[0]!,
      homeScore: 1,
      status: "in",
      statusText: "23'",
      clock: "23'",
    },
  ];
  const alerts = parseLiveEventDiffs(prev, next);
  assert.equal(alerts.length, 2); // kickoff + goal

  const lineup: LiveTeamLineup = {
    team: "Test FC",
    formation: "4-3-3",
    starters: Array.from({ length: 11 }, (_, i) => ({
      name: `Player ${i + 1}`,
      jersey: String(i + 1),
      position: i === 0 ? "G" : "M",
      formationPlace: i + 1,
      starter: true,
    })),
    bench: [],
  };
  const homeNodes = layoutFormationPlayers(lineup, "home");
  const awayNodes = layoutFormationPlayers(lineup, "away");
  assert.equal(homeNodes.length, 11);
  assert.equal(awayNodes.length, 11);
  assert.ok(homeNodes[0]!.x < 15);
  assert.ok(awayNodes[0]!.x > 85);
});
