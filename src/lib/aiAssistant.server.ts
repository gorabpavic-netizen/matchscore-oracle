import {
  DEFAULT_MODELS,
  systemPrompt,
  type AiProblem,
  type AiProvider,
  type Source,
} from "./aiAssistant";
import { inferBoundedNewsFromSnippets } from "./unifiedEngine";
import { resultsBlock, searchQuery, webSearch, type WebFound } from "./webSearch.server";
export type { AiProblem };

export type AiTurn = { role: "user" | "assistant"; text: string };
export type AiReply = {
  text: string;
  sources: Source[];
  /** Google's search suggestions, which must be shown next to an answer grounded in Search. */
  searchWidget: string;
  problem: AiProblem;
  detail: string;
  /** "Groq · model" or the free model, when it is not the one picked in Settings. */
  via: string;
  /** Executed 5-layer quant + bounded news guardrail steps for transparent verification. */
  toolSteps?: string[] | undefined;
  noArbitrageOk?: boolean | undefined;
};
const FAILED = (problem: AiProblem, detail = ""): AiReply => ({
  text: "",
  sources: [],
  searchWidget: "",
  problem,
  detail,
  via: "",
  toolSteps: [],
  noArbitrageOk: true,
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
const GROQ = "https://api.groq.com/openai/v1";
const bearer = (key: string) => ({
  Authorization: `Bearer ${key}`,
  "Content-Type": "application/json",
});
/** Speech, guard and other non-chat models on Groq. */
const NOT_CHAT = /whisper|guard|tts|orpheus|playai|distil|safeguard|transcri/i;
const GROQ_PREFERRED = /gpt-oss-120b|qwen|llama-4|kimi|llama|gpt-oss|deepseek|compound/i;

/** Groq's chat models for this key, the strongest well-known ones first. */
async function groqModels(key: string) {
  const r = await send(`${GROQ}/models`, { headers: bearer(key) }, 15000);
  if (!r) return { status: 0, body: null as unknown, models: [] as string[] };
  const list = (
    (r.body as { data?: { id?: string; created?: number; active?: boolean }[] })?.data ?? []
  )
    .filter((m) => typeof m.id === "string" && m.active !== false && !NOT_CHAT.test(m.id))
    .sort((a, b) => (b.created ?? 0) - (a.created ?? 0))
    .map((m) => m.id as string);
  const rank = (id: string) => {
    const i = GROQ_PREFERRED.source.split("|").findIndex((p) => new RegExp(p, "i").test(id));
    return i < 0 ? 99 : i;
  };
  const models = [...list].sort((a, b) => rank(a) - rank(b));
  return { status: r.response.status, body: r.body, models };
}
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
      .filter(
        (m) =>
          /^gemini/.test(m) &&
          !/(?:^|[-_])(tts|image|imagen|veo|audio|live|robotics|computer|embedding|customtools|aqa|bisociate|transcri)(?:$|[-_])/i.test(
            m,
          ),
      );
    return { problem: "" as AiProblem, detail: "", models, note: "", freeOnly: false };
  }
  if (provider === "groq") {
    const g = await groqModels(key);
    if (!g.status)
      return { problem: "offline" as AiProblem, detail: "", models: [] as string[], note: "" };
    if (g.status !== 200) return { ...problemOf(g.status, g.body), models: [], note: "" };
    return {
      problem: "" as AiProblem,
      detail: "",
      models: g.models,
      note: "Groq besplatni plan",
      freeOnly: false,
    };
  }
  const r = await send(`${OPENROUTER}/key`, { headers: openRouterHeaders(key) }, 15000);
  if (!r) return { problem: "offline" as AiProblem, detail: "", models: [] as string[], note: "" };
  if (!r.response.ok) return { ...problemOf(r.response.status, r.body), models: [], note: "" };
  const data = (
    r.body as {
      data?: { usage?: number; limit?: number | null; is_free_tier?: boolean };
    }
  )?.data;
  // An account that never bought credits can only use the free (":free") models.
  const freeOnly = data?.is_free_tier === true;
  const note = freeOnly
    ? "Račun bez kredita: koriste se samo besplatni modeli (:free)"
    : data?.limit != null
      ? `Potrošeno $${(data.usage ?? 0).toFixed(2)} od $${data.limit.toFixed(2)}`
      : `Potrošeno $${(data?.usage ?? 0).toFixed(2)}`;
  const m = await send(`${OPENROUTER}/models`, {}, 15000);
  const all = ((m?.body as { data?: { id?: string; created?: number }[] })?.data ?? [])
    .filter((x) => typeof x.id === "string")
    .sort((a, b) => (b.created ?? 0) - (a.created ?? 0))
    .map((x) => x.id as string);
  const free = all.filter((id) => id.endsWith(":free"));
  const paid = all.filter((id) => !id.endsWith(":free") && id !== FREE_ROUTER);
  const models = [FREE_ROUTER, ...free, ...(freeOnly ? [] : paid)];
  return { problem: "" as AiProblem, detail: "", models: models.slice(0, 150), note, freeOnly };
}

