import test from "node:test";
import assert from "node:assert/strict";
import { actualHtFtCode, predictMatchHtFt } from "./poissonHtFt";
import { runChronologicalBacktest } from "./backtest";
import { ALL_HTFT_CODES, type HtFtMatchRecord } from "./types";

function makeMatch(
  id: string,
  dayOffset: number,
  homeId: string,
  awayId: string,
  htHome: number | null,
  htAway: number | null,
  shHome: number | null,
  shAway: number | null,
  options?: { htKnown?: boolean; statusKind?: HtFtMatchRecord["statusKind"] },
): HtFtMatchRecord {
  const dt = new Date(Date.UTC(2026, 0, 1 + dayOffset, 15, 0, 0));
  const iso = dt.toISOString();
  const htKnown =
    options?.htKnown ??
    (htHome !== null && htAway !== null && shHome !== null && shAway !== null);
  return {
    eventId: id,
    dateZagreb: iso.slice(0, 10),
    kickoffIso: iso,
    leagueSlug: "eng.1",
    leagueName: "Premier League",
    homeTeamId: homeId,
    homeTeamName: `Team ${homeId}`,
    awayTeamId: awayId,
    awayTeamName: `Team ${awayId}`,
    statusKind: options?.statusKind ?? "finished",
    statusDetail: "FT",
    htHome,
    htAway,
    shHome,
    shAway,
    ftHome90: htHome !== null && shHome !== null ? htHome + shHome : null,
    ftAway90: htAway !== null && shAway !== null ? htAway + shAway : null,
    htKnown,
    summaryFetched: true,
    updatedAtIso: iso,
  };
}

test("probabilities of all 9 HT/FT outcomes strictly sum to 100%", () => {
  const history: HtFtMatchRecord[] = [];
  for (let i = 0; i < 12; i++) {
    history.push(makeMatch(`h-${i}`, i, "HOME", "OPP1", 2, 0, 2, 0));
    history.push(makeMatch(`a-${i}`, i, "OPP2", "AWAY", 2, 0, 2, 0));
  }
  const target = makeMatch(
    "target",
    30,
    "HOME",
    "AWAY",
    null,
    null,
    null,
    null,
    {
      htKnown: false,
      statusKind: "scheduled",
    },
  );

  const pred = predictMatchHtFt(target, history, 0.2);
  const sum = ALL_HTFT_CODES.reduce((acc, c) => acc + pred.probabilities[c], 0);
  assert.ok(Math.abs(sum - 1) < 1e-9, `Expected sum 1.0, got ${sum}`);
  assert.equal(pred.skip, false);
  assert.equal(pred.bestPick, "1/1");
  assert.ok(
    Math.abs(
      pred.transitions.turnaroundProb -
        (pred.probabilities["1/2"] + pred.probabilities["2/1"]),
    ) < 1e-12,
  );
  assert.ok(
    Math.abs(
      pred.transitions.droppedLeadProb -
        (pred.probabilities["1/X"] + pred.probabilities["2/X"]),
    ) < 1e-12,
  );
});

test("skips match with fewer than 8 known matches (PRESKOČI)", () => {
  const history: HtFtMatchRecord[] = [];
  for (let i = 0; i < 7; i++) {
    history.push(makeMatch(`h-${i}`, i, "HOME", "OPP1", 1, 0, 1, 0));
    history.push(makeMatch(`a-${i}`, i, "OPP2", "AWAY", 0, 0, 0, 1));
  }
  const target = makeMatch(
    "target",
    20,
    "HOME",
    "AWAY",
    null,
    null,
    null,
    null,
    {
      htKnown: false,
      statusKind: "scheduled",
    },
  );

  const pred = predictMatchHtFt(target, history, 0.15);
  assert.equal(pred.skip, true);
  assert.equal(pred.bestPick, null);
  assert.ok(pred.skipReason?.includes("Premalo utakmica"));
});

test("unknown halftime scores do not count toward the 8-match requirement", () => {
  const history: HtFtMatchRecord[] = [];
  for (let i = 0; i < 5; i++) {
    history.push(makeMatch(`hk-${i}`, i, "HOME", "OPP1", 1, 0, 1, 0));
  }
  for (let i = 5; i < 11; i++) {
    history.push(
      makeMatch(`hu-${i}`, i, "HOME", "OPP1", null, null, null, null, {
        htKnown: false,
      }),
    );
  }
  for (let i = 0; i < 9; i++) {
    history.push(makeMatch(`ak-${i}`, i, "OPP2", "AWAY", 0, 0, 1, 0));
  }
  const target = makeMatch(
    "target",
    20,
    "HOME",
    "AWAY",
    null,
    null,
    null,
    null,
    {
      htKnown: false,
      statusKind: "scheduled",
    },
  );

  const pred = predictMatchHtFt(target, history, 0.15);
  assert.equal(pred.skip, true);
  assert.equal(pred.sampleInfo.hasUnknownHalfSample, true);
  assert.ok(pred.skipReason?.includes("Nepoznati golovi po poluvremenu"));
});

