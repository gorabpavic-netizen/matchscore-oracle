export type TotalixPhase = "prematch" | "live" | "postmatch";

export interface TotalixTeamMetrics {
  teamId: string;
  name: string;
  shortName: string;
  form: string;
  recordSummary: string;
  possessionPct: number;
  shotsPerGame: number;
  shotsOnTargetPerGame: number;
  goalsForAvg: number;
  goalsAgainstAvg: number;
  cornersForAvg: number;
  cornersAgainstAvg: number;
  crossesAvg: number;
  foulsAvg: number;
  yellowCardsAvg: number;
  sampleCount: number;
  recentNotes: string[];
}

export interface TotalixWhatIfInput {
  lambdaHomeGoals: number;
  lambdaAwayGoals: number;
  lambdaHomeCorners: number;
  lambdaAwayCorners: number;
  tempoMultiplier: number;
  dcRho: number;
  dispersionR: number;
  monteCarloTrials?: number;
}

export interface ScorelineCell {
  home: number;
  away: number;
  score: string;
  probAnalytical: number;
  probMonteCarlo: number;
  probBlended: number;
  fairOdd: number;
  outcome: "1" | "X" | "2";
  totalGoals: number;
}

export interface TotalixFullPrediction {
  lambdaHomeGoals: number;
  lambdaAwayGoals: number;
  lambdaTotalGoals: number;
  lambdaHomeCorners: number;
  lambdaAwayCorners: number;
  lambdaTotalCorners: number;
  monteCarloTrials: number;
  // 1. Ishod utakmice (Three-way split 1X2)
  threeWay: {
    homeWin: number;
    draw: number;
    awayWin: number;
    fairHome: number;
    fairDraw: number;
    fairAway: number;
    recommended: "1" | "X" | "2";
    doubleChance: "1X" | "X2" | "12";
    doubleChanceProb: number;
  };
  // 2. Ukupni golovi / Goal flow
  goalFlow: {
    over15: number;
    over25: number;
    under25: number;
    over35: number;
    bttsYes: number;
    bttsNo: number;
    goalTempoIndex: number; // 0-100 intensity metric
    attackVitalityHome: number;
    attackVitalityAway: number;
    primaryGoalTip: "OVER 2.5" | "UNDER 2.5" | "BTTS YES";
    primaryGoalProb: number;
  };
  // 3. Ukupni korneri / Corner volume
  cornerVolume: {
    over85: number;
    over95: number;
    under95: number;
    over105: number;
    primaryCornerTip: "OVER 8.5" | "OVER 9.5" | "UNDER 9.5" | "UNDER 10.5";
    primaryCornerProb: number;
    primaryCornerFairOdd: number;
  };
  // 4. Točan rezultat i interaktivna mreža (6x6 grid: 0..5 goals)
  scoreGrid: ScorelineCell[][]; // [home][away]
  topScores: ScorelineCell[];
  mostLikelyScore: ScorelineCell;
}

export interface TotalixPostMatchReview {
  actualHome: number;
  actualAway: number;
  actualOutcome: "1" | "X" | "2";
  predictedOutcomeHit: boolean;
  goalLine25Actual: "OVER 2.5" | "UNDER 2.5";
  goalTipHit: boolean;
  exactScoreHit: boolean;
  closeGoalDiffHit: boolean;
  actualCornersTotal: number | null;
  cornerTipHit: boolean | null;
}

export interface TotalixStandingRow {
  rank: number;
  teamId: string;
  teamName: string;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  goalDiff: number;
  points: number;
  isMatchTeam: boolean;
}

export interface TotalixMatchItem {
  id: string;
  eventId: string;
  leagueSlug: string;
  leagueName: string;
  kickoffIso: string;
  dateZagreb: string;
  phase: TotalixPhase;
  statusDetail: string;
  homeScore: number | null;
  awayScore: number | null;
  actualCornersHome: number | null;
  actualCornersAway: number | null;
  home: TotalixTeamMetrics;
  away: TotalixTeamMetrics;
  bookOdds: {
    home: number | null;
    draw: number | null;
    away: number | null;
    over25: number | null;
    under25: number | null;
    providerName: string | null;
  };
  whatIfBase: TotalixWhatIfInput;
  prediction: TotalixFullPrediction;
  postMatch: TotalixPostMatchReview | null;
  dataSource: "espn-boxscore" | "espn-schedule";
}

export interface TotalixDailyResponse {
  startDateZagreb: string;
  endDateZagreb: string;
  todayZagreb: string;
  minDate: string;
  generatedAtIso: string;
  leagues: Array<{ slug: string; name: string; count: number }>;
  counts: {
    total: number;
    prematch: number;
    live: number;
    postmatch: number;
  };
  matches: TotalixMatchItem[];
}

export interface TotalixStandingsResponse {
  leagueSlug: string;
  leagueName: string;
  rows: TotalixStandingRow[];
}

export interface SophiaTurn {
  role: "user" | "assistant";
  text: string;
  mode?: "gemini" | "math-fallback";
  timestampIso: string;
}
