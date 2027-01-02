import { z } from "zod";
import { LEAGUES, type Fixture } from "./appData";
import { oddsFromAverages, type Odds } from "./calculationEngine";
import { weightedForm, type RecentMatch } from "./formWeighting";

export const ESPN_LEAGUES: Record<number, string> = {
  39: "eng.1",
  140: "esp.1",
  135: "ita.1",
  78: "ger.1",
  61: "fra.1",
  2: "uefa.champions",
  3: "uefa.europa",
  88: "ned.1",
  94: "por.1",
  179: "sco.1",
  203: "tur.1",
  144: "bel.1",
};

const object = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const round2 = (n: number) => Math.round(n * 100) / 100;
const validDecimal = (n: number) => Number.isFinite(n) && n >= 1.01 && n <= 100;

/** ESPN moneylines are American prices, never decimal odds. */
export function americanOdds(v: unknown): number | null {
  if (typeof v !== "string" && typeof v !== "number") return null;
  const n = Number(v);
  if (!Number.isFinite(n) || Math.abs(n) < 100) return null;
  const price = n > 0 ? 1 + n / 100 : 1 + 100 / Math.abs(n);
  return validDecimal(price) ? round2(price) : null;
}

/** Bet 365 inside ESPN summary uses fractional odds like "16/5" or decimal values. */
export function fractionalOrDecimalOdds(v: unknown): number | null {
  if (typeof v === "number") return validDecimal(v) ? round2(v) : null;
  if (typeof v !== "string") return null;
  const text = v.trim();
  const frac = /^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/.exec(text);
  if (frac) {
    const num = Number(frac[1]);
    const den = Number(frac[2]);
    if (den <= 0) return null;
    const dec = 1 + num / den;
    return validDecimal(dec) ? round2(dec) : null;
  }
  const n = Number(text);
  return validDecimal(n) ? round2(n) : null;
}

const isBet365Provider = (row: Record<string, unknown>) =>
  /bet\s*365/i.test(String(object(row["provider"])["name"] ?? ""));

