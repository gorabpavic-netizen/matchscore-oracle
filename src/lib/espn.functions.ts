import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { findEspnMatches } from "./espn.server";
export const getEspnMatches = createServerFn({ method: "POST" })
  .inputValidator(z.object({ leagueId: z.number().int().min(0).max(5000),
    date: z.iso.date(), days: z.number().int().min(1).max(7),
    timezone: z.string().max(60).refine(v => { try { new Intl.DateTimeFormat("en", { timeZone: v }); return true; } catch { return false; } }),
  }))
  .handler(async ({ data }) => findEspnMatches(data));