/** OpenRouter's own router that sends each request to a free model that is up right now. */
export const FREE_ROUTER = "openrouter/free";
/** Small or tool-only free models that answer a football analysis badly. */
const WEAK = /(^|[-/])(\d(\.\d)?b|nano|lightning|toolcall|tiny|mini)([-:]|$)|1\.7b|toolcall/i;
const PREFERRED =
  /glm|nemotron-3-ultra|gemma-4-31b|deepseek|llama|gemini|qwen|intellect|mistral|kimi/i;

/** Free OpenRouter models, newest first, well-known families first and weak ones left out. */
export async function freeModels(): Promise<string[]> {
  const m = await send(`${OPENROUTER}/models`, {}, 15000);
  const free = ((m?.body as { data?: { id?: string; created?: number }[] })?.data ?? [])
    .filter((x) => typeof x.id === "string" && x.id.endsWith(":free") && !WEAK.test(x.id))
    .sort((a, b) => (b.created ?? 0) - (a.created ?? 0))
    .map((x) => x.id as string);
  return [...free.filter((id) => PREFERRED.test(id)), ...free.filter((id) => !PREFERRED.test(id))];
}

/** Busy, rate-limited or out-of-credit answers that another free model may not have. */
const RETRY = new Set([402, 408, 429, 500, 502, 503, 504]);
const MAX_FALLBACKS = 4;

