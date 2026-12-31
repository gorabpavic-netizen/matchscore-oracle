export type CourtSport = "basketball" | "handball";

export type TotalsSide = "over" | "under";

export type TotalsDataSource = "espn" | "api-sports" | "thesportsdb";

export interface TeamGameScore {
  dateIso: string;
  teamScore: number;
  oppScore: number;
  isHome: boolean;
  wentToOt: boolean;
}

export interface RawTotalGame {
  id: string;
  sport: CourtSport;
  source: TotalsDataSource;
  leagueSlug: string;
  leagueName: string;
  kickoffIso: string;
  dateZagreb: string; // YYYY-MM-DD in Europe/Zagreb
  homeTeamId: string;
  homeTeamName: string;
  awayTeamId: string;
  awayTeamName: string;
  statusKind: "scheduled" | "live" | "finished" | "postponed" | "canceled";
  statusDetail: string;
  homeScore: number | null;
  awayScore: number | null;
  periodsCount: number | null;
  // Market odds (null when provider did not publish a line)
  line: number | null;
  openLine: number | null;
  overOdd: number | null; // decimal odd
  underOdd: number | null; // decimal odd
  oddsProvider: string | null;
  // Optional ESPN team-level scoring averages directly from scoreboard
  homeAvgPts: number | null;
  awayAvgPts: number | null;
  homeRecord: string | null;
  awayRecord: string | null;
  // Recent completed games in 2026+ used by the model
  homeRecent: TeamGameScore[];
  awayRecent: TeamGameScore[];
}

export interface TotalsPrediction {
  game: RawTotalGame;
  recommendedSide: TotalsSide;
  labelHr: string;
  labelEn: string;
  lineUsed: number;
  lineIsMarket: boolean;
  openLine: number | null;
  lineMove: number | null; // close - open
  // Model projections
  regTotalProj: number;
  otProb: number; // 0..1 (basketball only; 0 for handball)
  otExpectedPts: number; // added expected OT points (basketball)
  projectedTotal: number; // incl. OT for basketball, 60-min regulation for handball
  stdDev: number;
  modelHomeProj: number;
  modelAwayProj: number;
  // Probabilities & odds
  overProb: number;
  underProb: number;
  pickProb: number;
  fairOdd: number;
  bookOdd: number | null;
  marketImpliedProb: number | null;
  edgePct: number | null;
  evPct: number | null;
  quarterKellyPct: number;
  convictionScore: number; // 0..100 ranking score
  sampleGamesHome: number;
  sampleGamesAway: number;
  rationaleHr: string;
  rationaleEn: string;
  tier: "A" | "B" | "C";
  skipWarningHr: string | null;
}

export interface DailyHandballStatus {
  sourceUsed: "api-sports" | "thesportsdb" | "none";
  availableCount: number;
  noteHr: string;
  noteEn: string;
  espnSupported: false;
  needsApiKey: boolean;
  rateLimited: boolean;
}

export interface DailyCourtHandballResponse {
  targetDateZagreb: string; // YYYY-MM-DD in Europe/Zagreb
  todayZagreb: string;
  minDate: string; // "2026-01-01"
  handballWindowMode: "day" | "week";
  generatedAtIso: string;
  basketballPicks: TotalsPrediction[];
  basketballPoolCount: number;
  basketballLeagues: string[];
  handballPicks: TotalsPrediction[];
  handballPoolCount: number;
  handballStatus: DailyHandballStatus;
  combinedProb: number | null;
  combinedFairOdd: number | null;
  combinedBookOdd: number | null;
  errorNote: string | null;
}

export interface SavedDailyCourtTicket {
  id: string;
  dateZagreb: string;
  savedAtIso: string;
  basketballPicks: Array<{
    id: string;
    leagueName: string;
    homeTeamName: string;
    awayTeamName: string;
    kickoffIso: string;
    labelHr: string;
    lineUsed: number;
    projectedTotal: number;
    otProb: number;
    pickProb: number;
    odd: number;
  }>;
  handballPicks: Array<{
    id: string;
    leagueName: string;
    homeTeamName: string;
    awayTeamName: string;
    kickoffIso: string;
    labelHr: string;
    lineUsed: number;
    projectedTotal: number;
    pickProb: number;
    odd: number;
  }>;
  combinedFairOdd: number | null;
  combinedProb: number | null;
}