test("conditional 2H multipliers from historical HT states shift 2H probabilities", () => {
  const history: HtFtMatchRecord[] = [];
  // When home trails at HT ("2"), home explodes for 3 goals in 2H; when leading ("1"), home scores 0 in 2H.
  for (let i = 0; i < 20; i++) {
    history.push(makeMatch(`trail-${i}`, i, "T1", "T2", 0, 1, 3, 0));
    history.push(makeMatch(`lead-${i}`, i + 20, "T3", "T4", 1, 0, 0, 0));
  }
  for (let i = 0; i < 10; i++) {
    history.push(makeMatch(`h-${i}`, 50 + i, "HOME", "OPP", 0, 1, 2, 0));
    history.push(makeMatch(`a-${i}`, 50 + i, "OPP", "AWAY", 0, 1, 2, 0));
  }
  const target = makeMatch(
    "target",
    70,
    "HOME",
    "AWAY",
    null,
    null,
    null,
    null,
    {
      htKnown: false,
      statusKind: "scheduled",
    },
  );

  const pred = predictMatchHtFt(target, history, 0.15);
  // Turnaround 2/1 must be meaningfully higher than in symmetric independence because trailing -> strong 2H home surge
  assert.ok(pred.probabilities["2/1"] > 0.05);
});

test("chronological backtest ignores future matches", () => {
  const matches: HtFtMatchRecord[] = [];
  for (let i = 0; i < 24; i++) {
    matches.push(makeMatch(`m-${i}`, i, "H", "A", 1, 0, 1, 0));
  }
  // Inject future matches that would fail if leaked backward; earlier matches still have 0..7 prior games and must skip
  const bt = runChronologicalBacktest(matches);
  assert.equal(bt.totalMatchesInDb, 24);
  assert.ok(bt.overall.totalEvaluated === 24);
  // First 8 matches (H vs A) cannot reach 8 prior games, so skippedCount >= 8
  assert.ok(bt.overall.skippedCount >= 8);
  assert.equal(actualHtFtCode(matches[0]!), "1/1");
});

test("transitionAdvice does NOT suggest fake comeback on dominant 1/1 match with zero comebacks", () => {
  const history: HtFtMatchRecord[] = [];
  for (let i = 0; i < 12; i++) {
    history.push(makeMatch(`h-${i}`, i, "DOM", "OPP1", 2, 0, 2, 0));
    history.push(makeMatch(`a-${i}`, i, "OPP2", "GOS", 2, 0, 2, 0));
  }
  const target = makeMatch(
    "t-static",
    30,
    "DOM",
    "GOS",
    null,
    null,
    null,
    null,
    {
      htKnown: false,
      statusKind: "scheduled",
    },
  );
  const pred = predictMatchHtFt(target, history, 0.18);
  assert.equal(pred.transitionAdvice.comebackPossible, false);
  assert.equal(pred.transitionAdvice.comebackCode, null);
  assert.equal(pred.transitionAdvice.kind, "none");
  assert.equal(pred.transitionAdvice.needed, false);
});

test("transitionAdvice triggers concrete 1/2 comeback ONLY when home blows leads and away surges back", () => {
  const history: HtFtMatchRecord[] = [];
  // Home team scores first in 1H but repeatedly collapses in 2H (4x 1/2, 2x 1/X)
  for (let i = 0; i < 4; i++) {
    history.push(makeMatch(`hc-${i}`, i, "HOME", "OPP1", 1, 0, 0, 2));
  }
  for (let i = 4; i < 10; i++) {
    history.push(makeMatch(`hb-${i}`, i, "HOME", "OPP1", 1, 0, 0, 1));
  }
  // Away team concedes 1H and makes real 2H comebacks (4x 1/2)
  for (let i = 0; i < 4; i++) {
    history.push(makeMatch(`ac-${i}`, i, "OPP2", "AWAY", 1, 0, 0, 2));
  }
  for (let i = 4; i < 10; i++) {
    history.push(makeMatch(`as-${i}`, i, "OPP2", "AWAY", 0, 0, 0, 2));
  }
  const target = makeMatch("t-cb", 30, "HOME", "AWAY", null, null, null, null, {
    htKnown: false,
    statusKind: "scheduled",
  });
  const pred = predictMatchHtFt(target, history, 0.18);
  assert.equal(pred.transitionAdvice.comebackPossible, true);
  assert.equal(pred.transitionAdvice.comebackCode, "1/2");
  assert.equal(pred.transitionAdvice.kind, "comeback");
  assert.equal(pred.transitionAdvice.needed, true);
});

test("transitionAdvice detects X/1 tactical shift without inventing a full comeback", () => {
  const history: HtFtMatchRecord[] = [];
  for (let i = 0; i < 10; i++) {
    history.push(makeMatch(`h-${i}`, i, "HOME", "OPP1", 0, 0, 2, 0));
    history.push(makeMatch(`a-${i}`, i, "OPP2", "AWAY", 0, 0, 2, 0));
  }
  const target = makeMatch("t-x1", 30, "HOME", "AWAY", null, null, null, null, {
    htKnown: false,
    statusKind: "scheduled",
  });
  const pred = predictMatchHtFt(target, history, 0.18);
  assert.equal(pred.transitionAdvice.comebackPossible, false);
  assert.equal(pred.transitionAdvice.comebackCode, null);
  assert.equal(pred.transitionAdvice.kind, "ht_shift");
  assert.equal(pred.transitionAdvice.recommendedCode, "X/1");
});
