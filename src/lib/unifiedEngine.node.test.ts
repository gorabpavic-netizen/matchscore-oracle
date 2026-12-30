import assert from "node:assert/strict";
import test from "node:test";
import type { Fixture } from "./appData";
import { poisson } from "./calculationEngine";
import {
  buildUnifiedScoreMatrix,
  clampNewsAdjustment,
  computeQuarterKelly,
  evaluateFixtureUnified,
  formatUnifiedToolOutput,
  inferBoundedNewsFromSnippets,
} from "./unifiedEngine";

const SAMPLE_FIXTURE = {
  id: "9901",
  leagueId: 94,
  leagueName: "Primeira Liga",
  country: "Portugal",
  home: "Casa Pia",
  away: "FC Famalicao",
  kickoff: "2026-04-20T18:00:00Z",
  status: "NS",
  homeForm: "WLDWL",
  awayForm: "WDWLW",
  homeAvgFor: 1.55,
  homeAvgAgainst: 1.48,
  awayAvgFor: 1.45,
  awayAvgAgainst: 1.42,
  homeRestDays: 6,
  awayRestDays: 3,
  odds: {
    home: 2.65,
    draw: 3.25,
    away: 2.75,
    over25: 1.98,
    under25: 1.85,
    bttsYes: 1.82,
    bttsNo: 1.98,
  },
  estimated: false,
  note: "",
} as unknown as Fixture;

test("buildUnifiedScoreMatrix builds normalized 11x11 coherent markets with no-arbitrage guarantees", () => {
  const m = buildUnifiedScoreMatrix({
    lambdaHome: 1.52,
    lambdaAway: 1.38,
    overdispersionSigma: 0.22,
    stoppageMinutes2H: 5.8,
    cardPenaltyRisk: 0.4,
  });

  assert.equal(m.matrix11x11.length, 121);
  const sum = m.matrix11x11.reduce((acc, v) => acc + v, 0);
  assert.ok(Math.abs(sum - 1) < 1e-4, `Matrix mass should equal 1, got ${sum}`);
  assert.equal(m.noArbitrageOk, true);
  assert.ok(Math.abs(m.homeWin + m.draw + m.awayWin - 1) <= 0.002);
  assert.ok(m.over15 >= m.over25 && m.over25 >= m.over35);
  assert.ok(m.bttsYes <= m.over15 + 0.001);
  assert.ok(m.top4ClusterProb > 0.25 && m.top4ClusterProb < 0.6);
  assert.equal(m.htftMatrix.length, 9);
  assert.ok(Math.abs(m.htftMatrix.reduce((s, c) => s + c.probability, 0) - 1) < 0.01);
});

test("Negative Binomial heavy-tail regime lifts Over 3.5 mass above plain independent Poisson", () => {
  const lh = 1.6;
  const la = 1.5;
  const highVar = buildUnifiedScoreMatrix({
    lambdaHome: lh,
    lambdaAway: la,
    overdispersionSigma: 0.28,
    cardPenaltyRisk: 0.65,
    stoppageMinutes2H: 6.4,
  });
  let plainUnder4 = 0;
  for (let h = 0; h < 4; h++) {
    for (let a = 0; a < 4 - h; a++) {
      plainUnder4 += poisson(h, lh) * poisson(a, la);
    }
  }
  const plainOver35 = 1 - plainUnder4;
  assert.ok(
    highVar.over35 > plainOver35,
    `Expected fat-tail O3.5 (${highVar.over35}) > plain Poisson O3.5 (${plainOver35})`,
  );
  assert.ok(highVar.heavyTailIndex > 0);
});

test("computeQuarterKelly enforces margin barriers, longshot guardrail, and 3.5% cap", () => {
  const missing = computeQuarterKelly(0.55, null);
  assert.equal(missing.quarterKellyPct, 0);
  assert.equal(missing.worthPlaying, false);

  const negativeEv = computeQuarterKelly(0.45, 2.0);
  assert.equal(negativeEv.quarterKellyPct, 0);
  assert.equal(negativeEv.worthPlaying, false);

  // Thin 2.5% EV passes standard 2% threshold, fails 4% 9-way HT/FT longshot guardrail
  const thinStandard = computeQuarterKelly(0.5125, 2.0);
  assert.equal(thinStandard.worthPlaying, true);
  assert.ok(thinStandard.quarterKellyPct > 0 && thinStandard.quarterKellyPct <= 3.5);

  const thinLongshot = computeQuarterKelly(0.1025, 10.0, { isLongshot9Way: true });
  assert.equal(thinLongshot.worthPlaying, false);
  assert.equal(thinLongshot.quarterKellyPct, 0);

  // Extreme edge stays safely capped at 3.5% bankroll
  const strong = computeQuarterKelly(0.75, 2.5);
  assert.equal(strong.worthPlaying, true);
  assert.equal(strong.quarterKellyPct, 3.5);
});

test("clampNewsAdjustment and inferBoundedNewsFromSnippets enforce strict +/-8%..12% bounds", () => {
  const extreme = clampNewsAdjustment({
    homeAttackMult: 2.5,
    awayAttackMult: 0.2,
    tempoMult: 0.5,
    stoppageMinutes2H: 20,
    cardPenaltyRisk: 5,
  });
  assert.equal(extreme.homeAttackMult, 1.08);
  assert.equal(extreme.awayAttackMult, 0.88);
  assert.equal(extreme.tempoMult, 0.9);
  assert.equal(extreme.stoppageMinutes2H, 9.5);
  assert.equal(extreme.cardPenaltyRisk, 1);

  const inferred = inferBoundedNewsFromSnippets(
    [
      "Heavy rain expected before kick-off in fierce derby rivalry",
      "Casa Pia top striker injured and ruled out for weekend clash",
    ],
    "Casa Pia",
    "FC Famalicao",
  );
  assert.ok(inferred.tempoMult <= 0.93);
  assert.ok(inferred.homeAttackMult <= 0.95);
  assert.equal(inferred.awayAttackMult, 1);
  assert.ok(inferred.cardPenaltyRisk >= 0.6);
  assert.ok(inferred.reasons.length >= 3);
});

test("evaluateFixtureUnified and formatUnifiedToolOutput produce coherent Layer 1-4 output", () => {
  const res = evaluateFixtureUnified(SAMPLE_FIXTURE);
  assert.equal(res.noArbitrageOk, true);
  assert.ok(res.shinMarket !== null);
  assert.ok(res.confidenceIntervalHalfWidth > 0 && res.confidenceIntervalHalfWidth < 0.08);

  const promptBlock = formatUnifiedToolOutput(SAMPLE_FIXTURE, [
    "Famalicao manager confirms rotation ahead of midweek tie",
  ]);
  assert.match(promptBlock, /\[UNIFIED QUANT ENGINE · NO-ARBITRAGE OK · CI ±\d+%\]/);
  assert.match(promptBlock, /Meč: Casa Pia – FC Famalicao/);
  assert.match(promptBlock, /O3\.5 \(heavy-tail\)/);
  assert.match(promptBlock, /Top-4 klaster/);
  assert.match(promptBlock, /Sloj 2\/3 ograničena korekcija vijesti/);
  assert.match(promptBlock, /Sloj 4 provjera konzistentnosti/);
});
