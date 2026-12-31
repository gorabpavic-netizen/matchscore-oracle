import { getDailyCornersFn, hydrateCornerMatchDeepFn } from "./corners.functions";
import type { CornersDailyResponse, CornersInput } from "./model/types";

export async function fetchDailyCorners(input: {
  startDateZagreb: string;
  forceRefresh?: boolean | undefined;
}): Promise<CornersDailyResponse> {
  return getDailyCornersFn({ data: input });
}

export async function fetchDeepCornerHydration(input: {
  leagueSlug: string;
  homeTeamId: string;
  awayTeamId: string;
  homeTeamName: string;
  awayTeamName: string;
  leagueName: string;
  beforeDateZagreb: string;
  homeWinProbEst?: number | null | undefined;
}): Promise<{
  input: CornersInput;
  homeSamplesUsed: number;
  awaySamplesUsed: number;
}> {
  return hydrateCornerMatchDeepFn({ data: input });
}
