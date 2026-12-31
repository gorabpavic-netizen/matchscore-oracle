export type MotivationLevel = "high" | "normal" | "low";

export interface HumanFactorAdjustment {
  homeInjuryPenaltyPct: number; // 0..30 (%)
  awayInjuryPenaltyPct: number; // 0..30 (%)
  homeMotivation: MotivationLevel;
  awayMotivation: MotivationLevel;
  homeMomentumPct: number; // -15..15 (%)
  awayMomentumPct: number; // -15..15 (%)
}

export const DEFAULT_HUMAN_FACTOR: HumanFactorAdjustment = {
  homeInjuryPenaltyPct: 0,
  awayInjuryPenaltyPct: 0,
  homeMotivation: "normal",
  awayMotivation: "normal",
  homeMomentumPct: 0,
  awayMomentumPct: 0,
};

export interface BoxscoreStats {
  totalShots: number | null;
  shotsOnTarget: number | null;
  wonCorners: number | null;
  yellowCards: number | null;
  redCards: number | null;
  possessionPct: number | null;
  penaltyKickShots: number | null;
}

export interface CategorizedGame {
  id: string;
  dateIso: string;
  dateZagreb: string;
  opponentName: string;
  isHome: boolean;
  goalsFor: number;
  goalsAgainst: number;
  proxyXgFor: number | null;
  proxyXgAgainst: number | null;
  weight: number; // computed neural/recency weight
  competitionLabel: string;
  tierDiff: number; // |oppTier - targetOppTier|
}

export interface FourMatchBuckets {
  homeAtHome: CategorizedGame[];
  awayAtAway: CategorizedGame[];
  h2h: CategorizedGame[];
  similarTier: CategorizedGame[];
}

export interface XgCoreRawOdds {
  homeOdd: number | null;
  drawOdd: number | null;
  awayOdd: number | null;
  overLine: number | null;
  overOdd: number | null;
  underOdd: number | null;
  spreadLine: number | null;
  spreadHomeOdd: number | null;
  spreadAwayOdd: number | null;
  provider: string | null;
}

export interface XgCoreRawMatch {
  id: string;
  kickoffIso: string;
  dateZagreb: string;
  leagueSlug: string;
  leagueName: string;
  homeTeamId: string;
  homeTeamName: string;
  awayTeamId: string;
  awayTeamName: string;
  homeForm: string;
  awayForm: string;
  homeRecord: string | null;
  awayRecord: string | null;
  statusKind: "planned" | "live" | "finished";
  scoreHome: number | null;
  scoreAway: number | null;
  odds: XgCoreRawOdds;
  h2hSummary: string | null;
  homeGamesRaw: Array<{
    id: string;
    dateIso: string;
    opponentName: string;
    isHome: boolean;
    goalsFor: number;
    goalsAgainst: number;
    proxyXgFor: number | null;
    proxyXgAgainst: number | null;
    competitionLabel: string;
  }>;
  awayGamesRaw: Array<{
    id: string;
    dateIso: string;
    opponentName: string;
    isHome: boolean;
    goalsFor: number;
    goalsAgainst: number;
    proxyXgFor: number | null;
    proxyXgAgainst: number | null;
    competitionLabel: string;
  }>;
  h2hRaw: Array<{
    id: string;
    dateIso: string;
    opponentName: string;
    isHome: boolean;
    goalsFor: number;
    goalsAgainst: number;
    competitionLabel: string;
  }>;
  homeInjuriesDetected: number;
  awayInjuriesDetected: number;
}

export interface ExactScoreCell {
  home: number;
  away: number;
  score: string; // "2:1"
  prob: number;
  fairOdd: number;
}

export interface ValueBetComparison {
  marketKey: string;
  labelHr: string;
  labelEn: string;
  modelProb: number;
  fairOdd: number;
  bookOdd: number | null;
  impliedProb: number | null;
  edgePct: number | null;
  isValue: boolean; // edgePct >= 5.0
  recommendedStakePct: number; // 0 or 1..5% bankroll
  evPct: number | null;
}

