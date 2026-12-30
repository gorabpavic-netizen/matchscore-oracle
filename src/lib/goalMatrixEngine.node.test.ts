import test from "node:test";
import assert from "node:assert/strict";
import type { Fixture } from "./appData";
import {
  buildGoalMatrixTopPicks,
  computeGoalMatrixStats,
  computeGoalValue,
  evaluateGoalMatrix,
  gradeGoalMatrixTip,
  type GoalMatrixTrackedTip,
} from "./goalMatrixEngine";

function baseFixture(overrides: Partial<Fixture> = {}): Fixture {
  return {
    id: "gm-1",
    league: "Premier League",
    home: "Arsenal",
    away: "Liverpool",
    kickoff: "2026-12-31T15:00:00Z",
    status: "NS",
    homeForm: "WWDWW",
    awayForm: "WDWLW",
    homeAvgFor: 2.1,
    homeAvgAgainst: 0.9,
    awayAvgFor: 2.0,
    awayAvgAgainst: 1.1,
    homeRecord: "12-3-2",
    awayRecord: "11-4-2",
    h2h: "2-1, 1-1, 3-1, 2-2",
    estimated: false,
    odds: {
      home: 2.1,
      draw: 3.5,
      away: 3.35,
      over15: 1.22,
      under15: 4.1,
      over25: 1.72,
      under25: 2.12,
      over35: 2.75,
      under35: 1.44,
      bttsYes: 1.65,
      bttsNo: 2.2,
    },
    ...overrides,
  };
}

test("evaluateGoalMatrix maintains exact BTTS and Over/Under complementary sums", () => {
  const res = evaluateGoalMatrix(baseFixture());

  assert.ok(Math.abs(res.bttsYes + res.bttsNo - 1) < 0.002, "BTTS yes + no should equal 1");
  assert.ok(Math.abs(res.over15 + res.under15 - 1) < 0.002, "O/U 1.5 should equal 1");
  assert.ok(Math.abs(res.over25 + res.under25 - 1) < 0.002, "O/U 2.5 should equal 1");
  assert.ok(Math.abs(res.over35 + res.under35 - 1) < 0.002, "O/U 3.5 should equal 1");
  assert.ok(res.over15 >= res.over25 && res.over25 >= res.over35, "Over lines must be monotonic");
  assert.ok(res.under15 <= res.under25 && res.under25 <= res.under35, "Under lines must be monotonic");
});

test("under25Breakdown sums match fused under25 probability", () => {
  const res = evaluateGoalMatrix(baseFixture());
  const sum = res.under25Breakdown.reduce((acc, row) => acc + row.probability, 0);
  const expectedScores = ["0:0", "1:0", "0:1", "2:0", "0:2", "1:1"];
  assert.deepEqual(
    res.under25Breakdown.map((r) => r.score),
    expectedScores,
  );
  assert.ok(
    Math.abs(sum - res.under25) < 0.005,
    `Breakdown sum ${sum.toFixed(4)} should match under25 ${res.under25.toFixed(4)}`,
  );
  assert.equal(res.matrix6x6.length, 36);
});

test("never fabricates bookmaker odds or EV/Kelly on estimated fixtures or missing markets", () => {
  const estimated = evaluateGoalMatrix(
    baseFixture({
      id: "gm-est",
      estimated: true,
      odds: {
        home: 2.0,
        draw: 3.4,
        away: 3.7,
        over25: 1.9,
        under25: 1.9,
        bttsYes: 1.8,
        bttsNo: 1.95,
      },
    }),
  );

  assert.equal(estimated.hasRealBookOdds, false);
  assert.equal(estimated.dataQuality, "estimated");
  assert.equal(estimated.volatility, "high");
  assert.ok(estimated.confidence <= 55, "Estimated confidence must be capped at 55");
  for (const m of estimated.markets) {
    assert.equal(m.bookOdd, null, `Estimated market ${m.key} must not expose fake bookOdd`);
    assert.equal(m.evPct, null);
    assert.equal(m.quarterKellyPct, 0);
    assert.equal(m.isValue, false);
  }

  const partialMarket = evaluateGoalMatrix(
    baseFixture({
      id: "gm-partial",
      estimatedMarkets: ["bttsYes", "bttsNo"],
    }),
  );
  const bttsYes = partialMarket.markets.find((m) => m.key === "bttsYes")!;
  const over25 = partialMarket.markets.find((m) => m.key === "over25")!;
  assert.equal(bttsYes.bookOdd, null);
  assert.equal(over25.bookOdd, 1.72);
});

