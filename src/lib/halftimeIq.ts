import type { Fixture } from "./appData";
import {
  buildStatisticalCouncil,
  computeCouncilConsensus,
  type AgentVerdict,
  type CouncilConsensus,
} from "./council";
import { evaluateGoalPulse } from "./goalpulse";
import { computeEvPct, computeHtFtMatrix, parseScorePair, type HtFtCode } from "./marketDesk";
import { buildUnifiedScoreMatrix } from "./unifiedEngine";
import { resolveLeagueProfile } from "./leagueProfiles";

export type HtFtDecision = "1/1" | "2/2" | "X/1" | "X/2" | "SKIP";
export type HtFtCategory = "early-goal" | "cagey-1h" | "skip";

export type FusionConfig = {
  /** Minimum number of blind council models (out of 5) agreeing on the winner. */
  minAgreement: 3 | 4 | 5;
  /** GoalPulse 1H Over 0.5% threshold separating 1/1 & 2/2 (early goal) from X/1 & X/2 (cagey 1H). */
  earlyGoalThreshold: number;
};

export const DEFAULT_FUSION_CONFIG: FusionConfig = {
  minAgreement: 4,
  earlyGoalThreshold: 0.66,
};

export type FreeAiModelInfo = {
  id: string;
  provider: "OpenRouter" | "Groq" | "Google Gemini" | "Built-in Engine";
  name: string;
  cost: string;
  roleEn: string;
  roleHr: string;
  noteEn: string;
  noteHr: string;
};

/** Transparent directory of free latest AI models supported directly via BYOK / built-in engine. */
export const FREE_AI_MODELS: readonly FreeAiModelInfo[] = [
  {
    id: "openrouter/free",
    provider: "OpenRouter",
    name: "OpenRouter Free Auto-Router + Latest :free Models",
    cost: "$0 · Free tier",
    roleEn:
      "Dynamically pulls newest :free models (DeepSeek, Qwen, Llama, Gemma, GLM, Kimi) across 5 blind seats.",
    roleHr:
      "Automatski bira najnovije :free modele (DeepSeek, Qwen, Llama, Gemma, GLM, Kimi) za 5 neovisnih sjedala.",
    noteEn: "Best option for multi-family AI diversity with a single free OpenRouter key.",
    noteHr: "Najbolji izbor za raznolikost više AI obitelji uz jedan besplatni OpenRouter ključ.",
  },
  {
    id: "openai/gpt-oss-120b",
    provider: "Groq",
    name: "GPT-OSS 120B / Qwen3 32B / Llama 3.3 70B",
    cost: "$0 · Fast free tier",
    roleEn:
      "Ultra-fast open-weight inference used as primary council pool or fallback when OpenRouter is busy.",
    roleHr:
      "Iznimno brza besplatna analiza otvorenih modela kao glavni pool ili rezerva kad je OpenRouter zauzet.",
    noteEn: "Free key from console.groq.com (no card required).",
    noteHr: "Besplatni ključ na console.groq.com (bez kartice).",
  },
  {
    id: "gemini-2.5-flash",
    provider: "Google Gemini",
    name: "Gemini 2.5 Flash & 2.5 Flash-Lite",
    cost: "$0 · AI Studio free tier",
    roleEn: "Strong structured reasoning & web-grounded context analysis with clean JSON outputs.",
    roleHr: "Snažno strukturirano zaključivanje i kontekstualna analiza uz stabilan JSON izlaz.",
    noteEn: "Free key from aistudio.google.com/apikey.",
    noteHr: "Besplatni ključ na aistudio.google.com/apikey.",
  },
  {
    id: "local-5model-fusion",
    provider: "Built-in Engine",
    name: "5-Model Statistical Fusion (Shin + DC + Poisson + Bivariate + Risk Audit)",
    cost: "$0 · Offline / No key",
    roleEn:
      "Always-on baseline combining 5 independent math models + GoalPulse 1H fixed-weight Poisson.",
    roleHr:
      "Uvijek dostupna baza koja spaja 5 neovisnih matematičkih modela + GoalPulse 1H Poisson.",
    noteEn: "Zero latency, zero quotas, zero API key needed.",
    noteHr: "Trenutan izračun bez ograničenja, bez kvota i bez API ključa.",
  },
] as const;

