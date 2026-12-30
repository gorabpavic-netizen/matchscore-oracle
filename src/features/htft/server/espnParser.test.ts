import { describe, expect, it } from "vitest";
import {
  classifyEspnStatus,
  parseScoreboardResponse,
  parseSummaryHalftimeAndLeague,
} from "./espnClient.server";

describe("espnParser", () => {
  it("parseScoreboardResponse parses schedule and marks null linescores as unknown halftime", () => {
    const sampleScoreboard = {
      events: [
        {
          id: "401879190",
          season: { slug: "2026-27-english-premier-league" },
          competitions: [
            {
              date: "2026-12-29T19:45Z",
              status: {
                type: {
                  name: "STATUS_FULL_TIME",
                  state: "post",
                  completed: true,
                  shortDetail: "FT",
                },
              },
              competitors: [
                {
                  homeAway: "home",
                  team: { id: "306", displayName: "Hull City" },
                  linescores: null,
                },
                {
                  homeAway: "away",
                  team: { id: "357", displayName: "Leeds United" },
                  linescores: null,
                },
              ],
            },
          ],
        },
        {
          id: "401879190",
          season: { slug: "2026-27-english-premier-league" },
          competitions: [
            {
              date: "2026-12-29T19:45Z",
              status: { type: { name: "STATUS_FULL_TIME", state: "post", completed: true } },
              competitors: [
                { homeAway: "home", team: { id: "306", displayName: "Hull City" } },
                { homeAway: "away", team: { id: "357", displayName: "Leeds United" } },
              ],
            },
          ],
        },
      ],
    };

    const parsed = parseScoreboardResponse(sampleScoreboard);
    expect(parsed.length).toBe(1);
    expect(parsed[0]!.htKnown).toBe(false);
    expect(parsed[0]!.statusKind).toBe("finished");
  });

  it("parseSummaryHalftimeAndLeague ignores extra time and penalties and reads strict 90-min HT/FT", () => {
    const base = parseScoreboardResponse({
      events: [
        {
          id: "733070",
          season: { slug: "2025-26-ned-knvb-cup" },
          competitions: [
            {
              date: "2026-03-15T18:00Z",
              status: {
                type: {
                  name: "STATUS_FINAL_PEN",
                  state: "post",
                  completed: true,
                  shortDetail: "PEN",
                },
              },
              competitors: [
                { homeAway: "home", team: { id: "21356", displayName: "Saestum" } },
                { homeAway: "away", team: { id: "21584", displayName: "Fortuna Sittard" } },
              ],
            },
          ],
        },
      ],
    })[0]!;

    const summary = {
      header: {
        league: { id: "99", slug: "ned.w.knvb_cup", name: "KNVB Cup" },
        competitions: [
          {
            status: {
              type: {
                name: "STATUS_FINAL_PEN",
                state: "post",
                completed: true,
                shortDetail: "PEN",
              },
            },
            competitors: [
              {
                homeAway: "home",
                score: "2",
                team: { id: "21356" },
                linescores: [
                  { displayValue: "1" },
                  { displayValue: "0" },
                  { displayValue: "0" },
                  { displayValue: "1" },
                  { displayValue: "4" },
                ],
              },
              {
                homeAway: "away",
                score: "2",
                team: { id: "21584" },
                linescores: [
                  { displayValue: "0" },
                  { displayValue: "1" },
                  { displayValue: "0" },
                  { displayValue: "1" },
                  { displayValue: "1" },
                ],
              },
            ],
          },
        ],
      },
    };

    const enriched = parseSummaryHalftimeAndLeague(summary, base);
    expect(enriched.leagueSlug).toBe("ned.w.knvb_cup");
    expect(enriched.htKnown).toBe(true);
    expect(enriched.htHome).toBe(1);
    expect(enriched.htAway).toBe(0);
    expect(enriched.shHome).toBe(0);
    expect(enriched.shAway).toBe(1);
    expect(enriched.ftHome90).toBe(1);
    expect(enriched.ftAway90).toBe(1);
  });

  it("classifyEspnStatus distinguishes postponed and canceled matches", () => {
    expect(classifyEspnStatus({ type: { name: "STATUS_POSTPONED", state: "post" } }).kind).toBe(
      "postponed",
    );
    expect(classifyEspnStatus({ type: { name: "STATUS_CANCELED", state: "post" } }).kind).toBe(
      "canceled",
    );
  });
});
