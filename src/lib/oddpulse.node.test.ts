import test from "node:test";
import assert from "node:assert/strict";
import type { Fixture } from "./appData";
import {
  BUILT_IN_FILTERS,
  assessMoneywaySignal,
  buildEvTrapTable,
  buildGoalsDailyBoard,
  computeOddPulseStats,
  evaluateFilterMatch,
  evaluateManualSharpVsSoft,
  gradeOddPulseRecord,
  runMonteCarloMatch,
  scanBookmakerAnomalies,
  summarizeGoalsVerdict,
} from "./oddpulse";

const SAMPLE_FIXTURE: Fixture = {
  id: "test-1",
  home: "Arsenal",
  away: "Liverpool",
  league: "Premier League",
  kickoff: "2026-12-30T19:45:00Z",
  odds: {
    home: 2.1,
    draw: 3.45,
    away: 3.35,
    bttsYes: 1.72,
    bttsNo: 2.1,
    over25: 1.78,
    under25: 2.04,
  },
  estimated: false,
  books: [
    {
      name: "Pinnacle",
      odds: {
        home: 2.05,
        draw: 3.55,
        away: 3.55,
        bttsYes: 1.72,
        bttsNo: 2.16,
        over25: 1.8,
        under25: 2.08,
      },
    },
    {
      name: "SoftBook",
      odds: {
        home: 2.24,
        draw: 3.3,
        away: 3.2,
        bttsYes: 1.9,
        bttsNo: 1.92,
        over25: 1.72,
        under25: 2.0,
      },
    },
  ],
};

const HIGH_GOAL_FIXTURE: Fixture = {
  id: "test-high",
  home: "Bayern Munich",
  away: "Dortmund",
  league: "Bundesliga",
  kickoff: "2026-12-30T17:30:00Z",
  odds: {
    home: 1.75,
    draw: 4.1,
    away: 4.0,
    bttsYes: 1.5,
    bttsNo: 2.5,
    over25: 1.45,
    under25: 2.65,
  },
  estimated: false,
};

const LOW_GOAL_FIXTURE: Fixture = {
  id: "test-low",
  home: "Getafe",
  away: "Mallorca",
  league: "La Liga",
  kickoff: "2026-12-30T20:00:00Z",
  odds: {
    home: 2.35,
    draw: 2.95,
    away: 3.35,
    bttsYes: 2.3,
    bttsNo: 1.58,
    over25: 2.45,
    under25: 1.52,
  },
  estimated: false,
};

test("100,000-iteration Monte Carlo simulation is deterministic, complete (18 markets), and properly normalized", () => {
  const run1 = runMonteCarloMatch(SAMPLE_FIXTURE, 100_000);
  const run2 = runMonteCarloMatch(SAMPLE_FIXTURE, 100_000);

  assert.equal(run1.iterations, 100_000);
  assert.equal(run1.markets.length, 18);
  assert.equal(run1.intervals.length, 6);
  assert.equal(run1.expectedHome, run2.expectedHome);
  assert.equal(run1.expectedAway, run2.expectedAway);

  const byKey = new Map(run1.markets.map((m) => [m.key, m.probability]));
  assert.ok(Math.abs(byKey.get("home")! + byKey.get("draw")! + byKey.get("away")! - 1) < 1e-6);
  assert.ok(Math.abs(byKey.get("bttsYes")! + byKey.get("bttsNo")! - 1) < 1e-6);
  assert.ok(Math.abs(byKey.get("over25")! + byKey.get("under25")! - 1) < 1e-6);
  assert.ok(byKey.get("over15")! >= byKey.get("over25")!);
  assert.ok(byKey.get("over25")! >= byKey.get("over35")!);
  assert.ok(run1.elapsedMs < 2000, `Expected fast sim, got ${run1.elapsedMs}ms`);
});

