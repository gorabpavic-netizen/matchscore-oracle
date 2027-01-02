import { GoogleGenAI } from "@google/genai";
import type { GgLangCode } from "./ggPredictEngine";

export type GgAiModelReport = {
  id: "gemini-helium" | "gemini-4-hydrogen" | "gemini-3.5-flash-lite";
  label: string;
  roleHr: string;
  roleEn: string;
  status: "ok" | "error";
  winnerPick?: "1" | "X" | "2";
  bttsPick?: "YES" | "NO";
  ou25Pick?: "OVER" | "UNDER";
  exactScore?: string;
  confidence?: number;
  reasoning?: string;
  keyRisk?: string;
  error?: string;
};

export type GgConsensusResponse = {
  ok: boolean;
  missingKey?: boolean;
  models: GgAiModelReport[];
  generatedAt: string;
};

export type GgSlipMatch = {
  home: string;
  away: string;
  league: string;
  market: string;
  selection: string;
  odd: number | null;
  riskLevel: "low" | "medium" | "high";
  modelNote: string;
};

export type GgSlipScanResponse = {
  ok: boolean;
  missingKey?: boolean;
  modelUsed?: string;
  matches: GgSlipMatch[];
  combinedOdd: number | null;
  overallRisk: "low" | "medium" | "high";
  summary: string;
  warning: string;
  error?: string;
};

export type GgBasketballGame = {
  id: string;
  home: string;
  away: string;
  homeAbbr: string;
  awayAbbr: string;
  homeScore: number;
  awayScore: number;
  homeRecord: string;
  awayRecord: string;
  status: "live" | "scheduled" | "final";
  clock: string;
  detail: string;
  kickoff: string;
  spread?: string;
  totalLine?: string;
};

export type GgBasketballResponse = {
  ok: boolean;
  games: GgBasketballGame[];
  fetchedAt: string;
  error?: string;
};

const LANG_NAME: Record<GgLangCode, string> = {
  hr: "Croatian (hrvatski)",
  en: "English",
  de: "German (Deutsch)",
  es: "Spanish (Español)",
  fr: "French (Français)",
  it: "Italian (Italiano)",
};

type FreeSlotMeta = {
  id: "gemini-helium" | "gemini-4-hydrogen" | "gemini-3.5-flash-lite";
  label: string;
  roleHr: string;
  roleEn: string;
  attempts: Array<{
    model: string;
    display: string;
    thinking: "minimal" | "low";
    timeoutMs: number;
  }>;
};

const MODEL_META: FreeSlotMeta[] = [
  {
    id: "gemini-helium",
    label: "Gemini Helium",
    roleHr: "Statistika, forma i kontekst",
    roleEn: "Stats, form & context",
    attempts: [
      { model: "gemini-helium", display: "Gemini Helium", thinking: "minimal", timeoutMs: 6_000 },
      {
        model: "gemini-3-flash-preview",
        display: "Gemini 3 Flash",
        thinking: "minimal",
        timeoutMs: 14_000,
      },
      {
        model: "gemini-3.5-flash-lite",
        display: "Gemini 3.5 Flash Lite",
        thinking: "minimal",
        timeoutMs: 12_000,
      },
    ],
  },
  {
    id: "gemini-4-hydrogen",
    label: "Gemini 4 Hydrogen",
    roleHr: "Duboka taktička i rizik analiza",
    roleEn: "Tactical & risk critique",
    attempts: [
      {
        model: "gemini-4-hydrogen",
        display: "Gemini 4 Hydrogen",
        thinking: "low",
        timeoutMs: 7_000,
      },
      {
        model: "gemini-3-flash-preview",
        display: "Gemini 3 Flash",
        thinking: "low",
        timeoutMs: 14_000,
      },
      {
        model: "gemini-3.5-flash-lite",
        display: "Gemini 3.5 Flash Lite",
        thinking: "minimal",
        timeoutMs: 12_000,
      },
    ],
  },
  {
    id: "gemini-3.5-flash-lite",
    label: "Gemini 3.5 Flash Lite",
    roleHr: "Brzi tržišni konsenzus",
    roleEn: "Fast market consensus",
    attempts: [
      {
        model: "gemini-3.5-flash-lite",
        display: "Gemini 3.5 Flash Lite",
        thinking: "minimal",
        timeoutMs: 10_000,
      },
      {
        model: "gemini-3-flash-preview",
        display: "Gemini 3 Flash",
        thinking: "minimal",
        timeoutMs: 12_000,
      },
    ],
  },
];

