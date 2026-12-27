import { describe, expect, it } from "vitest";
import { readBookOdds } from "./footballData";
import { bestOdds, oddsForCalculator } from "./bookmakers";
import { fixtureContext } from "./aiAssistant";
import { readDuckDuckGo } from "./webSearch.server";
import type { Fixture } from "./appData";

const bet = (name: string, values: [string, number][]) => ({
  name,
  values: values.map(([value, odd]) => ({ value, odd: String(odd) })),
});
const body = {
  response: [
    {
      fixture: { id: 77 },
      bookmakers: [
        {
          id: 21,
          name: "888Sport",
          bets: [
            bet("Match Winner", [
              ["Home", 2.1],
              ["Draw", 3.3],
              ["Away", 3.4],
            ]),
            bet("Both Teams Score", [
              ["Yes", 1.95],
              ["No", 1.8],
            ]),
          ],
        },
        {
          id: 3,
          name: "Betfair",
          bets: [
            bet("Both Teams Score", [
              ["Yes", 2.1],
              ["No", 1.73],
            ]),
          ],
        },
        {
          id: 8,
          name: "Bet365",
          bets: [
            bet("Match Winner", [
              ["Home", 2.05],
              ["Draw", 3.4],
              ["Away", 3.5],
            ]),
            bet("Both Teams Score", [
              ["Yes", 1.9],
              ["No", 1.85],
            ]),
          ],
        },
      ],
    },
  ],
};

describe("bookmaker odds", () => {
  it("keeps each bookmaker's own prices, Bet365 first", () => {
    const books = readBookOdds(body)["77"]!;
    expect(books.map((b) => b.name)).toEqual(["Bet365", "888Sport", "Betfair"]);
    expect(books[1]!.odds).toMatchObject({ bttsYes: 1.95, bttsNo: 1.8, home: 2.1 });
    expect(books[2]!.odds).toEqual({ bttsYes: 2.1, bttsNo: 1.73 });
  });

  it("finds the best price per market and who offers it", () => {
    const best = bestOdds(readBookOdds(body)["77"]!);
    expect(best.odds.bttsYes).toBe(2.1);
    expect(best.by.bttsYes).toBe("Betfair");
    expect(best.by.bttsNo).toBe("Bet365");
    expect(best.by.home).toBe("888Sport");
  });

  it("fills a bookmaker without 1X2 from the match's own odds for the calculator", () => {
    const base = { home: 2, draw: 3, away: 4 };
    expect(oddsForCalculator(base, { bttsYes: 2.1 })).toEqual({ ...base, bttsYes: 2.1 });
    expect(oddsForCalculator(null, { bttsYes: 2.1 })).toBeNull();
  });

  it("gives the AI every bookmaker and the best prices", () => {
    const books = readBookOdds(body)["77"]!;
    const f: Fixture = {
      id: "77",
      home: "Dinamo",
      away: "Hajduk",
      league: "HNL",
      kickoff: "2027-01-10T17:00:00Z",
      odds: { home: 2.05, draw: 3.4, away: 3.5, bttsYes: 1.9, bttsNo: 1.85 },
      oddsSource: "bet365",
      books,
    };
    const text = fixtureContext([f]);
    expect(text).toContain("888Sport: 1 2.10");
    expect(text).toContain("oba daju gol DA 2.10 (Betfair)");
  });
});

describe("internet search", () => {
  it("reads DuckDuckGo results, unwrapping its redirect links and skipping ads", () => {
    const html = [
      '<div class="result results_links result--ad"><a class="result__a" href="https://duckduckgo.com/y.js?ad=1">Ad</a></div>',
      '<div class="result results_links"><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.sofascore.com%2Fmatch&amp;rut=x">Dinamo &amp; Hajduk</a><a class="result__snippet" href="x">Kick-off <b>18:00</b></a></div>',
    ].join("");
    expect(readDuckDuckGo(html)).toEqual([
      {
        title: "Dinamo & Hajduk",
        url: "https://www.sofascore.com/match",
        snippet: "Kick-off 18:00",
      },
    ]);
  });
});
