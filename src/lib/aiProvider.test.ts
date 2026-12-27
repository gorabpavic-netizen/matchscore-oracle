import { afterEach, describe, expect, it, vi } from "vitest";
import { keyMismatch } from "./aiAssistant";
import { askAi, testAi } from "./aiAssistant.server";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const msg = [{ role: "user" as const, text: "Dinamo – Hajduk?" }];

afterEach(() => vi.unstubAllGlobals());

describe("AI provider", () => {
  it("flags a key pasted under the wrong provider", () => {
    expect(keyMismatch("gemini", "sk-or-v1-abcdefghijklmnopqrstuvwxyz", true)).toContain(
      "OpenRouter",
    );
    expect(keyMismatch("openrouter", "AIzaSyAbcdefghijklmnopqrstuvwxyz", true)).toContain("Google");
    expect(keyMismatch("gemini", "AIzaSyAbcdefghijklmnopqrstuvwxyz", true)).toBe("");
  });

  it("Gemini never calls OpenRouter", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
      json(200, { candidates: [{ content: { parts: [{ text: "2-1" }] } }] }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const r = await askAi({
      provider: "gemini",
      key: "k",
      model: "gemini-x",
      web: true,
      messages: msg,
    });
    expect(r.text).toBe("2-1");
    expect(String(fetchMock.mock.calls[0]![0])).toContain("generativelanguage.googleapis.com");
  });

  it("OpenRouter without credits searches the internet itself instead of the paid plugin", async () => {
    const ddg =
      '<div class="result results_links"><a rel="nofollow" class="result__a" href="https://example.com/m">Dinamo – Hajduk kvote</a><a class="result__snippet" href="x">GG 1.95, NG 1.80</a></div>';
    let chats = 0;
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url.includes("duckduckgo")) return new Response(ddg, { status: 200 });
      chats++;
      return chats === 1
        ? json(402, { error: { message: "Insufficient credits." } })
        : json(200, { choices: [{ message: { content: "1-1" } }] });
    });
    vi.stubGlobal("fetch", fetchMock);
    const r = await askAi({
      provider: "openrouter",
      key: "k",
      model: "m:free",
      web: true,
      messages: msg,
    });
    expect(r.text).toBe("1-1");
    expect(r.sources[0]?.url).toBe("https://example.com/m");
    const last = fetchMock.mock.calls.at(-1)!;
    const body = JSON.parse(String((last[1] as RequestInit).body));
    expect(body.plugins).toBeUndefined();
    expect(body.messages.at(-1).content).toContain("REZULTATI S INTERNETA");
    expect(body.messages.at(-1).content).toContain("GG 1.95");
  });

  it("with a Tavily key every provider gets search results, without Groq browsing", async () => {
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) =>
      url.includes("tavily")
        ? json(200, { results: [{ title: "Odds", url: "https://o.com", content: "BTTS 2.10" }] })
        : json(200, { choices: [{ message: { content: "ok" } }] }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const r = await askAi({
      provider: "groq",
      key: "k",
      model: "openai/gpt-oss-120b",
      web: true,
      searchKey: "tvly-abcdefghijklmnopqrstuvwxyz",
      messages: msg,
    });
    expect(r.text).toBe("ok");
    const chat = fetchMock.mock.calls.find((c) => String(c[0]).includes("groq"))!;
    const body = JSON.parse(String((chat[1] as RequestInit).body));
    expect(body.tools).toBeUndefined();
    expect(body.messages.at(-1).content).toContain("BTTS 2.10");
  });

  it("Groq GPT-OSS browses the web itself and falls back to the app's search", async () => {
    let groqCalls = 0;
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url.includes("duckduckgo")) return new Response("<html></html>", { status: 200 });
      groqCalls++;
      return groqCalls === 1
        ? json(400, { error: { message: "browser_search not available" } })
        : json(200, { choices: [{ message: { content: "2-0" } }] });
    });
    vi.stubGlobal("fetch", fetchMock);
    const r = await askAi({
      provider: "groq",
      key: "k",
      model: "openai/gpt-oss-120b",
      web: true,
      messages: msg,
    });
    expect(r.text).toBe("2-0");
    const first = JSON.parse(String((fetchMock.mock.calls[0]![1] as RequestInit).body));
    expect(first.tools).toEqual([{ type: "browser_search" }]);
  });

  it("offers only free models to an account that never bought credits", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(json(200, { data: { usage: 0, limit: null, is_free_tier: true } }))
        .mockResolvedValueOnce(
          json(200, {
            data: [
              { id: "paid/model", created: 2 },
              { id: "google/gemma:free", created: 1 },
            ],
          }),
        ),
    );
    const r = await testAi("openrouter", "k");
    expect(r.freeOnly).toBe(true);
    expect(r.models).toEqual(["openrouter/free", "google/gemma:free"]);
  });

  it("falls back to the free router when a paid model has no credits", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(402, { error: { message: "Insufficient credits." } }))
      .mockResolvedValueOnce(json(200, { choices: [{ message: { content: "2-0" } }] }));
    vi.stubGlobal("fetch", fetchMock);
    const r = await askAi({
      provider: "openrouter",
      key: "k",
      model: "paid/m",
      web: false,
      messages: msg,
    });
    expect(r.text).toBe("2-0");
    const last = JSON.parse(String((fetchMock.mock.calls[1]![1] as RequestInit).body));
    expect(last.model).toBe("openrouter/free");
  });

  it("tries other free models when the free limit is used up", async () => {
    const limited = () => json(429, { error: { message: "Provider returned error" } });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(limited())
      .mockResolvedValueOnce(limited())
      .mockResolvedValueOnce(
        json(200, {
          data: [
            { id: "liquid/lfm-3-1.7b:free", created: 9 },
            { id: "z-ai/glm-5.3:free", created: 5 },
            { id: "m:free", created: 3 },
          ],
        }),
      )
      .mockResolvedValueOnce(json(200, { choices: [{ message: { content: "3-1" } }] }));
    vi.stubGlobal("fetch", fetchMock);
    const r = await askAi({
      provider: "openrouter",
      key: "k",
      model: "m:free",
      web: false,
      messages: msg,
    });
    expect(r.text).toBe("3-1");
    const models = fetchMock.mock.calls
      .map((c) => (c[1] as RequestInit | undefined)?.body)
      .filter(Boolean)
      .map((b) => JSON.parse(String(b)).model);
    expect(models).toEqual(["m:free", "openrouter/free", "z-ai/glm-5.3:free"]);
  });

  it("explains when every free model is busy", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.endsWith("/models")
          ? json(200, { data: [] })
          : json(429, { error: { message: "Provider returned error" } }),
      ),
    );
    const r = await askAi({
      provider: "openrouter",
      key: "k",
      model: "m:free",
      web: false,
      messages: msg,
    });
    expect(r.problem).toBe("quota");
  });

  it("flags a Groq key under another provider", () => {
    expect(keyMismatch("openrouter", "gsk_abcdefghijklmnopqrstuvwxyz", true)).toContain("Groq");
    expect(keyMismatch("groq", "gsk_abcdefghijklmnopqrstuvwxyz", true)).toBe("");
  });

  it("Groq answers on its own endpoint", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
      json(200, { choices: [{ message: { content: "1-0" } }] }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const r = await askAi({
      provider: "groq",
      key: "gsk_k",
      model: "openai/gpt-oss-120b",
      web: true,
      messages: msg,
    });
    expect(r.text).toBe("1-0");
    expect(String(fetchMock.mock.calls[0]![0])).toContain("api.groq.com");
    expect(r.via).toBe("");
  });

  it("lists only Groq chat models", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        json(200, {
          data: [
            { id: "whisper-large-v3", created: 9 },
            { id: "qwen/qwen3.8-27b", created: 8 },
            { id: "openai/gpt-oss-120b", created: 5 },
          ],
        }),
      ),
    );
    const r = await testAi("groq", "gsk_k");
    expect(r.models).toEqual(["openai/gpt-oss-120b", "qwen/qwen3.8-27b"]);
  });

  it("switches to Groq when OpenRouter's free limit is used up", async () => {
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url.includes("api.groq.com"))
        return json(200, { choices: [{ message: { content: "2-2" } }] });
      if (url.endsWith("/models")) return json(200, { data: [] });
      return json(429, { error: { message: "Rate limit exceeded: free-models-per-day" } });
    });
    vi.stubGlobal("fetch", fetchMock);
    const r = await askAi({
      provider: "openrouter",
      key: "sk-or-k",
      model: "m:free",
      web: false,
      messages: msg,
      groqKey: "gsk_k",
    });
    expect(r.text).toBe("2-2");
    expect(r.via).toBe("Groq · openai/gpt-oss-120b");
    const groqCall = fetchMock.mock.calls.find((c) => String(c[0]).includes("api.groq.com"))!;
    expect((groqCall[1]!.headers as Record<string, string>)["Authorization"]).toBe("Bearer gsk_k");
  });

  it("without a Groq key it still explains the used-up limit", async () => {
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) =>
      url.endsWith("/models")
        ? json(200, { data: [] })
        : json(429, { error: { message: "Rate limit exceeded" } }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const r = await askAi({
      provider: "openrouter",
      key: "sk-or-k",
      model: "m:free",
      web: false,
      messages: msg,
    });
    expect(r.problem).toBe("quota");
    expect(fetchMock.mock.calls.some((c) => String(c[0]).includes("groq"))).toBe(false);
  });
});
