import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { Source } from "./aiAssistant";
import type { Fixture } from "./appData";
import type { AgentVerdict, CouncilConsensus } from "./council";
import { runCouncilAnalysis } from "./council.server";

export type CouncilRunResult = {
  verdicts: AgentVerdict[];
  consensus: CouncilConsensus;
  sources: Source[];
  usedLiveAi: number;
};

const provider = z.enum(["gemini", "openrouter", "groq"]);
const key = z
  .string()
  .trim()
  .regex(/^[\w.-]{20,300}$/);
const model = z
  .string()
  .trim()
  .regex(/^[\w.:/~-]{2,120}$/);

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

const fixtureSchema = z.object({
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
});

export const runCouncil = createServerFn({ method: "POST" })
  .inputValidator(
    z.object({
      fixture: fixtureSchema,
      lang: z.enum(["en", "hr"]),
      web: z.boolean(),
      keys: z
        .object({
          provider,
          key,
          model: model.optional(),
          groqKey: key.optional(),
          searchKey: key.optional(),
        })
        .optional(),
    }),
  )
  .handler(async ({ data }): Promise<CouncilRunResult> =>
    runCouncilAnalysis({
      fixture: data.fixture as Fixture,
      lang: data.lang,
      web: data.web,
      keys: data.keys,
    }),
  );
