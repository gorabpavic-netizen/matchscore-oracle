import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getDailyCourtHandballTickets } from "./server/courtHandball.server";

const inputSchema = z.object({
  dateZagreb: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  handballWindowMode: z.enum(["day", "week"]).optional(),
  handballApiKey: z
    .string()
    .trim()
    .regex(/^[\w-]{10,200}$/)
    .optional(),
  forceRefresh: z.boolean().optional(),
});

export const getDailyCourtHandballFn = createServerFn({ method: "POST" })
  .inputValidator(inputSchema)
  .handler(async ({ data }) => getDailyCourtHandballTickets(data));
