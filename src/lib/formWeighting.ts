export type RecentMatch = {
  scored: number;
  conceded: number;
};

export type WeightedForm = {
  scoredPerGame: number;
  concededPerGame: number;
  effectiveMatches: number;
};

/**
 * Computes recency-weighted goal averages.
 * `matches` must be ordered from MOST RECENT (index 0) to oldest.
 * Small samples shrink smoothly toward `leagueAvgGoals`.
 */
export function weightedForm(
  matches: RecentMatch[],
  options: { decay?: number; priorWeight?: number; leagueAvgGoals?: number } = {},
): WeightedForm | null {
  const valid = matches.filter(
    (m) =>
      Number.isFinite(m.scored) &&
      Number.isFinite(m.conceded) &&
      m.scored >= 0 &&
      m.conceded >= 0 &&
      m.scored <= 20 &&
      m.conceded <= 20,
  );
  if (!valid.length) return null;

  const decay = options.decay ?? 0.85;
  const priorWeight = options.priorWeight ?? 3;
  const leagueAvg = options.leagueAvgGoals ?? 1.35;

  let weightSum = 0;
  let scoredSum = 0;
  let concededSum = 0;

  valid.forEach((m, index) => {
    const w = Math.pow(decay, index);
    weightSum += w;
    scoredSum += w * m.scored;
    concededSum += w * m.conceded;
  });

  const scoredPerGame = (scoredSum + priorWeight * leagueAvg) / (weightSum + priorWeight);
  const concededPerGame = (concededSum + priorWeight * leagueAvg) / (weightSum + priorWeight);

  return {
    scoredPerGame: Math.round(scoredPerGame * 100) / 100,
    concededPerGame: Math.round(concededPerGame * 100) / 100,
    effectiveMatches: Math.round(weightSum * 100) / 100,
  };
}

/**
 * Blends venue-weighted attack/defence rates into match expected goals (lambdas).
 */
export function expectedGoalsFromForm(
  homeForm: WeightedForm,
  awayForm: WeightedForm,
  options: { homeAdvantage?: number; leagueAvgGoals?: number } = {},
): { home: number; away: number } {
  const leagueAvg = Math.max(0.5, options.leagueAvgGoals ?? 1.35);
  const homeAdvantage = options.homeAdvantage ?? 1.12;

  const rawHome = ((homeForm.scoredPerGame * awayForm.concededPerGame) / leagueAvg) * homeAdvantage;
  const rawAway = (awayForm.scoredPerGame * homeForm.concededPerGame) / leagueAvg;

  return {
    home: Math.max(0.15, Math.min(6, Math.round(rawHome * 100) / 100)),
    away: Math.max(0.15, Math.min(6, Math.round(rawAway * 100) / 100)),
  };
}

