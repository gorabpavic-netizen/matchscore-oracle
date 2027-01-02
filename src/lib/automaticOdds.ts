import {
  calculatePrediction,
  oddsFromAverages,
  type Odds,
  type ModelOptions,
} from "./calculationEngine";
import { fairHints, OPTIONAL_MARKETS } from "./marketHints";
import type { Fixture } from "./appData";

/** Only upcoming matches: pre-match prices cannot explain a live or settled match. */
export function canLoadMatchOdds(f: Fixture): boolean {
  return !f.actual && (!f.status || f.status === "NS") && Date.parse(f.kickoff) > Date.now();
}

/** Low-information prior, not a bookmaker quote or team-specific statistic. */
export function baselineOdds(): Odds {
  return oddsFromAverages({
    homeFor: 1.52,
    homeAgainst: 1.23,
    awayFor: 1.23,
    awayAgainst: 1.52,
    homePlayed: 0,
    awayPlayed: 0,
  });
}

/** Display every market, but never recycle model output as independent market evidence. */
export function completeMatchOdds(f: Fixture): Fixture {
  if (!canLoadMatchOdds(f)) return f;
  const base = f.odds ?? baselineOdds();
  const estimated = !f.odds || Boolean(f.estimated);
  const generated = new Set<keyof Odds>(f.estimatedMarkets ?? []);
  if (estimated) Object.keys(base).forEach((k) => generated.add(k as keyof Odds));
  const options: ModelOptions = {
    estimated,
    estimatedMarkets: [...generated],
    ...(f.league ? { league: f.league } : {}),
  };
  const hints = fairHints(calculatePrediction(base, options));
  const odds: Odds = { ...base };
  for (const key of OPTIONAL_MARKETS) {
    if (odds[key] === undefined) {
      odds[key] = Number(hints[key]);
      generated.add(key);
    }
  }
  return {
    ...f,
    odds,
    estimated,
    estimatedMarkets: [...generated],
    oddsSource: f.oddsSource ?? (estimated ? "estimated" : undefined),
    estimateBasis: f.estimateBasis ?? (f.odds ? (estimated ? "season" : undefined) : "baseline"),
  };
}
