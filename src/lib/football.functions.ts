import type {
  checkConnection,
  findLeagueOdds,
  findMatches,
  findMatchOdds,
  findResults,
} from "./football.server";
import { postRpc } from "./rpc";

export async function testFootballConnection(payload: {
  data: { apiKey: string };
}): ReturnType<typeof checkConnection> {
  return postRpc("/api/football-test", payload.data);
}

export async function getMatches(payload: {
  data: { apiKey: string; leagueId: number; date: string; days: number; timezone: string };
}): ReturnType<typeof findMatches> {
  return postRpc("/api/football-matches", payload.data);
}

export async function getLeagueOdds(payload: {
  data: { apiKey: string; leagueId: number; season: number; date: string | null; timezone: string };
}): ReturnType<typeof findLeagueOdds> {
  return postRpc("/api/football-league-odds", payload.data);
}

export async function getMatchOdds(payload: {
  data: { apiKey: string; fixtureId: number };
}): ReturnType<typeof findMatchOdds> {
  return postRpc("/api/football-match-odds", payload.data);
}

export async function getActualResults(payload: {
  data: { apiKey: string; ids: number[] };
}): ReturnType<typeof findResults> {
  return postRpc("/api/football-results", payload.data);
}
