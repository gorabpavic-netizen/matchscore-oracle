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

  it("OpenRouter without credits retries without paid web search", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(402, { error: { message: "Insufficient credits." } }))
      .mockResolvedValueOnce(json(200, { choices: [{ message: { content: "1-1" } }] }));
    vi.stubGlobal("fetch", fetchMock);
    const r = await askAi({
      provider: "openrouter",
      key: "k",
      model: "m:free",
      web: true,
      messages: msg,
    });
    expect(r.text).toBe("1-1");
    const second = JSON.parse(String((fetchMock.mock.calls[1]![1] as RequestInit).body));
    expect(second.plugins).toBeUndefined();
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
    expect(r.models).toEqual(["google/gemma:free"]);
  });

  it("falls back to a free model when a paid one has no credits", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(402, { error: { message: "Insufficient credits." } }))
      .mockResolvedValueOnce(
        json(200, { data: [{ id: "deepseek/deepseek-chat:free", created: 1 }] }),
      )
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
    const last = JSON.parse(String((fetchMock.mock.calls[2]![1] as RequestInit).body));
    expect(last.model).toBe("deepseek/deepseek-chat:free");
  });
});