export interface PoissonScoreMatrixResult {
  lambdaHome: number;
  lambdaAway: number;
  expectedTotal: number;
  predictedOutcome: "1" | "X" | "2";
  topScore: ExactScoreCell;
  pureModalScore?: ExactScoreCell | undefined;
  topScores: ExactScoreCell[]; // top 8
  grid: number[][]; // 0..5 x 0..5 probabilities
  homeWin: number;
  draw: number;
  awayWin: number;
  over15: number;
  under15: number;
  over25: number;
  under25: number;
  over35: number;
  under35: number;
  over45: number;
  under45: number;
  bttsYes: number;
  bttsNo: number;
  ahMinus15: number;
  ahMinus05: number;
  ahPlus05: number;
  ahPlus15: number;
}

export type GoalRegimeKind = "goalfest" | "open" | "standard" | "low";

export interface GoalRegimeInfo {
  kind: GoalRegimeKind;
  labelHr: string;
  labelEn: string;
  rangeHr: string;
  rangeEn: string;
  adviceHr: string;
  adviceEn: string;
}

export interface PrimaryPick {
  marketKey: string;
  labelHr: string;
  labelEn: string;
  prob: number;
  fairOdd: number;
  confidence: "high" | "medium" | "caution";
  reasonHr: string;
  reasonEn: string;
}

export interface ExactScoreAdvice {
  reliability: "solid" | "moderate" | "lottery";
  labelHr: string;
  labelEn: string;
  alternativeScore: ExactScoreCell | null;
}

export type AnomalyKind =
  | "goalfest_variance"
  | "market_divergence"
  | "longshot_value"
  | "xg_regression"
  | "h2h_clash"
  | "injuries";

export interface MatchAnomaly {
  kind: AnomalyKind;
  severity: "high" | "medium";
  badgeHr: string;
  badgeEn: string;
  detailHr: string;
  detailEn: string;
}

export interface XgCoreMatchAnalysis {
  id: string;
  kickoffIso: string;
  dateZagreb: string;
  leagueSlug: string;
  leagueName: string;
  homeTeamName: string;
  awayTeamName: string;
  homeForm: string;
  awayForm: string;
  homeRecord: string | null;
  awayRecord: string | null;
  statusKind: "planned" | "live" | "finished";
  scoreHome: number | null;
  scoreAway: number | null;
  h2hSummary: string | null;
  hasMarketOdds: boolean;
  oddsProvider: string | null;
  odds: XgCoreRawOdds;
  buckets: FourMatchBuckets;
  baseLambdaHome: number;
  baseLambdaAway: number;
  humanFactorDefaults: HumanFactorAdjustment;
  matrix: PoissonScoreMatrixResult;
  comparisons: ValueBetComparison[];
  bestValueBet: ValueBetComparison | null;
  goalRegime: GoalRegimeInfo;
  primaryPick: PrimaryPick;
  scoreAdvice: ExactScoreAdvice;
  anomalies: MatchAnomaly[];
  dataBasisHr: string;
  dataBasisEn: string;
}

export type StreakKind = "over25" | "under25" | "btts" | "win" | "unbeaten";

export interface TeamStreakItem {
  teamName: string;
  leagueName: string;
  kind: StreakKind;
  labelHr: string;
  labelEn: string;
  length: number;
  sampleGames: number;
  recentScores: string[];
  roiPct: number | null;
  profitUnits: number | null;
}

export interface HistoricalTeamResult {
  dateZagreb: string;
  leagueName: string;
  homeTeamName: string;
  awayTeamName: string;
  scoreHome: number;
  scoreAway: number;
  homeOdd: number | null;
  awayOdd: number | null;
  drawOdd: number | null;
  proxyXgHome: number | null;
  proxyXgAway: number | null;
}

export interface XgCoreDailyResponse {
  targetDateZagreb: string;
  yesterdayZagreb: string;
  todayZagreb: string;
  tomorrowZagreb: string;
  minDate: string;
  generatedAtIso: string;
  matches: XgCoreMatchAnalysis[];
  leagues: Array<{ slug: string; name: string; count: number }>;
  streaks: TeamStreakItem[];
  historyGamesScanned: number;
  valueCount: number;
  dataNoteHr: string;
  dataNoteEn: string;
}
