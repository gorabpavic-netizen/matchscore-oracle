import { systemPrompt, type AiProblem, type AiProvider, type Source } from "./aiAssistant";
export type { AiProblem };

export type AiTurn = { role: "user" | "assistant"; text: string };
export type AiReply = {
  text: string;
  sources: Source[];
  /** Google's search suggestions, which must be shown next to an answer grounded in Search. */
  searchWidget: string;
  problem: AiProblem;
  detail: string;
};
const FAILED = (problem: AiProblem, detail = ""): AiReply => ({
  text: "",
  sources: [],
  searchWidget: "",
  problem,
  detail,
});

function problemOf(status: number, body: unknown): { problem: AiProblem; detail: string } {
  const error = (body as { error?: { message?: unknown; status?: unknown } } | null)?.error;
  const detail = typeof error?.message === "string" ? error.message.slice(0, 300) : "";
  const keyText = /api[_ ]?key|invalid.*key|unauthori[sz]ed|no auth/i.test(detail);
  if (status === 401 || status === 403 || (status === 400 && keyText))
    return { problem: "key", detail };
  if (status === 402) return { problem: "credits", detail };
  if (status === 429) return { problem: "quota", detail };
  if (status === 404) return { problem: "model", detail };
  return { problem: status >= 500 ? "offline" : "blocked", detail };
}

async function send(url: string, init: RequestInit, timeoutMs: number) {
  try {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    const body: unknown = await response.json().catch(() => null);
    return { response, body };
  } catch (error) {
    console.error("AI provider unreachable", error instanceof Error ? error.name : "");
    return null;
  }
}

const GEMINI = "https://generativelanguage.googleapis.com/v1beta";
const OPENROUTER = "https://openrouter.ai/api/v1";
const openRouterHeaders = (key: string) => ({
  Authorization: `Bearer ${key}`,
  "Content-Type": "application/json",
  "X-Title": "ScoreOracle",
});

/** Checks the key and lists the models it can use. The key is only forwarded, never logged. */
export async function testAi(provider: AiProvider, key: string) {
  if (provider === "gemini") {
    const r = await send(
      `${GEMINI}/models?pageSize=200`,
      { headers: { "x-goog-api-key": key } },
      15000,
    );
    if (!r)
      return { problem: "offline" as AiProblem, detail: "", models: [] as string[], note: "" };
    if (!r.response.ok) return { ...problemOf(r.response.status, r.body), models: [], note: "" };
    const list = (r.body as { models?: { name?: string; supportedGenerationMethods?: string[] }[] })
      ?.models;
    const models = (list ?? [])
      .filter((m) => m.supportedGenerationMethods?.includes("generateContent"))
      .map((m) => (m.name ?? "").replace(/^models\//, ""))
      .filter((m) => /^gemini/.test(m));
    return { problem: "" as AiProblem, detail: "", models, note: "" };
  }
  const r = await send(`${OPENROUTER}/key`, { headers: openRouterHeaders(key) }, 15000);
  if (!r) return { problem: "offline" as AiProblem, detail: "", models: [] as string[], note: "" };
  if (!r.response.ok) return { ...problemOf(r.response.status, r.body), models: [], note: "" };
  const data = (r.body as { data?: { usage?: number; limit?: number | null } })?.data;
  const note =
    data?.limit != null
      ? `Potrošeno $${(data.usage ?? 0).toFixed(2)} od $${data.limit.toFixed(2)}`
      : `Potrošeno $${(data?.usage ?? 0).toFixed(2)}`;
  const m = await send(`${OPENROUTER}/models`, {}, 15000);
  const all = ((m?.body as { data?: { id?: string; created?: number }[] })?.data ?? [])
    .filter((x) => typeof x.id === "string")
    .sort((a, b) => (b.created ?? 0) - (a.created ?? 0))
    .map((x) => x.id as string);
  return { problem: "" as AiProblem, detail: "", models: all.slice(0, 150), note };
}

export async function askAi(input: {
  provider: AiProvider;
  key: string;
  model: string;
  web: boolean;
  messages: AiTurn[];
}): Promise<AiReply> {
  const system = systemPrompt();
  if (input.provider === "gemini") {
    const r = await send(
      `${GEMINI}/models/${encodeURIComponent(input.model)}:generateContent`,
      {
        method: "POST",
        headers: { "x-goog-api-key": input.key, "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: input.messages.map((m) => ({
            role: m.role === "assistant" ? "model" : "user",
            parts: [{ text: m.text }],
          })),
          ...(input.web ? { tools: [{ google_search: {} }] } : {}),
          generationConfig: { temperature: 0.5 },
        }),
      },
      110000,
    );
    if (!r) return FAILED("offline");
    if (!r.response.ok) {
      const p = problemOf(r.response.status, r.body);
      return FAILED(p.problem, p.detail);
    }
    type Candidate = {
      content?: { parts?: { text?: string; thought?: boolean }[] };
      finishReason?: string;
      groundingMetadata?: {
        groundingChunks?: { web?: { uri?: string; title?: string } }[];
        searchEntryPoint?: { renderedContent?: string };
      };
    };
    const c = (r.body as { candidates?: Candidate[] })?.candidates?.[0];
    const text = (c?.content?.parts ?? [])
      .filter((p) => !p.thought && typeof p.text === "string")
      .map((p) => p.text)
      .join("")
      .trim();
    if (!text) return FAILED(c?.finishReason === "SAFETY" ? "blocked" : "empty");
    const sources = (c?.groundingMetadata?.groundingChunks ?? []).flatMap((g) =>
      g.web?.uri ? [{ title: g.web.title ?? g.web.uri, url: g.web.uri }] : [],
    );
    return {
      text,
      sources: sources.slice(0, 8),
      searchWidget: c?.groundingMetadata?.searchEntryPoint?.renderedContent ?? "",
      problem: "",
      detail: "",
    };
  }
  const r = await send(
    `${OPENROUTER}/chat/completions`,
    {
      method: "POST",
      headers: openRouterHeaders(input.key),
      body: JSON.stringify({
        model: input.model,
        messages: [
          { role: "system", content: system },
          ...input.messages.map((m) => ({ role: m.role, content: m.text })),
        ],
        temperature: 0.5,
        ...(input.web ? { plugins: [{ id: "web", max_results: 5 }] } : {}),
      }),
    },
    110000,
  );
  if (!r) return FAILED("offline");
  if (!r.response.ok) {
    const p = problemOf(r.response.status, r.body);
    return FAILED(p.problem, p.detail);
  }
  type Choice = {
    message?: {
      content?: string | null;
      annotations?: { type?: string; url_citation?: { url?: string; title?: string } }[];
    };
  };
  const choice = (r.body as { choices?: Choice[] })?.choices?.[0];
  const text = (choice?.message?.content ?? "").trim();
  if (!text) return FAILED("empty");
  const sources = (choice?.message?.annotations ?? []).flatMap((a) =>
    a.url_citation?.url
      ? [{ title: a.url_citation.title ?? a.url_citation.url, url: a.url_citation.url }]
      : [],
  );
  return { text, sources: sources.slice(0, 8), searchWidget: "", problem: "", detail: "" };
}
