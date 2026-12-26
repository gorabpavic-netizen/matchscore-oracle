import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { fetchFootball, loadFixtures, loadTeamStats } from "./football.server";
const request = z.object({
  apiKey: z.string().min(10).max(200),
  leagueId: z.number().int().min(1).max(1000),
  season: z.number().int().min(2000).max(2100),
});
export const getOdds = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(request)
  .handler(async ({ data, context }) => loadFixtures(data, context.supabase, context.userId));
export const getTeamStats = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(request.extend({ teamId: z.number().int().positive() }))
  .handler(async ({ data, context }) => loadTeamStats(data, context.supabase, context.userId));
export const testFootballConnection = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ apiKey: z.string().min(10).max(200) }))
  .handler(async ({ data }) => {
    try {
      const response = await fetchFootball("status", {}, data.apiKey);
      const status = z
        .object({
          response: z.object({
            requests: z.object({ current: z.number(), limit_day: z.number() }),
          }),
        })
        .parse(response);
      return {
        ok: true,
        used: status.response.requests.current,
        limit: status.response.requests.limit_day,
      };
    } catch {
      return { ok: false, used: 0, limit: 0 };
    }
  });
export const getActualResults=createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).inputValidator(z.object({apiKey:z.string().min(10).max(200),ids:z.array(z.number().int().positive()).min(1).max(20)})).handler(async({data,context})=>{try{const reserved=await context.supabase.rpc('reserve_football_request');if(reserved.error||reserved.data>95)throw new Error('Quota reached');const body=z.object({response:z.array(z.object({fixture:z.object({id:z.number(),status:z.object({short:z.string()})}),goals:z.object({home:z.number().nullable(),away:z.number().nullable()})}))}).parse(await fetchFootball('fixtures',{ids:data.ids.join('-')},data.apiKey));return {results:body.response.flatMap(f=>['FT','AET','PEN'].includes(f.fixture.status.short)&&f.goals.home!==null&&f.goals.away!==null?[{id:String(f.fixture.id),score:`${f.goals.home}-${f.goals.away}`}]:[]),error:''};}catch{return {results:[],error:'Results unavailable or daily quota reached.'};}});
