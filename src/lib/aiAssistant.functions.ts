import type { AiProvider } from "./aiAssistant";
import type { askAi, testAi } from "./aiAssistant.server";
import type { testSearchKey } from "./webSearch.server";
import { postRpc } from "./rpc";

export async function testAiConnection(payload: {
  data: { provider: AiProvider; key: string };
}): ReturnType<typeof testAi> {
  return postRpc("/api/ai-test", payload.data);
}

export async function askAiAssistant(payload: {
  data: {
    provider: AiProvider;
    key: string;
    model: string;
    web: boolean;
    groqKey?: string | undefined;
    searchKey?: string | undefined;
    messages: { role: "user" | "assistant"; text: string }[];
  };
}): ReturnType<typeof askAi> {
  return postRpc("/api/ai-ask", payload.data);
}

export async function testWebSearch(payload: {
  data: { key: string };
}): ReturnType<typeof testSearchKey> {
  return postRpc("/api/ai-search-test", payload.data);
}
