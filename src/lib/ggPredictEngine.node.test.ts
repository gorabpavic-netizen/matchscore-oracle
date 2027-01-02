import test from "node:test";
import assert from "node:assert/strict";
import type { Fixture } from "./appData";
import {
  buildGgDailyPicks,
  calcArbitrage,
  calcHedge,
  calcKellyCriterion,
  calcLineMovement,
  calcOddsProbability,
  computeGgStats,
  evaluateGgCore,
  gradeGgTip,
  type GgTrackedTip,
} from "./ggPredictEngine";

function makeFixture(overrides: Partial<Fixture> = {}): Fixture {
  return {
    id: "gg-1",
    league: "Premier League",
    home: "Manchester City",
    away: "Tottenham",
    kickoff: "2026-12-31T17:30:00Z",
    status: "NS",
    homeAvgFor: 2.3,
    homeAvgAgainst: 1.0,
    awayAvgFor: 1.7,
    awayAvgAgainst: 1.4,
    homeForm: "WWDWW",
    awayForm: "WLWDL",
    homeRecord: "13-2-2",
    awayRecord: "9-3-5",
    estimated: false,
    odds: {
      home: 1.55,
      draw: 4.4,
      away: 5.2,
      over25: 1.52,
      under25: 2.5,
      bttsYes: 1.62,
      bttsNo: 2.25,
    },
    ...overrides,
  };
}

test("evaluateGgCore computes coherent 1X2, DC, First Goal, Handicaps, Corners, and Cards", () => {
  const res = evaluateGgCore(makeFixture());

  assert.ok(Math.abs(res.probHome + res.probDraw + res.probAway - 1) < 0.005);
  assert.ok(Math.abs(res.dc1x - (res.probHome + res.probDraw)) < 0.002);
  assert.ok(Math.abs(res.dcx2 - (res.probAway + res.probDraw)) < 0.002);
  assert.ok(Math.abs(res.dc12 - (res.probHome + res.probAway)) < 0.002);
  assert.ok(Math.abs(res.firstGoalHomeProb + res.firstGoalAwayProb + res.noGoalProb - 1) < 0.005);
  assert.ok(res.expectedCorners >= 6.5 && res.expectedCorners <= 13.8);
  assert.ok(res.over85CornersProb >= res.over95CornersProb);
  assert.ok(res.expectedCards >= 2.8 && res.expectedCards <= 6.2);
  assert.ok(res.over35CardsProb >= res.over45CardsProb);
  assert.equal(res.handicaps.length, 5);
  for (const h of res.handicaps) {
    assert.ok(Math.abs(h.homeProb + h.pushProb + h.awayProb - 1) < 0.005);
  }
});

test("buildGgDailyPicks creates Match of Day, Pick of Day, Double, and Treble without duplicates", () => {
  const list = [
    evaluateGgCore(makeFixture({ id: "1", home: "Arsenal", away: "Luton" })),
    evaluateGgCore(
      makeFixture({
        id: "2",
        home: "Real Madrid",
        away: "Sevilla",
        league: "La Liga",
        odds: { home: 1.42, draw: 4.8, away: 6.8, over25: 1.62, under25: 2.28 },
      }),
    ),
    evaluateGgCore(
      makeFixture({
        id: "3",
        home: "Inter",
        away: "Milan",
        league: "Serie A",
        odds: { home: 2.2, draw: 3.3, away: 3.25, bttsYes: 1.72, bttsNo: 2.1 },
      }),
    ),
    evaluateGgCore(makeFixture({ id: "ft", status: "FT", actual: "2-1" })),
  ];

  const daily = buildGgDailyPicks(list);
  assert.ok(daily.matchOfTheDay);
  assert.ok(daily.pickOfTheDay);
  assert.notEqual(daily.matchOfTheDay.fixtureId, daily.pickOfTheDay.fixtureId);
  assert.equal(daily.bestDouble?.legs.length, 2);
  assert.equal(daily.bestTreble?.legs.length, 3);
  assert.ok(daily.bestDouble && daily.bestDouble.combinedOdd > 1);
  assert.ok(!daily.bestTreble?.legs.some((l) => l.fixtureId === "ft"));
});

