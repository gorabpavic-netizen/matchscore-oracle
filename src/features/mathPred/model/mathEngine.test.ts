import { describe, expect, it } from "vitest";
import {
  computeActualHtFt,
  computeHtFtMatrix,
  computeWinRateFromHistory,
  devigThreeWay,
  evaluateSoccerMatch,
  formatZagrebDate,
} from "./mathEngine";
import { ALL_HTFT_CODES, type HistoricalBacktestRecord, type RawSoccerMatch } from "./types";

function makeMatch(overrides: Partial<RawSoccerMatch> = {}): RawSoccerMatch {
  return {
    id: "m-1",
    kickoffIso: "2027-01-01T19:00:00Z",
    dateZagreb: "2027-01-01",
    leagueSlug: "eng.1",
    leagueName: "Premier League",
    homeTeamId: "1",
    homeTeamName: "Arsenal",
    awayTeamId: "2",
    awayTeamName: "Everton",
    homeForm: "WWWWD",
    awayForm: "LLDLL",
    homeRecord: "12-4-2",
    awayRecord: "4-6-8",
    statusKind: "planned",
    statusDetail: "Scheduled",
    scoreHome: null,
    scoreAway: null,
    htHome: null,
    htAway: null,
    cornersTotal: null,
    cardsTotal: null,
    odds: {
      homeOdd: 1.45,
      drawOdd: 4.5,
      awayOdd: 7.2,
      overLine: 2.5,
      overOdd: 1.85,
      underOdd: 2.0,
      spreadLine: -1.0,
      spreadHomeOdd: 1.75,
      spreadAwayOdd: 2.1,
      provider: "DraftKings",
    },
    homeRecent: [
      { dateIso: "2026-12-26T15:00:00Z", goalsFor: 3, goalsAgainst: 0, isHome: true },
      { dateIso: "2026-12-20T15:00:00Z", goalsFor: 2, goalsAgainst: 1, isHome: false },
    ],
    awayRecent: [
      { dateIso: "2026-12-26T15:00:00Z", goalsFor: 0, goalsAgainst: 2, isHome: false },
      { dateIso: "2026-12-19T15:00:00Z", goalsFor: 1, goalsAgainst: 2, isHome: true },
    ],
    ...overrides,
  };
}

function makeHist(id: string, hit11: boolean): HistoricalBacktestRecord {
  const actualHtFt = hit11 ? "1/1" : "X/1";
  return {
    eventId: id,
    dateZagreb: "2026-12-28",
    leagueSlug: "eng.1",
    leagueName: "Premier League",
    homeTeamName: `Home ${id}`,
    awayTeamName: `Away ${id}`,
    scoreHome: hit11 ? 2 : 1,
    scoreAway: 0,
    htHome: hit11 ? 1 : 0,
    htAway: 0,
    actualHtFt,
    actual1x2: "1",
    actualOu25: "U2.5",
    actualBtts: "BTTS-",
    actualExact: hit11 ? "2-0" : "1-0",
    homeProb: 0.65,
    drawProb: 0.21,
    awayProb: 0.14,
    over25Prob: 0.52,
    bttsProb: 0.48,
    htftProbs: {
      "1/1": 0.42,
      "1/X": 0.06,
      "1/2": 0.01,
      "X/1": 0.2,
      "X/X": 0.12,
      "X/2": 0.06,
      "2/1": 0.03,
      "2/X": 0.03,
      "2/2": 0.07,
    },
  };
}