function parseTotalLine(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string") return null;
  const cleaned = v.trim().replace(/^[ouOU]/, "");
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function attachTotal(odds: Odds, line: number | null, over: number | null, under: number | null) {
  if (line === null || !over || !under) return;
  if (line === 1.5) {
    odds.over15 = over;
    odds.under15 = under;
  } else if (line === 2.5) {
    odds.over25 = over;
    odds.under25 = under;
  } else if (line === 3.5) {
    odds.over35 = over;
    odds.under35 = under;
  }
}

export type EspnOddsResult = {
  odds: Odds;
  source: "bet365" | "espn";
};

function readBet365Row(row: Record<string, unknown>): Odds | null {
  const teamOdds = object(object(row["bettingOdds"])["teamOdds"]);
  const preHome = fractionalOrDecimalOdds(object(teamOdds["preMatchFullTimeResultHome"])["value"]);
  const preDraw = fractionalOrDecimalOdds(object(teamOdds["preMatchFullTimeResultDraw"])["value"]);
  const preAway = fractionalOrDecimalOdds(object(teamOdds["preMatchFullTimeResultAway"])["value"]);
  // Always use the coherent pre-match snapshot when all 3 prices exist so live/in-play
  // prices never mix with pre-match values near kickoff or after full time.
  const usePre = Boolean(preHome && preDraw && preAway);
  const home = usePre
    ? preHome
    : (fractionalOrDecimalOdds(object(object(row["homeTeamOdds"])["odds"])["value"]) ?? preHome);
  const draw = usePre
    ? preDraw
    : (fractionalOrDecimalOdds(object(row["drawOdds"])["value"]) ?? preDraw);
  const away = usePre
    ? preAway
    : (fractionalOrDecimalOdds(object(object(row["awayTeamOdds"])["odds"])["value"]) ?? preAway);

  if (!home || !draw || !away) return null;

  const odds: Odds = { home, draw, away };
  const line = parseTotalLine(object(teamOdds["preMatchOverUnderHandicap"])["value"]);
  const over = fractionalOrDecimalOdds(object(teamOdds["preMatchGoalLineOver"])["value"]);
  const under = fractionalOrDecimalOdds(object(teamOdds["preMatchGoalLineUnder"])["value"]);
  attachTotal(odds, line, over, under);
  return odds;
}

function attachRowTotals(odds: Odds, row: Record<string, unknown>): void {
  const totals = object(row["total"]);
  const overObj = object(object(totals["over"])["close"]);
  const underObj = object(object(totals["under"])["close"]);
  const overLine = parseTotalLine(overObj["line"] ?? row["overUnder"]);
  const underLine = parseTotalLine(underObj["line"] ?? row["overUnder"]);
  const o = americanOdds(overObj["odds"] ?? row["overOdds"]);
  const u = americanOdds(underObj["odds"] ?? row["underOdds"]);
  if (overLine !== null && overLine === underLine) {
    attachTotal(odds, overLine, o, u);
  }
}

function readAmericanRow(row: Record<string, unknown>): Odds | null {
  const ml = object(row["moneyline"]);
  const price = (side: string, legacy: string) =>
    americanOdds(object(object(ml[side])["close"])["odds"]) ??
    americanOdds(object(row[legacy])["moneyLine"]);
  const home = price("home", "homeTeamOdds");
  const away = price("away", "awayTeamOdds");
  const draw = price("draw", "drawOdds");
  if (!home || !away || !draw) return null;

  const odds: Odds = { home, draw, away };
  attachRowTotals(odds, row);
  return odds;
}

function mergeMissingTotals(base: Odds, extra: Partial<Odds>): void {
  if (base.over15 === undefined && extra.over15 !== undefined && extra.under15 !== undefined) {
    base.over15 = extra.over15;
    base.under15 = extra.under15;
  }
  if (base.over25 === undefined && extra.over25 !== undefined && extra.under25 !== undefined) {
    base.over25 = extra.over25;
    base.under25 = extra.under25;
  }
  if (base.over35 === undefined && extra.over35 !== undefined && extra.under35 !== undefined) {
    base.over35 = extra.over35;
    base.under35 = extra.under35;
  }
}

/** Prefers Bet 365 when present (ESPN summary); supplements missing O/U lines from other providers. */
export function readEspnOddsWithSource(v: unknown): EspnOddsResult | null {
  const rows = list(v).map(object);
  for (const row of rows) {
    if (!isBet365Provider(row)) continue;
    const odds = readBet365Row(row);
    if (!odds) continue;
    // Bet365 often uses Asian 2.25/3.0 goal lines while DraftKings carries exact 2.5 totals.
    for (const other of rows) {
      if (other === row) continue;
      const extra: Odds = { home: odds.home, draw: odds.draw, away: odds.away };
      attachRowTotals(extra, other);
      mergeMissingTotals(odds, extra);
    }
    return { odds, source: "bet365" };
  }
  for (const row of rows) {
    const odds = readAmericanRow(row);
    if (odds) return { odds, source: "espn" };
  }
  return null;
}

/** Backwards-compatible wrapper used by existing callers/tests. */
export function readEspnOdds(v: unknown): Odds | null {
  return readEspnOddsWithSource(v)?.odds ?? null;
}

/** Reads summary endpoint odds (Bet 365 first, then pickcenter/other providers). */
export function readEspnSummaryOdds(body: unknown): EspnOddsResult | null {
  const doc = object(body);
  return readEspnOddsWithSource(doc["odds"]) ?? readEspnOddsWithSource(doc["pickcenter"]);
}

export type EspnSummaryContext = {
  homeId?: string;
  awayId?: string;
  homeForm?: string;
  awayForm?: string;
  homeRecord?: string;
  awayRecord?: string;
  h2h?: string;
  homeAvgFor?: number;
  homeAvgAgainst?: number;
  awayAvgFor?: number;
  awayAvgAgainst?: number;
  homeRecentGames?: number;
  awayRecentGames?: number;
  homeRestDays?: number;
  awayRestDays?: number;
  homeInjuries?: number;
  awayInjuries?: number;
};

function parseFormEntry(raw: unknown): {
  teamId?: string;
  form?: string;
  avgFor?: number;
  avgAgainst?: number;
  games: number;
  lastGameIso?: string;
} | null {
  const block = object(raw);
  const teamId =
    typeof object(block["team"])["id"] === "string"
      ? String(object(block["team"])["id"])
      : undefined;
  const events = list(block["events"]);
  if (!events.length) return null;
  const recentMatches: RecentMatch[] = [];
  let games = 0;
  let lastGameIso: string | undefined;
  const letters: string[] = [];
  for (let idx = 0; idx < events.length; idx++) {
    const ev = object(events[idx]);
    const homeId = typeof ev["homeTeamId"] === "string" ? ev["homeTeamId"] : undefined;
    const awayId = typeof ev["awayTeamId"] === "string" ? ev["awayTeamId"] : undefined;
    const hs = Number(ev["homeTeamScore"]);
    const as = Number(ev["awayTeamScore"]);
    if (!Number.isFinite(hs) || !Number.isFinite(as) || hs < 0 || as < 0) continue;
    const isHome = teamId && homeId ? teamId === homeId : ev["atVs"] === "vs";
    const isAway = teamId && awayId ? teamId === awayId : ev["atVs"] === "@";
    if (!isHome && !isAway) continue;
    if (
      !lastGameIso &&
      typeof ev["gameDate"] === "string" &&
      Number.isFinite(Date.parse(ev["gameDate"]))
    ) {
      lastGameIso = ev["gameDate"];
    }
    recentMatches.push({
      scored: isHome ? hs : as,
      conceded: isHome ? as : hs,
    });
    games++;
    const res = String(ev["gameResult"] ?? "").toUpperCase();
    if (res === "W" || res === "D" || res === "L") letters.push(res);
  }
  const wf = weightedForm(recentMatches, { decay: 0.82, priorWeight: 2, leagueAvgGoals: 1.35 });
  if (!games || !wf) return null;
  return {
    ...(teamId ? { teamId } : {}),
    ...(letters.length ? { form: letters.slice(0, 5).join("") } : {}),
    avgFor: wf.scoredPerGame,
    avgAgainst: wf.concededPerGame,
    games,
    ...(lastGameIso ? { lastGameIso } : {}),
  };
}

function parseInjuryCounts(
  doc: Record<string, unknown>,
  homeId?: string,
  awayId?: string,
): {
  homeInjuries?: number;
  awayInjuries?: number;
} {
  const blocks = list(doc["injuries"]).map(object);
  if (!blocks.length) return {};
  const countActive = (teamId: string | undefined) => {
    if (!teamId) return undefined;
    const row = blocks.find((b) => String(object(b["team"])["id"] ?? "") === teamId);
    if (!row) return undefined;
    const items = list(row["injuries"]).map(object);
    const active = items.filter((item) =>
      /out|doubtful|suspend|injur/i.test(
        String(item["status"] ?? object(item["type"])["description"] ?? ""),
      ),
    ).length;
    return active > 0 ? active : 0;
  };
  const h = countActive(homeId);
  const a = countActive(awayId);
  return {
    ...(h !== undefined ? { homeInjuries: h } : {}),
    ...(a !== undefined ? { awayInjuries: a } : {}),
  };
}

function parseRecord(rawCompetitor: Record<string, unknown>): string | undefined {
  const recs = list(rawCompetitor["record"]).map(object);
  const total = recs.find((r) => r["type"] === "total")?.["summary"];
  const pts = recs.find((r) => r["type"] === "points")?.["summary"];
  if (typeof total === "string" && total) {
    return typeof pts === "string" && pts ? `${total} (${pts} pts)` : total;
  }
  return undefined;
}

/** Extracts real form, W-D-L records, time-decayed goal averages, rest days, injuries, and H2H from an ESPN summary. */
export function readEspnSummaryContext(body: unknown): EspnSummaryContext {
  const doc = object(body);
  const comps = list(object(doc["header"])["competitions"]);
  const comp0 = object(comps[0]);
  const kickoffMs = typeof comp0["date"] === "string" ? Date.parse(comp0["date"]) : NaN;
  const competitors = list(comp0["competitors"]).map(object);
  const homeComp = competitors.find((c) => c["homeAway"] === "home") ?? {};
  const awayComp = competitors.find((c) => c["homeAway"] === "away") ?? {};
  const homeId =
    typeof object(homeComp["team"])["id"] === "string"
      ? String(object(homeComp["team"])["id"])
      : undefined;
  const awayId =
    typeof object(awayComp["team"])["id"] === "string"
      ? String(object(awayComp["team"])["id"])
      : undefined;

  const ctx: EspnSummaryContext = {
    ...(homeId ? { homeId } : {}),
    ...(awayId ? { awayId } : {}),
  };

  const homeFormRaw =
    typeof homeComp["form"] === "string"
      ? homeComp["form"]
          .replace(/[^WDL]/gi, "")
          .toUpperCase()
          .slice(0, 5)
      : "";
  const awayFormRaw =
    typeof awayComp["form"] === "string"
      ? awayComp["form"]
          .replace(/[^WDL]/gi, "")
          .toUpperCase()
          .slice(0, 5)
      : "";
  if (homeFormRaw) ctx.homeForm = homeFormRaw;
  if (awayFormRaw) ctx.awayForm = awayFormRaw;

  const hr = parseRecord(homeComp);
  const ar = parseRecord(awayComp);
  if (hr) ctx.homeRecord = hr;
  if (ar) ctx.awayRecord = ar;

  const lastFive = list(doc["lastFiveGames"])
    .map(parseFormEntry)
    .filter((x): x is NonNullable<typeof x> => Boolean(x));
  const homeL5 = lastFive.find((x) => homeId && x.teamId === homeId) ?? lastFive[0];
  const awayL5 =
    lastFive.find((x) => awayId && x.teamId === awayId) ??
    (lastFive.length > 1 ? lastFive[1] : undefined);
  const restFrom = (iso?: string) => {
    if (!iso || !Number.isFinite(kickoffMs)) return undefined;
    const prev = Date.parse(iso);
    if (!Number.isFinite(prev) || prev >= kickoffMs) return undefined;
    return Math.max(1, Math.min(21, Math.round((kickoffMs - prev) / 86400_000)));
  };
  if (homeL5 && homeL5 !== awayL5) {
    if (!ctx.homeForm && homeL5.form) ctx.homeForm = homeL5.form;
    if (homeL5.avgFor !== undefined) ctx.homeAvgFor = homeL5.avgFor;
    if (homeL5.avgAgainst !== undefined) ctx.homeAvgAgainst = homeL5.avgAgainst;
    ctx.homeRecentGames = homeL5.games;
    const r = restFrom(homeL5.lastGameIso);
    if (r !== undefined) ctx.homeRestDays = r;
  }
  if (awayL5 && awayL5 !== homeL5) {
    if (!ctx.awayForm && awayL5.form) ctx.awayForm = awayL5.form;
    if (awayL5.avgFor !== undefined) ctx.awayAvgFor = awayL5.avgFor;
    if (awayL5.avgAgainst !== undefined) ctx.awayAvgAgainst = awayL5.avgAgainst;
    ctx.awayRecentGames = awayL5.games;
    const r = restFrom(awayL5.lastGameIso);
    if (r !== undefined) ctx.awayRestDays = r;
  }

  const inj = parseInjuryCounts(doc, homeId, awayId);
  if (inj.homeInjuries !== undefined) ctx.homeInjuries = inj.homeInjuries;
  if (inj.awayInjuries !== undefined) ctx.awayInjuries = inj.awayInjuries;

  // Head-to-head formatted current-home-first (at most 5 matches for parseH2H).
  const series = list(doc["seasonseries"]).map(object);
  const h2hEvents = list(
    series.find((s) => s["type"] === "head-to-head")?.["events"] ?? series[0]?.["events"],
  ).map(object);
  const h2hScores: string[] = [];
  for (const ev of h2hEvents) {
    if (h2hScores.length >= 5) break;
    const st = object(ev["statusType"]);
    if (st["completed"] === false) continue;
    const evComps = list(ev["competitors"]).map(object);
    if (evComps.length < 2) continue;
    const findSide = (targetId: string | undefined) =>
      targetId
        ? evComps.find((c) => String(object(c["team"])["id"] ?? "") === targetId)
        : undefined;
    const hSide = findSide(homeId);
    const aSide = findSide(awayId);
    if (!hSide || !aSide) continue;
    const hg = Number(hSide["score"]);
    const ag = Number(aSide["score"]);
    if (!Number.isFinite(hg) || !Number.isFinite(ag) || hg < 0 || ag < 0 || hg > 20 || ag > 20)
      continue;
    h2hScores.push(`${Math.round(hg)}-${Math.round(ag)}`);
  }
  if (h2hScores.length) ctx.h2h = h2hScores.join(", ");

  return ctx;
}

type TeamStats = { played: number; scored: number; conceded: number };

export function readEspnStandings(body: unknown): Map<string, TeamStats> {
  const result = new Map<string, TeamStats>();
  const visit = (raw: unknown, depth: number) => {
    if (depth > 6) return;
    const node = object(raw);
    for (const rawEntry of list(object(node["standings"])["entries"])) {
      const entry = object(rawEntry);
      const id = object(entry["team"])["id"];
      const stats = list(entry["stats"]).map(object);
      const value = (name: string) => stats.find((s) => s["name"] === name)?.["value"];
      const played = value("gamesPlayed");
      const scored = value("pointsFor");
      const conceded = value("pointsAgainst");
      if (
        typeof id === "string" &&
        typeof played === "number" &&
        played > 0 &&
        typeof scored === "number" &&
        scored >= 0 &&
        typeof conceded === "number" &&
        conceded >= 0 &&
        [played, scored, conceded].every(Number.isFinite)
      ) {
        result.set(id, { played, scored, conceded });
      }
    }
    for (const child of list(node["children"])) visit(child, depth + 1);
  };
  visit(body, 0);
  return result;
}

const competitor = z.object({
  homeAway: z.string(),
  team: z.object({ id: z.string(), displayName: z.string() }),
  score: z.string().optional(),
});

const eventSchema = z.object({
  id: z.string().regex(/^\d+$/),
  date: z.string(),
  competitions: z
    .array(
      z.object({
        competitors: z.array(competitor),
        odds: z.unknown().optional(),
        status: z.object({
          type: z.object({ state: z.string(), name: z.string(), completed: z.boolean() }),
        }),
      }),
    )
    .min(1),
});

export function readEspnFixtures(
  body: unknown,
  leagueId: number,
  standings: unknown = null,
): Fixture[] {
  const stats = readEspnStandings(standings);
  return list(object(body)["events"]).flatMap((raw) => {
    const parsed = eventSchema.safeParse(raw);
    if (!parsed.success) return [];
    const event = parsed.data;
    const game = event.competitions[0];
    if (!game || !Number.isFinite(Date.parse(event.date))) return [];
    const home = game.competitors.find((t) => t.homeAway === "home");
    const away = game.competitors.find((t) => t.homeAway === "away");
    if (!home || !away) return [];
    const state = game.status.type;
    const status = /POSTPONED/.test(state.name)
      ? "PST"
      : /CANCELED/.test(state.name)
        ? "CANC"
        : /ABANDONED/.test(state.name)
          ? "ABD"
          : state.completed
            ? "FT"
            : state.state === "in"
              ? "LIVE"
              : "NS";

    const priced = status === "NS" ? readEspnOddsWithSource(game.odds) : null;
    let odds: Odds | null = priced?.odds ?? null;
    let oddsSource: Fixture["oddsSource"] = priced?.source;
    let estimated = false;

    const h = stats.get(home.team.id);
    const a = stats.get(away.team.id);
    if (!odds && status === "NS" && h && a) {
      odds = oddsFromAverages({
        homeFor: h.scored / h.played,
        homeAgainst: h.conceded / h.played,
        awayFor: a.scored / a.played,
        awayAgainst: a.conceded / a.played,
        homePlayed: h.played,
        awayPlayed: a.played,
        overall: true,
      });
      oddsSource = "estimated";
      estimated = true;
    }

    const fixture: Fixture = {
      id: `espn-${event.id}`,
      home: home.team.displayName,
      away: away.team.displayName,
      league: LEAGUES.find((l) => l.id === leagueId)?.name ?? "ESPN",
      leagueId,
      kickoff: event.date,
      status,
      odds,
      ...(oddsSource ? { oddsSource } : {}),
      estimated,
      checked: true,
      ...(h
        ? {
            homeAvgFor: round2(h.scored / h.played),
            homeAvgAgainst: round2(h.conceded / h.played),
            homeRecentGames: h.played,
          }
        : {}),
      ...(a
        ? {
            awayAvgFor: round2(a.scored / a.played),
            awayAvgAgainst: round2(a.conceded / a.played),
            awayRecentGames: a.played,
          }
        : {}),
    };
    if (
      state.completed &&
      status === "FT" &&
      /^\d+$/.test(home.score ?? "") &&
      /^\d+$/.test(away.score ?? "")
    ) {
      fixture.actual = `${home.score}-${away.score}`;
    }
    return [fixture];
  });
}
