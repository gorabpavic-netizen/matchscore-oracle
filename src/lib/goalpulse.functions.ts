import type { fetchGoalPulseLiveSlate, fetchGoalPulseMatchDetail } from "./goalpulse.server";
import { postRpc } from "./rpc";

export async function getGoalPulseLive(payload?: {
  data?: { date?: string | undefined; leagueId?: number | undefined } | undefined;
}): ReturnType<typeof fetchGoalPulseLiveSlate> {
  return postRpc("/api/goalpulse-live", payload?.data ?? {});
}

export async function getGoalPulseDetail(payload: {
  data: { leagueId: number; eventId: string };
}): ReturnType<typeof fetchGoalPulseMatchDetail> {
  return postRpc("/api/goalpulse-detail", payload.data);
}
