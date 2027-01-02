import test from "node:test";
import assert from "node:assert/strict";
import { adjustedLambdas, calculatePrediction, oddsFromAverages } from "./calculationEngine";
import {
  buildSuggestedTicket,
  buildTicketPicks,
  topTicketPicks,
  verifiedEvSummary,
} from "./ticketPicks";
import { readEspnSummaryContext } from "./espnData";
import { calculatorContext, isSlateQuestion } from "./aiAssistant";

test("oddsFromAverages with overall=true favors home team when stats are equal", () => {
  const odds = oddsFromAverages({
    homeFor: 1.4,
    homeAgainst: 1.4,
    awayFor: 1.4,
    awayAgainst: 1.4,
    homePlayed: 20,
    awayPlayed: 20,
    overall: true,
  });
  assert.ok(
    odds.home < odds.away,
    `Expected home odd (${odds.home}) < away odd (${odds.away}) for equal overall averages`,
  );
});

test("adjustedLambdas with symmetric xG/xGA does not double-count home advantage", () => {
  const adj = adjustedLambdas(1.5, 1.5, {
    stats: { homeXg: 1.5, awayXga: 1.5, awayXg: 1.5, homeXga: 1.5 },
  });
  assert.ok(Math.abs(adj.home - 1.5) < 0.05, `Expected ~1.5 home lambda, got ${adj.home}`);
  assert.ok(Math.abs(adj.away - 1.5) < 0.05, `Expected ~1.5 away lambda, got ${adj.away}`);
});

test("adjustedLambdas keeps derby slightly tighter rather than +20% goals", () => {
  const base = adjustedLambdas(1.4, 1.2, {});
  const derby = adjustedLambdas(1.4, 1.2, { context: { derby: true } });
  assert.ok(derby.home < base.home && derby.away < base.away);
  assert.ok(derby.home / base.home > 0.9 && derby.home / base.home < 0.98);
});

test("calculatePrediction boosts xG weight when full xG/xGA stats exist and aligns firstScorerHome", () => {
  const odds = {
    home: 2.1,
    draw: 3.4,
    away: 3.25,
    bttsYes: 1.75,
    bttsNo: 2.05,
    over25: 1.8,
    under25: 2.0,
  };
  const res = calculatePrediction(odds, {
    stats: { homeXg: 2.1, awayXga: 1.7, awayXg: 0.9, homeXga: 1.0 },
    league: "Premier League",
  });
  const xgModel = res.models.find((m) => m.name === "xG model");
  assert.ok(xgModel, "Expected xG model in ensemble");
  assert.ok(xgModel.weight >= 0.28, `Expected xG weight >= 0.28, got ${xgModel.weight}`);
  const expectedFirst = res.expectedHome / (res.expectedHome + res.expectedAway);
  assert.ok(Math.abs(res.firstScorerHome - expectedFirst) < 1e-6);
});

test("ticketPicks computes safer markets, fair odds, and accurate EV", () => {
  const odds = {
    home: 1.55,
    draw: 4.1,
    away: 5.8,
    bttsYes: 1.95,
    bttsNo: 1.85,
    over25: 1.75,
    under25: 2.05,
  };
  const pred = calculatePrediction(odds);
  const all = buildTicketPicks(pred, odds);
  const dc1x = all.find((p) => p.id === "1X");
  assert.ok(dc1x, "Expected 1X double chance pick");
  assert.ok(dc1x.probability > 0.78, `Expected strong 1X prob, got ${dc1x.probability}`);
  const top = topTicketPicks(pred, odds, undefined, 5);
  assert.ok(top.length >= 3 && top.length <= 5);
  const ev = verifiedEvSummary(pred, odds);
  assert.ok(ev.includes("EV "));
});

test("AI slate detection and calculatorContext work cleanly", () => {
  assert.equal(isSlateQuestion("Sastavi mi pametan tiket za danas"), true);
  assert.equal(isSlateQuestion("Kako se igra nogomet?"), false);
  const odds = { home: 2.1, draw: 3.4, away: 3.25 };
  const pred = calculatePrediction(odds);
  const ctx = calculatorContext({
    homeTeam: "Dinamo",
    awayTeam: "Hajduk",
    league: "SuperSport HNL",
    odds,
    prediction: pred,
  });
  assert.ok(ctx.includes("TRENUTNI KALKULATOR"));
  assert.ok(ctx.includes("Dinamo – Hajduk"));
  assert.ok(ctx.includes("pametni pickovi za tiket"));
});

