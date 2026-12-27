import { z } from "zod";
import { LEAGUES, type Fixture } from "./appData";
import { oddsFromAverages, type Odds } from "./calculationEngine";

export const ESPN_LEAGUES: Record<number, string> = {
  39: "eng.1", 140: "esp.1", 135: "ita.1", 78: "ger.1", 61: "fra.1",
  2: "uefa.champions", 3: "uefa.europa", 88: "ned.1", 94: "por.1",
  179: "sco.1", 203: "tur.1", 144: "bel.1",
};
const object = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {};
const list = (v: unknown): unknown[] => Array.isArray(v) ? v : [];
/** ESPN moneylines are American prices, never decimal odds. */
export function americanOdds(v: unknown): number | null {
  if (typeof v !== "string" && typeof v !== "number") return null;
  const n = Number(v);
  if (!Number.isFinite(n) || Math.abs(n) < 100) return null;
  const price = n > 0 ? 1 + n / 100 : 1 + 100 / Math.abs(n);
  return price >= 1.01 && price <= 100 ? Math.round(price * 100) / 100 : null;
}
export function readEspnOdds(v: unknown): Odds | null {
  for (const raw of list(v)) {
    const row = object(raw), ml = object(row["moneyline"]);
    const price = (side: string, legacy: string) =>
      americanOdds(object(object(ml[side])["close"])["odds"]) ??
      americanOdds(object(row[legacy])["moneyLine"]);
    const home = price("home", "homeTeamOdds"), away = price("away", "awayTeamOdds"),
      draw = price("draw", "drawOdds");
    if (!home || !away || !draw) continue;
    const odds: Odds = { home, draw, away };
    const totals = object(row["total"]);
    const over = object(object(totals["over"])["close"]), under = object(object(totals["under"])["close"]);
    const o = americanOdds(over["odds"]), u = americanOdds(under["odds"]);
    // Never attach a different total to the calculator's 2.5 goal market.
    if (over["line"] === "o2.5" && under["line"] === "u2.5" && o && u) {
      odds.over25 = o; odds.under25 = u;
    }
    return odds;
  }
  return null;
}
type TeamStats = { played: number; scored: number; conceded: number };
export function readEspnStandings(body: unknown): Map<string, TeamStats> {
  const result = new Map<string, TeamStats>();
  const visit = (raw: unknown, depth: number) => {
    if (depth > 6) return;
    const node = object(raw);
    for (const rawEntry of list(object(node["standings"])["entries"])) {
      const entry = object(rawEntry), id = object(entry["team"])["id"];
      const stats = list(entry["stats"]).map(object);
      const value = (name: string) => stats.find(s => s["name"] === name)?.["value"];
      const played = value("gamesPlayed"), scored = value("pointsFor"), conceded = value("pointsAgainst");
      if (typeof id === "string" && typeof played === "number" && played > 0 &&
          typeof scored === "number" && scored >= 0 && typeof conceded === "number" && conceded >= 0 &&
          [played, scored, conceded].every(Number.isFinite)) result.set(id, { played, scored, conceded });
    }
    for (const child of list(node["children"])) visit(child, depth + 1);
  };
  visit(body, 0); return result;
}
const competitor = z.object({ homeAway: z.string(), team: z.object({ id: z.string(), displayName: z.string() }), score: z.string().optional() });
const eventSchema = z.object({ id: z.string().regex(/^\d+$/), date: z.string(), competitions: z.array(z.object({
  competitors: z.array(competitor), odds: z.unknown().optional(),
  status: z.object({ type: z.object({ state: z.string(), name: z.string(), completed: z.boolean() }) }),
})).min(1) });
export function readEspnFixtures(body: unknown, leagueId: number, standings: unknown = null): Fixture[] {
  const stats = readEspnStandings(standings);
  return list(object(body)["events"]).flatMap(raw => {
    const parsed = eventSchema.safeParse(raw);
    if (!parsed.success) return [];
    const event = parsed.data, game = event.competitions[0];
    if (!game || !Number.isFinite(Date.parse(event.date))) return [];
    const home = game.competitors.find(t => t.homeAway === "home"), away = game.competitors.find(t => t.homeAway === "away");
    if (!home || !away) return [];
    const state = game.status.type;
    const status = /POSTPONED/.test(state.name) ? "PST" : /CANCELED/.test(state.name) ? "CANC" :
      /ABANDONED/.test(state.name) ? "ABD" : state.completed ? "FT" : state.state === "in" ? "LIVE" : "NS";
    let odds = status === "NS" ? readEspnOdds(game.odds) : null;
    let estimated = false;
    const h = stats.get(home.team.id), a = stats.get(away.team.id);
    if (!odds && status === "NS" && h && a) {
      odds = oddsFromAverages({ homeFor: h.scored / h.played, homeAgainst: h.conceded / h.played,
        awayFor: a.scored / a.played, awayAgainst: a.conceded / a.played, homePlayed: h.played, awayPlayed: a.played });
      estimated = true;
    }
    // Distinct IDs prevent ESPN matches being sent to API-Football's results endpoint.
    const fixture: Fixture = { id: `espn-${event.id}`, home: home.team.displayName, away: away.team.displayName,
      league: LEAGUES.find(l => l.id === leagueId)?.name ?? "ESPN", leagueId,
      kickoff: event.date, status, odds, estimated, checked: true };
    if (state.completed && status === "FT" && /^\d+$/.test(home.score ?? "") && /^\d+$/.test(away.score ?? ""))
      fixture.actual = `${home.score}-${away.score}`;
    return [fixture];
  });
}
