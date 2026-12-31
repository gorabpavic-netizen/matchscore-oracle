import { getHoopsTotalsDailyFn } from "./hoopsTotals.functions";
import type { HoopsTotalsDailyResponse } from "./model/types";

export async function fetchDailyHoopsTotals(input: {
  dateZagreb: string;
  forceRefresh?: boolean | undefined;
}): Promise<HoopsTotalsDailyResponse> {
  return getHoopsTotalsDailyFn({ data: input });
}
