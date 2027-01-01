import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  askSophiaAnalyst,
  getTotalixDailySlate,
  getTotalixStandings,
} from "./server/totalix.server";
import type { TotalixMatchItem } from "./model/types";

const dailySchema = z.object({
  startDateZagreb: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  forceRefresh: z.boolean().optional(),
});

const standingsSchema = z.object({
  leagueSlug: z.string().trim().min(1).max(60),
  homeTeamId: z.string().max(40),
  awayTeamId: z.string().max(40),
});

const sophiaSchema = z.object({
  match: z.object({}).passthrough(),
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        text: z.string().min(1).max(4000),
      }),
    )
    .min(1)
    .max(16),
  lang: z.enum(["en", "hr"]),
  userApiKey: z
    .string()
    .trim()
    .regex(/^[\w.-]{20,300}$/)
    .optional(),
  userModel: z.string().trim().min(1).max(120).optional(),
});

export const getTotalixDailyFn = createServerFn({ method: "POST" })
  .inputValidator(dailySchema)
  .handler(async ({ data }) => getTotalixDailySlate(data));

export const getTotalixStandingsFn = createServerFn({ method: "POST" })
  .inputValidator(standingsSchema)
  .handler(async ({ data }) => getTotalixStandings(data));

export const askSophiaFn = createServerFn({ method: "POST" })
  .inputValidator(sophiaSchema)
  .handler(async ({ data }) =>
    askSophiaAnalyst({
      match: data.match as unknown as TotalixMatchItem,
      messages: data.messages,
      lang: data.lang,
      userApiKey: data.userApiKey,
      userModel: data.userModel,
    }),
  );
