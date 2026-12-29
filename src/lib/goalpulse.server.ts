import { ESPN_LEAGUES } from "./espnData";
import {
  buildGoalTimingBuckets,
  type LiveMatchDetail,
  type LiveMatchEvent,
  type LiveMatchSummary,
  type LivePlayer,
  type LiveTeamLineup,
  type LiveTeamStats,
} from "./goalpulse";

type CacheEntry = { data: unknown; expires: number };
const cache = new Map<string, CacheEntry>();

const LIVE_BOARD_TTL_MS = 25_000;
const LIVE_DETAIL_TTL_MS = 20_000;

const LEAGUE_DISPLAY: Record<number, string> = {
  39: "Premier League",
  140: "La Liga",
  135: "Serie A",
  78: "Bundesliga",
  61: "Ligue 1",
  2: "UEFA Champions League",
  3: "UEFA Europa League",
  88: "Eredivisie",
  94: "Primeira Liga",
  179: "Scottish Premiership",
  203: "Süper Lig",
  144: "Belgian Pro League",
};

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown, fallback = ""): string => (typeof v === "string" ? v : fallback);
const numOrNull = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v.replace(/%$/, "").trim());
    return Number.isFinite(n) ? n : null;
  }
  return null;
};

async function fetchCached(url: string, ttlMs: number): Promise<unknown> {
  const hit = cache.get(url);
  if (hit && hit.expires > Date.now()) return hit.data;
  const r = await fetch(url, {
    signal: AbortSignal.timeout(10_000),
    headers: { Accept: "application/json", "User-Agent": "ScoreOracle-GoalPulse/1.0" },
  });
  if (!r.ok) throw new Error(`ESPN HTTP ${r.status}`);
  const data: unknown = await r.json();
  if (cache.size > 200) {
    const now = Date.now();
    for (const [k, v] of cache) if (v.expires <= now) cache.delete(k);
  }
  cache.set(url, { data, expires: Date.now() + ttlMs });
  return data;
}

