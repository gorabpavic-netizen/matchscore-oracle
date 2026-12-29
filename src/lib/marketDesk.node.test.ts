import test from "node:test";
import assert from "node:assert/strict";
import {
  HTFT_ORDER,
  buildMarketDeskCsv,
  computeDeskHub,
  computeEvPct,
  computeHtFtMatrix,
  evaluateMarketDesk,
  gradeDeskRecord,
  type DeskRecord,
} from "./marketDesk.ts";
import type { Fixture } from "./appData.ts";

const sampleFixture: Fixture = {
  id: "espn-9991",
  home: "Arsenal",
  away: "Brentford",
  league: "Premier League",
  kickoff: "2026-12-30T19:45:00Z",
  homeForm: "WWDWW",
  awayForm: "LDWLW",
  homeRecord: "12-3-2",
  awayRecord: "6-4-7",
  h2h: "2-1, 1-1, 3-1, 2-0",
  odds: {
    home: 1.48,
    draw: 4.5,
    away: 6.5,
    bttsYes: 1.92,
    bttsNo: 1.88,
    over25: 1.72,
    under25: 2.12,
  },
  estimated: false,
};

test("computeHtFtMatrix returns 9 combos summing to ~1.00 and favors 1/1 for strong home favorite", () => {
  const matrix = computeHtFtMatrix(2.2, 0.75);
  assert.equal(matrix.length, 9);
  assert.deepEqual(
    matrix.map((c) => c.code),
    [...HTFT_ORDER],
  );
  const sum = matrix.reduce((s, c) => s + c.probability, 0);
  assert.ok(Math.abs(sum - 1) < 0.005, `Expected sum near 1, got ${sum}`);
  for (const cell of matrix) {
    assert.ok(cell.probability > 0 && cell.probability < 1);
    assert.ok(cell.fairOdd >= 1.01);
  }
  const sorted = [...matrix].sort((a, b) => b.probability - a.probability);
  assert.equal(sorted[0]?.code, "1/1");
});

test("computeEvPct calculates positive, zero, and negative expected value accurately", () => {
  assert.equal(computeEvPct(0.5, 2.2), 10);
  assert.equal(computeEvPct(0.5, 2.0), 0);
  assert.equal(computeEvPct(0.25, 3.6), -10);
  assert.equal(computeEvPct(0.4, 1.0), null);
});

test("evaluateMarketDesk produces 5 independent markets with bilingual pros and cons", () => {
  const ev = evaluateMarketDesk(sampleFixture);
  assert.equal(ev.markets.length, 5);
  assert.deepEqual(
    ev.markets.map((m) => m.id),
    ["btts", "ou25", "dc", "result1x2", "htft"],
  );
  for (const m of ev.markets) {
    assert.ok(m.probability > 0 && m.probability < 1, `${m.id} probability invalid`);
    assert.ok(m.fairOdd >= 1.01, `${m.id} fairOdd invalid`);
    assert.ok(m.prosEn.length >= 1 && m.prosHr.length >= 1, `${m.id} missing pros`);
    assert.ok(m.consEn.length >= 1 && m.consHr.length >= 1, `${m.id} missing cons`);
  }
  const dc = ev.markets.find((m) => m.id === "dc");
  const htft = ev.markets.find((m) => m.id === "htft");
  assert.equal(dc?.risk, "low");
  assert.equal(htft?.risk, "high");
  assert.equal(htft?.outcomesCount, 9);
  assert.equal(ev.hasRealOdds, true);
  assert.ok(ev.lambda1H > 0 && ev.lambda2H > ev.lambda1H);
});

test("gradeDeskRecord and computeDeskHub accurately grade FT and HT/FT picks with Brier score", () => {
  const rec: DeskRecord = {
    id: "rec-1",
    fixtureId: sampleFixture.id,
    home: "Arsenal",
    away: "Brentford",
    league: "Premier League",
    kickoff: sampleFixture.kickoff,
    trackedAt: "2026-12-29T10:00:00Z",
    picks: {
      btts: { pick: "Yes", prob: 0.55, fairOdd: 1.82 },
      ou25: { pick: "Over 2.5", prob: 0.6, fairOdd: 1.67 },
      dc: { pick: "1X", prob: 0.85, fairOdd: 1.18 },
      result1x2: { pick: "1", prob: 0.65, fairOdd: 1.54 },
      htft: { pick: "1/1", prob: 0.42, fairOdd: 2.38 },
    },
    actualFT: "2-1",
    actualHT: "1-0",
  };
  const g = gradeDeskRecord(rec);
  assert.deepEqual(g, {
    btts: true,
    ou25: true,
    dc: true,
    result1x2: true,
    htft: true,
  });

  const recMiss: DeskRecord = {
    ...rec,
    id: "rec-2",
    actualFT: "2-0",
    actualHT: "0-0",
  };
  const g2 = gradeDeskRecord(recMiss);
  assert.deepEqual(g2, {
    btts: false,
    ou25: false,
    dc: true,
    result1x2: true,
    htft: false,
  });

  const hub = computeDeskHub([rec, recMiss]);
  assert.equal(hub.length, 5);
  const dcRow = hub.find((r) => r.id === "dc");
  const htftRow = hub.find((r) => r.id === "htft");
  assert.equal(dcRow?.hits, 2);
  assert.equal(dcRow?.graded, 2);
  assert.equal(dcRow?.hitRate, 100);
  assert.equal(htftRow?.hits, 1);
  assert.equal(htftRow?.graded, 2);
  assert.equal(htftRow?.hitRate, 50);
  assert.ok(htftRow && htftRow.avgBrier > 0);
});

test("buildMarketDeskCsv exports valid header and escaped team/league fields", () => {
  const ev = evaluateMarketDesk({
    ...sampleFixture,
    league: "Premier, League",
    home: 'FC "North" United',
  });
  const csv = buildMarketDeskCsv([ev]);
  const lines = csv.split("\n");
  assert.equal(lines.length, 2);
  assert.ok(lines[0]?.startsWith("League,Kickoff,Home,Away,"));
  assert.ok(lines[1]?.startsWith('"Premier, League",'));
  assert.ok(lines[1]?.includes('"FC ""North"" United"'));
});

test("evaluateMarketDesk populates top3HtFt, equalizerProb, and equalizer risk warnings for leaky high-draw matchups", () => {
  const ev = evaluateMarketDesk({
    ...sampleFixture,
    home: "Casa Pia",
    away: "FC Famalicão",
    homeAvgFor: 0.75,
    homeAvgAgainst: 1.69,
    awayAvgFor: 1.56,
    awayAvgAgainst: 1.69,
    h2h: "0-2, 1-1, 1-2, 1-1, 2-1",
    odds: { home: 2.85, draw: 3.3, away: 2.35, over25: 2.15, under25: 1.65 },
  });
  assert.equal(ev.top3HtFt.length, 3);
  assert.ok(ev.equalizerProb > 0.1);
  const htft = ev.markets.find((m) => m.id === "htft")!;
  assert.ok(htft.consEn.some((c) => /Equalizer risk/i.test(c)));
  assert.ok(htft.consHr.some((c) => /Rizik izjednačenja/i.test(c)));
});

