import "dotenv/config";
import express from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { z } from "zod";
import { findEspnMatches, findEspnMatchOdds } from "./src/lib/espn.server.ts";
import {
  checkConnection,
  findLeagueOdds,
  findMatches,
  findMatchOdds,
  findResults,
} from "./src/lib/football.server.ts";
import { runCouncilAnalysis } from "./src/lib/council.server.ts";
import { fetchGoalPulseLiveSlate, fetchGoalPulseMatchDetail } from "./src/lib/goalpulse.server.ts";
import {
  fetchGgBasketballBoard,
  runGgAiConsensus,
  scanBetSlipImage,
} from "./src/lib/ggPredict.server.ts";
import { askAi, testAi } from "./src/lib/aiAssistant.server.ts";
import { testSearchKey } from "./src/lib/webSearch.server.ts";
import { MAX_HISTORY, MAX_MESSAGE } from "./src/lib/aiAssistant.ts";
import type { Fixture } from "./src/lib/appData.ts";
import {
  getHtFtDashboard,
  hydrateDayTeams,
  hydrateSingleMatchTeams,
  lockPredictionForEvent,
  requestAiCouncilForEvent,
  runAndPersistBacktest,
  sync2026HistoryBatch,
} from "./src/features/htft/server/htftService.server.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = 3000;
const isProd = process.env.NODE_ENV === "production";

const apiKeySchema = z.string().trim().regex(/^[\w-]{10,200}$/);
const providerSchema = z.enum(["gemini", "openrouter", "groq"]);
const aiKeySchema = z.string().trim().regex(/^[\w.-]{20,300}$/);
const modelSchema = z.string().trim().regex(/^[\w.:/~-]{2,120}$/);
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const tzSchema = z
  .string()
  .max(60)
  .refine((v) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: v });
      return true;
    } catch {
      return false;
    }
  });

const espnMatchesSchema = z.object({
  leagueId: z.number().int().min(0).max(5000),
  date: dateSchema,
  days: z.number().int().min(1).max(7),
  timezone: tzSchema,
});

const espnOddsSchema = z.object({
  leagueId: z.number().int().min(1).max(5000),
  eventId: z.string().regex(/^\d{1,20}$/),
});

const oddsSchema = z
  .object({
    home: z.number().min(1.01).max(100),
    draw: z.number().min(1.01).max(100),
    away: z.number().min(1.01).max(100),
    over15: z.number().min(1.01).max(100).optional(),
    under15: z.number().min(1.01).max(100).optional(),
    over25: z.number().min(1.01).max(100).optional(),
    under25: z.number().min(1.01).max(100).optional(),
    over35: z.number().min(1.01).max(100).optional(),
    under35: z.number().min(1.01).max(100).optional(),
    bttsYes: z.number().min(1.01).max(100).optional(),
    bttsNo: z.number().min(1.01).max(100).optional(),
    homeScores: z.number().min(1.01).max(100).optional(),
    awayScores: z.number().min(1.01).max(100).optional(),
  })
  .nullable();

const councilSchema = z.object({
  fixture: z.object({
    id: z.string().min(1).max(80),
    home: z.string().min(1).max(100),
    away: z.string().min(1).max(100),
    league: z.string().max(100),
    kickoff: z.string().max(60),
    odds: oddsSchema,
    oddsSource: z.enum(["bet365", "median", "espn", "estimated"]).optional(),
    leagueId: z.number().int().min(0).max(5000).optional(),
    status: z.string().max(30).optional(),
    estimated: z.boolean().optional(),
    homeForm: z.string().max(12).optional(),
    awayForm: z.string().max(12).optional(),
    homeRecord: z.string().max(60).optional(),
    awayRecord: z.string().max(60).optional(),
    h2h: z.string().max(100).optional(),
    homeAvgFor: z.number().min(0).max(12).optional(),
    homeAvgAgainst: z.number().min(0).max(12).optional(),
    awayAvgFor: z.number().min(0).max(12).optional(),
    awayAvgAgainst: z.number().min(0).max(12).optional(),
  }),
  lang: z.enum(["en", "hr"]),
  web: z.boolean(),
  keys: z
    .object({
      provider: providerSchema,
      key: aiKeySchema,
      model: modelSchema.optional(),
      groqKey: aiKeySchema.optional(),
      searchKey: aiKeySchema.optional(),
    })
    .optional(),
});

