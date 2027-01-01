import { askSophiaFn, getTotalixDailyFn, getTotalixStandingsFn } from "./totalix.functions";
import type {
  SophiaTurn,
  TotalixDailyResponse,
  TotalixMatchItem,
  TotalixStandingsResponse,
} from "./model/types";

export async function fetchTotalixDaily(input: {
  startDateZagreb?: string;
  forceRefresh?: boolean;
}): Promise<TotalixDailyResponse> {
  return getTotalixDailyFn({ data: input });
}

export async function fetchTotalixStandings(input: {
  leagueSlug: string;
  homeTeamId: string;
  awayTeamId: string;
}): Promise<TotalixStandingsResponse> {
  return getTotalixStandingsFn({ data: input });
}

export async function askSophia(input: {
  match: TotalixMatchItem;
  messages: Array<{ role: "user" | "assistant"; text: string }>;
  lang: "en" | "hr";
}): Promise<SophiaTurn> {
  return askSophiaFn({
    data: {
      match: input.match as unknown as Record<string, unknown>,
      messages: input.messages,
      lang: input.lang,
    },
  });
}
