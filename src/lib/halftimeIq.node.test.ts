import test from "node:test";
import assert from "node:assert/strict";
import {
  FREE_AI_MODELS,
  buildDailyHtFtCombo,
  computeHtFtIqHub,
  evaluateHalfTimeIq,
  gradeHtFtIqRecord,
  groupByDateAndLeague,
  teamMonogram,
  type HtFtIqRecord,
} from "./halftimeIq.ts";
import type { Fixture } from "./appData.ts";

const strongHomeEarlyGoal: Fixture = {
  id: "f-home-early",
  home: "Manchester City",
  away: "Burnley",
  league: "Premier League",
  kickoff: "2026-12-30T19:45:00Z",
  homeForm: "WWWWW",
  awayForm: "LLDLL",
  homeRecord: "14-2-1",
  awayRecord: "3-3-11",
  h2h: "4-0, 3-0, 5-1, 3-1",
  odds: {
    home: 1.22,
    draw: 6.5,
    away: 12.0,
    over25: 1.4,
    under25: 2.9,
    bttsYes: 2.0,
    bttsNo: 1.8,
  },
  estimated: false,
};

const strongHomeCagey: Fixture = {
  id: "f-home-cagey",
  home: "Atletico Madrid",
  away: "Getafe",
  league: "La Liga",
  kickoff: "2026-12-30T21:00:00Z",
  homeForm: "WWWDW",
  awayForm: "LDDLL",
  homeRecord: "12-4-1",
  awayRecord: "4-6-7",
  h2h: "1-0, 0-0, 1-0, 2-0",
  odds: {
    home: 1.42,
    draw: 4.1,
    away: 9.0,
    over25: 2.55,
    under25: 1.5,
    bttsYes: 2.65,
    bttsNo: 1.45,
  },
  estimated: false,
};

const balancedSkip: Fixture = {
  id: "f-split",
  home: "Chelsea",
  away: "Tottenham Hotspur",
  league: "Premier League",
  kickoff: "2026-12-31T17:30:00Z",
  homeForm: "WDLWD",
  awayForm: "LDWDW",
  odds: {
    home: 2.45,
    draw: 3.4,
    away: 2.75,
    over25: 1.75,
    under25: 2.05,
  },
  estimated: false,
};

test("FREE_AI_MODELS includes OpenRouter free router, Groq free, Gemini free, and built-in offline fusion", () => {
  const providers = FREE_AI_MODELS.map((m) => m.provider);
  assert.ok(providers.includes("OpenRouter"));
  assert.ok(providers.includes("Groq"));
  assert.ok(providers.includes("Google Gemini"));
  assert.ok(providers.includes("Built-in Engine"));
});

test("evaluateHalfTimeIq separates 1/1 (early goal), X/1 (cagey 1H), and SKIP cleanly", () => {
  const early = evaluateHalfTimeIq(strongHomeEarlyGoal);
  assert.equal(early.decision, "1/1");
  assert.equal(early.category, "early-goal");
  assert.ok(early.htOver05Prob >= 0.66);
  assert.ok(early.councilAgreement >= 4);
  assert.ok(early.decisionProb > 0.2);

  const cagey = evaluateHalfTimeIq(strongHomeCagey, {
    config: { minAgreement: 4, earlyGoalThreshold: 0.66 },
  });
  assert.equal(cagey.decision, "X/1");
  assert.equal(cagey.category, "cagey-1h");
  assert.ok(cagey.htOver05Prob < 0.66);

  const split = evaluateHalfTimeIq(balancedSkip);
  assert.equal(split.decision, "SKIP");
  assert.equal(split.category, "skip");
  assert.ok(split.skipReasonEn.length > 10);

  // Flagging high-tension derby risk forces SKIP even for a strong favorite
  const flagged = evaluateHalfTimeIq(strongHomeEarlyGoal, { highTensionRisk: true });
  assert.equal(flagged.decision, "SKIP");
  assert.equal(flagged.riskFlagged, true);
});

test("buildDailyHtFtCombo excludes SKIP matches and computes exact combined probability and fair odd", () => {
  const evals = [
    evaluateHalfTimeIq(strongHomeEarlyGoal),
    evaluateHalfTimeIq(strongHomeCagey),
    evaluateHalfTimeIq(balancedSkip),
  ];
  const combo = buildDailyHtFtCombo(evals, 3);
  assert.ok(combo !== null);
  assert.equal(combo.legs.length, 2); // balancedSkip excluded!
  assert.ok(combo.legs.every((l) => l.decision !== "SKIP"));
  const expectedProd = combo.legs.reduce((s, l) => s * l.decisionProb, 1);
  assert.ok(Math.abs(combo.combinedProbability - expectedProd) < 0.001);
  assert.ok(combo.combinedFairOdd > 1);
});