test("Pro calculators compute exact Odds->%, Arbitrage, Hedging, Kelly, and Line Movement", () => {
  // Odds converter
  const oc = calcOddsProbability(2.0);
  assert.equal(oc.valid, true);
  assert.equal(oc.impliedPct, 50);
  assert.equal(oc.american, "+100");
  assert.equal(oc.fractional, "1/1");

  // Arbitrage (2.10 vs 2.10 -> 1/2.1 + 1/2.1 = 95.24% < 100%, guaranteed +5% profit!)
  const arb = calcArbitrage([2.1, 2.1], 100);
  assert.equal(arb.valid, true);
  assert.equal(arb.isArbitrage, true);
  assert.equal(arb.stakes[0], 50);
  assert.equal(arb.stakes[1], 50);
  assert.equal(arb.guaranteedProfit, 5);

  const noArb = calcArbitrage([1.85, 1.85], 100);
  assert.equal(noArb.isArbitrage, false);
  assert.ok(noArb.profitPct < 0);

  // Hedging (100 @ 3.00 -> payout 300; hedge @ 2.00 -> stake 150, outlay 250, guaranteed +50)
  const h = calcHedge(100, 3.0, 2.0);
  assert.equal(h.valid, true);
  assert.equal(h.hedgeStake, 150);
  assert.equal(h.guaranteedProfit, 50);
  assert.equal(h.roiPct, 20);

  // Kelly (60% @ 2.00 -> EV +20%, full Kelly 20%, 0.25x = 5% = 50 on 1000)
  const k = calcKellyCriterion(60, 2.0, 1000, 0.25);
  assert.equal(k.valid, true);
  assert.equal(k.evPct, 20);
  assert.equal(k.fullKellyPct, 20);
  assert.equal(k.recommendedPct, 5);
  assert.equal(k.recommendedStake, 50);

  // Line movement
  const lmDrop = calcLineMovement(2.2, 1.8);
  assert.equal(lmDrop.signal, "sharp_drop");
  assert.ok(lmDrop.shiftPp > 5);

  const lmDrift = calcLineMovement(1.8, 2.1);
  assert.equal(lmDrift.signal, "drift");
});

test("gradeGgTip and computeGgStats accurately grade markets and aggregate leagues", () => {
  const baseTip: GgTrackedTip = {
    id: "t1",
    fixtureId: "f1",
    home: "A",
    away: "B",
    league: "Premier League",
    kickoff: "2026-12-30T15:00:00Z",
    market: "dc1x",
    selectionLabel: "1X",
    probability: 0.72,
    fairOdd: 1.39,
    bookOdd: 1.45,
    status: "pending",
    source: "gg_core",
    savedAt: "2026-12-30T10:00:00Z",
  };

  assert.equal(gradeGgTip(baseTip, "1-1").status, "won");
  assert.equal(gradeGgTip({ ...baseTip, market: "home" }, "1-1").status, "lost");
  assert.equal(gradeGgTip({ ...baseTip, market: "away" }, "1-2").status, "won");
  assert.equal(
    gradeGgTip({ ...baseTip, market: "exact", selectionLabel: "2:1" }, "2-1").status,
    "won",
  );

  const stats = computeGgStats([
    gradeGgTip(baseTip, "2-0"),
    gradeGgTip({ ...baseTip, id: "t2", league: "La Liga", market: "over25" }, "1-0"),
    baseTip,
  ]);
  assert.equal(stats.total, 3);
  assert.equal(stats.settled, 2);
  assert.equal(stats.won, 1);
  assert.equal(stats.lost, 1);
  assert.equal(stats.pending, 1);
  assert.equal(stats.hitRatePct, 50);
  assert.equal(stats.byLeague.length, 2);
});

import {
  exportCsv,
  hydrateEntry,
  importCsv,
  importCsvBundle,
  type ExportedKeysConfig,
} from "./appData";

test("exportCsv and importCsvBundle preserve predictions and API keys while importCsv stays compatible", () => {
  const sampleEntry = hydrateEntry({
    id: "11111111-1111-4111-8111-111111111111",
    time: "2026-12-30T12:00:00.000Z",
    odds: { home: 2.0, draw: 3.4, away: 3.6 },
    options: { league: "Premier League" },
    favorite: false,
    homeTeam: "Arsenal",
    awayTeam: "Chelsea",
    league: "Premier League",
  });
  const keys: ExportedKeysConfig = {
    v: 1,
    apiFootballKey: "af_test_key_1234567890",
    ai: {
      provider: "gemini",
      key: "AIzaSyTestKeyExample1234567890",
      model: "gemini-helium",
      web: true,
      remember: true,
      active: true,
      groqKey: "gsk_test_1234567890123456",
      searchKey: "tvly-test-1234567890123456",
    },
  };

  // Keys-only export (0 predictions)
  const keysOnlyCsv = exportCsv([], keys);
  const keysOnlyImported = importCsvBundle(keysOnlyCsv);
  assert.equal(keysOnlyImported.entries.length, 0);
  assert.equal(keysOnlyImported.keys?.apiFootballKey, keys.apiFootballKey);
  assert.equal(keysOnlyImported.keys?.ai?.key, keys.ai?.key);
  assert.equal(importCsv(keysOnlyCsv).length, 0);

  // Full export (predictions + keys)
  const fullCsv = exportCsv([sampleEntry], keys);
  const fullBundle = importCsvBundle(fullCsv);
  assert.equal(fullBundle.entries.length, 1);
  assert.equal(fullBundle.entries[0]?.homeTeam, "Arsenal");
  assert.equal(fullBundle.keys?.apiFootballKey, keys.apiFootballKey);
  assert.equal(fullBundle.keys?.ai?.groqKey, keys.ai?.groqKey);
  assert.equal(importCsv(fullCsv).length, 1);
});