export type HalfTimeIqEvaluation = {
  fixtureId: string;
  home: string;
  away: string;
  homeMonogram: string;
  awayMonogram: string;
  homeColor: string;
  awayColor: string;
  league: string;
  kickoff: string;
  dateKey: string;
  /** Step 1: Blind multi-model winner consensus */
  councilOutcome: "1" | "X" | "2";
  councilAgreement: number;
  councilTotal: number;
  councilConfidence: number;
  councilMode: CouncilConsensus["mode"];
  councilDrawProb: number;
  councilPredictedScore: string;
  /** Step 2: GoalPulse transparent fixed-weight 1st Half Over 0.5 & BTTS */
  htOver05Prob: number;
  bttsProb: number;
  lambdaHome: number;
  lambdaAway: number;
  lambda1H: number;
  lambda2H: number;
  hasRealOdds: boolean;
  /** Step 3: Combined HT/FT Decision */
  decision: HtFtDecision;
  category: HtFtCategory;
  decisionProb: number;
  decisionFairOdd: number;
  topMatrixCode: HtFtCode;
  topMatrixProb: number;
  top3Matrix: Array<{ code: HtFtCode; probability: number }>;
  top3Coverage: number;
  equalizerCode: "1/X" | "2/X";
  equalizerProb: number;
  equalizerRisk: "low" | "elevated" | "high";
  reversalProb: number;
  stoppageMinutes2H?: number | undefined;
  redCardShockProb?: number | undefined;
  over35TailProb?: number | undefined;
  fatigueAlertEn?: string | undefined;
  fatigueAlertHr?: string | undefined;
  /** 0–100 divergence / conviction rating used to rank Daily Top Picks */
  edgeScore: number;
  riskFlagged: boolean;
  rationaleEn: string;
  rationaleHr: string;
  skipReasonEn: string;
  skipReasonHr: string;
  homeForm?: string | undefined;
  awayForm?: string | undefined;
  h2h?: string | undefined;
  sources: { title: string; url: string }[];
};

export type DailyHtFtCombo = {
  legs: HalfTimeIqEvaluation[];
  combinedProbability: number;
  combinedFairOdd: number;
  dateLabel: string;
};

export type HtFtIqRecord = {
  id: string;
  fixtureId: string;
  home: string;
  away: string;
  league: string;
  kickoff: string;
  trackedAt: string;
  decision: Exclude<HtFtDecision, "SKIP">;
  prob: number;
  fairOdd: number;
  councilAgreement: number;
  htOver05Prob: number;
  mode: CouncilConsensus["mode"];
  actualHT?: string | undefined;
  actualFT?: string | undefined;
};

export type HtFtComboRecord = {
  id: string;
  createdAt: string;
  legs: Array<{
    fixtureId: string;
    home: string;
    away: string;
    decision: Exclude<HtFtDecision, "SKIP">;
    prob: number;
    fairOdd: number;
    actualHT?: string | undefined;
    actualFT?: string | undefined;
  }>;
  combinedProb: number;
  combinedFairOdd: number;
};

export type HtFtHubRow = {
  key: Exclude<HtFtDecision, "SKIP"> | "ALL";
  labelEn: string;
  labelHr: string;
  graded: number;
  hits: number;
  hitRate: number;
  avgBrier: number;
};

const round4 = (n: number) => Math.round(n * 10000) / 10000;
const round2 = (n: number) => Math.round(n * 100) / 100;
const round1 = (n: number) => Math.round(n * 10) / 10;
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

