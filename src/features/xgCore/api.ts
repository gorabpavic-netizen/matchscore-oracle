import { getXgCoreDailyFn } from "./xgCore.functions";
import type { XgCoreDailyResponse } from "./model/types";

export async function fetchXgCoreDaily(input: {
  dateZagreb: string;
  forceRefresh?: boolean | undefined;
}): Promise<XgCoreDailyResponse> {
  return getXgCoreDailyFn({ data: input });
}
