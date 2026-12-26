import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/integrations/supabase/types";
import { LEAGUES, type Fixture, type Entry } from "./appData";
import type { Odds } from "./calculationEngine";
export async function fetchFootball(
  endpoint: string,
  params: Record<string, string>,
  key: string,
): Promise<unknown> {
  const url = new URL(`https://v3.football.api-sports.io/${endpoint}`);
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
  const response = await fetch(url, {
    headers: { "x-apisports-key": key },
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error("Football provider unavailable");
  const body: unknown = await response.json();
  const errors = z
    .object({
      errors: z.union([z.array(z.unknown()), z.record(z.string(), z.unknown())]).optional(),
    })
    .parse(body).errors;
  if (errors && Object.keys(errors).length) throw new Error("Football provider rejected request");
  return body;
}
const fixtureSchema = z.object({
  fixture: z.object({ id: z.number(), date: z.string(), status: z.object({ short: z.string() }) }),
  teams: z.object({
    home: z.object({ id: z.number(), name: z.string() }),
    away: z.object({ id: z.number(), name: z.string() }),
  }),
  goals: z.object({ home: z.number().nullable(), away: z.number().nullable() }),
});
const oddsSchema = z.object({
  fixture: z.object({ id: z.number() }),
  bookmakers: z.array(
    z.object({
      bets: z.array(
        z.object({
          name: z.string(),
          values: z.array(z.object({ value: z.string(), odd: z.string() })),
        }),
      ),
    }),
  ),
});
async function keyHash(key: string) {
  return Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key))),
  )
    .map((x) => x.toString(16).padStart(2, "0"))
    .join("");
}
async function reserve(db: SupabaseClient<Database>) {
  const r = await db.rpc("reserve_football_request");
  if (r.error || r.data > 95) throw new Error("Daily quota reached");
}
export async function loadFixtures(
  data: { apiKey: string; leagueId: number; season: number },
  db: SupabaseClient<Database>,
  userId: string,
) {
  const cacheKey = `${data.leagueId}_${data.season}_${await keyHash(data.apiKey)}`;
  const cached = await db
    .from("odds_cache")
    .select("data,updated_at")
    .eq("cache_key", cacheKey)
    .eq("user_id", userId)
    .maybeSingle();
  const parsed = z
    .array(
      z.object({
        id: z.string(),
        home: z.string(),
        away: z.string(),
        league: z.string(),
        kickoff: z.string(),
        odds: z
          .object({ home: z.number(), draw: z.number(), away: z.number() })
          .passthrough()
          .nullable(),
        homeId: z.number().optional(),
        awayId: z.number().optional(),
        actual: z.string().optional(),
      }),
    )
    .safeParse(cached.data?.data);
  const previous: Fixture[] = parsed.success ? parsed.data : [];
  const timestamp = cached.data?.updated_at ?? null;
  if (timestamp && Date.now() - Date.parse(timestamp) < 30 * 60 * 1000)
    return { fixtures: previous, updatedAt: timestamp, warning: "", source: "cached" };
  try {
    await reserve(db);
    const raw = z
      .object({ response: z.array(fixtureSchema) })
      .parse(
        await fetchFootball(
          "fixtures",
          { league: String(data.leagueId), season: String(data.season), next: "20" },
          data.apiKey,
        ),
      );
    const odds = new Map<number, Odds>();
    let warning = "";
    try {
      await reserve(db);
      const response = z
        .object({
          response: z.array(oddsSchema),
          paging: z.object({ current: z.number(), total: z.number() }).optional(),
        })
        .parse(
          await fetchFootball(
            "odds",
            { league: String(data.leagueId), season: String(data.season) },
            data.apiKey,
          ),
        );
      for (const f of response.response) {
        const bets = f.bookmakers[0]?.bets ?? [];
        const market = bets.find((b) => b.name === "Match Winner");
        const value = (name: string) => Number(market?.values.find((v) => v.value === name)?.odd);
        const home = value("Home"),
          draw = value("Draw"),
          away = value("Away");
        if ([home, draw, away].every((v) => Number.isFinite(v) && v >= 1.01)) {
          const result: Odds = { home, draw, away };
          for (const [marketName, yes, no, key1, key2] of [
            ["Both Teams Score", "Yes", "No", "bttsYes", "bttsNo"],
            ["Goals Over/Under", "Over 2.5", "Under 2.5", "over25", "under25"],
          ] as const) {
            const b = bets.find((b) => b.name === marketName);
            const a = Number(b?.values.find((v) => v.value === yes)?.odd),
              c = Number(b?.values.find((v) => v.value === no)?.odd);
            if (a >= 1.01 && c >= 1.01) {
              result[key1] = a;
              result[key2] = c;
            }
          }
          odds.set(f.fixture.id, result);
        }
      }
      if ((response.paging?.total ?? 1) > 1)
        warning = "Only the first odds page is loaded; missing odds can be entered manually.";
    } catch {
      warning = "Fixtures loaded; odds unavailable. Enter odds manually.";
    }
    const fixtures: Fixture[] = raw.response.map((f) => ({
      id: String(f.fixture.id),
      home: f.teams.home.name,
      away: f.teams.away.name,
      league: LEAGUES.find((l) => l.id === data.leagueId)?.name ?? "",
      kickoff: f.fixture.date,
      homeId: f.teams.home.id,
      awayId: f.teams.away.id,
      odds: odds.get(f.fixture.id) ?? null,
      ...(["FT", "AET", "PEN"].includes(f.fixture.status.short) &&
      f.goals.home !== null &&
      f.goals.away !== null
        ? { actual: `${f.goals.home}-${f.goals.away}` }
        : {}),
    }));
    const updatedAt = new Date().toISOString();
    const save = await db
      .from("odds_cache")
      .upsert(
        {
          user_id: userId,
          cache_key: cacheKey,
          data: fixtures as unknown as NonNullable<Json>,
          updated_at: updatedAt,
        },
        { onConflict: "user_id,cache_key" },
      );
    if (save.error) warning += " Cloud cache could not be saved.";
    return { fixtures, updatedAt, warning, source: "live" };
  } catch {
    return {
      fixtures: previous,
      updatedAt: timestamp,
      warning: "Provider unavailable or daily quota reached. Showing saved data.",
      source: "offline",
    };
  }
}
export async function loadTeamStats(
  data: { apiKey: string; leagueId: number; season: number; teamId: number },
  db: SupabaseClient<Database>,
  userId: string,
) {
  const old = await db
    .from("team_stats_cache")
    .select("stats,updated_at")
    .eq("user_id", userId)
    .eq("team_id", data.teamId)
    .eq("league_id", data.leagueId)
    .eq("season", data.season)
    .maybeSingle();
  if (old.data && Date.now() - Date.parse(old.data.updated_at) < 21600000)
    return { stats: old.data.stats, warning: "" };
  try {
    await reserve(db);
    const raw = z
      .object({
        response: z.object({
          form: z.string().nullable().optional(),
          goals: z.object({
            for: z.object({ average: z.object({ total: z.string() }) }),
            against: z.object({ average: z.object({ total: z.string() }) }),
          }),
        }),
      })
      .parse(
        await fetchFootball(
          "teams/statistics",
          { team: String(data.teamId), league: String(data.leagueId), season: String(data.season) },
          data.apiKey,
        ),
      );
    const stats = {
      xg_per_game: null,
      xga_per_game: null,
      shots_on_target_avg: null,
      form_last5: raw.response.form?.slice(-5) ?? "",
      key_injuries: null,
      goals_for_avg: Number(raw.response.goals.for.average.total),
      goals_against_avg: Number(raw.response.goals.against.average.total),
    };
    const saved = await db
      .from("team_stats_cache")
      .upsert(
        {
          user_id: userId,
          team_id: data.teamId,
          league_id: data.leagueId,
          season: data.season,
          stats,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id,team_id,league_id,season" },
      );
    return {
      stats,
      warning: saved.error
        ? "Statistics loaded, but cloud cache failed."
        : "xG, shots and injuries are not supplied by this endpoint.",
    };
  } catch {
    return {
      stats: old.data?.stats ?? null,
      warning: "Statistics unavailable; showing saved statistics when available.",
    };
  }
}
// Prediction sync uses the browser client under RLS. No service key is needed.
export type SavedEntry = Entry;