describe("mathPred mathEngine", () => {
  it("normalizes 1X2 devigged probabilities to 1", () => {
    const d = devigThreeWay(1.9, 3.4, 4.2);
    expect(d).not.toBeNull();
    expect(d!.home + d!.draw + d!.away).toBeCloseTo(1, 5);
  });

  it("sums all 9 HT/FT probabilities to 1 and favors 1/1 for dominant home", () => {
    const m = computeHtFtMatrix(1.1, 0.25, 1.35, 0.3);
    const sum = ALL_HTFT_CODES.reduce((acc, k) => acc + m[k], 0);
    expect(sum).toBeCloseTo(1, 2);
    expect(m["1/1"]).toBeGreaterThan(m["X/1"]);
    expect(m["1/1"]).toBeGreaterThan(m["2/2"]);
  });

  it("detects positive WinRate ↑ arrow when hits exceed implied probability", () => {
    const pool = Array.from({ length: 15 }, (_, i) => makeHist(`h-${i}`, i < 10));
    const wr = computeWinRateFromHistory("htft", "1/1", 2.4, 0.42, "eng.1", pool, 15);
    expect(wr.sampleSize).toBe(15);
    expect(wr.hits).toBe(10);
    expect(wr.direction).toBe("up");
    expect(wr.deltaPct).toBeGreaterThan(20);
  });

  it("detects negative WinRate ↓ arrow when hits lag behind implied probability", () => {
    const pool = Array.from({ length: 15 }, (_, i) => makeHist(`l-${i}`, i < 2));
    const wr = computeWinRateFromHistory("htft", "1/1", 2.5, 0.4, "eng.1", pool, 15);
    expect(wr.direction).toBe("down");
    expect(wr.deltaPct).toBeLessThan(-20);
  });

  it("returns coherent picks for all 8 markets", () => {
    const pool = Array.from({ length: 15 }, (_, i) => makeHist(`e-${i}`, i < 7));
    const row = evaluateSoccerMatch(makeMatch(), pool);
    expect(row.markets.htft.code).toBe("1/1");
    expect(row.markets["1x2"].code).toBe("1");
    expect(row.markets["1x2"].oddIsMarket).toBe(true);
    expect(row.markets.htft.options).toHaveLength(9);
    expect(row.markets.exact.options.length).toBeGreaterThanOrEqual(5);
    expect(row.lambdaHome).toBeGreaterThan(row.lambdaAway);
  });

  it("handles actual HT/FT calculation and UTC->Zagreb rollover", () => {
    expect(computeActualHtFt(0, 1, 2, 1)).toBe("2/1");
    expect(computeActualHtFt(1, 1, 1, 1)).toBe("X/X");
    expect(computeActualHtFt(null, 1, 2, 1)).toBeNull();
    expect(formatZagrebDate("2026-12-31T23:45:00Z")).toBe("2027-01-01");
  });

  it("fits non-2.5 totals (O3.5), avoids 1-1 collapse, and differentiates no-odds matches via W-D-L record", () => {
    const highTempo = evaluateSoccerMatch(
      makeMatch({
        id: "mp-o35",
        odds: {
          homeOdd: 2.05,
          drawOdd: 3.7,
          awayOdd: 3.3,
          overLine: 3.5,
          overOdd: 2.1,
          underOdd: 1.72,
          spreadLine: null,
          spreadHomeOdd: null,
          spreadAwayOdd: null,
          provider: "DraftKings",
        },
      }),
      [],
    );
    const lowTempo = evaluateSoccerMatch(
      makeMatch({
        id: "mp-u15",
        odds: {
          homeOdd: 2.05,
          drawOdd: 3.2,
          awayOdd: 3.9,
          overLine: 1.5,
          overOdd: 1.65,
          underOdd: 2.2,
          spreadLine: null,
          spreadHomeOdd: null,
          spreadAwayOdd: null,
          provider: "DraftKings",
        },
      }),
      [],
    );
    expect(highTempo.lambdaHome + highTempo.lambdaAway).toBeGreaterThan(
      lowTempo.lambdaHome + lowTempo.lambdaAway + 0.5,
    );

    const exactStr = highTempo.markets.exact.code;
    const [eh, ea] = exactStr.split("-").map(Number);
    const exactRes = eh! > ea! ? "1" : ea! > eh! ? "2" : "X";
    expect(exactRes).toBe(highTempo.markets["1x2"].code);

    const strongHomeNoOdds = evaluateSoccerMatch(
      makeMatch({
        id: "mp-noodds-1",
        odds: null as unknown as RawSoccerMatch["odds"],
        homeRecent: [],
        awayRecent: [],
        homeForm: "",
        awayForm: "",
        homeRecord: "14-2-1",
        awayRecord: "2-3-12",
      }),
      [],
    );
    const strongAwayNoOdds = evaluateSoccerMatch(
      makeMatch({
        id: "mp-noodds-2",
        odds: null as unknown as RawSoccerMatch["odds"],
        homeRecent: [],
        awayRecent: [],
        homeForm: "",
        awayForm: "",
        homeRecord: "2-3-12",
        awayRecord: "14-2-1",
      }),
      [],
    );
    expect(strongHomeNoOdds.markets["1x2"].code).toBe("1");
    expect(strongAwayNoOdds.markets["1x2"].code).toBe("2");
    expect(strongHomeNoOdds.markets.exact.code).not.toBe("1-1");
    expect(strongAwayNoOdds.markets.exact.code).not.toBe("1-1");
  });
});