test("computeGoalValue calculates EV%, edge%, and capped 0.25x Kelly strictly for valid odds", () => {
  assert.deepEqual(computeGoalValue(0.6, null), {
    evPct: null,
    edgePct: null,
    quarterKellyPct: 0,
    isValue: false,
  });
  assert.deepEqual(computeGoalValue(0.6, 1.0), {
    evPct: null,
    edgePct: null,
    quarterKellyPct: 0,
    isValue: false,
  });

  const pos = computeGoalValue(0.6, 1.9);
  assert.equal(pos.evPct, 14);
  assert.equal(pos.edgePct, 7.4);
  assert.equal(pos.isValue, true);
  // fullKelly = 0.14 / 0.9 = 0.1555... -> 0.25x = 3.89%, capped at 2.0%
  assert.equal(pos.quarterKellyPct, 2);

  const slight = computeGoalValue(0.55, 1.9);
  assert.equal(slight.evPct, 4.5);
  assert.equal(slight.isValue, true);
  assert.ok(slight.quarterKellyPct > 0.1 && slight.quarterKellyPct < 2);

  const neg = computeGoalValue(0.45, 2.0);
  assert.equal(neg.evPct, -10);
  assert.equal(neg.edgePct, -5);
  assert.equal(neg.isValue, false);
  assert.equal(neg.quarterKellyPct, 0);
});

test("4 sub-models report consensus agreement accurately with and without real odds", () => {
  const full = evaluateGoalMatrix(baseFixture());
  assert.equal(full.subModels.length, 4);
  assert.equal(full.subModels.filter((m) => m.active).length, 4);
  assert.equal(full.dataQuality, "full");
  assert.ok(full.bttsAgreementCount >= 2 && full.bttsAgreementCount <= 4);
  assert.ok(full.ou25AgreementCount >= 2 && full.ou25AgreementCount <= 4);

  const noOdds = evaluateGoalMatrix(baseFixture({ odds: undefined }));
  assert.equal(noOdds.subModels.filter((m) => m.active).length, 3);
  assert.equal(noOdds.subModels.find((m) => m.id === "market")?.active, false);
});

test("buildGoalMatrixTopPicks excludes non-NS matches and ranks verified lower-volatility fixtures higher", () => {
  const strong = evaluateGoalMatrix(
    baseFixture({
      id: "strong",
      odds: {
        home: 1.55,
        draw: 4.3,
        away: 5.5,
        over15: 1.15,
        under15: 5.2,
        over25: 1.48,
        under25: 2.6,
        over35: 2.2,
        under35: 1.65,
        bttsYes: 1.65,
        bttsNo: 2.2,
      },
      homeAvgFor: 2.6,
      awayAvgFor: 1.7,
    }),
  );
  const weakEst = evaluateGoalMatrix(
    baseFixture({
      id: "est",
      estimated: true,
      odds: undefined,
      homeAvgFor: undefined,
      awayAvgFor: undefined,
      homeForm: undefined,
      awayForm: undefined,
      h2h: undefined,
    }),
  );
  const finished = evaluateGoalMatrix(
    baseFixture({ id: "ft", status: "FT", actual: "2-1" }),
  );

  const top = buildGoalMatrixTopPicks([weakEst, finished, strong], 5);
  assert.equal(top.length, 2);
  assert.equal(top[0]?.fixtureId, "strong");
  assert.ok(!top.some((p) => p.fixtureId === "ft"));
});

