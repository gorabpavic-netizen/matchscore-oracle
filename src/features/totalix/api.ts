import { readAiSettings } from "@/lib/aiAssistant";
import { askSophiaFn, getTotalixDailyFn, getTotalixStandingsFn } from "./totalix.functions";
import type {
  SophiaTurn,
  TotalixDailyResponse,
  TotalixMatchItem,
  TotalixStandingsResponse,
} from "./model/types";

function getStoredGeminiConfig(): { userApiKey?: string; userModel?: string } {
  try {
    const ai = readAiSettings();
    const k = ai.key.trim();
    if ((ai.provider === "gemini" || k.startsWith("AIza")) && /^[\w.-]{20,300}$/.test(k)) {
      const m = ai.provider === "gemini" ? ai.model.trim() : "";
      return {
        userApiKey: k,
        ...(m && /^gemini[\w.-]{1,80}$/i.test(m) ? { userModel: m } : {}),
      };
    }
  } catch {
    // Ignore blocked storage
  }
  return {};
}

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
  const { userApiKey, userModel } = getStoredGeminiConfig();
  return askSophiaFn({
    data: {
      match: input.match as unknown as Record<string, unknown>,
      messages: input.messages,
      lang: input.lang,
      ...(userApiKey ? { userApiKey } : {}),
      ...(userModel ? { userModel } : {}),
    },
  });
}
