import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  getHtFtDashboard,
  hydrateDayTeams,
  hydrateSingleMatchTeams,
  lockPredictionForEvent,
  requestAiCouncilForEvent,
  runAndPersistBacktest,
  sync2026HistoryBatch,
} from "./server/htftService.server";

const aiKeySchema = z
  .string()
  .trim()
  .regex(/^[\w.-]{20,300}$/);

const htFtCodeSchema = z.enum(["1/1", "1/X", "1/2", "X/1", "X/X", "X/2", "2/1", "2/X", "2/2"]);

const htFtMatchSchema = z.object({
  eventId: z.string(),
  dateZagreb: z.string(),
  kickoffIso: z.string(),
  leagueSlug: z.string(),
  leagueName: z.string(),
  homeTeamId: z.string(),
  homeTeamName: z.string(),
  awayTeamId: z.string(),
  awayTeamName: z.string(),
  statusKind: z.enum(["scheduled", "live", "finished", "postponed", "canceled", "other"]),
  statusDetail: z.string(),
  htHome: z.number().nullable(),
  htAway: z.number().nullable(),
  shHome: z.number().nullable(),
  shAway: z.number().nullable(),
  ftHome90: z.number().nullable(),
  ftAway90: z.number().nullable(),
  htKnown: z.boolean(),
  summaryFetched: z.boolean(),
  updatedAtIso: z.string(),
});

const htFtPredictionSchema = z.object({
  eventId: z.string(),
  skip: z.boolean(),
  skipReason: z.string().nullable(),
  lambda1HHome: z.number(),
  lambda1HAway: z.number(),
  lambda2HBaseHome: z.number(),
  lambda2HBaseAway: z.number(),
  probabilities: z.object({
    "1/1": z.number(),
    "1/X": z.number(),
    "1/2": z.number(),
    "X/1": z.number(),
    "X/X": z.number(),
    "X/2": z.number(),
    "2/1": z.number(),
    "2/X": z.number(),
    "2/2": z.number(),
  }),
  bestPick: htFtCodeSchema.nullable(),
  bestProb: z.number(),
  secondPick: htFtCodeSchema.nullable(),
  secondProb: z.number(),
  confidencePct: z.number(),
  transitions: z.object({
    turnaroundProb: z.number(),
    homeToAwayProb: z.number(),
    awayToHomeProb: z.number(),
    droppedLeadProb: z.number(),
    drawThenHomeProb: z.number(),
    drawThenAwayProb: z.number(),
  }),
  transitionAdvice: z.object({
    kind: z.enum(["none", "comeback", "ht_shift"]),
    needed: z.boolean(),
    recommendedCode: z.enum(["1/2", "2/1", "X/1", "X/2", "1/X", "2/X"]).nullable(),
    comebackPossible: z.boolean(),
    comebackCode: z.enum(["1/2", "2/1"]).nullable(),
    comebackProb: z.number(),
    confidencePct: z.number(),
    headline: z.string(),
    reason: z.string(),
  }),
  sampleInfo: z.object({
    homeMatchesUsed: z.number(),
    awayMatchesUsed: z.number(),
    leagueMatchesUsed: z.number(),
    minRequiredMatches: z.number(),
    hasUnknownHalfSample: z.boolean(),
  }),
  thresholdApplied: z.number(),
});

export const getHtFtDashboardFn = createServerFn({ method: "POST" })
  .inputValidator(z.object({ forceRefresh: z.boolean().optional() }))
  .handler(async ({ data }) => getHtFtDashboard(Boolean(data.forceRefresh)));

export const syncHtFtHistoryFn = createServerFn({ method: "POST" })
  .inputValidator(z.object({ batchDays: z.number().int().min(1).max(12).optional() }))
  .handler(async ({ data }) => sync2026HistoryBatch(data.batchDays ?? 5));

export const hydrateHtFtDayFn = createServerFn({ method: "POST" })
  .inputValidator(z.object({ dateZagreb: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }))
  .handler(async ({ data }) => hydrateDayTeams(data.dateZagreb));

export const hydrateHtFtMatchFn = createServerFn({ method: "POST" })
  .inputValidator(z.object({ eventId: z.string().min(1).max(64) }))
  .handler(async ({ data }) => hydrateSingleMatchTeams(data.eventId));

export const lockHtFtPickFn = createServerFn({ method: "POST" })
  .inputValidator(
    z.object({
      eventId: z.string().min(1).max(64),
      match: htFtMatchSchema.optional(),
      prediction: htFtPredictionSchema.optional(),
    }),
  )
  .handler(async ({ data }) =>
    lockPredictionForEvent(data.eventId, {
      match: data.match,
      prediction: data.prediction,
    }),
  );

export const requestHtFtAiCouncilFn = createServerFn({ method: "POST" })
  .inputValidator(
    z.object({
      eventId: z.string().min(1).max(64),
      forceRefresh: z.boolean().optional(),
      userApiKey: aiKeySchema.optional(),
      match: htFtMatchSchema.optional(),
      prediction: htFtPredictionSchema.optional(),
    }),
  )
  .handler(async ({ data }) =>
    requestAiCouncilForEvent(data.eventId, Boolean(data.forceRefresh), {
      userApiKey: data.userApiKey,
      match: data.match,
      prediction: data.prediction,
    }),
  );

export const runHtFtBacktestFn = createServerFn({ method: "POST" }).handler(async () =>
  runAndPersistBacktest(),
);
