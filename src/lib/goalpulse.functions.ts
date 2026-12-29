import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { fetchGoalPulseLiveSlate, fetchGoalPulseMatchDetail } from "./goalpulse.server";

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const getGoalPulseLive = createServerFn({ method: "POST" })
  .inputValidator(
    z
      .object({
        date: dateSchema.optional(),
        leagueId: z.number().int().min(0).max(5000).optional(),
      })
      .optional(),
  )
  .handler(async ({ data }) => fetchGoalPulseLiveSlate(data));

export const getGoalPulseDetail = createServerFn({ method: "POST" })
  .inputValidator(
    z.object({
      leagueId: z.number().int().min(1).max(5000),
      eventId: z.string().regex(/^\d{1,20}$/),
    }),
  )
  .handler(async ({ data }) => fetchGoalPulseMatchDetail(data));