function unwrap<T>(body: unknown): T {
  if (body && typeof body === "object" && "data" in body) {
    return (body as { data: T }).data;
  }
  return body as T;
}

function registerRoute<S extends z.ZodTypeAny>(
  app: express.Express,
  route: string,
  schema: S,
  handler: (data: z.infer<S>) => Promise<unknown>,
) {
  app.post(route, async (req, res) => {
    const parsed = schema.safeParse(unwrap(req.body));
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid request payload", details: parsed.error.flatten() });
    }
    try {
      const result = await handler(parsed.data);
      return res.json(result);
    } catch (err) {
      console.error(`[${route}] error:`, err);
      return res.status(502).json({ error: "Upstream request failed" });
    }
  });
}

async function startServer() {
  const app = express();
  app.use("/api/gg-scan-slip", express.json({ limit: "6mb" }));
  app.use(express.json({ limit: "1mb" }));

  registerRoute(app, "/api/espn-matches", espnMatchesSchema, (data) => findEspnMatches(data));
  registerRoute(app, "/api/espn-match-odds", espnOddsSchema, (data) => findEspnMatchOdds(data));

  registerRoute(app, "/api/football-test", z.object({ apiKey: apiKeySchema }), (data) =>
    checkConnection(data.apiKey),
  );
  registerRoute(
    app,
    "/api/football-matches",
    z.object({
      apiKey: apiKeySchema,
      leagueId: z.number().int().min(0).max(5000),
      date: dateSchema,
      days: z.number().int().min(1).max(7),
      timezone: z.string().max(60).regex(/^[A-Za-z0-9_+/-]+$/),
    }),
    (data) => findMatches(data),
  );
  registerRoute(
    app,
    "/api/football-league-odds",
    z.object({
      apiKey: apiKeySchema,
      leagueId: z.number().int().min(1).max(5000),
      season: z.number().int().min(2000).max(2100),
      date: dateSchema.nullable(),
      timezone: z.string().max(60).regex(/^[A-Za-z0-9_+/-]+$/),
    }),
    (data) => findLeagueOdds(data),
  );
  registerRoute(
    app,
    "/api/football-match-odds",
    z.object({ apiKey: apiKeySchema, fixtureId: z.number().int().positive() }),
    (data) => findMatchOdds(data.apiKey, data.fixtureId),
  );
  registerRoute(
    app,
    "/api/football-results",
    z.object({
      apiKey: apiKeySchema,
      ids: z.array(z.number().int().positive()).min(1).max(20),
    }),
    (data) => findResults(data.apiKey, data.ids),
  );

  registerRoute(app, "/api/council", councilSchema, (data) =>
    runCouncilAnalysis({
      fixture: data.fixture as Fixture,
      lang: data.lang,
      web: data.web,
      keys: data.keys,
    }),
  );

  registerRoute(
    app,
    "/api/goalpulse-live",
    z
      .object({
        date: dateSchema.optional(),
        leagueId: z.number().int().min(0).max(5000).optional(),
      })
      .optional(),
    (data) => fetchGoalPulseLiveSlate(data),
  );
  registerRoute(app, "/api/goalpulse-detail", espnOddsSchema, (data) =>
    fetchGoalPulseMatchDetail(data),
  );

  const ggLangSchema = z.enum(["hr", "en", "de", "es", "fr", "it"]);
  registerRoute(
    app,
    "/api/gg-consensus",
    z.object({
      home: z.string().min(1).max(100),
      away: z.string().min(1).max(100),
      league: z.string().max(100),
      kickoff: z.string().max(60),
      lang: ggLangSchema,
      lambdaHome: z.number().min(0.1).max(8),
      lambdaAway: z.number().min(0.1).max(8),
      probHome: z.number().min(0).max(1),
      probDraw: z.number().min(0).max(1),
      probAway: z.number().min(0).max(1),
      bttsYes: z.number().min(0).max(1),
      over25: z.number().min(0).max(1),
      homeForm: z.string().max(20).optional(),
      awayForm: z.string().max(20).optional(),
      homeRecord: z.string().max(60).optional(),
      awayRecord: z.string().max(60).optional(),
      h2h: z.string().max(120).optional(),
      bookOdds: z
        .object({
          home: z.number().min(1.01).max(100).optional(),
          draw: z.number().min(1.01).max(100).optional(),
          away: z.number().min(1.01).max(100).optional(),
          over25: z.number().min(1.01).max(100).optional(),
          bttsYes: z.number().min(1.01).max(100).optional(),
        })
        .optional(),
      userApiKey: aiKeySchema.optional(),
    }),
    (data) => runGgAiConsensus(data),
  );
  registerRoute(
    app,
    "/api/gg-scan-slip",
    z.object({
      imageBase64: z.string().min(32).max(5_800_000),
      mimeType: z.enum(["image/png", "image/jpeg", "image/webp"]),
      lang: ggLangSchema,
      userApiKey: aiKeySchema.optional(),
    }),
    (data) => scanBetSlipImage(data),
  );
  registerRoute(app, "/api/gg-basketball", z.object({}).optional(), () =>
    fetchGgBasketballBoard(),
  );

  registerRoute(
    app,
    "/api/htft/dashboard",
    z.object({ forceRefresh: z.boolean().optional() }).optional(),
    (data) => getHtFtDashboard(Boolean(data?.forceRefresh)),
  );
  registerRoute(
    app,
    "/api/htft/sync-history",
    z.object({ batchDays: z.number().int().min(1).max(15).optional() }).optional(),
    (data) => sync2026HistoryBatch(data?.batchDays ?? 5),
  );
  registerRoute(
    app,
    "/api/htft/lock-pick",
    z.object({ eventId: z.string().regex(/^\d{1,20}$/) }),
    (data) => lockPredictionForEvent(data.eventId),
  );
  registerRoute(
    app,
    "/api/htft/ai-council",
    z.object({
      eventId: z.string().regex(/^\d{1,20}$/),
      forceRefresh: z.boolean().optional(),
      userApiKey: z.string().trim().regex(/^[\w.-]{20,300}$/).optional(),
    }),
    (data) =>
      requestAiCouncilForEvent(data.eventId, Boolean(data.forceRefresh), {
        userApiKey: data.userApiKey,
      }),
  );
  registerRoute(app, "/api/htft/backtest", z.object({}).optional(), () =>
    runAndPersistBacktest(),
  );
  registerRoute(
    app,
    "/api/htft/hydrate-day",
    z.object({ dateZagreb: dateSchema }),
    (data) => hydrateDayTeams(data.dateZagreb),
  );
  registerRoute(
    app,
    "/api/htft/hydrate-match",
    z.object({ eventId: z.string().regex(/^\d{1,20}$/) }),
    (data) => hydrateSingleMatchTeams(data.eventId),
  );

  registerRoute(
    app,
    "/api/ai-test",
    z.object({ provider: providerSchema, key: aiKeySchema }),
    (data) => testAi(data.provider, data.key),
  );
  registerRoute(
    app,
    "/api/ai-ask",
    z.object({
      provider: providerSchema,
      key: aiKeySchema,
      model: modelSchema,
      web: z.boolean(),
      groqKey: aiKeySchema.optional(),
      searchKey: aiKeySchema.optional(),
      messages: z
        .array(
          z.object({
            role: z.enum(["user", "assistant"]),
            text: z.string().min(1).max(MAX_MESSAGE * 4),
          }),
        )
        .min(1)
        .max(MAX_HISTORY),
    }),
    (data) => askAi(data),
  );
  registerRoute(app, "/api/ai-search-test", z.object({ key: aiKeySchema }), (data) =>
    testSearchKey(data.key),
  );

  app.get("/matchscore-oracle-lovable-updated.zip", (_req, res) => {
    const candidates = [
      path.resolve(__dirname, "public", "matchscore-oracle-lovable-updated.zip"),
      path.resolve(__dirname, "dist", "matchscore-oracle-lovable-updated.zip"),
    ];
    const zipPath = candidates.find((p) => fs.existsSync(p));
    if (!zipPath) {
      return res.status(404).json({ error: "ZIP archive not found" });
    }
    res.setHeader("Content-Type", "application/zip");
    res.setHeader(
      "Content-Disposition",
      'attachment; filename="matchscore-oracle-lovable-updated.zip"',
    );
    return res.sendFile(zipPath);
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path.resolve(distDir, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`ScoreOracle server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