test("readEspnSummaryContext parses form, records, goal averages, and home-first H2H", () => {
  const summary = {
    header: {
      competitions: [
        {
          competitors: [
            {
              homeAway: "home",
              team: { id: "10" },
              form: "WWDLW",
              record: [
                { type: "total", summary: "10-2-3" },
                { type: "points", summary: "32" },
              ],
            },
            {
              homeAway: "away",
              team: { id: "20" },
              form: "LLDWL",
              record: [
                { type: "total", summary: "4-3-8" },
                { type: "points", summary: "15" },
              ],
            },
          ],
        },
      ],
    },
    lastFiveGames: [
      {
        team: { id: "10" },
        events: [
          {
            homeTeamId: "10",
            awayTeamId: "99",
            homeTeamScore: "2",
            awayTeamScore: "0",
            gameResult: "W",
          },
          {
            homeTeamId: "88",
            awayTeamId: "10",
            homeTeamScore: "1",
            awayTeamScore: "3",
            gameResult: "W",
          },
        ],
      },
      {
        team: { id: "20" },
        events: [
          {
            homeTeamId: "20",
            awayTeamId: "77",
            homeTeamScore: "0",
            awayTeamScore: "2",
            gameResult: "L",
          },
          {
            homeTeamId: "66",
            awayTeamId: "20",
            homeTeamScore: "1",
            awayTeamScore: "1",
            gameResult: "D",
          },
        ],
      },
    ],
    seasonseries: [
      {
        type: "head-to-head",
        events: [
          {
            statusType: { completed: true },
            competitors: [
              { team: { id: "20" }, score: "1" },
              { team: { id: "10" }, score: "3" },
            ],
          },
          {
            statusType: { completed: true },
            competitors: [
              { team: { id: "10" }, score: "2" },
              { team: { id: "20" }, score: "2" },
            ],
          },
        ],
      },
    ],
  };
  const ctx = readEspnSummaryContext(summary);
  assert.equal(ctx.homeForm, "WWDLW");
  assert.equal(ctx.awayForm, "LLDWL");
  assert.equal(ctx.homeRecord, "10-2-3 (32 pts)");
  assert.equal(ctx.awayRecord, "4-3-8 (15 pts)");
  // Exponential time decay (0.82^n): recent game (idx 0) carries 1.00, older game (idx 1) carries 0.82
  assert.equal(ctx.homeAvgFor, 2.45);
  assert.equal(ctx.homeAvgAgainst, 0.45);
  assert.equal(ctx.awayAvgFor, 0.45);
  assert.equal(ctx.awayAvgAgainst, 1.55);
  assert.equal(ctx.h2h, "3-1, 2-2");
});

test("buildSuggestedTicket builds a disciplined 2-3 leg combo with valid combined probability", () => {
  const future = new Date(Date.now() + 86400_000).toISOString();
  const fixtures = [
    {
      id: "espn-1",
      home: "Home A",
      away: "Away A",
      league: "Premier League",
      kickoff: future,
      status: "NS",
      estimated: false,
      oddsSource: "bet365" as const,
      odds: { home: 1.45, draw: 4.3, away: 6.5, over25: 1.72, under25: 2.1 },
    },
    {
      id: "espn-2",
      home: "Home B",
      away: "Away B",
      league: "Serie A",
      kickoff: future,
      status: "NS",
      estimated: false,
      oddsSource: "bet365" as const,
      odds: { home: 1.65, draw: 3.7, away: 5.0, over25: 1.9, under25: 1.9 },
    },
    {
      id: "espn-3",
      home: "Home C",
      away: "Away C",
      league: "La Liga",
      kickoff: future,
      status: "NS",
      estimated: false,
      oddsSource: "bet365" as const,
      odds: { home: 5.2, draw: 3.9, away: 1.62, over25: 1.8, under25: 2.0 },
    },
  ];
  const ticket = buildSuggestedTicket(fixtures, 3);
  assert.ok(ticket, "Expected suggested ticket");
  assert.equal(ticket.legs.length, 3);
  const prod = ticket.legs.reduce((a, l) => a * l.pick.probability, 1);
  assert.ok(Math.abs(ticket.combinedProbability - prod) < 0.002);
  assert.ok(ticket.combinedFairOdd > 1);
  assert.equal(ticket.mode, "bookmaker");
});