function getGeminiClient(userApiKey?: string): GoogleGenAI | null {
  const serverKey = process.env["GEMINI_API_KEY"]?.trim() || process.env["GOOGLE_API_KEY"]?.trim();
  const fallbackKey = userApiKey?.trim();
  const safeFallback = fallbackKey && /^[\w.-]{20,300}$/.test(fallbackKey) ? fallbackKey : "";
  const apiKey = serverKey || safeFallback;
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: 15_000,
      retryOptions: { attempts: 1 },
      headers: { "User-Agent": "aistudio-build" },
    },
  });
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise.finally(() => {
      if (timer) clearTimeout(timer);
    }),
    new Promise<T>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s.`)),
        ms,
      );
    }),
  ]);
}

function formatUpstreamError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (/timed out/i.test(msg)) {
    return "Model response took too long (timeout). Please retry shortly.";
  }
  if (/429|RESOURCE_EXHAUSTED/i.test(msg)) {
    return "Quota limit reached (429). Try again shortly or configure another key in Settings.";
  }
  if (/403|PERMISSION_DENIED|API_KEY_INVALID/i.test(msg)) {
    return "API key rejected. Check GEMINI_API_KEY in Settings > Secrets or Postavke > AI.";
  }
  if (/404|NOT_FOUND/i.test(msg)) {
    return "Selected model endpoint is temporarily unavailable.";
  }
  return msg.slice(0, 180) || "Upstream AI request failed.";
}

const CONSENSUS_SCHEMA = {
  type: "object",
  properties: {
    winnerPick: { type: "string", enum: ["1", "X", "2"] },
    bttsPick: { type: "string", enum: ["YES", "NO"] },
    ou25Pick: { type: "string", enum: ["OVER", "UNDER"] },
    exactScore: { type: "string" },
    confidence: { type: "number" },
    reasoning: { type: "string" },
    keyRisk: { type: "string" },
  },
  required: [
    "winnerPick",
    "bttsPick",
    "ou25Pick",
    "exactScore",
    "confidence",
    "reasoning",
    "keyRisk",
  ],
};

const SLIP_SCHEMA = {
  type: "object",
  properties: {
    matches: {
      type: "array",
      items: {
        type: "object",
        properties: {
          home: { type: "string" },
          away: { type: "string" },
          league: { type: "string" },
          market: { type: "string" },
          selection: { type: "string" },
          odd: { type: "number" },
          riskLevel: { type: "string", enum: ["low", "medium", "high"] },
          modelNote: { type: "string" },
        },
        required: ["home", "away", "league", "market", "selection", "riskLevel", "modelNote"],
      },
    },
    overallRisk: { type: "string", enum: ["low", "medium", "high"] },
    summary: { type: "string" },
    warning: { type: "string" },
  },
  required: ["matches", "overallRisk", "summary", "warning"],
};

export type GgConsensusInput = {
  home: string;
  away: string;
  league: string;
  kickoff: string;
  lang: GgLangCode;
  lambdaHome: number;
  lambdaAway: number;
  probHome: number;
  probDraw: number;
  probAway: number;
  bttsYes: number;
  over25: number;
  homeForm?: string | undefined;
  awayForm?: string | undefined;
  homeRecord?: string | undefined;
  awayRecord?: string | undefined;
  h2h?: string | undefined;
  bookOdds?:
    | {
        home?: number | undefined;
        draw?: number | undefined;
        away?: number | undefined;
        over25?: number | undefined;
        bttsYes?: number | undefined;
      }
    | undefined;
  userApiKey?: string | undefined;
};

/** Runs 3 latest free-tier Gemini models concurrently for independent match consensus. */
export async function runGgAiConsensus(input: GgConsensusInput): Promise<GgConsensusResponse> {
  const ai = getGeminiClient(input.userApiKey);
  const generatedAt = new Date().toISOString();
  if (!ai) {
    return {
      ok: false,
      missingKey: true,
      generatedAt,
      models: MODEL_META.map((m) => ({
        id: m.id,
        label: m.label,
        roleHr: m.roleHr,
        roleEn: m.roleEn,
        status: "error",
        error: "GEMINI_API_KEY is not configured on the server or in Settings > AI.",
      })),
    };
  }

  const outLang = LANG_NAME[input.lang] ?? "Croatian (hrvatski)";
  const matchContext = [
    `Match: ${input.home} vs ${input.away}`,
    `League: ${input.league} | Kickoff: ${input.kickoff}`,
    `GG AI Core model baseline -> lambda ${input.lambdaHome.toFixed(2)}:${input.lambdaAway.toFixed(2)}, 1X2: ${(input.probHome * 100).toFixed(1)}% / ${(input.probDraw * 100).toFixed(1)}% / ${(input.probAway * 100).toFixed(1)}%, BTTS Yes: ${(input.bttsYes * 100).toFixed(1)}%, Over 2.5: ${(input.over25 * 100).toFixed(1)}%`,
    input.homeForm ? `Home form: ${input.homeForm}` : null,
    input.awayForm ? `Away form: ${input.awayForm}` : null,
    input.homeRecord ? `Home record: ${input.homeRecord}` : null,
    input.awayRecord ? `Away record: ${input.awayRecord}` : null,
    input.h2h ? `Recent H2H: ${input.h2h}` : null,
    input.bookOdds
      ? `Real bookmaker odds: ${JSON.stringify(input.bookOdds)}`
      : "No verified bookmaker odds attached.",
  ]
    .filter(Boolean)
    .join("\n");

  const results = await Promise.allSettled(
    MODEL_META.map(async (meta): Promise<GgAiModelReport> => {
      let lastErr: unknown = null;
      for (const attempt of meta.attempts) {
        try {
          const interaction = await withTimeout(
            ai.interactions.create({
              model: attempt.model,
              system_instruction: `You are ${meta.label}, an independent football statistical analyst specializing in: ${meta.roleEn}. Analyze the fixture strictly based on the provided data and football logic. Never promise guaranteed wins. Write "reasoning" (2 concise sentences) and "keyRisk" (1 concise sentence) in ${outLang}. Return confidence as an integer 30-90.`,
              input: matchContext,
              generation_config: { thinking_level: attempt.thinking },
              response_format: {
                type: "text",
                mime_type: "application/json",
                schema: CONSENSUS_SCHEMA,
              },
              store: false,
            }),
            attempt.timeoutMs,
            attempt.display,
          );

          const raw = interaction.output_text?.trim() ?? "";
          if (!raw) throw new Error("Empty model output");
          const parsed = JSON.parse(raw) as {
            winnerPick: "1" | "X" | "2";
            bttsPick: "YES" | "NO";
            ou25Pick: "OVER" | "UNDER";
            exactScore: string;
            confidence: number;
            reasoning: string;
            keyRisk: string;
          };
          const usedFallback = attempt.model !== meta.id;
          return {
            id: meta.id,
            label: usedFallback ? `${meta.label} (${attempt.display})` : meta.label,
            roleHr: meta.roleHr,
            roleEn: meta.roleEn,
            status: "ok",
            winnerPick: parsed.winnerPick,
            bttsPick: parsed.bttsPick,
            ou25Pick: parsed.ou25Pick,
            exactScore: String(parsed.exactScore || "1-1").slice(0, 12),
            confidence: Math.max(20, Math.min(95, Math.round(Number(parsed.confidence) || 60))),
            reasoning: String(parsed.reasoning || "").slice(0, 500),
            keyRisk: String(parsed.keyRisk || "").slice(0, 300),
          };
        } catch (err) {
          lastErr = err;
        }
      }
      throw lastErr instanceof Error ? lastErr : new Error(String(lastErr ?? "Model failed"));
    }),
  );

  const models: GgAiModelReport[] = results.map((r, i) => {
    const meta = MODEL_META[i]!;
    if (r.status === "fulfilled") return r.value;
    return {
      id: meta.id,
      label: meta.label,
      roleHr: meta.roleHr,
      roleEn: meta.roleEn,
      status: "error",
      error: formatUpstreamError(r.reason),
    };
  });

  return {
    ok: models.some((m) => m.status === "ok"),
    models,
    generatedAt,
  };
}

/** Multimodal AI Bet Studio screenshot / betting-slip scanner using free gemini-helium. */
export async function scanBetSlipImage(input: {
  imageBase64: string;
  mimeType: "image/png" | "image/jpeg" | "image/webp";
  lang: GgLangCode;
  userApiKey?: string | undefined;
}): Promise<GgSlipScanResponse> {
  const ai = getGeminiClient(input.userApiKey);
  if (!ai) {
    return {
      ok: false,
      missingKey: true,
      matches: [],
      combinedOdd: null,
      overallRisk: "high",
      summary: "",
      warning: "",
      error: "GEMINI_API_KEY is not configured on the server or in Settings > AI.",
    };
  }

  // Strip optional data URL prefix safely and validate decoded size (max 4 MB)
  const cleanB64 = input.imageBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, "").trim();
  if (!cleanB64) {
    return {
      ok: false,
      matches: [],
      combinedOdd: null,
      overallRisk: "high",
      summary: "",
      warning: "",
      error: "Image payload is empty.",
    };
  }
  const approxBytes = Math.floor((cleanB64.length * 3) / 4);
  if (approxBytes > 4 * 1024 * 1024) {
    return {
      ok: false,
      matches: [],
      combinedOdd: null,
      overallRisk: "high",
      summary: "",
      warning: "",
      error: "Image is too large (max 4 MB).",
    };
  }

  const outLang = LANG_NAME[input.lang] ?? "Croatian (hrvatski)";
  const slipModels: Array<{ model: string; display: string; timeoutMs: number }> = [
    { model: "gemini-helium", display: "Gemini Helium", timeoutMs: 5_500 },
    { model: "gemini-3-flash-preview", display: "Gemini 3 Flash", timeoutMs: 16_000 },
    { model: "gemini-3.5-flash-lite", display: "Gemini 3.5 Flash Lite", timeoutMs: 15_000 },
  ];

  let lastErr: unknown = null;
  for (const candidate of slipModels) {
    try {
      const interaction = await withTimeout(
        ai.interactions.create({
          model: candidate.model,
          system_instruction: `You are an expert sports-betting slip analyst. Extract every visible match, league (or "Unknown"), market, selection, and decimal odd (omit odd or use 0 if unreadable) from the uploaded screenshot. Assess risk realistically (multi-leg accumulators compound variance quickly). Write "modelNote", "summary", and "warning" strictly in ${outLang}. If no matches or odds are visible on the image, return an empty matches array and explain clearly in summary.`,
          input: [
            {
              type: "image",
              mime_type: input.mimeType,
              data: cleanB64,
            },
            {
              type: "text",
              text: "Extract all fixtures/selections from this betting slip or match list screenshot and evaluate overall slip risk honestly.",
            },
          ],
          generation_config: { thinking_level: "minimal" },
          response_format: {
            type: "text",
            mime_type: "application/json",
            schema: SLIP_SCHEMA,
          },
          store: false,
        }),
        candidate.timeoutMs,
        candidate.display,
      );

      const raw = interaction.output_text?.trim() ?? "";
      if (!raw) throw new Error("Empty model response");
      const parsed = JSON.parse(raw) as {
        matches: Array<{
          home: string;
          away: string;
          league: string;
          market: string;
          selection: string;
          odd?: number;
          riskLevel: "low" | "medium" | "high";
          modelNote: string;
        }>;
        overallRisk: "low" | "medium" | "high";
        summary: string;
        warning: string;
      };

      const matches: GgSlipMatch[] = (parsed.matches ?? []).slice(0, 25).map((m) => ({
        home: String(m.home || "").slice(0, 80),
        away: String(m.away || "").slice(0, 80),
        league: String(m.league || "").slice(0, 80),
        market: String(m.market || "").slice(0, 60),
        selection: String(m.selection || "").slice(0, 60),
        odd:
          typeof m.odd === "number" && Number.isFinite(m.odd) && m.odd > 1.01
            ? Math.round(m.odd * 100) / 100
            : null,
        riskLevel: m.riskLevel === "low" || m.riskLevel === "medium" ? m.riskLevel : "high",
        modelNote: String(m.modelNote || "").slice(0, 260),
      }));

      const validOdds = matches.map((m) => m.odd).filter((o): o is number => o !== null);
      const combinedOdd =
        validOdds.length > 0 && validOdds.length === matches.length
          ? Math.round(validOdds.reduce((a, b) => a * b, 1) * 100) / 100
          : null;

      return {
        ok: true,
        modelUsed: candidate.display,
        matches,
        combinedOdd,
        overallRisk:
          parsed.overallRisk === "low" || parsed.overallRisk === "medium"
            ? parsed.overallRisk
            : "high",
        summary: String(parsed.summary || "").slice(0, 600),
        warning: String(parsed.warning || "").slice(0, 400),
      };
    } catch (err) {
      lastErr = err;
    }
  }

  return {
    ok: false,
    matches: [],
    combinedOdd: null,
    overallRisk: "high",
    summary: "",
    warning: "",
    error: formatUpstreamError(lastErr),
  };
}

let nbaCache: { data: GgBasketballResponse; expires: number } | null = null;

/** Public, free ESPN NBA scoreboard feed for Live Basketball Intelligence. */
export async function fetchGgBasketballBoard(): Promise<GgBasketballResponse> {
  if (nbaCache && nbaCache.expires > Date.now()) return nbaCache.data;
  const fetchedAt = new Date().toISOString();
  try {
    const r = await fetch(
      "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard",
      {
        signal: AbortSignal.timeout(9_000),
        headers: { Accept: "application/json", "User-Agent": "ScoreOracle-GGPredict/1.0" },
      },
    );
    if (!r.ok) throw new Error(`ESPN NBA HTTP ${r.status}`);
    const json = (await r.json()) as { events?: unknown[] };
    const events = Array.isArray(json.events) ? json.events : [];
    const games: GgBasketballGame[] = [];

    for (const rawEv of events.slice(0, 20)) {
      const ev = rawEv as Record<string, unknown>;
      const comps = Array.isArray(ev["competitions"]) ? ev["competitions"] : [];
      const comp = (comps[0] ?? {}) as Record<string, unknown>;
      const competitors = Array.isArray(comp["competitors"]) ? comp["competitors"] : [];
      const homeObj = competitors.find(
        (c) => (c as Record<string, unknown>)["homeAway"] === "home",
      ) as Record<string, unknown> | undefined;
      const awayObj = competitors.find(
        (c) => (c as Record<string, unknown>)["homeAway"] === "away",
      ) as Record<string, unknown> | undefined;
      if (!homeObj || !awayObj) continue;

      const hTeam = (homeObj["team"] ?? {}) as Record<string, unknown>;
      const aTeam = (awayObj["team"] ?? {}) as Record<string, unknown>;
      const statusObj = (comp["status"] ?? {}) as Record<string, unknown>;
      const statusType = (statusObj["type"] ?? {}) as Record<string, unknown>;
      const state = String(statusType["state"] ?? "pre");
      const status: GgBasketballGame["status"] =
        state === "in" ? "live" : state === "post" ? "final" : "scheduled";

      const oddsArr = Array.isArray(comp["odds"]) ? comp["odds"] : [];
      const firstOdd = (oddsArr[0] ?? {}) as Record<string, unknown>;
      const hRecs = Array.isArray(homeObj["records"]) ? homeObj["records"] : [];
      const aRecs = Array.isArray(awayObj["records"]) ? awayObj["records"] : [];

      games.push({
        id: String(ev["id"] ?? ""),
        home: String(hTeam["displayName"] ?? hTeam["name"] ?? "Home"),
        away: String(aTeam["displayName"] ?? aTeam["name"] ?? "Away"),
        homeAbbr: String(hTeam["abbreviation"] ?? "HOM"),
        awayAbbr: String(aTeam["abbreviation"] ?? "AWY"),
        homeScore: Number(homeObj["score"] ?? 0) || 0,
        awayScore: Number(awayObj["score"] ?? 0) || 0,
        homeRecord: String((hRecs[0] as Record<string, unknown> | undefined)?.["summary"] ?? ""),
        awayRecord: String((aRecs[0] as Record<string, unknown> | undefined)?.["summary"] ?? ""),
        status,
        clock: String(statusObj["displayClock"] ?? ""),
        detail: String(statusType["shortDetail"] ?? statusType["detail"] ?? ""),
        kickoff: String(ev["date"] ?? ""),
        ...(typeof firstOdd["details"] === "string" ? { spread: firstOdd["details"] } : {}),
        ...(typeof firstOdd["overUnder"] === "number"
          ? { totalLine: `O/U ${firstOdd["overUnder"]}` }
          : {}),
      });
    }

    const res: GgBasketballResponse = { ok: true, games, fetchedAt };
    nbaCache = { data: res, expires: Date.now() + 30_000 };
    return res;
  } catch (err) {
    return {
      ok: false,
      games: [],
      fetchedAt,
      error: err instanceof Error ? err.message : "Failed to load NBA scoreboard.",
    };
  }
}
