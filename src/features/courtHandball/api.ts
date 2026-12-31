import { getDailyCourtHandballFn } from "./courtHandball.functions";
import type { DailyCourtHandballResponse } from "./model/types";

export const HANDBALL_KEY_STORAGE = "scoreoracle-handball-apisports-key";

export function readHandballApiKey(): string {
  try {
    return localStorage.getItem(HANDBALL_KEY_STORAGE)?.trim() ?? "";
  } catch {
    return "";
  }
}

export function writeHandballApiKey(key: string): void {
  try {
    const clean = key.trim();
    if (clean) {
      localStorage.setItem(HANDBALL_KEY_STORAGE, clean);
    } else {
      localStorage.removeItem(HANDBALL_KEY_STORAGE);
    }
  } catch {
    // Blocked storage
  }
}

export interface FetchDailyCourtHandballInput {
  dateZagreb: string;
  handballWindowMode: "day" | "week";
  handballApiKey?: string | undefined;
  forceRefresh?: boolean | undefined;
}

export async function fetchDailyCourtHandball(
  input: FetchDailyCourtHandballInput,
): Promise<DailyCourtHandballResponse> {
  return getDailyCourtHandballFn({ data: input });
}
