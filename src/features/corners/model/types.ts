export type CornersDistribution = "negbin" | "poisson";

export type GameStateContext =
  "neutral" | "home_fav_low_block" | "away_fav_low_block" | "tight_battle";

export type PlayStyleContext = "balanced" | "wing_cross_heavy" | "central_slow";

export type WeatherContext = "normal" | "wind_rain";

export interface CornersInput {
  homeTeamName?: string | undefined;
  awayTeamName?: string | undefined;
  leagueName?: string | undefined;
  cfHomeSeason: number; // Izvedeni korneri domaćina kod kuće (sezona)
  cfHomeRecent: number; // Zadnjih 6-8 utakmica
  caHomeSeason: number; // Dopušteni korneri domaćina kod kuće (sezona)
  caHomeRecent: number;
  cfAwaySeason: number; // Izvedeni korneri gosta u gostima (sezona)
  cfAwayRecent: number;
  caAwaySeason: number; // Dopušteni korneri gosta u gostima (sezona)
  caAwayRecent: number;
  seasonWeight: number; // npr. 0.65 (65% sezona / 35% nedavna forma)
  leagueAvgHome: number; // L_dom (prosjek domaćina u ligi, npr. 5.3)
  leagueAvgAway: number; // L_gost (prosjek gosta u ligi, npr. 4.6)
  gameState: GameStateContext;
  style: PlayStyleContext;
  weather: WeatherContext;
  customFactorHome?: number | null | undefined; // Ručni korektivni faktor (npr. 1.07)
  customFactorAway?: number | null | undefined;
  distribution: CornersDistribution;
  dispersionR: number; // Parametar raspršenja r za negativnu binomnu (12..20, default 15)
  line: number; // Granica npr. 9.5 ili cijela 9.0 / 10.0
  oddOver: number | null; // Decimalna kvota Over (90 min)
  oddUnder: number | null; // Decimalna kvota Under (90 min)
}

export interface CornerLineRow {
  line: number;
  isWhole: boolean;
  pOverNegBin: number;
  pUnderNegBin: number;
  pPushNegBin: number;
  pOverPoisson: number;
  pUnderPoisson: number;
  pPushPoisson: number;
}

export interface CornersCalculation {
  cfHomeBlended: number;
  caHomeBlended: number;
  cfAwayBlended: number;
  caAwayBlended: number;
  lambdaHomeBase: number; // (CF_D * CA_G) / L_gost
  lambdaAwayBase: number; // (CF_G * CA_D) / L_dom
  factorHome: number;
  factorAway: number;
  lambdaHome: number;
  lambdaAway: number;
  lambdaTotal: number; // Lambda_Ukupno
  isWholeLine: boolean;
  pOver: number;
  pUnder: number;
  pPush: number;
  pOverPoisson: number;
  pUnderPoisson: number;
  pPushPoisson: number;
  pOverNegBin: number;
  pUnderNegBin: number;
  pPushNegBin: number;
  modelFairOddOver: number;
  modelFairOddUnder: number;
  impOver: number | null;
  impUnder: number | null;
  fairOverBook: number | null;
  fairUnderBook: number | null;
  marginPct: number | null;
  evOver: number | null;
  evUnder: number | null;
  edgeOverPct: number | null;
  edgeUnderPct: number | null;
  lineTipSide: "OVER" | "UNDER";
  lineTipProb: number;
  lineTipEvPct: number | null;
  optimalLine: number;
  optimalSide: "OVER" | "UNDER";
  optimalProb: number;
  optimalFairOdd: number;
  lineTable: CornerLineRow[];
}

export interface EspnCornerGameSummary {
  id: string;
  eventId: string;
  leagueSlug: string;
  leagueName: string;
  kickoffIso: string;
  dateZagreb: string;
  statusKind: "scheduled" | "live" | "finished";
  statusDetail: string;
  homeTeamId: string;
  homeTeamName: string;
  awayTeamId: string;
  awayTeamName: string;
  homeScore: number | null;
  awayScore: number | null;
  actualCornersHome: number | null;
  actualCornersAway: number | null;
  actualCornersTotal: number | null;
  homeSampleCount: number;
  awaySampleCount: number;
  homeCrossesAvg: number | null;
  awayCrossesAvg: number | null;
  homeWinProbEst: number | null;
  dataSource: "espn-boxscore" | "espn-partial" | "league-baseline";
  input: CornersInput;
  calc: CornersCalculation;
}

export interface CornersDailyResponse {
  startDateZagreb: string;
  endDateZagreb: string;
  todayZagreb: string;
  minDate: string;
  generatedAtIso: string;
  games: EspnCornerGameSummary[];
  leagues: Array<{ slug: string; name: string; count: number }>;
  boxscoreCount: number;
  overCount: number;
  underCount: number;
  noteHr: string;
  noteEn: string;
}

export interface CornersAccuracyEntry {
  id: string;
  dateZagreb: string;
  matchLabel: string;
  leagueName: string;
  line: number;
  predictedSide: "OVER" | "UNDER";
  pPredictedSide: number;
  modelFairOdd: number;
  closingOdd: number | null;
  actualTotalCorners: number;
  outcome: "WIN" | "LOSS" | "PUSH";
  brierScore: number | null;
}
