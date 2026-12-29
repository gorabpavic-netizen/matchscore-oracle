import assert from "node:assert/strict";
import test from "node:test";
import type { Fixture } from "./appData";
import { evaluateExactScoreMatch } from "./exactScoreEngine";

const DEFENSIVE_FIXTURE: Fixture = {
  id: "test-def-1",
  home: "Genoa",
  away: "Torino",
  league: "Serie A",
  kickoff: "2026-04-20T15:00:00Z",
  status: "NS",
  homeAvgFor: 0.85,
  awayAvgFor: 0.75,
  estimated: true,
};

const ATTACKING_FIXTURE: Fixture = {
  id: "test-att-2",
  home: "Bayer Leverkusen",
  away: "Bayern Munich",
  league: "Bundesliga",
  kickoff: "2026-04-20T17:30:00Z",
  status: "NS",
  homeAvgFor: 1.95,
  awayAvgFor: 1.90,
  estimated: true,
};

const DOMINANT_FIXTURE: Fixture = {
  id: "test-dom-3",
  home: "Real Madrid",
  away: "Cadiz",
  league: "La Liga",
  kickoff: "2026-04-20T20:00:00Z",
  status: "NS",
  homeAvgFor: 2.30,
  awayAvgFor: 0.80,
  estimated: true,
};

test("Defensive, Attacking, and Dominant matches yield distinct scenarios and tailored scores", () => {
  const defRes = evaluateExactScoreMatch(DEFENSIVE_FIXTURE);
  const attRes = evaluateExactScoreMatch(ATTACKING_FIXTURE);
  const domRes = evaluateExactScoreMatch(DOMINANT_FIXTURE);

  assert.equal(defRes.dataReady, true);
  assert.equal(attRes.dataReady, true);
  assert.equal(domRes.dataReady, true);

  assert.equal(defRes.scenario, "tight_defensive");
  assert.equal(attRes.scenario, "open_shootout");
  assert.equal(domRes.scenario, "home_dominant");

  // Dominant match must favor home win score (e.g. 2-0, 3-0, 2-1)
  assert.ok(domRes.selectedScore.home > domRes.selectedScore.away, "Dominant match should select home win score");
});

test("Matrix sum of all 121 cells equals 1.0 within 1e-9 tolerance", () => {
  const res = evaluateExactScoreMatch(ATTACKING_FIXTURE);
  const massSum = res.matrix11x11.reduce((acc, v) => acc + v, 0);
  assert.ok(Math.abs(massSum - 1) < 1e-9, `Matrix mass sum should be 1.0, got ${massSum}`);
});
