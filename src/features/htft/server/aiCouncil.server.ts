import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import {
  ALL_HTFT_CODES,
  type AiCouncilReport,
  type HtFtCode,
  type HtFtMatchRecord,
  type HtFtPrediction,
} from "../model/types";
import { getCouncilByEventId, saveCouncilReport } from "./db.server";

const MODEL_STATISTICIAN = "gemini-3.8-flash";
const MODEL_SKEPTIC = "gemini-3.5-flash-lite";
const MODEL_JUDGE = "gemini-helium";

const FALLBACK_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-flash-lite-latest",
  "gemini-3.1-flash-lite",
  "gemini-3.1-flash-lite-preview",
];

const MODEL_TIMEOUT_MS = 7_500;
const COOLDOWN_MS = 5 * 60 * 1000;

let cachedAvailableModels: { models: Set<string>; expiresAt: number } | null =
  null;
const modelCooldownUntil = new Map<string, number>();

const HTFT_OR_SKIP_ENUM = [
  "1/1",
  "1/X",
  "1/2",
  "X/1",
  "X/X",
  "X/2",
  "2/1",
  "2/X",
  "2/2",
  "PRESKOČI",
] as const;

function normalizeTip(val: string): (typeof HTFT_OR_SKIP_ENUM)[number] {
  const upper = val.trim().toUpperCase();
  if (upper.includes("PRESKO")) return "PRESKOČI";
  for (const code of ALL_HTFT_CODES) {
    if (upper.includes(code)) return code;
  }
  return "PRESKOČI";
}

const RoleResponseSchema = z.object({
  sazetak: z
    .string()
    .min(2)
    .transform((s) => s.trim().slice(0, 400)),
  preporuka: z.string().transform(normalizeTip),
  kljucneTocke: z
    .array(z.string().transform((s) => s.trim().slice(0, 220)))
    .min(1)
    .transform((arr) => arr.slice(0, 4)),
});

const JudgeOutputSchema = z.object({
  tip: z.string().transform(normalizeTip),
  pouzdanost: z.coerce.number().min(0).max(100).catch(50),
  razlozi: z
    .array(z.string().transform((s) => s.trim().slice(0, 240)))
    .min(1)
    .transform((arr) => arr.slice(0, 5)),
  rizici: z
    .array(z.string().transform((s) => s.trim().slice(0, 240)))
    .min(1)
    .transform((arr) => arr.slice(0, 5)),
  preskoci: z.boolean(),
});

