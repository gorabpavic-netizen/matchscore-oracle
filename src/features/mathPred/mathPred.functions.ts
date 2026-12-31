import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getMathPredDaily } from "./server/mathPred.server";

const inputSchema = z.object({
  dateZagreb: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  forceRefresh: z.boolean().optional(),
});

export const getMathPredDailyFn = createServerFn({ method: "POST" })
  .inputValidator(inputSchema)
  .handler(async ({ data }) => getMathPredDaily(data));