test("EV Trap table matches exact 10 EUR example at 50% true probability", () => {
  const rows = buildEvTrapTable(0.5, 10);
  assert.equal(rows.length, 4);
  assert.equal(rows[0]!.odd, 2.2);
  assert.equal(rows[0]!.evAmount, 1);
  assert.equal(rows[0]!.verdict, "positive");

  assert.equal(rows[1]!.odd, 2);
  assert.equal(rows[1]!.evAmount, 0);
  assert.equal(rows[1]!.verdict, "breakeven");

  assert.equal(rows[2]!.odd, 1.95);
  assert.equal(rows[2]!.evAmount, -0.25);
  assert.equal(rows[2]!.verdict, "negative");

  assert.equal(rows[3]!.odd, 1.85);
  assert.equal(rows[3]!.evAmount, -0.75);
  assert.equal(rows[3]!.verdict, "loss");
});

test("Built-in filters evaluate BTTS and O/U 2.5 criteria cleanly", () => {
  const summary = runMonteCarloMatch(SAMPLE_FIXTURE, 20_000);
  const bttsYes = BUILT_IN_FILTERS.find((f) => f.id === "preset-btts-yes")!;
  const bttsNo = BUILT_IN_FILTERS.find((f) => f.id === "preset-btts-no")!;

  const yesCheck = evaluateFilterMatch(SAMPLE_FIXTURE, summary, bttsYes);
  const noCheck = evaluateFilterMatch(SAMPLE_FIXTURE, summary, bttsNo);

  assert.ok(yesCheck.probPct > 0 && yesCheck.probPct < 100);
  assert.ok(noCheck.probPct > 0 && noCheck.probPct < 100);
  assert.ok(Math.abs(yesCheck.probPct + noCheck.probPct - 100) <= 0.2);
});

test("Sharp vs Soft de-vig anomaly scanner spots SoftBook mispricing against Pinnacle", () => {
  const anomalies = scanBookmakerAnomalies([SAMPLE_FIXTURE], 1.5);
  assert.ok(anomalies.length >= 1);
  const top = anomalies[0]!;
  assert.equal(top.sharpBook, "Pinnacle");
  assert.equal(top.softBook, "SoftBook");
  assert.ok(top.edgePct >= 1.5);
  assert.ok(top.evPer10 > 0);

  const manual2Way = evaluateManualSharpVsSoft({
    mode: "2way",
    sharpOdds: [1.9, 1.9],
    targetIndex: 0,
    softOdd: 2.1,
  });
  assert.ok(manual2Way !== null);
  assert.ok(Math.abs(manual2Way.trueProb - 0.5) < 1e-6);
  assert.equal(manual2Way.evPer10, 0.5);
});

test("Moneyway signal classifier distinguishes low-volume fake drops from smart money", () => {
  const fakeDrop = assessMoneywaySignal({
    marketVolumeEur: 6500,
    sideSharePct: 72,
    openingOdd: 2.4,
    currentOdd: 1.95,
  });
  assert.equal(fakeDrop.verdict, "fake-drop");

  const smartMoney = assessMoneywaySignal({
    marketVolumeEur: 120000,
    sideSharePct: 74,
    openingOdd: 2.25,
    currentOdd: 1.95,
  });
  assert.equal(smartMoney.verdict, "smart-money");

  const publicCrowd = assessMoneywaySignal({
    marketVolumeEur: 60000,
    sideSharePct: 78,
    openingOdd: 2.0,
    currentOdd: 1.98,
  });
  assert.equal(publicCrowd.verdict, "public-crowd");
});

test("Immutable log grades BTTS, O/U 2.5, and 1X2 accurately with flat PnL and Brier score", () => {
  const base = {
    fixtureId: "f1",
    match: "Arsenal – Liverpool",
    league: "Premier League",
    kickoff: "2026-12-30T19:45:00Z",
    source: "sim" as const,
    fairOdd: 1.85,
    takenOdd: 2.0,
    closingOdd: 1.9,
    evAtLockPct: 8.1,
    lockedAt: "2026-12-30T15:00:00Z",
    status: "pending" as const,
  };

  const r1 = gradeOddPulseRecord(
    { ...base, id: "1", market: "bttsYes", label: "BTTS Yes", modelProb: 0.6 },
    "2-1",
  );
  const r2 = gradeOddPulseRecord(
    { ...base, id: "2", market: "under25", label: "Under 2.5", modelProb: 0.5 },
    "2-1",
  );
  assert.equal(r1.status, "hit");
  assert.equal(r2.status, "miss");

  const stats = computeOddPulseStats([r1, r2]);
  assert.equal(stats.settled, 2);
  assert.equal(stats.hits, 1);
  assert.equal(stats.hitRatePct, 50);
  assert.equal(stats.flatPnlEur, 0);
  assert.ok(stats.avgClvPct !== null && stats.avgClvPct > 5);
  assert.ok(stats.brierScore !== null && stats.brierScore > 0);
});