test("groupByDateAndLeague groups fixtures chronologically by date and league", () => {
  const evals = [
    evaluateHalfTimeIq(strongHomeEarlyGoal),
    evaluateHalfTimeIq(strongHomeCagey),
    evaluateHalfTimeIq(balancedSkip),
  ];
  const groups = groupByDateAndLeague(evals);
  assert.equal(groups.length, 2); // 2026-12-30 and 2026-12-31
  assert.equal(groups[0]?.leagues.length, 2); // La Liga & Premier League
});

test("gradeHtFtIqRecord and computeHtFtIqHub accurately compute hit rates and Brier scores", () => {
  const r1: HtFtIqRecord = {
    id: "r1",
    fixtureId: "a",
    home: "Man City",
    away: "Burnley",
    league: "Premier League",
    kickoff: "2026-12-30T19:45:00Z",
    trackedAt: "2026-12-29T10:00:00Z",
    decision: "1/1",
    prob: 0.45,
    fairOdd: 2.22,
    councilAgreement: 5,
    htOver05Prob: 0.78,
    mode: "statistical",
    actualHT: "2-0",
    actualFT: "4-0",
  };
  const r2: HtFtIqRecord = {
    id: "r2",
    fixtureId: "b",
    home: "Atletico",
    away: "Getafe",
    league: "La Liga",
    kickoff: "2026-12-30T21:00:00Z",
    trackedAt: "2026-12-29T10:00:00Z",
    decision: "X/1",
    prob: 0.25,
    fairOdd: 4.0,
    councilAgreement: 4,
    htOver05Prob: 0.56,
    mode: "statistical",
    actualHT: "1-0",
    actualFT: "1-0",
  };
  assert.deepEqual(gradeHtFtIqRecord(r1), { hit: true, actualCode: "1/1" });
  assert.deepEqual(gradeHtFtIqRecord(r2), { hit: false, actualCode: "1/1" });

  const hub = computeHtFtIqHub([r1, r2]);
  const all = hub.find((h) => h.key === "ALL");
  assert.equal(all?.graded, 2);
  assert.equal(all?.hits, 1);
  assert.equal(all?.hitRate, 50);
  assert.ok(all && all.avgBrier > 0);
});

test("teamMonogram strips generic club prefixes and ampersands cleanly", () => {
  assert.equal(teamMonogram("FC Barcelona"), "BA");
  assert.equal(teamMonogram("Manchester City"), "MC");
  assert.equal(teamMonogram("Real Madrid"), "RM");
  assert.equal(teamMonogram("Brighton & Hove Albion"), "BH");
});

test("Fragile favorite against leaky defenses flags high 2/X equalizer risk and skips 2/2 blind lock-in", () => {
  const casaFama: Fixture = {
    id: "espn-401885357",
    home: "Casa Pia",
    away: "FC Famalicão",
    league: "Portuguese Primeira Liga",
    kickoff: "2026-12-30T19:00:00Z",
    homeAvgFor: 0.75,
    homeAvgAgainst: 1.69,
    awayAvgFor: 1.56,
    awayAvgAgainst: 1.69,
    h2h: "0-2, 1-1, 1-2, 1-1, 2-1",
    odds: { home: 2.85, draw: 3.3, away: 2.35, over25: 2.15, under25: 1.65 },
    estimated: false,
  };
  const evalCasa = evaluateHalfTimeIq(casaFama);
  assert.equal(evalCasa.decision, "SKIP");
  assert.equal(evalCasa.top3Matrix.length, 3);

  const fragileAwayFav: Fixture = {
    id: "f-fragile-away",
    home: "Midtable Home",
    away: "Fragile Away Fav",
    league: "League",
    kickoff: "2026-12-30T19:00:00Z",
    homeAvgFor: 1.35,
    homeAvgAgainst: 1.65,
    awayAvgFor: 1.75,
    awayAvgAgainst: 1.6,
    odds: { home: 4.1, draw: 3.7, away: 1.88 },
    estimated: false,
  };
  const evalFragile = evaluateHalfTimeIq(fragileAwayFav);
  assert.equal(evalFragile.equalizerCode, "2/X");
  assert.equal(evalFragile.equalizerRisk, "high");
  assert.equal(evalFragile.decision, "SKIP");
  assert.match(evalFragile.skipReasonEn, /2\/X equalizer risk/i);
});

