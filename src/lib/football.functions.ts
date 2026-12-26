import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  checkConnection,
  findLeagueOdds,
  findMatches,
  findMatchOdds,
  findResults,
} from "./football.server";

// These hold no secret and read no stored data: each call only forwards the visitor's own key to
// API-Football, so they need no sign-in.
const apiKey = z
  .string()
  .trim()
  .regex(/^[\w-]{10,200}$/);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const timezone = z
  .string()
  .max(60)
  .regex(/^[A-Za-z0-9_+/-]+$/);

export const testFootballConnection = createServerFn({ method: "POST" })
  .inputValidator(z.object({ apiKey }))
  .handler(async ({ data }) => checkConnection(data.apiKey));

export const getMatches = createServerFn({ method: "POST" })
  .inputValidator(
    z.object({
      apiKey,
      leagueId: z.number().int().min(0).max(5000),
      date,
      days: z.number().int().min(1).max(7),
      timezone,
    }),
  )
  .handler(async ({ data }) => findMatches(data));

export const getLeagueOdds = createServerFn({ method: "POST" })
  .inputValidator(
    z.object({
      apiKey,
      leagueId: z.number().int().min(1).max(5000),
      season: z.number().int().min(2000).max(2100),
      date: date.nullable(),
      timezone,
    }),
  )
  .handler(async ({ data }) => findLeagueOdds(data));

export const getMatchOdds = createServerFn({ method: "POST" })
  .inputValidator(z.object({ apiKey, fixtureId: z.number().int().positive() }))
  .handler(async ({ data }) => findMatchOdds(data.apiKey, data.fixtureId));

export const getActualResults = createServerFn({ method: "POST" })
  .inputValidator(z.object({ apiKey, ids: z.array(z.number().int().positive()).min(1).max(20) }))
  .handler(async ({ data }) => findResults(data.apiKey, data.ids));
