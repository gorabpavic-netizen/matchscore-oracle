export type BasketballFormat = "fiba40" | "nba48";

export interface HoopsTotalsInput {
  homeTeamName?: string | undefined;
  awayTeamName?: string | undefined;
  leagueName?: string | undefined;
  paceHome: number; // Pace_D (possessions per Min_Reg)
  paceAway: number; // Pace_G
  paceLeague: number; // Pace_L
  ortgHome: number; // ORtg_D (pts per 100 poss)
  drtgHome: number; // DRtg_D (pts allowed per 100 poss)
  ortgAway: number; // ORtg_G
  drtgAway: number; // DRtg_G
  ortgLeague: number; // ORtg_L (= DRtg_L)
  minReg: 40 | 48; // 40 (FIBA/NCAA) or 48 (NBA)
  pOt: number; // probability of OT (0.00..0.20, e.g. 0.055)
  sd: number; // standard deviation (14-16 for 40m, 17-19 for 48m)
  line: number; // bookmaker total line incl. OT
  oddOver: number | null; // decimal odds Over incl. OT
  oddUnder: number | null; // decimal odds Under incl. OT
}

export interface HoopsTotalsCalculation {
  pos: number; // Step 1: (Pace_D * Pace_G) / Pace_L
  ptsHomeReg: number; // Step 2a: Poeni_D
  ptsAwayReg: number; // Step 2b: Poeni_G
  regTotal: number; // Step 2c: Reg_Zbroj
  otAddition: number; // Step 3: OT_dodatak = Reg_Zbroj * (5 / Min_Reg) * P_OT
  projOt: number; // Step 4: Proj_OT = Reg_Zbroj + OT_dodatak
  zScore: number; // (Linija - Proj_OT) / SD
  pOver: number; // Step 5a: 1 - NORM.DIST(Linija, Proj_OT, SD, TRUE)
  pUnder: number; // Step 5b: 1 - P_Over
  modelFairOddOver: number;
  modelFairOddUnder: number;
  impOver: number | null;
  impUnder: number | null;
  fairOverBook: number | null; // de-vigged bookmaker prob
  fairUnderBook: number | null;
  marginPct: number | null;
  evOver: number | null; // (P_Over * Kvota_Over) - 1
  evUnder: number | null;
  edgeOverPct: number | null; // (P_Over - Fair_Over) * 100
  edgeUnderPct: number | null;
  recommendedSide: "OVER" | "UNDER" | "PASS";
  recommendedEvPct: number | null;
  recommendedStakePct: number; // Quarter-Kelly 1..5% when EV > 0 & edge >= 2%
  diffFromLine: number; // Proj_OT - Linija
}

export interface EspnBasketballDailyGame {
  id: string;
  leagueSlug: string;
  leagueName: string;
  format: BasketballFormat;
  kickoffIso: string;
  dateZagreb: string;
  statusKind: "scheduled" | "live" | "finished";
  statusDetail: string;
  homeTeamName: string;
  awayTeamName: string;
  homeRecord: string | null;
  awayRecord: string | null;
  homeScore: number | null;
  awayScore: number | null;
  spreadHome: number | null; // e.g. -5.5 means home favored by 5.5
  hasBookLine: boolean;
  hasBookOdds: boolean;
  oddsProvider: string | null;
  statsSource: "espn-team-box" | "espn-record" | "league-baseline";
  input: HoopsTotalsInput;
  calc: HoopsTotalsCalculation;
}

export interface HoopsTotalsDailyResponse {
  targetDateZagreb: string;
  yesterdayZagreb: string;
  todayZagreb: string;
  tomorrowZagreb: string;
  minDate: string;
  generatedAtIso: string;
  games: EspnBasketballDailyGame[];
  leagues: Array<{ slug: string; name: string; count: number }>;
  evPositiveCount: number;
  withOddsCount: number;
  dataNoteHr: string;
  dataNoteEn: string;
}
