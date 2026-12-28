export type EloOptions = {
  /** Home-field advantage expressed in Elo points (typically 55–80). */
  homeAdvantage?: number;
  /** Learning rate K for rating updates. */
  kFactor?: number;
};

export function expectedEloScore(
  homeRating: number,
  awayRating: number,
  homeAdvantage = 65,
): number {
  const diff = homeRating + homeAdvantage - awayRating;
  return 1 / (1 + Math.pow(10, -diff / 400));
}

/**
 * Margin-of-victory adjusted Elo update for a completed 90-minute match.
 */
export function updateElo(
  homeRating: number,
  awayRating: number,
  homeGoals: number,
  awayGoals: number,
  options: EloOptions = {},
): { home: number; away: number; delta: number } {
  const homeAdvantage = options.homeAdvantage ?? 65;
  const k = options.kFactor ?? 20;

  const expectedHome = expectedEloScore(homeRating, awayRating, homeAdvantage);
  const actualHome = homeGoals > awayGoals ? 1 : homeGoals === awayGoals ? 0.5 : 0;
  const goalDiff = Math.abs(homeGoals - awayGoals);
  const marginMultiplier = goalDiff <= 1 ? 1 : Math.min(2.5, Math.log(goalDiff + 1) + 0.5);

  const delta = k * marginMultiplier * (actualHome - expectedHome);
  return {
    home: Math.round((homeRating + delta) * 10) / 10,
    away: Math.round((awayRating - delta) * 10) / 10,
    delta: Math.round(delta * 10) / 10,
  };
}

/**
 * Converts an Elo gap into normalized 1X2 probabilities with a realistic draw peak.
 */
export function eloMatchProbabilities(
  homeRating: number,
  awayRating: number,
  homeAdvantage = 65,
): { home: number; draw: number; away: number } {
  const diff = Math.abs(homeRating + homeAdvantage - awayRating);
  const winShare = expectedEloScore(homeRating, awayRating, homeAdvantage);
  // Draws peak near equal strength (~28%) and decay smoothly for mismatched sides.
  const draw = Math.max(0.1, Math.min(0.32, 0.28 * Math.exp(-Math.pow(diff / 340, 2))));
  const remaining = 1 - draw;
  return {
    home: Math.round(winShare * remaining * 10000) / 10000,
    draw: Math.round(draw * 10000) / 10000,
    away: Math.round((1 - winShare) * remaining * 10000) / 10000,
  };
}

/**
 * Gentle multiplicative modifiers for expected goals (lambdas), safely clamped.
 */
export function eloLambdaFactors(
  homeRating: number,
  awayRating: number,
  homeAdvantage = 65,
): { homeFactor: number; awayFactor: number } {
  const diff = (homeRating + homeAdvantage - awayRating) / 400;
  const homeFactor = Math.max(0.7, Math.min(1.4, Math.pow(10, diff * 0.18)));
  const awayFactor = Math.max(0.7, Math.min(1.4, Math.pow(10, -diff * 0.18)));
  return {
    homeFactor: Math.round(homeFactor * 1000) / 1000,
    awayFactor: Math.round(awayFactor * 1000) / 1000,
  };
}