const BADGE_PALETTE = [
  "#10b981",
  "#0ea5e9",
  "#f59e0b",
  "#8b5cf6",
  "#ef4444",
  "#14b8a6",
  "#6366f1",
  "#ec4899",
] as const;

export function teamMonogram(name: string): string {
  const words = name
    .replace(/\b(FC|CF|AC|AS|SC|SV|VfB|RB|SL|CD|UD|FK|NK|HNK|BSC|TSG|OGC|US|SS)\b/gi, "")
    .replace(/[^a-zA-Z0-9\s]/g, " ")
    .trim()
    .split(/\s+/)
    .filter((w) => /^[a-zA-Z]/.test(w));
  if (words.length >= 2) {
    return `${words[0]?.[0] ?? ""}${words[1]?.[0] ?? ""}`.toUpperCase();
  }
  const single = (words[0] ?? name).replace(/[^a-zA-Z0-9]/g, "");
  return single.slice(0, 2).toUpperCase() || "FC";
}

export function teamColor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  return BADGE_PALETTE[hash % BADGE_PALETTE.length] ?? "#10b981";
}

export function formatDateKey(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "TBD";
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function outcomeChar(h: number, a: number): "1" | "X" | "2" {
  if (h > a) return "1";
  if (a > h) return "2";
  return "X";
}

/**
 * Evaluates a fixture using the 3-step HT/FT Fusion workflow:
 * 1) Blind 5-model winner consensus (offline statistical OR upgraded live AI council)
 * 2) GoalPulse fixed-weight 1st-Half Over 0.5 probability (incl. H2H)
 * 3) Deterministic decision: 1/1 & 2/2 (strong fav + early goal), X/1 & X/2 (strong fav + cagey 1H), or SKIP.
 */
export function evaluateHalfTimeIq(
  fixture: Fixture,
  opts?: {
    config?: Partial<FusionConfig>;
    liveCouncil?: { verdicts: AgentVerdict[]; consensus: CouncilConsensus };
    highTensionRisk?: boolean;
  },
): HalfTimeIqEvaluation {
  const config: FusionConfig = {
    minAgreement: opts?.config?.minAgreement ?? DEFAULT_FUSION_CONFIG.minAgreement,
    earlyGoalThreshold:
      opts?.config?.earlyGoalThreshold ?? DEFAULT_FUSION_CONFIG.earlyGoalThreshold,
  };

  // Step 1: Multi-model winner consensus
  const verdicts = opts?.liveCouncil?.verdicts ?? buildStatisticalCouncil(fixture);
  const consensus =
    opts?.liveCouncil?.consensus ?? computeCouncilConsensus(verdicts, fixture.home, fixture.away);

  // Step 2: GoalPulse transparent fixed-weight 1H Over 0.5 & BTTS
  const gp = evaluateGoalPulse(fixture);
  const htMarket = gp.markets.find((m) => m.id === "htOver05");
  const bttsMarket = gp.markets.find((m) => m.id === "btts");
  const htOver05Prob = htMarket?.probability ?? 0.65;
  const bttsProb = bttsMarket?.probability ?? 0.5;
  const leagueProf = resolveLeagueProfile(fixture.league);
  const secondHalfShare = leagueProf.secondHalfShare;
  const firstHalfShare = Math.round((1 - secondHalfShare) * 1000) / 1000;
  const lambda1H = round2(gp.lambdaTotal * firstHalfShare);
  const lambda2H = round2(gp.lambdaTotal * secondHalfShare);

  // 9-combo Markov matrix (6 time segments + 2H game-state chase + Bayesian shrinkage)
  const leakyDefenses = Boolean(
    fixture.homeAvgAgainst !== undefined &&
    fixture.awayAvgAgainst !== undefined &&
    fixture.homeAvgAgainst >= 1.35 &&
    fixture.awayAvgAgainst >= 1.35,
  );
  const homeFatigue = fixture.homeRestDays !== undefined && fixture.homeRestDays <= 3;
  const awayFatigue = fixture.awayRestDays !== undefined && fixture.awayRestDays <= 3;
  const matrix = computeHtFtMatrix(gp.lambdaHome, gp.lambdaAway, {
    homeFatigue,
    awayFatigue,
    highVarianceTempo: leakyDefenses || bttsProb >= 0.56,
    firstHalfShare,
  });
  const byCode = new Map(matrix.map((c) => [c.code, c]));
  const sortedMatrix = [...matrix].sort((a, b) => b.probability - a.probability);
  const topMatrixCell = sortedMatrix[0]!;
  const top3Matrix = sortedMatrix
    .slice(0, 3)
    .map((c) => ({ code: c.code, probability: c.probability }));
  const top3Coverage = round4(top3Matrix.reduce((s, c) => s + c.probability, 0));
  const equalizerCode: "1/X" | "2/X" = consensus.outcome === "2" ? "2/X" : "1/X";
  const equalizerProb = round4(byCode.get(equalizerCode)?.probability ?? 0);
  const stoppageEst = opts?.highTensionRisk ? 5.9 : leakyDefenses ? 5.5 : 4.9;
  const cardRisk = opts?.highTensionRisk ? 0.72 : leakyDefenses ? 0.36 : 0.25;
  const unifiedMicro = buildUnifiedScoreMatrix({
    lambdaHome: gp.lambdaHome,
    lambdaAway: gp.lambdaAway,
    overdispersionSigma: leakyDefenses ? 0.22 : 0.16,
    stoppageMinutes2H: stoppageEst,
    cardPenaltyRisk: cardRisk,
    homeFatigue,
    awayFatigue,
  });
  const reversalProb = round4(
    (byCode.get("1/2")?.probability ?? 0) + (byCode.get("2/1")?.probability ?? 0),
  );
  const equalizerRisk: "low" | "elevated" | "high" =
    consensus.outcome !== "X" &&
    consensus.confidenceScore < 58 &&
    consensus.drawProb >= 0.23 &&
    (leakyDefenses || bttsProb >= 0.53 || equalizerProb >= 0.085)
      ? "high"
      : consensus.outcome !== "X" &&
          consensus.confidenceScore < 66 &&
          (consensus.drawProb >= 0.21 || bttsProb >= 0.54)
        ? "elevated"
        : "low";
  const fatigueAlertEn =
    homeFatigue || awayFatigue
      ? `Short rest (${fixture.homeRestDays ?? "?"}d / ${fixture.awayRestDays ?? "?"}d) impacts 65–90' endurance.`
      : (fixture.homeInjuries ?? 0) >= 2 || (fixture.awayInjuries ?? 0) >= 2
        ? `Lineup absences (${fixture.homeInjuries ?? 0}H / ${fixture.awayInjuries ?? 0}A out) reduce stability.`
        : undefined;
  const fatigueAlertHr =
    homeFatigue || awayFatigue
      ? `Kratak odmor (${fixture.homeRestDays ?? "?"}d / ${fixture.awayRestDays ?? "?"}d) utječe na završnicu 65–90'.`
      : (fixture.homeInjuries ?? 0) >= 2 || (fixture.awayInjuries ?? 0) >= 2
        ? `Izostanci (${fixture.homeInjuries ?? 0}D / ${fixture.awayInjuries ?? 0}G) smanjuju stabilnost.`
        : undefined;

  // Step 3: Decide 1/1 | 2/2 | X/1 | X/2 | SKIP
  const riskFlagged = Boolean(opts?.highTensionRisk);
  let decision: HtFtDecision = "SKIP";
  let category: HtFtCategory = "skip";
  let skipReasonEn = "";
  let skipReasonHr = "";
  let rationaleEn = "";
  let rationaleHr = "";

  const isSplit = consensus.agreementCount < config.minAgreement;
  const isDrawCall = consensus.outcome === "X";
  const isWeakEdge = consensus.confidenceScore < 46;

  if (riskFlagged) {
    skipReasonEn =
      "High-tension match flagged (derby / cup / red-card volatility) — an early card or goal breaks any HT/FT script.";
    skipReasonHr =
      "Utakmica je označena kao visokog naboja (derbi / kup / rizik kartona) — rani gol ili karton ruše svaki HT/FT plan.";
  } else if (isDrawCall) {
    skipReasonEn = `Models lean toward a full-time Draw (${Math.round(consensus.drawProb * 100)}%) — low conviction for directional HT/FT picks.`;
    skipReasonHr = `Modeli naginju remiju na kraju (${Math.round(consensus.drawProb * 100)}%) — preslab smjer za usmjereni HT/FT tip.`;
  } else if (isSplit) {
    skipReasonEn = `Council is split (${consensus.agreementCount}/${consensus.totalAgents} agree, need ${config.minAgreement}+). Skip to avoid coin-flip variance.`;
    skipReasonHr = `Modeli se razilaze (${consensus.agreementCount}/${consensus.totalAgents} se slaže, potrebno ${config.minAgreement}+). Bolje preskočiti.`;
  } else if (isWeakEdge) {
    skipReasonEn = `Consensus win probability is only ${consensus.confidenceScore}% (under 46% floor). Wait for stronger mismatch.`;
    skipReasonHr = `Vjerojatnost pobjede konsenzusa je samo ${consensus.confidenceScore}% (ispod 46%). Čekati jasnijeg favorita.`;
  } else if (equalizerRisk === "high") {
    skipReasonEn = `High ${equalizerCode} equalizer risk (${Math.round(equalizerProb * 100)}% matrix · ${Math.round(consensus.drawProb * 100)}% draw · BTTS ${Math.round(bttsProb * 100)}%). Fragile favorite can surrender a half-time lead.`;
    skipReasonHr = `Visok rizik izjednačenja na ${equalizerCode} (${Math.round(equalizerProb * 100)}% matrica · ${Math.round(consensus.drawProb * 100)}% remi · BTTS ${Math.round(bttsProb * 100)}%). Klimav favorit lako ispušta vodstvo s poluvremena.`;
  } else {
    const isHome = consensus.outcome === "1";
    const earlyGoal = htOver05Prob >= config.earlyGoalThreshold;
    const teamName = isHome ? fixture.home : fixture.away;
    const pct1H = Math.round(htOver05Prob * 100);
    const threshPct = Math.round(config.earlyGoalThreshold * 100);

    if (earlyGoal) {
      decision = isHome ? "1/1" : "2/2";
      category = "early-goal";
      rationaleEn = `Strong ${consensus.agreementCount}/${consensus.totalAgents} consensus backs ${teamName} (${consensus.confidenceScore}%), and GoalPulse prices 1H Over 0.5 at ${pct1H}% (≥ ${threshPct}% threshold) → early-breakthrough profile (${decision}) with ~${unifiedMicro.stoppageMinutes2H.toFixed(1)}' 2H stoppage.`;
      rationaleHr = `Snažno slaganje ${consensus.agreementCount}/${consensus.totalAgents} modela podržava ${teamName} (${consensus.confidenceScore}%), a GoalPulse daje ${pct1H}% za gol u 1. pol. (≥ ${threshPct}%) → profil ranog vodstva (${decision}) uz ~${unifiedMicro.stoppageMinutes2H.toFixed(1)}' nadoknade 2H.`;
    } else {
      decision = isHome ? "X/1" : "X/2";
      category = "cagey-1h";
      rationaleEn = `Clear ${consensus.agreementCount}/${consensus.totalAgents} favorite (${teamName}, ${consensus.confidenceScore}%), but GoalPulse prices 1H Over 0.5 at just ${pct1H}% (< ${threshPct}% threshold) → compact 1H low-block, 55'–70' bench sprint & ~${unifiedMicro.stoppageMinutes2H.toFixed(1)}' stoppage edge (${decision}).`;
      rationaleHr = `Jasan favorit ${consensus.agreementCount}/${consensus.totalAgents} modela (${teamName}, ${consensus.confidenceScore}%), ali GoalPulse daje samo ${pct1H}% za gol u 1. pol. (< ${threshPct}%) → čvrst blok u 1H, zamjene 55'–70' i ~${unifiedMicro.stoppageMinutes2H.toFixed(1)}' nadoknade (${decision}).`;
    }
  }

  const pickedCell = decision === "SKIP" ? topMatrixCell : (byCode.get(decision) ?? topMatrixCell);
  const decisionProb = pickedCell.probability;
  const decisionFairOdd = pickedCell.fairOdd;

  // Deviation / Edge Score (0–100) for BetAnalyze-style daily ranking
  const agreementFactor = consensus.agreementCount / Math.max(1, consensus.totalAgents); // 0.2..1.0
  const confFactor = clamp((consensus.confidenceScore - 33) / 45, 0, 1);
  const tempoGap = clamp(Math.abs(htOver05Prob - config.earlyGoalThreshold) / 0.22, 0, 1);
  const matrixLift = clamp((decisionProb - 1 / 9) / 0.35, 0, 1);
  const rawScore =
    decision === "SKIP"
      ? Math.round((agreementFactor * 0.4 + confFactor * 0.35 + matrixLift * 0.25) * 58)
      : Math.round(
          (agreementFactor * 0.32 + confFactor * 0.28 + tempoGap * 0.18 + matrixLift * 0.22) * 100,
        );
  const edgeScore = clamp(rawScore, 5, 99);

  return {
    fixtureId: fixture.id,
    home: fixture.home,
    away: fixture.away,
    homeMonogram: teamMonogram(fixture.home),
    awayMonogram: teamMonogram(fixture.away),
    homeColor: teamColor(fixture.home),
    awayColor: teamColor(fixture.away),
    league: fixture.league || "Football",
    kickoff: fixture.kickoff,
    dateKey: formatDateKey(fixture.kickoff),
    councilOutcome: consensus.outcome,
    councilAgreement: consensus.agreementCount,
    councilTotal: consensus.totalAgents,
    councilConfidence: consensus.confidenceScore,
    councilMode: consensus.mode,
    councilDrawProb: consensus.drawProb,
    councilPredictedScore: consensus.predictedScore,
    htOver05Prob,
    bttsProb,
    lambdaHome: gp.lambdaHome,
    lambdaAway: gp.lambdaAway,
    lambda1H,
    lambda2H,
    hasRealOdds: gp.hasRealOdds,
    decision,
    category,
    decisionProb,
    decisionFairOdd,
    topMatrixCode: topMatrixCell.code,
    topMatrixProb: topMatrixCell.probability,
    top3Matrix,
    top3Coverage,
    equalizerCode,
    equalizerProb,
    equalizerRisk,
    reversalProb,
    stoppageMinutes2H: unifiedMicro.stoppageMinutes2H,
    redCardShockProb: unifiedMicro.redCardShockProb,
    over35TailProb: unifiedMicro.over35,
    ...(fatigueAlertEn ? { fatigueAlertEn } : {}),
    ...(fatigueAlertHr ? { fatigueAlertHr } : {}),
    edgeScore,
    riskFlagged,
    rationaleEn,
    rationaleHr,
    skipReasonEn,
    skipReasonHr,
    ...(fixture.homeForm ? { homeForm: fixture.homeForm } : {}),
    ...(fixture.awayForm ? { awayForm: fixture.awayForm } : {}),
    ...(fixture.h2h ? { h2h: fixture.h2h } : {}),
    sources: consensus.sources,
  };
}

/** Builds the daily 3-leg HT/FT combination strictly from highest-rated non-SKIP selections. */
export function buildDailyHtFtCombo(
  evals: HalfTimeIqEvaluation[],
  maxLegs = 3,
): DailyHtFtCombo | null {
  const actionable = evals
    .filter((e) => e.decision !== "SKIP")
    .sort((a, b) => b.edgeScore - a.edgeScore || b.decisionProb - a.decisionProb);
  if (!actionable.length) return null;

  const picked: HalfTimeIqEvaluation[] = [];
  const usedIds = new Set<string>();
  for (const item of actionable) {
    if (usedIds.has(item.fixtureId)) continue;
    usedIds.add(item.fixtureId);
    picked.push(item);
    if (picked.length >= maxLegs) break;
  }

  const combinedProbability = round4(picked.reduce((prod, leg) => prod * leg.decisionProb, 1));
  const combinedFairOdd = combinedProbability > 0.0001 ? round2(1 / combinedProbability) : 9999;

  return {
    legs: picked,
    combinedProbability,
    combinedFairOdd,
    dateLabel: picked[0]?.dateKey ?? "Today",
  };
}

export function groupByDateAndLeague(
  evals: HalfTimeIqEvaluation[],
): Array<{ dateKey: string; leagues: Array<{ league: string; items: HalfTimeIqEvaluation[] }> }> {
  const byDate = new Map<string, Map<string, HalfTimeIqEvaluation[]>>();
  for (const ev of evals) {
    let leagues = byDate.get(ev.dateKey);
    if (!leagues) {
      leagues = new Map();
      byDate.set(ev.dateKey, leagues);
    }
    let arr = leagues.get(ev.league);
    if (!arr) {
      arr = [];
      leagues.set(ev.league, arr);
    }
    arr.push(ev);
  }

  return [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([dateKey, leagues]) => ({
      dateKey,
      leagues: [...leagues.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([league, items]) => ({
          league,
          items: [...items].sort((a, b) => a.kickoff.localeCompare(b.kickoff)),
        })),
    }));
}

export function gradeHtFtIqRecord(rec: {
  decision: Exclude<HtFtDecision, "SKIP">;
  actualHT?: string | undefined;
  actualFT?: string | undefined;
}): { hit: boolean; actualCode: string } | null {
  const ht = parseScorePair(rec.actualHT);
  const ft = parseScorePair(rec.actualFT);
  if (!ht || !ft) return null;
  const actualCode = `${outcomeChar(ht[0], ht[1])}/${outcomeChar(ft[0], ft[1])}`;
  return { hit: rec.decision === actualCode, actualCode };
}

export function computeHtFtIqHub(records: HtFtIqRecord[]): HtFtHubRow[] {
  const keys: Array<Exclude<HtFtDecision, "SKIP"> | "ALL"> = ["ALL", "1/1", "2/2", "X/1", "X/2"];
  const labels: Record<Exclude<HtFtDecision, "SKIP"> | "ALL", { en: string; hr: string }> = {
    ALL: { en: "All Graded HT/FT", hr: "Svi ocijenjeni HT/FT" },
    "1/1": { en: "1/1 (Early Home)", hr: "1/1 (Rani domaćin)" },
    "2/2": { en: "2/2 (Early Away)", hr: "2/2 (Rani gost)" },
    "X/1": { en: "X/1 (Cagey → Home)", hr: "X/1 (Remi HT → 1)" },
    "X/2": { en: "X/2 (Cagey → Away)", hr: "X/2 (Remi HT → 2)" },
  };

  return keys.map((key) => {
    let graded = 0;
    let hits = 0;
    let brierSum = 0;
    for (const rec of records) {
      if (key !== "ALL" && rec.decision !== key) continue;
      const g = gradeHtFtIqRecord(rec);
      if (!g) continue;
      graded++;
      if (g.hit) hits++;
      brierSum += (rec.prob - (g.hit ? 1 : 0)) ** 2;
    }
    return {
      key,
      labelEn: labels[key].en,
      labelHr: labels[key].hr,
      graded,
      hits,
      hitRate: graded ? round1((hits / graded) * 100) : 0,
      avgBrier: graded ? round4(brierSum / graded) : 0,
    };
  });
}

export { computeEvPct };