test("Goals daily board separates BTTS Yes/Over 2.5 from BTTS No/Under 2.5 cleanly with minimum +EV odd", () => {
  const highSim = runMonteCarloMatch(HIGH_GOAL_FIXTURE, 20_000);
  const lowSim = runMonteCarloMatch(LOW_GOAL_FIXTURE, 20_000);

  const highVerdict = summarizeGoalsVerdict(HIGH_GOAL_FIXTURE, highSim);
  const lowVerdict = summarizeGoalsVerdict(LOW_GOAL_FIXTURE, lowSim);

  assert.equal(highVerdict.btts.decision, "bttsYes");
  assert.equal(highVerdict.ou25.decision, "over25");
  assert.ok(highVerdict.btts.minValueOdd > highVerdict.btts.fairOdd);

  assert.equal(lowVerdict.btts.decision, "bttsNo");
  assert.equal(lowVerdict.ou25.decision, "under25");
  assert.ok(lowVerdict.ou25.minValueOdd > lowVerdict.ou25.fairOdd);

  const map = new Map([
    [HIGH_GOAL_FIXTURE.id, highSim],
    [LOW_GOAL_FIXTURE.id, lowSim],
  ]);
  const onlyOver = buildGoalsDailyBoard([HIGH_GOAL_FIXTURE, LOW_GOAL_FIXTURE], map, "over25");
  assert.equal(onlyOver.length, 1);
  assert.equal(onlyOver[0]!.fixture.id, HIGH_GOAL_FIXTURE.id);

  const onlyUnder = buildGoalsDailyBoard([HIGH_GOAL_FIXTURE, LOW_GOAL_FIXTURE], map, "under25");
  assert.equal(onlyUnder.length, 1);
  assert.equal(onlyUnder[0]!.fixture.id, LOW_GOAL_FIXTURE.id);
});

test("Leaky defenses + high-BTTS H2H lift BTTS/Over3.5 tail mass and emit chaos alert", () => {
  const tightMatch: Fixture = {
    id: "tight-ref",
    home: "Team A",
    away: "Team B",
    league: "Liga",
    kickoff: "2026-12-30T20:00:00Z",
    odds: { home: 2.85, draw: 3.3, away: 2.35 },
    homeAvgFor: 0.9,
    homeAvgAgainst: 0.9,
    awayAvgFor: 1.0,
    awayAvgAgainst: 0.9,
    h2h: "0-0, 1-0, 1-0, 0-1",
    estimated: false,
  };
  const leakyMatch: Fixture = {
    ...tightMatch,
    id: "casa-fam",
    home: "Casa Pia",
    away: "FC Famalicão",
    homeAvgFor: 0.75,
    homeAvgAgainst: 1.69,
    awayAvgFor: 1.56,
    awayAvgAgainst: 1.69,
    h2h: "0-2, 1-1, 1-2, 1-1, 2-1",
  };
  const simTight = runMonteCarloMatch(tightMatch, 30_000);
  const simLeaky = runMonteCarloMatch(leakyMatch, 30_000);
  const vLeaky = summarizeGoalsVerdict(leakyMatch, simLeaky);

  const bttsTight = simTight.markets.find((m) => m.key === "bttsYes")!.probability;
  const bttsLeaky = simLeaky.markets.find((m) => m.key === "bttsYes")!.probability;
  const o35Tight = simTight.markets.find((m) => m.key === "over35")!.probability;

  assert.ok(bttsLeaky > bttsTight, `Expected leaky BTTS (${bttsLeaky}) > tight (${bttsTight})`);
  assert.ok(
    vLeaky.over35Prob > o35Tight,
    `Expected leaky O3.5 (${vLeaky.over35Prob}) > tight (${o35Tight})`,
  );
  assert.equal(vLeaky.leakyDefense, true);
  assert.equal(vLeaky.h2hBttsPct, 80);
  assert.ok(vLeaky.chaosAlertEn && vLeaky.chaosAlertHr);
});