function parseMinuteNumber(clock: string): number | null {
  const m = /(\d+)/.exec(clock);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

function parseStats(teamNode: Record<string, unknown>): LiveTeamStats | null {
  const team = obj(teamNode["team"]);
  const name = str(team["displayName"]) || str(team["shortDisplayName"]) || str(team["name"]);
  if (!name) return null;
  const stats = arr(teamNode["statistics"]);
  const byName = new Map<string, number | null>();
  for (const s of stats) {
    const so = obj(s);
    const k = str(so["name"]);
    if (k) byName.set(k, numOrNull(so["displayValue"] ?? so["value"]));
  }
  if (!byName.size) return null;
  return {
    team: name,
    possessionPct: byName.get("possessionPct") ?? null,
    totalShots: byName.get("totalShots") ?? null,
    shotsOnTarget: byName.get("shotsOnTarget") ?? null,
    wonCorners: byName.get("wonCorners") ?? null,
    foulsCommitted: byName.get("foulsCommitted") ?? null,
    yellowCards: byName.get("yellowCards") ?? null,
    redCards: byName.get("redCards") ?? null,
    offsides: byName.get("offsides") ?? null,
    saves: byName.get("saves") ?? null,
    accuratePasses: byName.get("accuratePasses") ?? null,
    totalPasses: byName.get("totalPasses") ?? null,
  };
}

function parseLineup(rosterNode: Record<string, unknown>): LiveTeamLineup | null {
  const team = obj(rosterNode["team"]);
  const name = str(team["displayName"]) || str(team["shortDisplayName"]) || str(team["name"]);
  const formation = str(rosterNode["formation"]);
  const rawPlayers = arr(rosterNode["roster"]);
  if (!name || !rawPlayers.length) return null;

  const starters: LivePlayer[] = [];
  const bench: LivePlayer[] = [];
  for (const p of rawPlayers) {
    const po = obj(p);
    const athlete = obj(po["athlete"]);
    const pName = str(athlete["shortName"]) || str(athlete["displayName"]);
    if (!pName) continue;
    const player: LivePlayer = {
      name: pName,
      jersey: str(po["jersey"]),
      position: str(obj(po["position"])["abbreviation"]),
      formationPlace: numOrNull(po["formationPlace"]) ?? 99,
      starter: Boolean(po["starter"]),
    };
    if (player.starter) starters.push(player);
    else bench.push(player);
  }
  return {
    team: name,
    formation: formation || "4-3-3",
    starters,
    bench,
  };
}

export async function fetchGoalPulseLiveSlate(input?: {
  date?: string | undefined;
  leagueId?: number | undefined;
}): Promise<{ matches: LiveMatchSummary[]; updatedAt: string }> {
  const dateCompact = (input?.date ?? new Date().toISOString().slice(0, 10)).replaceAll("-", "");
  const ids =
    input?.leagueId && ESPN_LEAGUES[input.leagueId]
      ? [input.leagueId]
      : Object.keys(ESPN_LEAGUES).map(Number);

  const settled = await Promise.allSettled(
    ids.map(async (id) => {
      const slug = ESPN_LEAGUES[id];
      if (!slug) return [] as LiveMatchSummary[];
      const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/scoreboard?dates=${dateCompact}&limit=100`;
      const data = obj(await fetchCached(url, LIVE_BOARD_TTL_MS));
      const events = arr(data["events"]);
      const out: LiveMatchSummary[] = [];
      for (const ev of events) {
        const evo = obj(ev);
        const eventId = str(evo["id"]);
        const comp = obj(arr(evo["competitions"])[0]);
        const competitors = arr(comp["competitors"]).map((c) => obj(c));
        const homeNode = competitors.find((c) => c["homeAway"] === "home");
        const awayNode = competitors.find((c) => c["homeAway"] === "away");
        if (!eventId || !homeNode || !awayNode) continue;

        const stateRaw = str(obj(obj(comp["status"])["type"])["state"]);
        const status: "pre" | "in" | "post" =
          stateRaw === "in" ? "in" : stateRaw === "post" ? "post" : "pre";
        const statusType = obj(obj(comp["status"])["type"]);
        const statusText =
          str(statusType["shortDetail"]) || str(statusType["description"]) || str(evo["date"]);
        const clock = str(obj(comp["status"])["displayClock"]);
        const venue = str(obj(comp["venue"])["fullName"]);

        out.push({
          id: `espn-${eventId}`,
          eventId,
          leagueId: id,
          league: LEAGUE_DISPLAY[id] ?? slug,
          home: str(obj(homeNode["team"])["displayName"]) || str(obj(homeNode["team"])["name"]),
          away: str(obj(awayNode["team"])["displayName"]) || str(obj(awayNode["team"])["name"]),
          homeScore: numOrNull(homeNode["score"]) ?? 0,
          awayScore: numOrNull(awayNode["score"]) ?? 0,
          status,
          statusText,
          clock,
          kickoff: str(evo["date"]),
          ...(venue ? { venue } : {}),
        });
      }
      return out;
    }),
  );

  const matches: LiveMatchSummary[] = [];
  for (const s of settled) {
    if (s.status === "fulfilled") matches.push(...s.value);
  }
  matches.sort((a, b) => {
    const rank = (st: "pre" | "in" | "post") => (st === "in" ? 0 : st === "pre" ? 1 : 2);
    if (rank(a.status) !== rank(b.status)) return rank(a.status) - rank(b.status);
    return a.kickoff.localeCompare(b.kickoff);
  });

  return { matches, updatedAt: new Date().toISOString() };
}

export async function fetchGoalPulseMatchDetail(input: {
  leagueId: number;
  eventId: string;
}): Promise<LiveMatchDetail> {
  const slug = ESPN_LEAGUES[input.leagueId];
  if (!slug || !/^\d{1,20}$/.test(input.eventId)) {
    throw new Error("Invalid league or event identifier");
  }
  const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/summary?event=${input.eventId}`;
  const data = obj(await fetchCached(url, LIVE_DETAIL_TTL_MS));

  const gameInfo = obj(data["gameInfo"]);
  const venue = str(obj(gameInfo["venue"])["fullName"]);
  const officials = arr(gameInfo["officials"])
    .map((o) => str(obj(o)["displayName"]))
    .filter(Boolean);

  const bsTeams = arr(obj(data["boxscore"])["teams"]).map((t) => obj(t));
  const homeStatNode = bsTeams.find((t) => t["homeAway"] === "home") ?? bsTeams[0];
  const awayStatNode = bsTeams.find((t) => t["homeAway"] === "away") ?? bsTeams[1];

  const rosters = arr(data["rosters"]).map((r) => obj(r));
  const homeRosterNode = rosters.find((r) => r["homeAway"] === "home") ?? rosters[0];
  const awayRosterNode = rosters.find((r) => r["homeAway"] === "away") ?? rosters[1];

  const events: LiveMatchEvent[] = arr(data["keyEvents"])
    .map((ev) => {
      const e = obj(ev);
      const clock = str(obj(e["clock"])["displayValue"]);
      const type = str(obj(e["type"])["text"]);
      const text = str(e["text"]);
      return {
        minute: clock,
        minuteNum: parseMinuteNumber(clock),
        type,
        text,
        scoringPlay: Boolean(e["scoringPlay"]),
      };
    })
    .filter((e) => e.type || e.text);

  return {
    eventId: input.eventId,
    leagueId: input.leagueId,
    ...(venue ? { venue } : {}),
    officials,
    homeStats: homeStatNode ? parseStats(homeStatNode) : null,
    awayStats: awayStatNode ? parseStats(awayStatNode) : null,
    homeLineup: homeRosterNode ? parseLineup(homeRosterNode) : null,
    awayLineup: awayRosterNode ? parseLineup(awayRosterNode) : null,
    events,
    goalBuckets: buildGoalTimingBuckets(events),
  };
}
