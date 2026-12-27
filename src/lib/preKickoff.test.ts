import { describe, expect, it } from "vitest";
import { calculatePrediction, type Odds } from "./calculationEngine";
import { hydrateEntry, type Entry } from "./appData";
import { applyFreshOdds, dueForRefresh, oddsChanged, refreshable } from "./preKickoff";

const KICKOFF = Date.parse("2026-12-28T18:00:00.000Z");
const min = (m: number) => KICKOFF - m * 60 * 1000;
const early: Odds = { home: 2.1, draw: 3.4, away: 3.6, over25: 1.9, under25: 1.95 };
const late: Odds = { home: 1.55, draw: 4.2, away: 6.0, over25: 1.7, under25: 2.2 };

function entry(over: Partial<Entry> = {}): Entry {
  return {
    id: "6f1c2b9e-1d2a-4c3b-8e4f-5a6b7c8d9e0f",
    time: "2026-12-27T10:00:00.000Z",
    odds: early,
    options: {},
    result: calculatePrediction(early, {}),
    favorite: false,
    homeTeam: "Arsenal",
    awayTeam: "Chelsea",
    matchId: "1208001",
    kickoff: new Date(KICKOFF).toISOString(),
    ...over,
  };
}

describe("pre-kick-off refresh timing", () => {
  it("only refreshes API-Football matches that are not finished", () => {
    expect(refreshable(entry())).toBe(true);
    expect(refreshable(entry({ matchId: "espn-401" }))).toBe(false);
    expect(refreshable(entry({ matchId: "" }))).toBe(false);
    expect(refreshable(entry({ actual: "1-0" }))).toBe(false);
  });

  it("waits until two hours before kick-off and stops at kick-off", () => {
    expect(dueForRefresh(entry(), min(180))).toBe(false);
    expect(dueForRefresh(entry(), min(119))).toBe(true);
    expect(dueForRefresh(entry(), min(60))).toBe(true);
    expect(dueForRefresh(entry(), KICKOFF)).toBe(false);
    expect(dueForRefresh(entry(), min(-10))).toBe(false);
  });

  it("refreshes once early and once in the last half hour", () => {
    const first = entry({ refreshedAt: new Date(min(110)).toISOString() });
    expect(dueForRefresh(first, min(60))).toBe(false);
    expect(dueForRefresh(first, min(25))).toBe(true);
    const final = entry({ refreshedAt: new Date(min(25)).toISOString() });
    expect(dueForRefresh(final, min(10))).toBe(false);
    // A first refresh that already happened inside the final stretch is enough.
    const lateFirst = entry({ refreshedAt: new Date(min(40)).toISOString() });
    expect(dueForRefresh(lateFirst, min(20))).toBe(false);
  });
});

describe("applying fresh odds", () => {
  it("recalculates the prediction and keeps the opening prices", () => {
    const out = applyFreshOdds(entry(), late, false, min(100));
    expect(out.entry.odds).toEqual(late);
    expect(out.entry.openingOdds).toEqual(early);
    expect(out.entry.result).toEqual(calculatePrediction(late, {}));
    expect(out.entry.refreshedAt).toBe(new Date(min(100)).toISOString());
    expect(out.after).toBe(
      `${out.entry.result.predictedScore.home}-${out.entry.result.predictedScore.away}`,
    );
  });

  it("keeps the very first prices after a second refresh", () => {
    const once = applyFreshOdds(entry(), late, false, min(100)).entry;
    const twice = applyFreshOdds(once, { ...late, home: 1.5 }, false, min(20)).entry;
    expect(twice.openingOdds).toEqual(early);
    expect(twice.odds.home).toBe(1.5);
  });

  it("never swaps bookmaker prices for estimated ones", () => {
    const out = applyFreshOdds(entry(), late, true, min(100));
    expect(out.entry.odds).toEqual(early);
    expect(out.entry.refreshedAt).toBeDefined();
    expect(out.scoreChanged).toBe(false);
  });

  it("upgrades an estimated prediction to real prices", () => {
    const guess = entry({ options: { estimated: true } });
    const out = applyFreshOdds(guess, late, false, min(100));
    expect(out.entry.odds).toEqual(late);
    expect(out.entry.options.estimated).toBeUndefined();
  });

  it("only marks the check when prices are missing or unchanged", () => {
    expect(applyFreshOdds(entry(), null, false, min(90)).entry.odds).toEqual(early);
    const same = applyFreshOdds(entry(), { ...early }, false, min(90)).entry;
    expect(same.openingOdds).toBeUndefined();
    expect(same.refreshedAt).toBeDefined();
    expect(oddsChanged(early, { ...early, home: 2.102 })).toBe(false);
    expect(oddsChanged(early, { ...early, home: 2.2 })).toBe(true);
  });

  it("survives saving and loading again", () => {
    const refreshed = applyFreshOdds(entry(), late, false, min(100)).entry;
    const restored = hydrateEntry(JSON.parse(JSON.stringify({ ...refreshed, result: undefined })));
    expect(restored.refreshedAt).toBe(refreshed.refreshedAt);
    expect(restored.openingOdds).toEqual(early);
    expect(restored.odds).toEqual(late);
  });
});