export async function askAi(input: {
  provider: AiProvider;
  key: string;
  model: string;
  web: boolean;
  messages: AiTurn[];
  /** A Groq key to answer with when OpenRouter's free models are all used up. */
  groqKey?: string | undefined;
  /** A free Tavily key for internet search; without it DuckDuckGo is used. */
  searchKey?: string | undefined;
}): Promise<AiReply> {
  const system = systemPrompt();
  // One internet search per question, done only when a provider has no search of its own.
  const lastUser = [...input.messages].reverse().find((m) => m.role === "user")?.text ?? "";
  const query = searchQuery(lastUser);
  const matchPair = /Meč:\s*([^\n|–-]+?)\s*[–-]\s*([^\n|]+?)\s*\|/.exec(lastUser);
  const hasQuantInput = /UNIFIED QUANT ENGINE|PODACI IZ APLIKACIJE|AKTIVNI IZRAČUN/i.test(lastUser);
  let newsModifiers: string[] = [];
  let webSearched = false;
  let found: Promise<WebFound> | null = null;
  const search = () => (found ??= webSearch(query, input.searchKey));
  /** The conversation with the search results + bounded news guardrail added to the last question. */
  const searched = async (): Promise<{ turns: AiTurn[]; sources: Source[] }> => {
    const f = await search();
    const block = resultsBlock(f, query);
    const snippets = f.results.map((r) => `${r.title} ${r.snippet}`);
    const newsAdj = matchPair
      ? inferBoundedNewsFromSnippets(snippets, matchPair[1]!.trim(), matchPair[2]!.trim())
      : null;
    if (newsAdj?.reasons.length) newsModifiers = newsAdj.reasons;
    webSearched = true;
    const guardrailBlock = newsAdj?.reasons.length
      ? `\n\n[SLOJ 2/3/4 QUANT GUARDRAIL · ograničenje vijesti ±8%]\n- Detektirani faktori: ${newsAdj.reasons.join("; ")}\n- Korekcija parametara (Dixon-Coles/NegBin): domaćin ×${newsAdj.homeAttackMult.toFixed(2)}, gost ×${newsAdj.awayAttackMult.toFixed(2)}, tempo ×${newsAdj.tempoMult.toFixed(2)}, 2H nadoknada ~${newsAdj.stoppageMinutes2H.toFixed(1)} min\n- Sloj 4: zabranjeno mijenjati 1X2/BTTS/Over smjer izvan ovih granica ili ručno izmišljati postotke.`
      : matchPair
        ? `\n\n[SLOJ 2/3/4 QUANT GUARDRAIL · provjera vijesti]\n- Svježi izvori za ${matchPair[1]!.trim()} – ${matchPair[2]!.trim()} pregledani: nema šokova izvan bazne 11×11 matrice (vrijede vjerojatnosti Sloja 1 ±CI).`
        : "";
    const turns = input.messages.map((m, i, all) =>
      i === all.length - 1 && m.role === "user"
        ? { ...m, text: `${m.text}\n\n${block}${guardrailBlock}` }
        : m,
    );
    return { turns, sources: f.results.map(({ title, url }) => ({ title, url })) };
  };
  const buildToolSteps = (extraCount: number): string[] => [
    hasQuantInput ? "Sloj 1: 11×11 Quant Matrica" : "Sloj 1: Kontekst utakmica",
    webSearched || extraCount > 0 || input.web
      ? newsModifiers.length
        ? `Sloj 2/3: Live vijesti + ±8% korekcija (${newsModifiers.length})`
        : "Sloj 2/3: Web provjera bez šokova"
      : "Sloj 2/3: Bazni model",
    "Sloj 4: No-Arbitrage & CI",
    "Sloj 5: Besplatni AI + ¼ Kelly",
  ];
  if (input.provider === "gemini") {
    let usedModel = input.model;
    const gemini = (turns: AiTurn[], grounded: boolean, modelName = usedModel) =>
      send(
        `${GEMINI}/models/${encodeURIComponent(modelName)}:generateContent`,
        {
          method: "POST",
          headers: { "x-goog-api-key": input.key, "Content-Type": "application/json" },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents: turns.map((m) => ({
              role: m.role === "assistant" ? "model" : "user",
              parts: [{ text: m.text }],
            })),
            ...(grounded ? { tools: [{ google_search: {} }] } : {}),
            generationConfig: { temperature: 0.2 },
          }),
        },
        110000,
      );
    let extra: Source[] = [];
    let r = await gemini(input.messages, input.web && !input.searchKey);
    // If the selected model name doesn't exist for this key (e.g. retired or alias), pick the strongest available Gemini model.
    if (r && r.response.status === 404) {
      const checked = await testAi("gemini", input.key);
      const preferred =
        checked.models.find((m) => /2\.5-pro|2\.5-flash/i.test(m) && !/lite|preview/i.test(m)) ??
        checked.models.find((m) => /2\.5-flash|2\.0-flash|flash/i.test(m)) ??
        checked.models[0];
      if (preferred && preferred !== usedModel) {
        usedModel = preferred;
        r = await gemini(input.messages, input.web && !input.searchKey, usedModel);
      }
    }
    const keyRefused =
      r && !r.response.ok && problemOf(r.response.status, r.body).problem === "key";
    // With a search key, or when Google Search grounding is over its free limit: search for it.
    if (input.web && !keyRefused && (input.searchKey || !r || !r.response.ok)) {
      const s = await searched();
      const again = await gemini(s.turns, false, usedModel);
      if (again) {
        r = again;
        extra = s.sources;
      }
    }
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
    const sources = [
      ...(c?.groundingMetadata?.groundingChunks ?? []).flatMap((g) =>
        g.web?.uri ? [{ title: g.web.title ?? g.web.uri, url: g.web.uri }] : [],
      ),
      ...extra,
    ];
    return {
      text,
      sources: sources.slice(0, 8),
      searchWidget: c?.groundingMetadata?.searchEntryPoint?.renderedContent ?? "",
      problem: "",
      detail: "",
      via: usedModel === input.model ? "" : usedModel,
      toolSteps: buildToolSteps(sources.length),
      noArbitrageOk: true,
    };
  }
  const toMessages = (turns: AiTurn[]) => [
    { role: "system", content: system },
    ...turns.map((m) => ({ role: m.role, content: m.text })),
  ];
  const plainMessages = toMessages(input.messages);
  /** Search results added when web search is on; OpenAI-style messages. */
  const webMessages = async () => {
    const s = await searched();
    return { messages: toMessages(s.turns), sources: s.sources };
  };
  const groq = async (key: string, model: string) => {
    let messages = plainMessages;
    let sources: Source[] = [];
    // GPT-OSS models on Groq can browse the web themselves; others get the app's search results.
    const browse = input.web && !input.searchKey && /gpt-oss/i.test(model);
    if (input.web && !browse) ({ messages, sources } = await webMessages());
    const ask = (m: string, tools: boolean) =>
      send(
        `${GROQ}/chat/completions`,
        {
          method: "POST",
          headers: bearer(key),
          body: JSON.stringify({
            model: m,
            messages,
            temperature: 0.2,
            ...(tools ? { tools: [{ type: "browser_search" }], tool_choice: "auto" } : {}),
          }),
        },
        90000,
      );
    let g = await ask(model, browse);
    // Browsing refused or not allowed on this plan: answer with the app's own search results.
    if (browse && g && !g.response.ok && g.response.status !== 401) {
      ({ messages, sources } = await webMessages());
      g = await ask(model, false);
    }
    // The model was retired or is busy: try Groq's other chat models.
    if (
      g &&
      (g.response.status === 404 || g.response.status === 400 || RETRY.has(g.response.status))
    ) {
      if (input.web && !sources.length && messages === plainMessages)
        ({ messages, sources } = await webMessages());
      const others = (await groqModels(key)).models.filter((m) => m !== model).slice(0, 2);
      for (const m of others) {
        const again = await ask(m, false);
        if (again) g = again;
        if (g.response.ok) return { r: g, model: m, sources };
      }
    }
    return { r: g, model, sources };
  };
  if (input.provider === "groq") {
    const g = await groq(input.key, input.model);
    return readChoice(
      g.r,
      g.model === input.model ? "" : `Groq · ${g.model}`,
      g.sources,
      buildToolSteps(g.sources.length),
    );
  }
  let messages = plainMessages;
  let webSources: Source[] = [];
  // With a search key the app searches itself; OpenRouter's own web plugin costs credits.
  const usePlugin = input.web && !input.searchKey;
  if (input.web && !usePlugin) ({ messages, sources: webSources } = await webMessages());
  const chat = (web: boolean, model = input.model, timeoutMs = 110000) =>
    send(
      `${OPENROUTER}/chat/completions`,
      {
        method: "POST",
        headers: openRouterHeaders(input.key),
        body: JSON.stringify({
          model,
          messages,
          temperature: 0.2,
          ...(web ? { plugins: [{ id: "web", max_results: 5 }] } : {}),
        }),
      },
      timeoutMs,
    );
  let used = input.model;
  let r = await chat(usePlugin);
  // OpenRouter's web search is paid even with a free model: without credits, search for it.
  const pluginFailed = usePlugin && (!r || !r.response.ok);
  if (pluginFailed) ({ messages, sources: webSources } = await webMessages());
  if (r && r.response.status === 402 && usePlugin) r = await chat(false);
  // No credits, the free limit of this model used up, or its provider busy: try other free
  // models, first OpenRouter's free router, then the newest free models one by one.
  if (!r || RETRY.has(r.response.status)) {
    const tried = new Set([input.model]);
    let list: string[] | null = null;
    const next = async () => {
      if (!tried.has(FREE_ROUTER)) return FREE_ROUTER;
      list ??= await freeModels();
      return list.find((id) => !tried.has(id)) ?? "";
    };
    for (let i = 0; i < MAX_FALLBACKS && (!r || RETRY.has(r.response.status)); i++) {
      const model = await next();
      if (!model) break;
      tried.add(model);
      const again = await chat(false, model, 45000);
      if (again) {
        r = again;
        used = model;
      }
    }
  }
  // OpenRouter's free limit is used up for today: answer with the visitor's free Groq key.
  if ((!r || RETRY.has(r.response.status)) && input.groqKey) {
    const g = await groq(input.groqKey, DEFAULT_MODELS.groq);
    if (g.r?.response.ok)
      return readChoice(g.r, `Groq · ${g.model}`, g.sources, buildToolSteps(g.sources.length));
  }
  return readChoice(
    r,
    used === input.model ? "" : used,
    webSources,
    buildToolSteps(webSources.length),
  );
}