test("gradeGoalMatrixTip grades all 8 markets accurately", () => {
  const makeTip = (market: GoalMatrixTrackedTip["market"]): GoalMatrixTrackedTip => ({
    id: `t-${market}`,
    fixtureId: "gm-1",
    home: "A",
    away: "B",
    league: "Ligue 1",
    kickoff: "2026-12-31T18:00:00Z",
    market,
    labelHr: market,
    labelEn: market,
    probability: 0.65,
    fairOdd: 1.54,
    bookOdd: 1.8,
    evPct: 17,
    confidence: 70,
    status: "pending",
    savedAt: "2026-12-30T10:00:00Z",
  });

  // Score 2-1: total 3, BTTS YES, O1.5 YES, O2.5 YES, O3.5 NO
  assert.equal(gradeGoalMatrixTip(makeTip("bttsYes"), "2-1").status, "won");
  assert.equal(gradeGoalMatrixTip(makeTip("bttsNo"), "2-1").status, "lost");
  assert.equal(gradeGoalMatrixTip(makeTip("over15"), "2-1").status, "won");
  assert.equal(gradeGoalMatrixTip(makeTip("under15"), "2-1").status, "lost");
  assert.equal(gradeGoalMatrixTip(makeTip("over25"), "2-1").status, "won");
  assert.equal(gradeGoalMatrixTip(makeTip("under25"), "2-1").status, "lost");
  assert.equal(gradeGoalMatrixTip(makeTip("over35"), "2-1").status, "lost");
  assert.equal(gradeGoalMatrixTip(makeTip("under35"), "2-1").status, "won");

  // Colon separator works too: 0:0
  assert.equal(gradeGoalMatrixTip(makeTip("bttsNo"), "0:0").status, "won");
  assert.equal(gradeGoalMatrixTip(makeTip("under15"), "0:0").status, "won");
  assert.equal(gradeGoalMatrixTip(makeTip("under25"), "0:0").actualScore, "0-0");

  // Invalid score leaves tip pending
  assert.equal(gradeGoalMatrixTip(makeTip("over25"), "invalid").status, "pending");
});

test("computeGoalMatrixStats aggregates hit rate, Brier score, markets, and leagues", () => {
  const tips: GoalMatrixTrackedTip[] = [
    {
      id: "1",
      fixtureId: "f1",
      home: "A",
      away: "B",
      league: "Premier League",
      kickoff: "2026-12-30T15:00:00Z",
      market: "bttsYes",
      labelHr: "BTTS: DA",
      labelEn: "BTTS: Yes",
      probability: 0.7,
      fairOdd: 1.43,
      bookOdd: 1.8,
      evPct: 26,
      confidence: 76,
      actualScore: "2-1",
      status: "won",
      savedAt: "2026-12-30T10:00:00Z",
    },
    {
      id: "2",
      fixtureId: "f2",
      home: "C",
      away: "D",
      league: "Premier League",
      kickoff: "2026-12-30T17:00:00Z",
      market: "over25",
      labelHr: "Over 2.5",
      labelEn: "Over 2.5",
      probability: 0.6,
      fairOdd: 1.67,
      bookOdd: 1.9,
      evPct: 14,
      confidence: 72,
      actualScore: "1-0",
      status: "lost",
      savedAt: "2026-12-30T10:00:00Z",
    },
    {
      id: "3",
      fixtureId: "f3",
      home: "E",
      away: "F",
      league: "La Liga",
      kickoff: "2026-12-31T17:00:00Z",
      market: "under25",
      labelHr: "Under 2.5",
      labelEn: "Under 2.5",
      probability: 0.6,
      fairOdd: 1.67,
      bookOdd: 1.85,
      evPct: 11,
      confidence: 74,
      actualScore: "1-1",
      status: "won",
      savedAt: "2026-12-30T10:00:00Z",
    },
    {
      id: "4",
      fixtureId: "f4",
      home: "G",
      away: "H",
      league: "Serie A",
      kickoff: "2027-01-01T17:00:00Z",
      market: "bttsNo",
      labelHr: "BTTS: NE",
      labelEn: "BTTS: No",
      probability: 0.62,
      fairOdd: 1.61,
      bookOdd: null,
      evPct: null,
      confidence: 52,
      status: "pending",
      savedAt: "2026-12-30T10:00:00Z",
    },
  ];

  const stats = computeGoalMatrixStats(tips);
  assert.equal(stats.totalSaved, 4);
  assert.equal(stats.settled, 3);
  assert.equal(stats.won, 2);
  assert.equal(stats.lost, 1);
  assert.equal(stats.pending, 1);
  assert.equal(stats.hitRatePct, 66.7);
  assert.equal(stats.bttsSettled, 1);
  assert.equal(stats.bttsHitRatePct, 100);
  assert.equal(stats.ou25Settled, 2);
  assert.equal(stats.ou25HitRatePct, 50);
  assert.equal(stats.byLeague.length, 2);
  assert.equal(stats.byLeague[0]?.league, "Premier League");
  assert.equal(stats.byLeague[0]?.hitRatePct, 50);
  assert.equal(stats.byLeague[1]?.league, "La Liga");
  assert.equal(stats.byLeague[1]?.hitRatePct, 100);
});