async function fetchAvailableModels(apiKey: string): Promise<Set<string>> {
  const now = Date.now();
  if (cachedAvailableModels && cachedAvailableModels.expiresAt > now) {
    return cachedAvailableModels.models;
  }
  const url = `https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    signal: AbortSignal.timeout(10_000),
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(`Popis modela vratio HTTP ${res.status}`);
  }
  const data = (await res.json()) as { models?: Array<{ name?: string }> };
  const set = new Set<string>();
  for (const m of data.models ?? []) {
    if (m.name) set.add(m.name.replace(/^models\//, ""));
  }
  cachedAvailableModels = { models: set, expiresAt: now + 10 * 60 * 1000 };
  return set;
}

function buildFallbackNoCouncil(
  match: HtFtMatchRecord,
  prediction: HtFtPrediction,
  note: string,
): AiCouncilReport {
  return {
    eventId: match.eventId,
    status: "no_ai_council",
    errorNote: note,
    tip: prediction.skip ? "PRESKOČI" : (prediction.bestPick ?? "PRESKOČI"),
    pouzdanost: prediction.confidencePct,
    razlozi: [
      `bez AI vijeća (${note})`,
      prediction.skip
        ? (prediction.skipReason ?? "Nedovoljno podataka za siguran tip.")
        : `Matematički model daje ${prediction.bestPick} (${(prediction.bestProb * 100).toFixed(1)}%).`,
    ],
    rizici: [
      "AI vijeće nije dostupno — koristi se samo izračunati Poisson model.",
    ],
    preskoci: prediction.skip,
    modelsUsed: {
      statistician: MODEL_STATISTICIAN,
      skeptic: MODEL_SKEPTIC,
      judge: MODEL_JUDGE,
    },
    roleSummaries: {
      statistician: "bez AI vijeća",
      skeptic: "bez AI vijeća",
      judge: "bez AI vijeća",
    },
    createdAtIso: new Date().toISOString(),
  };
}

function buildNumericContext(
  match: HtFtMatchRecord,
  prediction: HtFtPrediction,
): string {
  const orderedProbs = [...ALL_HTFT_CODES]
    .map((c) => `${c}: ${(prediction.probabilities[c] * 100).toFixed(1)}%`)
    .join(", ");
  return [
    `Utakmica: ${match.homeTeamName} vs ${match.awayTeamName} (${match.leagueName})`,
    `Početak (Europe/Zagreb datum): ${match.dateZagreb}`,
    `Uzorak poznatih poluvremena: doma=${prediction.sampleInfo.homeMatchesUsed}, gost=${prediction.sampleInfo.awayMatchesUsed}, liga=${prediction.sampleInfo.leagueMatchesUsed}`,
    `Poisson 1. poluvrijeme lambda: doma=${prediction.lambda1HHome.toFixed(2)}, gost=${prediction.lambda1HAway.toFixed(2)}`,
    `Poisson 2. poluvrijeme baza lambda: doma=${prediction.lambda2HBaseHome.toFixed(2)}, gost=${prediction.lambda2HBaseAway.toFixed(2)}`,
    `Svih 9 HT/FT vjerojatnosti: ${orderedProbs}`,
    `Prijelazi: preokreti (1/2+2/1)=${(prediction.transitions.turnaroundProb * 100).toFixed(1)}% (1/2=${(prediction.transitions.homeToAwayProb * 100).toFixed(1)}%, 2/1=${(prediction.transitions.awayToHomeProb * 100).toFixed(1)}%), ispuštena vodstva (1/X+2/X)=${(prediction.transitions.droppedLeadProb * 100).toFixed(1)}%, X/1=${(prediction.transitions.drawThenHomeProb * 100).toFixed(1)}%, X/2=${(prediction.transitions.drawThenAwayProb * 100).toFixed(1)}%`,
    `Procjena prijelaza: ${prediction.transitionAdvice.headline} — ${prediction.transitionAdvice.reason}`,
    `Matematički najbolji ishod: ${prediction.bestPick ?? "PRESKOČI"} (${(prediction.bestProb * 100).toFixed(1)}%), prag=${(prediction.thresholdApplied * 100).toFixed(0)}%, skip=${prediction.skip ? "DA" : "NE"}`,
  ].join("\n");
}

function extractJsonText(raw: string | undefined): string {
  const trimmed = (raw ?? "").trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  return fenced?.[1]?.trim() ?? trimmed;
}

async function runWithTimeout<T>(
  promise: Promise<T>,
  ms: number,
  label: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`${label} timeout (${ms}ms)`)),
          ms,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function invokeGeminiJson<T>(params: {
  ai: GoogleGenAI;
  availableModels: Set<string>;
  primaryModel: string;
  roleLabel: string;
  systemInstruction: string;
  prompt: string;
  schema: Record<string, unknown>;
  parser: z.ZodType<T>;
}): Promise<{ data: T; usedModel: string }> {
  const candidates = [
    params.primaryModel,
    ...FALLBACK_MODELS.filter((m) => m !== params.primaryModel),
  ].filter((m) => params.availableModels.has(m));

  const now = Date.now();
  const ordered = [
    ...candidates.filter((m) => (modelCooldownUntil.get(m) ?? 0) <= now),
    ...candidates.filter((m) => (modelCooldownUntil.get(m) ?? 0) > now),
  ];

  let lastErr: unknown = new Error("Nema dostupnih modela");

  for (const model of ordered) {
    try {
      const resultText = await runWithTimeout(
        (async () => {
          // generateContent is explicitly supported by gemini-3.8-flash, gemini-3.5-flash-lite, gemini-helium
          // and avoids hanging preview routes on interactions when a model only supports generateContent.
          const resp = await params.ai.models.generateContent({
            model,
            contents: params.prompt,
            config: {
              systemInstruction: params.systemInstruction,
              responseMimeType: "application/json",
              responseJsonSchema: params.schema,
            },
          });
          return resp.text;
        })(),
        MODEL_TIMEOUT_MS,
        `${params.roleLabel} (${model})`,
      );

      const parsed = params.parser.parse(
        JSON.parse(extractJsonText(resultText)),
      );
      const label =
        model === params.primaryModel
          ? model
          : `${model} (fallback za ${params.primaryModel})`;
      return { data: parsed, usedModel: label };
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      if (
        msg.includes("429") ||
        msg.includes("timeout") ||
        msg.includes("RESOURCE_EXHAUSTED")
      ) {
        modelCooldownUntil.set(model, Date.now() + COOLDOWN_MS);
      }
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error("AI poziv nije uspio");
}

export async function runHtFtAiCouncil(
  match: HtFtMatchRecord,
  prediction: HtFtPrediction,
  forceRefresh = false,
  userApiKey?: string,
): Promise<AiCouncilReport> {
  if (!forceRefresh) {
    const cached = await getCouncilByEventId(match.eventId);
    if (cached && cached.status === "ok") {
      return cached;
    }
  }

  const envObj = typeof process !== "undefined" ? process.env : undefined;
  const serverKey =
    envObj?.["GEMINI_API_KEY"]?.trim() || envObj?.["GOOGLE_API_KEY"]?.trim();
  const trimmedUser = userApiKey?.trim();
  const safeUserKey =
    trimmedUser && /^[\w.-]{20,300}$/.test(trimmedUser) ? trimmedUser : "";
  const apiKey = serverKey || safeUserKey;

  if (!apiKey) {
    return buildFallbackNoCouncil(
      match,
      prediction,
      "Unesite Gemini API ključ u Postavke (Settings) ili postavite GEMINI_API_KEY na poslužitelju",
    );
  }

  try {
    const available = await fetchAvailableModels(apiKey);
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { "User-Agent": "aistudio-build" } },
    });

    const numericPrompt = buildNumericContext(match, prediction);
    const roleSchema = {
      type: "object",
      properties: {
        sazetak: { type: "string" },
        preporuka: { type: "string", enum: [...HTFT_OR_SKIP_ENUM] },
        kljucneTocke: { type: "array", items: { type: "string" } },
      },
      required: ["sazetak", "preporuka", "kljucneTocke"],
    };

    const [statRes, skepticRes] = await Promise.all([
      invokeGeminiJson({
        ai,
        availableModels: available,
        primaryModel: MODEL_STATISTICIAN,
        roleLabel: "Statističar",
        systemInstruction:
          "Ti si Statističar u nogometnom AI vijeću za HT/FT prognoze. Koristi isključivo zadane izračunate brojke. Ne izmišljaj statistike ni nove vjerojatnosti. Odgovori kratko na hrvatskom u JSON formatu.",
        prompt: `Analiziraj isključivo ove izračunate brojke i predloži najbolji HT/FT tip ili PRESKOČI:\n${numericPrompt}`,
        schema: roleSchema,
        parser: RoleResponseSchema,
      }),
      invokeGeminiJson({
        ai,
        availableModels: available,
        primaryModel: MODEL_SKEPTIC,
        roleLabel: "Skeptik",
        systemInstruction:
          "Ti si Skeptik u nogometnom AI vijeću za HT/FT prognoze. Traži slabosti u uzorku, rizike prijelaza i razloge za oprez ili PRESKOČI na temelju zadanih brojki. Ne mijenjaj brojke. Odgovori kratko na hrvatskom u JSON formatu.",
        prompt: `Kritički procijeni rizike i stabilnost predloženog HT/FT tipa isključivo iz ovih brojki:\n${numericPrompt}`,
        schema: roleSchema,
        parser: RoleResponseSchema,
      }),
    ]);

    const judgeSchema = {
      type: "object",
      properties: {
        tip: { type: "string", enum: [...HTFT_OR_SKIP_ENUM] },
        pouzdanost: { type: "number" },
        razlozi: { type: "array", items: { type: "string" } },
        rizici: { type: "array", items: { type: "string" } },
        preskoci: { type: "boolean" },
      },
      required: ["tip", "pouzdanost", "razlozi", "rizici", "preskoci"],
    };

    const judgeInput = [
      numericPrompt,
      "",
      `Nalaz Statističara (${statRes.usedModel}): ${statRes.data.sazetak} | Preporuka: ${statRes.data.preporuka} | Točke: ${statRes.data.kljucneTocke.join("; ")}`,
      `Nalaz Skeptika (${skepticRes.usedModel}): ${skepticRes.data.sazetak} | Preporuka: ${skepticRes.data.preporuka} | Rizici: ${skepticRes.data.kljucneTocke.join("; ")}`,
      "",
      "Donesi konačnu odluku vijeća isključivo na temelju brojki i gornjih nalaza. Ako je matematički model označio skip=DA, preporuči PRESKOČI i preskoci=true. Vjerojatnosti modela se ne mijenjaju.",
    ].join("\n");

    const judgeRes = await invokeGeminiJson({
      ai,
      availableModels: available,
      primaryModel: MODEL_JUDGE,
      roleLabel: "Sudac",
      systemInstruction:
        "Ti si Sudac u nogometnom AI vijeću za HT/FT prognoze. Vrati isključivo valjani JSON {tip, pouzdanost, razlozi, rizici, preskoci} na hrvatskom jeziku. Dopuštene vrijednosti za tip su: 1/1, 1/X, 1/2, X/1, X/X, X/2, 2/1, 2/X, 2/2, PRESKOČI. pouzdanost je broj 0-100.",
      prompt: judgeInput,
      schema: judgeSchema,
      parser: JudgeOutputSchema,
    });

    const effectiveTip: HtFtCode | "PRESKOČI" =
      prediction.skip || judgeRes.data.preskoci
        ? "PRESKOČI"
        : judgeRes.data.tip;

    const report: AiCouncilReport = {
      eventId: match.eventId,
      status: "ok",
      errorNote: null,
      tip: effectiveTip,
      pouzdanost: Math.round(judgeRes.data.pouzdanost),
      razlozi: judgeRes.data.razlozi,
      rizici: judgeRes.data.rizici,
      preskoci:
        prediction.skip ||
        judgeRes.data.preskoci ||
        effectiveTip === "PRESKOČI",
      modelsUsed: {
        statistician: statRes.usedModel,
        skeptic: skepticRes.usedModel,
        judge: judgeRes.usedModel,
      },
      roleSummaries: {
        statistician: `${statRes.data.preporuka} — ${statRes.data.sazetak}`,
        skeptic: `${skepticRes.data.preporuka} — ${skepticRes.data.sazetak}`,
        judge: `${effectiveTip} (${Math.round(judgeRes.data.pouzdanost)}%)`,
      },
      createdAtIso: new Date().toISOString(),
    };

    await saveCouncilReport(report);
    return report;
  } catch (err) {
    const rawMsg =
      err instanceof Error ? err.message : "Nepoznata greška AI vijeća";
    const friendly =
      rawMsg.includes("429") || rawMsg.toLowerCase().includes("quota")
        ? "Limit ili kvota AI modela"
        : rawMsg.slice(0, 140);
    return buildFallbackNoCouncil(match, prediction, friendly);
  }
}
