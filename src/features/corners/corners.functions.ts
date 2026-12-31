import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getDailyCornersSlate, hydrateCornerMatchDeep } from "./server/corners.server";

const dailySchema = z.object({
  startDateZagreb: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  forceRefresh: z.boolean().optional(),
});

const hydrateSchema = z.object({
  leagueSlug: z.string().trim().min(1).max(60),
  homeTeamId: z.string().trim().min(1).max(40),
  awayTeamId: z.string().trim().min(1).max(40),
  homeTeamName: z.string().trim().min(1).max(120),
  awayTeamName: z.string().trim().min(1).max(120),
  leagueName: z.string().trim().min(1).max(120),
  beforeDateZagreb: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  homeWinProbEst: z.number().min(0).max(1).nullable().optional(),
});

export const getDailyCornersFn = createServerFn({ method: "POST" })
  .inputValidator(dailySchema)
  .handler(async ({ data }) => getDailyCornersSlate(data));

export const hydrateCornerMatchDeepFn = createServerFn({ method: "POST" })
  .inputValidator(hydrateSchema)
  .handler(async ({ data }) => hydrateCornerMatchDeep(data));
