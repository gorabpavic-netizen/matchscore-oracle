export type LeagueProfile = {
  id: string;
  label: string;
  avgHomeGoals: number;
  avgAwayGoals: number;
  /** Multiplicative home-field boost applied to expected home goals. */
  homeAdvantage: number;
  /** Low-score correlation parameter for Dixon–Coles adjustment. */
  rho: number;
  /** Empirical share of total match goals scored in the 2nd half (typically 0.53–0.57). */
  secondHalfShare: number;
};

/**
 * Baseline league profiles (typical recent European season averages).
 * Recalibrate these values on your own historical dataset when available.
 */
export const DEFAULT_LEAGUE_PROFILE: LeagueProfile = {
  id: "default",
  label: "Default Football",
  avgHomeGoals: 1.5,
  avgAwayGoals: 1.2,
  homeAdvantage: 1.12,
  rho: -0.02,
  secondHalfShare: 0.55,
};

export const LEAGUE_PROFILES: LeagueProfile[] = [
  {
    id: "epl",
    label: "Premier League",
    avgHomeGoals: 1.62,
    avgAwayGoals: 1.32,
    homeAdvantage: 1.11,
    rho: -0.02,
    secondHalfShare: 0.555,
  },
  {
    id: "laliga",
    label: "La Liga",
    avgHomeGoals: 1.46,
    avgAwayGoals: 1.11,
    homeAdvantage: 1.15,
    rho: -0.03,
    secondHalfShare: 0.562,
  },
  {
    id: "seriea",
    label: "Serie A",
    avgHomeGoals: 1.45,
    avgAwayGoals: 1.18,
    homeAdvantage: 1.12,
    rho: -0.03,
    secondHalfShare: 0.558,
  },
  {
    id: "bundesliga",
    label: "Bundesliga",
    avgHomeGoals: 1.72,
    avgAwayGoals: 1.36,
    homeAdvantage: 1.13,
    rho: -0.01,
    secondHalfShare: 0.542,
  },
  {
    id: "ligue1",
    label: "Ligue 1",
    avgHomeGoals: 1.49,
    avgAwayGoals: 1.19,
    homeAdvantage: 1.12,
    rho: -0.02,
    secondHalfShare: 0.556,
  },
  {
    id: "eredivisie",
    label: "Eredivisie",
    avgHomeGoals: 1.74,
    avgAwayGoals: 1.34,
    homeAdvantage: 1.14,
    rho: -0.01,
    secondHalfShare: 0.538,
  },
  {
    id: "primeira",
    label: "Primeira Liga",
    avgHomeGoals: 1.48,
    avgAwayGoals: 1.12,
    homeAdvantage: 1.15,
    rho: -0.03,
    secondHalfShare: 0.564,
  },
  {
    id: "championship",
    label: "Championship",
    avgHomeGoals: 1.44,
    avgAwayGoals: 1.13,
    homeAdvantage: 1.14,
    rho: -0.03,
    secondHalfShare: 0.552,
  },
  {
    id: "ucl",
    label: "Champions League",
    avgHomeGoals: 1.68,
    avgAwayGoals: 1.28,
    homeAdvantage: 1.14,
    rho: -0.02,
    secondHalfShare: 0.548,
  },
  {
    id: "uel",
    label: "Europa League",
    avgHomeGoals: 1.62,
    avgAwayGoals: 1.22,
    homeAdvantage: 1.15,
    rho: -0.02,
    secondHalfShare: 0.55,
  },
  {
    id: "hnl",
    label: "SuperSport HNL",
    avgHomeGoals: 1.48,
    avgAwayGoals: 1.08,
    homeAdvantage: 1.18,
    rho: -0.03,
    secondHalfShare: 0.56,
  },
  {
    id: "mls",
    label: "MLS",
    avgHomeGoals: 1.68,
    avgAwayGoals: 1.24,
    homeAdvantage: 1.19,
    rho: -0.01,
    secondHalfShare: 0.566,
  },
];

export function resolveLeagueProfile(leagueName?: string | null): LeagueProfile {
  if (!leagueName) return DEFAULT_LEAGUE_PROFILE;
  const q = leagueName.trim().toLowerCase();
  const hit = LEAGUE_PROFILES.find(
    (p) => q === p.id || q.includes(p.label.toLowerCase()) || q.includes(p.id),
  );
  return hit ?? DEFAULT_LEAGUE_PROFILE;
}

export function totalGoalsPrior(leagueName?: string | null): number {
  const profile = resolveLeagueProfile(leagueName);
  return Math.round((profile.avgHomeGoals + profile.avgAwayGoals) * 100) / 100;
}
