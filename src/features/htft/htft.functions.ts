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
  .inputValidator(z.object({ eventId: z.string().min(1).max(64) }))
  .handler(async ({ data }) => lockPredictionForEvent(data.eventId));

export const requestHtFtAiCouncilFn = createServerFn({ method: "POST" })
  .inputValidator(
    z.object({
      eventId: z.string().min(1).max(64),
      forceRefresh: z.boolean().optional(),
    }),
  )
  .handler(async ({ data }) => requestAiCouncilForEvent(data.eventId, Boolean(data.forceRefresh)));

export const runHtFtBacktestFn = createServerFn({ method: "POST" }).handler(async () =>
  runAndPersistBacktest(),
);
