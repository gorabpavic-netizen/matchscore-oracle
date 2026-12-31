import { getMathPredDailyFn } from "./mathPred.functions";
import type { MathPredDailyResponse } from "./model/types";

export async function fetchMathPredDaily(input: {
  dateZagreb: string;
  forceRefresh?: boolean | undefined;
}): Promise<MathPredDailyResponse> {
  return getMathPredDailyFn({ data: input });
}
