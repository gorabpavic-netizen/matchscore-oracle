import { ESPN_LEAGUES, readEspnFixtures, readEspnSummaryOdds, readEspnStandings } from "./espnData";
import { oddsFromAverages } from "./calculationEngine";
import { addDays } from "./footballData";
import type { Fixture } from "./appData";

async function read(url: string): Promise<unknown> {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(12000),
    headers: { Accept: "application/json", "User-Agent": "ScoreOracle/1.0" },
  });
  if (!response.ok) throw new Error(`ESPN status ${response.status}`);
  return response.json();
}

const MAX_SUMMARY_ENRICH = 24;

/** On-demand lookup is not subject to the list's first-24 enrichment limit. */
export async function findEspnMatchOdds(input: { leagueId: number; eventId: string }) {
  const slug = ESPN_LEAGUES[input.leagueId];
  if (!slug) return { odds: null, oddsSource: undefined, estimated: false };
  const summary = await read(`https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/summary?event=${input.eventId}`).catch(() => null);
  const prices = readEspnSummaryOdds(summary);
  if (prices) return { odds: prices.odds, oddsSource: prices.source, estimated: false };
  // Summary supplies team IDs; never match teams by their possibly ambiguous names.
  const doc = summary as { header?: { competitions?: { competitors?: { homeAway?: string; team?: { id?: string } }[] }[] } } | null;
  const teams = doc?.header?.competitions?.[0]?.competitors ?? [];
  const homeId = teams.find(t => t.homeAway === "home")?.team?.id;
  const awayId = teams.find(t => t.homeAway === "away")?.team?.id;
  if (!homeId || !awayId) return { odds: null, oddsSource: undefined, estimated: false };
  const standings = await read(`https://site.api.espn.com/apis/v2/sports/soccer/${slug}/standings`).catch(() => null);
  const stats = readEspnStandings(standings), home = stats.get(homeId), away = stats.get(awayId);
  if (!home || !away) return { odds: null, oddsSource: undefined, estimated: false };
  return { odds: oddsFromAverages({ homeFor: home.scored / home.played, homeAgainst: home.conceded / home.played,
    awayFor: away.scored / away.played, awayAgainst: away.conceded / away.played,
<<<<<<< HEAD
    homePlayed: home.played, awayPlayed: away.played, overall: true }), oddsSource: "estimated" as const, estimated: true };
=======
    homePlayed: home.played, awayPlayed: away.played }), oddsSource: "estimated" as const, estimated: true };
>>>>>>> 822bb91ed97ab1400557c0d6545a7d5b6e03bddf
}

/** Only public ESPN data, fixed hosts and allowlisted leagues; no user credentials. */
export async function findEspnMatches(input: {
  leagueId: number;
  date: string;
  days: number;
  timezone: string;
}) {
  const leagues = input.leagueId ? [input.leagueId] : Object.keys(ESPN_LEAGUES).map(Number);
  const fixtures: Fixture[] = [];
  let failed = 0;

  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: input.timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const currentDay = formatter.format(new Date());

  // Sequential leagues bound outbound concurrency to three requests at a time.
  for (const id of leagues) {
    const slug = ESPN_LEAGUES[id];
    if (!slug) {
      failed++;
      continue;
    }
    let standings: unknown = null;
    if (input.date >= currentDay) {
      standings = await read(
        `https://site.api.espn.com/apis/v2/sports/soccer/${slug}/standings`,
      ).catch(() => null);
    }
    const dates = Array.from({ length: input.days + 2 }, (_, i) => addDays(input.date, i - 1));
    for (let i = 0; i < dates.length; i += 3) {
      const results = await Promise.allSettled(
        dates
          .slice(i, i + 3)
          .map((date) =>
            read(
              `https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/scoreboard?dates=${date.replaceAll("-", "")}&limit=100`,
            ),
          ),
      );
      for (const result of results) {
        if (result.status === "rejected") {
          failed++;
          continue;
        }
        fixtures.push(...readEspnFixtures(result.value, id, standings));
      }
    }
  }

  const end = addDays(input.date, input.days - 1);
  const unique = new Map(
    fixtures
      .filter((f) => {
        const day = formatter.format(new Date(f.kickoff));
        return day >= input.date && day <= end;
      })
      .map((f) => [f.id, f]),
  );
  const list = [...unique.values()].sort((a, b) => a.kickoff.localeCompare(b.kickoff));

  // Enrich upcoming matches with ESPN summary to pick up Bet 365 odds when published.
  const upcoming = list.filter((f) => f.status === "NS").slice(0, MAX_SUMMARY_ENRICH);
  for (let i = 0; i < upcoming.length; i += 3) {
    const batch = upcoming.slice(i, i + 3);
    const summaries = await Promise.allSettled(
      batch.map((f) => {
        const slug = f.leagueId ? ESPN_LEAGUES[f.leagueId] : undefined;
        const eventId = f.id.replace(/^espn-/, "");
        if (!slug || !/^\d+$/.test(eventId)) return Promise.resolve(null);
        return read(
          `https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/summary?event=${eventId}`,
        );
      }),
    );
    summaries.forEach((result, idx) => {
      if (result.status !== "fulfilled" || !result.value) return;
      const target = batch[idx];
      if (!target) return;
      const enriched = readEspnSummaryOdds(result.value);
      if (!enriched) return;
      // Prefer Bet 365, or fill in markets missing from scoreboard.
      if (enriched.source === "bet365" || !target.odds || target.estimated) {
        target.odds = { ...(target.estimated ? {} : target.odds), ...enriched.odds };
        target.oddsSource = enriched.source;
        target.estimated = false;
      }
    });
  }

  return { fixtures: list, failed };
}
