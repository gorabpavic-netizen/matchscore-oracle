import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { fetchGgBasketballBoard, runGgAiConsensus, scanBetSlipImage } from "./ggPredict.server";

const ggLangSchema = z.enum(["hr", "en", "de", "es", "fr", "it"]);
const aiKeySchema = z
  .string()
  .trim()
  .regex(/^[\w.-]{20,300}$/);

export const runGgConsensus = createServerFn({ method: "POST" })
  .inputValidator(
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
  )
  .handler(async ({ data }) => runGgAiConsensus(data));

export const scanGgBetSlip = createServerFn({ method: "POST" })
  .inputValidator(
    z.object({
      imageBase64: z.string().min(32).max(5_800_000),
      mimeType: z.enum(["image/png", "image/jpeg", "image/webp"]),
      lang: ggLangSchema,
      userApiKey: aiKeySchema.optional(),
    }),
  )
  .handler(async ({ data }) => scanBetSlipImage(data));

export const getGgBasketballLive = createServerFn({ method: "POST" }).handler(async () =>
  fetchGgBasketballBoard(),
);
