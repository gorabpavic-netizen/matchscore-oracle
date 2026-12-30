import { describe, expect, it } from "vitest";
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
    options?.htKnown ?? (htHome !== null && htAway !== null && shHome !== null && shAway !== null);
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

describe("poissonHtFt", () => {
  it("probabilities of all 9 HT/FT outcomes strictly sum to 100%", () => {
    const history: HtFtMatchRecord[] = [];
    for (let i = 0; i < 12; i++) {
      history.push(makeMatch(`h-${i}`, i, "HOME", "OPP1", 2, 0, 2, 0));
      history.push(makeMatch(`a-${i}`, i, "OPP2", "AWAY", 2, 0, 2, 0));
    }
    const target = makeMatch("target", 30, "HOME", "AWAY", null, null, null, null, {
      htKnown: false,
      statusKind: "scheduled",
    });

    const pred = predictMatchHtFt(target, history, 0.2);
    const sum = ALL_HTFT_CODES.reduce((acc, c) => acc + pred.probabilities[c], 0);
    expect(Math.abs(sum - 1)).toBeLessThan(1e-9);
    expect(pred.skip).toBe(false);
    expect(pred.bestPick).toBe("1/1");
    expect(
      Math.abs(
        pred.transitions.turnaroundProb - (pred.probabilities["1/2"] + pred.probabilities["2/1"]),
      ),
    ).toBeLessThan(1e-12);
    expect(
      Math.abs(
        pred.transitions.droppedLeadProb - (pred.probabilities["1/X"] + pred.probabilities["2/X"]),
      ),
    ).toBeLessThan(1e-12);
  });

  it("skips match with fewer than 8 known matches (PRESKOČI)", () => {
    const history: HtFtMatchRecord[] = [];
    for (let i = 0; i < 7; i++) {
      history.push(makeMatch(`h-${i}`, i, "HOME", "OPP1", 1, 0, 1, 0));
      history.push(makeMatch(`a-${i}`, i, "OPP2", "AWAY", 0, 0, 0, 1));
    }
    const target = makeMatch("target", 20, "HOME", "AWAY", null, null, null, null, {
      htKnown: false,
      statusKind: "scheduled",
    });

    const pred = predictMatchHtFt(target, history, 0.15);
    expect(pred.skip).toBe(true);
    expect(pred.bestPick).toBeNull();
    expect(pred.skipReason).toContain("Premalo utakmica");
  });

  it("unknown halftime scores do not count toward the 8-match requirement", () => {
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
    const target = makeMatch("target", 20, "HOME", "AWAY", null, null, null, null, {
      htKnown: false,
      statusKind: "scheduled",
    });

    const pred = predictMatchHtFt(target, history, 0.15);
    expect(pred.skip).toBe(true);
    expect(pred.sampleInfo.hasUnknownHalfSample).toBe(true);
    expect(pred.skipReason).toContain("Nepoznati golovi po poluvremenu");
  });

  it("conditional 2H multipliers from historical HT states shift 2H probabilities", () => {
    const history: HtFtMatchRecord[] = [];
    for (let i = 0; i < 20; i++) {
      history.push(makeMatch(`trail-${i}`, i, "T1", "T2", 0, 1, 3, 0));
      history.push(makeMatch(`lead-${i}`, i + 20, "T3", "T4", 1, 0, 0, 0));
    }
    for (let i = 0; i < 10; i++) {
      history.push(makeMatch(`h-${i}`, 50 + i, "HOME", "OPP", 0, 1, 2, 0));
      history.push(makeMatch(`a-${i}`, 50 + i, "OPP", "AWAY", 0, 1, 2, 0));
    }
    const target = makeMatch("target", 70, "HOME", "AWAY", null, null, null, null, {
      htKnown: false,
      statusKind: "scheduled",
    });

    const pred = predictMatchHtFt(target, history, 0.15);
    expect(pred.probabilities["2/1"]).toBeGreaterThan(0.05);
  });

  it("chronological backtest ignores future matches", () => {
    const matches: HtFtMatchRecord[] = [];
    for (let i = 0; i < 24; i++) {
      matches.push(makeMatch(`m-${i}`, i, "H", "A", 1, 0, 1, 0));
    }
    const bt = runChronologicalBacktest(matches);
    expect(bt.totalMatchesInDb).toBe(24);
    expect(bt.overall.totalEvaluated).toBe(24);
    expect(bt.overall.skippedCount).toBeGreaterThanOrEqual(8);
    expect(actualHtFtCode(matches[0]!)).toBe("1/1");
  });

  it("transitionAdvice does NOT suggest fake comeback on dominant 1/1 match with zero comebacks", () => {
    const history: HtFtMatchRecord[] = [];
    for (let i = 0; i < 12; i++) {
      history.push(makeMatch(`h-${i}`, i, "DOM", "OPP1", 2, 0, 2, 0));
      history.push(makeMatch(`a-${i}`, i, "OPP2", "GOS", 2, 0, 2, 0));
    }
    const target = makeMatch("t-static", 30, "DOM", "GOS", null, null, null, null, {
      htKnown: false,
      statusKind: "scheduled",
    });
    const pred = predictMatchHtFt(target, history, 0.18);
    expect(pred.transitionAdvice.comebackPossible).toBe(false);
    expect(pred.transitionAdvice.comebackCode).toBeNull();
    expect(pred.transitionAdvice.kind).toBe("none");
    expect(pred.transitionAdvice.needed).toBe(false);
  });

  it("transitionAdvice triggers concrete 1/2 comeback ONLY when home blows leads and away surges back", () => {
    const history: HtFtMatchRecord[] = [];
    for (let i = 0; i < 4; i++) {
      history.push(makeMatch(`hc-${i}`, i, "HOME", "OPP1", 1, 0, 0, 2));
    }
    for (let i = 4; i < 10; i++) {
      history.push(makeMatch(`hb-${i}`, i, "HOME", "OPP1", 1, 0, 0, 1));
    }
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
    expect(pred.transitionAdvice.comebackPossible).toBe(true);
    expect(pred.transitionAdvice.comebackCode).toBe("1/2");
    expect(pred.transitionAdvice.kind).toBe("comeback");
    expect(pred.transitionAdvice.needed).toBe(true);
  });

  it("transitionAdvice detects X/1 tactical shift without inventing a full comeback", () => {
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
    expect(pred.transitionAdvice.comebackPossible).toBe(false);
    expect(pred.transitionAdvice.comebackCode).toBeNull();
    expect(pred.transitionAdvice.kind).toBe("ht_shift");
    expect(pred.transitionAdvice.recommendedCode).toBe("X/1");
  });
});
