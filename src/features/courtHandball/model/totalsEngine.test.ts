import { describe, expect, it } from "vitest";
import {
  americanToDecimal,
  devigTwoWay,
  estimateOvertimeProbability,
  formatZagrebDate,
  predictBasketballTotalInclOt,
  predictHandballTotalGoals,
  selectTopPicks,
} from "./totalsEngine";
import type { RawTotalGame } from "./types";

function makeBasketGame(overrides: Partial<RawTotalGame> = {}): RawTotalGame {
  return {
    id: "nba-1",
    sport: "basketball",
    source: "espn",
    leagueSlug: "nba",
    leagueName: "NBA",
    kickoffIso: "2026-12-31T20:00:00Z",
    dateZagreb: "2026-12-31",
    homeTeamId: "1",
    homeTeamName: "Home Squad",
    awayTeamId: "2",
    awayTeamName: "Away Squad",
    statusKind: "scheduled",
    statusDetail: "Scheduled",
    homeScore: null,
    awayScore: null,
    periodsCount: null,
    line: 224.5,
    openLine: 223.0,
    overOdd: 1.91,
    underOdd: 1.91,
    oddsProvider: "DraftKings",
    homeAvgPts: 116,
    awayAvgPts: 114,
    homeRecord: "20-10",
    awayRecord: "19-11",
    homeRecent: [
      {
        dateIso: "2026-12-28T20:00:00Z",
        teamScore: 118,
        oppScore: 112,
        isHome: true,
        wentToOt: false,
      },
      {
        dateIso: "2026-12-25T20:00:00Z",
        teamScore: 121,
        oppScore: 119,
        isHome: false,
        wentToOt: true,
      },
    ],
    awayRecent: [
      {
        dateIso: "2026-12-28T20:00:00Z",
        teamScore: 115,
        oppScore: 111,
        isHome: false,
        wentToOt: false,
      },
      {
        dateIso: "2026-12-24T20:00:00Z",
        teamScore: 112,
        oppScore: 108,
        isHome: true,
        wentToOt: false,
      },
    ],
    ...overrides,
  };
}

function makeHandballGame(overrides: Partial<RawTotalGame> = {}): RawTotalGame {
  return {
    id: "hb-1",
    sport: "handball",
    source: "thesportsdb",
    leagueSlug: "4980",
    leagueName: "EHF Champions League",
    kickoffIso: "2026-12-31T17:00:00Z",
    dateZagreb: "2026-12-31",
    homeTeamId: "h1",
    homeTeamName: "Veszprem",
    awayTeamId: "a1",
    awayTeamName: "PSG",
    statusKind: "scheduled",
    statusDetail: "Scheduled",
    homeScore: null,
    awayScore: null,
    periodsCount: 2,
    line: 58.5,
    openLine: null,
    overOdd: 1.88,
    underOdd: 1.92,
    oddsProvider: "Bookmaker",
    homeAvgPts: null,
    awayAvgPts: null,
    homeRecord: null,
    awayRecord: null,
    homeRecent: [
      {
        dateIso: "2026-12-10T17:00:00Z",
        teamScore: 34,
        oppScore: 30,
        isHome: true,
        wentToOt: false,
      },
      {
        dateIso: "2026-12-03T17:00:00Z",
        teamScore: 33,
        oppScore: 29,
        isHome: false,
        wentToOt: false,
      },
    ],
    awayRecent: [
      {
        dateIso: "2026-12-10T17:00:00Z",
        teamScore: 32,
        oppScore: 31,
        isHome: false,
        wentToOt: false,
      },
      {
        dateIso: "2026-12-03T17:00:00Z",
        teamScore: 35,
        oppScore: 30,
        isHome: true,
        wentToOt: false,
      },
    ],
    ...overrides,
  };
}

describe("courtHandball totalsEngine", () => {
  it("converts American odds and devigs cleanly", () => {
    expect(americanToDecimal("-110")).toBeCloseTo(1.909, 2);
    expect(americanToDecimal("+150")).toBeCloseTo(2.5, 2);
    const dv = devigTwoWay(1.91, 1.91);
    expect(dv).not.toBeNull();
    expect(dv!.overProb + dv!.underProb).toBeCloseTo(1, 5);
  });

  it("gives close basketball games higher OT probability than blowouts", () => {
    expect(estimateOvertimeProbability(1.0, 12.4)).toBeGreaterThan(
      estimateOvertimeProbability(16.0, 12.4),
    );
  });

  it("includes explicit overtime points and probabilities sum to 1", () => {
    const pred = predictBasketballTotalInclOt(makeBasketGame());
    expect(pred.otProb).toBeGreaterThan(0.01);
    expect(pred.projectedTotal).toBeGreaterThan(pred.regTotalProj);
    expect(pred.overProb + pred.underProb).toBeCloseTo(1, 2);
    expect(pred.labelHr).toContain("produžetke");
  });

  it("projects handball 60-min goals and selects over for high scorers", () => {
    const pred = predictHandballTotalGoals(makeHandballGame());
    expect(pred.projectedTotal).toBeGreaterThan(58.5);
    expect(pred.recommendedSide).toBe("over");
    expect(pred.otProb).toBe(0);
  });

  it("selectTopPicks caps at 5 and excludes canceled/postponed", () => {
    const items = Array.from({ length: 8 }, (_, i) =>
      predictBasketballTotalInclOt(
        makeBasketGame({
          id: `g-${i}`,
          statusKind: i === 0 ? "canceled" : i === 1 ? "postponed" : "scheduled",
        }),
      ),
    );
    const top = selectTopPicks(items, 5);
    expect(top).toHaveLength(5);
    expect(top.every((x) => x.game.statusKind === "scheduled")).toBe(true);
  });

  it("rolls UTC late-evening timestamps over to next Europe/Zagreb day", () => {
    expect(formatZagrebDate("2026-12-31T23:30:00Z")).toBe("2027-01-01");
  });

  it("benchmarks marketless games against blended league-parity line instead of zero-edge self-echo", () => {
    const bbNoLine = predictBasketballTotalInclOt(
      makeBasketGame({
        line: null,
        openLine: null,
        overOdd: null,
        underOdd: null,
        homeAvgPts: 124,
        awayAvgPts: 121,
      }),
    );
    expect(bbNoLine.lineIsMarket).toBe(false);
    expect(bbNoLine.projectedTotal).toBeGreaterThan(bbNoLine.lineUsed);
    expect(bbNoLine.overProb).toBeGreaterThan(0.55);
    expect(bbNoLine.recommendedSide).toBe("over");

    const hbNoLine = predictHandballTotalGoals(
      makeHandballGame({
        line: null,
        overOdd: null,
        underOdd: null,
      }),
    );
    expect(hbNoLine.lineIsMarket).toBe(false);
    expect(hbNoLine.projectedTotal).toBeGreaterThan(hbNoLine.lineUsed);
    expect(hbNoLine.recommendedSide).toBe("over");
  });
});
