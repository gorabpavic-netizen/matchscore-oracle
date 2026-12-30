import type { Fixture } from "./appData";
import type { Odds } from "./calculationEngine";
import type { EspnSummaryContext } from "./espnData";
import { postRpc } from "./rpc";

export async function getEspnMatches(payload: {
  data: { leagueId: number; date: string; days: number; timezone: string };
}): Promise<{ fixtures: Fixture[]; failed: number }> {
  return postRpc("/api/espn-matches", payload.data);
}

export async function getEspnMatchOdds(payload: {
  data: { leagueId: number; eventId: string };
}): Promise<{
  odds: Odds | null;
  oddsSource: Fixture["oddsSource"];
  estimated: boolean;
  context?: EspnSummaryContext | undefined;
}> {
  return postRpc("/api/espn-match-odds", payload.data);
}
