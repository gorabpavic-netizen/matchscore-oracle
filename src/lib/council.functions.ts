import type { Source } from "./aiAssistant";
import type { Fixture } from "./appData";
import type { AgentVerdict, CouncilConsensus } from "./council";
import { postRpc } from "./rpc";

export type CouncilRunResult = {
  verdicts: AgentVerdict[];
  consensus: CouncilConsensus;
  sources: Source[];
  usedLiveAi: number;
};

export async function runCouncil(payload: {
  data: {
    fixture: Fixture;
    lang: "en" | "hr";
    web: boolean;
    keys?: {
      provider: "gemini" | "openrouter" | "groq";
      key: string;
      model?: string | undefined;
      groqKey?: string | undefined;
      searchKey?: string | undefined;
    } | undefined;
  };
}): Promise<CouncilRunResult> {
  return postRpc("/api/council", payload.data);
}
