import { afterEach, describe, expect, it, vi } from "vitest";
import { findMatches, findMatchOdds, findResults } from "./football.server";
import { readFailure, readFixtures, readOdds, seasonOf } from "./footballData";

const match = (id: number, league = 39, short = "NS", extra: object = {}) => ({
  fixture: { id, date: "2026-12-26T15:00:00+00:00", status: { short } },
  league: { id: league, name: "League", season: 2026 },
  teams: { home: { id: 1, name: "Home FC" }, away: { id: 2, name: "Away FC" } },
  goals: { home: null, away: null },
  ...extra,
});
const bookmaker = (home: string, draw: string, away: string) => ({
  bets: [
    {
      name: "Match Winner",
      values: [
        { value: "Home", odd: home },
        { value: "Draw", odd: draw },
        { value: "Away", odd: away },
      ],
    },
  ],
});
const plan = {
  errors: { plan: "Free plans do not have access to this season, try from 2022 to 2024." },
};
/** Replies by endpoint and query, and records what was asked. */
function provider(reply: (url: URL) => unknown) {
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (input: URL) => {
    asked.push(input.pathname + input.search);
    return new Response(JSON.stringify(reply(input)), {
      headers: { "x-ratelimit-requests-remaining": "90", "x-ratelimit-remaining": "8" },
    });
  });
  return asked;
}
afterEach(() => vi.unstubAllGlobals());

describe("API-Football", () => {
  it("tells a wrong key, a plan limit, the daily limit and the minute limit apart", () => {
    const problem = (errors: object) => readFailure(200, { errors })?.problem;
    expect(problem({ token: "Error/Missing application key." })).toBe("key");
    expect(problem(plan.errors)).toBe("plan");
    expect(problem({ requests: "You have reached the request limit for the day" })).toBe("daily");
    expect(
      problem({ rateLimit: "Too many requests. Your rate limit is 10 requests per minute." }),
    ).toBe("rate");
    expect(readFailure(200, plan)?.allowed).toBe("2022 – 2024");
    expect(readFailure(200, { errors: [] })).toBeNull();
  });
  it("loads one day with a request every plan allows", async () => {
    const asked = provider(() => ({ errors: [], response: [match(1), match(2, 9999)] }));
    const r = await findMatches({
      apiKey: "k",
      leagueId: 0,
      date: "2026-12-26",
      days: 1,
      timezone: "UTC",
    });
    expect(r.fixtures.map((f) => f.id)).toEqual(["1", "2"]);
    expect(asked).toEqual(["/fixtures?date=2026-12-26&timezone=UTC"]);
    expect(r.quota).toEqual({ dayLeft: 90, minuteLeft: 8 });
  });
  it("falls back to a single day when the plan refuses a week", async () => {
    provider((u) => (u.searchParams.has("season") ? plan : { errors: [], response: [match(1)] }));
    const r = await findMatches({
      apiKey: "k",
      leagueId: 39,
      date: "2026-12-26",
      days: 7,
      timezone: "UTC",
    });
    expect(r).toMatchObject({ shortened: true, problem: "" });
    expect(r.fixtures).toHaveLength(1);
  });
  it("uses the middle price of all bookmakers and skips incomplete ones", () => {
    const row = {
      fixture: { id: 7 },
      bookmakers: [
        bookmaker("2.00", "3.40", "3.80"),
        bookmaker("2.10", "3.50", "3.60"),
        bookmaker("9.00", "3.60", "3.70"),
        bookmaker("bad", "3.00", "3.00"),
      ],
    };
    expect(readOdds({ response: [row] })).toEqual({ "7": { home: 2.1, draw: 3.5, away: 3.7 } });
  });
  it("estimates from team records when no bookmaker prices the match", async () => {
    const team = (scored: string, conceded: string) => ({
      league: {
        fixtures: { played: { home: 9, away: 9 } },
        goals: {
          for: { average: { home: scored, away: scored } },
          against: { average: { home: conceded, away: conceded } },
        },
      },
    });
    provider((u) =>
      u.pathname === "/odds"
        ? { errors: [], response: [] }
        : {
            errors: [],
            response: [{ teams: { home: team("2.3", "0.8"), away: team("0.9", "1.8") } }],
          },
    );
    const r = await findMatchOdds("k", 7);
    expect(r.estimated).toBe(true);
    expect(r.odds?.home).toBeLessThan(r.odds?.away ?? 0);
  });
  it("keeps the 90-minute score for matches decided in extra time", () => {
    const cup = match(5, 2, "AET", {
      goals: { home: 3, away: 2 },
      score: { fulltime: { home: 2, away: 2 } },
    });
    expect(readFixtures({ response: [cup] }, 0)[0]?.actual).toBe("2-2");
  });
  it("fetches results one by one when the plan refuses several at once", async () => {
    provider((u) =>
      u.searchParams.has("ids")
        ? { errors: { plan: "Free plans do not have access to the Ids parameter." } }
        : {
            errors: [],
            response: [
              match(Number(u.searchParams.get("id")), 39, "FT", { goals: { home: 1, away: 0 } }),
            ],
          },
    );
    const r = await findResults("k", [11, 12]);
    expect(r.results).toEqual([
      { id: "11", score: "1-0" },
      { id: "12", score: "1-0" },
    ]);
    expect(r).toMatchObject({ problem: "", checked: 2 });
  });
  it("starts the season in summer", () => {
    expect(seasonOf("2026-12-26")).toBe(2026);
    expect(seasonOf("2027-02-10")).toBe(2026);
  });
});
