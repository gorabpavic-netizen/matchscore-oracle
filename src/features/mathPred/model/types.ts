export type MathMarket = "htft" | "1x2" | "ou25" | "btts" | "ah" | "exact" | "corners" | "cards";

export type HtFtCode = "1/1" | "1/X" | "1/2" | "X/1" | "X/X" | "X/2" | "2/1" | "2/X" | "2/2";

export const ALL_HTFT_CODES: readonly HtFtCode[] = [
  "1/1",
  "1/X",
  "1/2",
  "X/1",
  "X/X",
  "X/2",
  "2/1",
  "2/X",
  "2/2",
] as const;

export type MatchStatusKind = "planned" | "live" | "finished";

export interface TeamRecentResult {
  dateIso: string;
  goalsFor: number;
  goalsAgainst: number;
  isHome: boolean;
}

export interface EspnRawOdds {
  homeOdd: number | null;
  drawOdd: number | null;
  awayOdd: number | null;
  overLine: number | null;
  overOdd: number | null;
  underOdd: number | null;
  spreadLine: number | null; // home spread e.g. -0.5
  spreadHomeOdd: number | null;
  spreadAwayOdd: number | null;
  provider: string | null;
}

export interface RawSoccerMatch {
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
  statusKind: MatchStatusKind;
  statusDetail: string;
  scoreHome: number | null;
  scoreAway: number | null;
  htHome: number | null;
  htAway: number | null;
  cornersTotal: number | null;
  cardsTotal: number | null;
  odds: EspnRawOdds;
  homeRecent: TeamRecentResult[];
  awayRecent: TeamRecentResult[];
}

export interface HistoricalBacktestRecord {
  eventId: string;
  dateZagreb: string;
  leagueSlug: string;
  leagueName: string;
  homeTeamName: string;
  awayTeamName: string;
  scoreHome: number;
  scoreAway: number;
  htHome: number | null;
  htAway: number | null;
  actualHtFt: HtFtCode | null;
  actual1x2: "1" | "X" | "2";
  actualOu25: "O2.5" | "U2.5";
  actualBtts: "BTTS+" | "BTTS-";
  actualExact: string;
  // Model-estimated or closing probabilities for each market
  homeProb: number;
  drawProb: number;
  awayProb: number;
  over25Prob: number;
  bttsProb: number;
  htftProbs: Record<HtFtCode, number>;
  sourceOddHtFt?: Partial<Record<HtFtCode, number>>;
  sourceOdd1x2?: { "1": number; X: number; "2": number };
  sourceOddOu25?: { "O2.5": number; "U2.5": number };
}

export interface HistoricalOutcomeSample {
  eventId: string;
  dateZagreb: string;
  leagueName: string;
  homeTeamName: string;
  awayTeamName: string;
  scoreLabel: string;
  outcomeCode: string;
  actualCode: string;
  impliedProb: number;
  odd: number;
  hit: boolean;
}

export interface WinRateMetric {
  winRate: number; // 0..1
  impliedProb: number; // 0..1
  deltaPct: number; // (winRate - impliedProb) * 100
  direction: "up" | "down" | "flat";
  sampleSize: number;
  hits: number;
  oddBucketMin: number;
  oddBucketMax: number;
  usedPoolLabelHr: string;
  usedPoolLabelEn: string;
  recentMatches: HistoricalOutcomeSample[];
}

export interface MarketOption {
  code: string;
  labelHr: string;
  labelEn: string;
  prob: number;
  odd: number;
  oddIsMarket: boolean;
}

export interface MarketPick {
  market: MathMarket;
  code: string;
  labelHr: string;
  labelEn: string;
  probability: number;
  odd: number;
  oddIsMarket: boolean;
  oddsProvider: string | null;
  winRate: WinRateMetric;
  options: MarketOption[];
  actualCode: string | null;
  isCorrect: boolean | null;
}

export interface MathPredMatchRow {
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
  statusKind: MatchStatusKind;
  statusDetail: string;
  scoreHome: number | null;
  scoreAway: number | null;
  htHome: number | null;
  htAway: number | null;
  actualHtFt: HtFtCode | null;
  lambdaHome: number;
  lambdaAway: number;
  lambda1HHome: number;
  lambda1HAway: number;
  lambda2HHome: number;
  lambda2HAway: number;
  hasMarketOdds: boolean;
  oddsProvider: string | null;
  explanationHr: string;
  explanationEn: string;
  markets: Record<MathMarket, MarketPick>;
}

export interface MathPredDailyResponse {
  targetDateZagreb: string;
  yesterdayZagreb: string;
  todayZagreb: string;
  tomorrowZagreb: string;
  minDate: string;
  generatedAtIso: string;
  matches: MathPredMatchRow[];
  leagues: Array<{ slug: string; name: string; count: number }>;
  historyPoolSize: number;
  htftHistorySize: number;
  dataNoteHr: string;
  dataNoteEn: string;
}
