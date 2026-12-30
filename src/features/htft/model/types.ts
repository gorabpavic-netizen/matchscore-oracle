export type HtFtCode =
  "1/1" | "1/X" | "1/2" | "X/1" | "X/X" | "X/2" | "2/1" | "2/X" | "2/2";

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

export type MatchStatusKind =
  "scheduled" | "live" | "finished" | "postponed" | "canceled" | "other";

export interface HtFtMatchRecord {
  eventId: string;
  dateZagreb: string; // YYYY-MM-DD in Europe/Zagreb
  kickoffIso: string;
  leagueSlug: string;
  leagueName: string;
  homeTeamId: string;
  homeTeamName: string;
  awayTeamId: string;
  awayTeamName: string;
  statusKind: MatchStatusKind;
  statusDetail: string;
  // Regular time (90 min) and halftime breakdown. Null when unknown or not finished.
  htHome: number | null;
  htAway: number | null;
  shHome: number | null;
  shAway: number | null;
  ftHome90: number | null;
  ftAway90: number | null;
  htKnown: boolean;
  summaryFetched: boolean;
  updatedAtIso: string;
}

export type HtFtTransitionCode = "1/2" | "2/1" | "X/1" | "X/2" | "1/X" | "2/X";

export type TransitionAdviceKind = "none" | "comeback" | "ht_shift";

export interface HtFtTransitionAdvice {
  kind: TransitionAdviceKind;
  needed: boolean;
  recommendedCode: HtFtTransitionCode | null;
  comebackPossible: boolean;
  comebackCode: "1/2" | "2/1" | null;
  comebackProb: number;
  confidencePct: number;
  headline: string;
  reason: string;
}

export interface HtFtTransitionMetrics {
  turnaroundProb: number; // 1/2 + 2/1
  homeToAwayProb: number; // 1/2
  awayToHomeProb: number; // 2/1
  droppedLeadProb: number; // 1/X + 2/X
  drawThenHomeProb: number; // X/1
  drawThenAwayProb: number; // X/2
}

export interface HtFtSampleInfo {
  homeMatchesUsed: number;
  awayMatchesUsed: number;
  leagueMatchesUsed: number;
  minRequiredMatches: number;
  hasUnknownHalfSample: boolean;
}

export interface HtFtPrediction {
  eventId: string;
  skip: boolean;
  skipReason: string | null;
  lambda1HHome: number;
  lambda1HAway: number;
  lambda2HBaseHome: number;
  lambda2HBaseAway: number;
  probabilities: Record<HtFtCode, number>;
  bestPick: HtFtCode | null;
  bestProb: number;
  secondPick: HtFtCode | null;
  secondProb: number;
  confidencePct: number;
  transitions: HtFtTransitionMetrics;
  transitionAdvice: HtFtTransitionAdvice;
  sampleInfo: HtFtSampleInfo;
  thresholdApplied: number;
}

export interface AiCouncilReport {
  eventId: string;
  status: "ok" | "no_ai_council";
  errorNote: string | null;
  tip: HtFtCode | "PRESKOČI";
  pouzdanost: number;
  razlozi: string[];
  rizici: string[];
  preskoci: boolean;
  modelsUsed: {
    statistician: string;
    skeptic: string;
    judge: string;
  };
  roleSummaries: {
    statistician: string;
    skeptic: string;
    judge: string;
  };
  createdAtIso: string;
}

export interface LockedHtFtPick {
  eventId: string;
  dateZagreb: string;
  kickoffIso: string;
  leagueSlug: string;
  leagueName: string;
  homeTeamName: string;
  awayTeamName: string;
  pickedCode: HtFtCode;
  pickedProb: number;
  confidencePct: number;
  lockedAtIso: string;
  actualCode: HtFtCode | null;
  actualScoreHt: string | null;
  actualScoreFt90: string | null;
  outcome: "pending" | "hit" | "miss" | "void";
  gradedAtIso: string | null;
}

export interface BacktestSplitSummary {
  label: string;
  totalEvaluated: number;
  skippedCount: number;
  pickedCount: number;
  hitsCount: number;
  accuracyPct: number;
  selectedThreshold: number;
  byCode: Record<HtFtCode, { picked: number; hits: number }>;
}

export interface BacktestResult {
  fromDate: string;
  toDate: string;
  totalMatchesInDb: number;
  eligibleFinishedMatches: number;
  calibratedThreshold: number;
  splitA: BacktestSplitSummary;
  splitB: BacktestSplitSummary;
  overall: BacktestSplitSummary;
  generatedAtIso: string;
}

export interface SyncStatusInfo {
  historyStartDate: string;
  historyCursorDate: string;
  historyCompleteThroughDate: string;
  totalStoredMatches: number;
  finishedWithHtCount: number;
  lastDailyRefreshIso: string | null;
  activeThreshold: number;
}

export interface HtFtSlateItem {
  match: HtFtMatchRecord;
  prediction: HtFtPrediction;
  council: AiCouncilReport | null;
  lockedPick: LockedHtFtPick | null;
}

export interface HtFtDashboardResponse {
  todayZagreb: string;
  days: string[];
  leagues: Array<{ slug: string; name: string; count: number }>;
  items: HtFtSlateItem[];
  syncStatus: SyncStatusInfo;
  lockedPicks: LockedHtFtPick[];
  backtest: BacktestResult | null;
}