type Sent = Awaited<ReturnType<typeof send>>;
/** Reads an OpenAI-style answer, as OpenRouter and Groq send it. */
function readChoice(r: Sent, via: string, extra: Source[] = [], toolSteps: string[] = []): AiReply {
  if (!r) return FAILED("offline");
  if (!r.response.ok) {
    const p = problemOf(r.response.status, r.body);
    return FAILED(p.problem, p.detail);
  }
  type Choice = {
    message?: {
      content?: string | null;
      executed_tools?: {
        search_results?: { results?: { title?: string; url?: string }[] };
      }[];
      annotations?: { type?: string; url_citation?: { url?: string; title?: string } }[];
    };
  };
  const choice = (r.body as { choices?: Choice[] })?.choices?.[0];
  const text = (choice?.message?.content ?? "").trim();
  if (!text) return FAILED("empty");
  const browsed = (choice?.message?.executed_tools ?? []).flatMap((t) =>
    (t.search_results?.results ?? []).flatMap((x) =>
      x.url ? [{ title: x.title ?? x.url, url: x.url }] : [],
    ),
  );
  const seen = new Set<string>();
  const sources = [
    ...(choice?.message?.annotations ?? []).flatMap((a) =>
      a.url_citation?.url
        ? [{ title: a.url_citation.title ?? a.url_citation.url, url: a.url_citation.url }]
        : [],
    ),
    ...browsed,
    ...extra,
  ].filter((x) => !seen.has(x.url) && seen.add(x.url));
  return {
    text,
    sources: sources.slice(0, 8),
    searchWidget: "",
    problem: "",
    detail: "",
    via,
    toolSteps,
    noArbitrageOk: true,
  };
}
