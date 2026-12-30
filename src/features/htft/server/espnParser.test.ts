import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyEspnStatus,
  parseScoreboardResponse,
  parseSummaryHalftimeAndLeague,
} from "./espnClient.server";

test("parseScoreboardResponse parses schedule and marks null linescores as unknown halftime", () => {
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
        id: "401879190", // duplicate event_id must be deduped
        season: { slug: "2026-27-english-premier-league" },
        competitions: [
          {
            date: "2026-12-29T19:45Z",
            status: {
              type: {
                name: "STATUS_FULL_TIME",
                state: "post",
                completed: true,
              },
            },
            competitors: [
              {
                homeAway: "home",
                team: { id: "306", displayName: "Hull City" },
              },
              {
                homeAway: "away",
                team: { id: "357", displayName: "Leeds United" },
              },
            ],
          },
        ],
      },
    ],
  };

  const parsed = parseScoreboardResponse(sampleScoreboard);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0]!.htKnown, false);
  assert.equal(parsed[0]!.statusKind, "finished");
});

test("parseSummaryHalftimeAndLeague ignores extra time and penalties and reads strict 90-min HT/FT", () => {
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
              {
                homeAway: "home",
                team: { id: "21356", displayName: "Saestum" },
              },
              {
                homeAway: "away",
                team: { id: "21584", displayName: "Fortuna Sittard" },
              },
            ],
          },
        ],
      },
    ],
  })[0]!;

  // Matches real ESPN response structure verified for event 733070 (1-0 HT, 1-1 after 90', 2-2 AET, 4-1 PEN)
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
  assert.equal(enriched.leagueSlug, "ned.w.knvb_cup");
  assert.equal(enriched.htKnown, true);
  assert.equal(enriched.htHome, 1);
  assert.equal(enriched.htAway, 0);
  assert.equal(enriched.shHome, 0);
  assert.equal(enriched.shAway, 1);
  assert.equal(enriched.ftHome90, 1);
  assert.equal(enriched.ftAway90, 1);
});

test("classifyEspnStatus distinguishes postponed and canceled matches", () => {
  assert.equal(
    classifyEspnStatus({ type: { name: "STATUS_POSTPONED", state: "post" } })
      .kind,
    "postponed",
  );
  assert.equal(
    classifyEspnStatus({ type: { name: "STATUS_CANCELED", state: "post" } })
      .kind,
    "canceled",
  );
});
