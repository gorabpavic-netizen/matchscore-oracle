import {
  calculatePrediction,
  fixtureModelOptions,
  poisson,
  removeMargin,
  type Odds,
} from "./calculationEngine";
import { buildUnifiedScoreMatrix } from "./unifiedEngine";
import type { Fixture } from "./appData";

export type GoalPulseMarketId = "over15" | "over25" | "btts" | "htOver05";
export type GoalPulseFactorId =
  "xg" | "seasonRate" | "shots" | "ppg" | "defense" | "marketRef" | "h2h";

export type GoalPulseConfidence = "high" | "medium" | "low";

export type GoalPulseWeightMap = Record<GoalPulseFactorId, number>;

/**
 * Public, fixed mathematical weights — NO black box, NO LLM override.
 * Every market column sums to exactly 1.00. When an input (e.g. live pre-match SoT)
 * is unavailable, its weight is transparently redistributed proportionally across
 * available factors and flagged in the UI.
 */
export const GOALPULSE_WEIGHTS: Record<GoalPulseMarketId, GoalPulseWeightMap> = {
  over15: {
    xg: 0.35,
    seasonRate: 0.18,
    shots: 0.14,
    ppg: 0.1,
    defense: 0.1,
    marketRef: 0.13,
    h2h: 0,
  },
  over25: {
    xg: 0.35,
    seasonRate: 0.18,
    shots: 0.14,
    ppg: 0.1,
    defense: 0.1,
    marketRef: 0.13,
    h2h: 0,
  },
  btts: {
    xg: 0.35,
    seasonRate: 0.18,
    shots: 0.14,
    ppg: 0.1,
    defense: 0.1,
    marketRef: 0.13,
    h2h: 0,
  },
  htOver05: {
    xg: 0.3,
    seasonRate: 0.16,
    shots: 0.1,
    ppg: 0.08,
    defense: 0.08,
    marketRef: 0.14,
    h2h: 0.14,
  },
};

export const GOALPULSE_REFRESH_UTC_HOURS = [6, 10] as const;
export const FIRST_HALF_GOAL_SHARE = 0.45;

export const FACTOR_LABELS: Record<
  GoalPulseFactorId,
  { en: string; hr: string; descEn: string; descHr: string }
> = {
  xg: {
    en: "Pre-match xG (Poisson)",
    hr: "Predutakmični xG (Poisson)",
    descEn: "Core Poisson goal expectation for home and away teams.",
    descHr: "Glavni temelj Poissonova izračuna golova za obje momčadi.",
  },
  seasonRate: {
    en: "Recent / Season market rate",
    hr: "Sezonska / nedavna stopa tržišta",
    descEn: "How often team goal tempo clears this line.",
    descHr: "Koliko često ritam golova momčadi prelazi zadanu granicu.",
  },
  shots: {
    en: "Shots on target",
    hr: "Udarci u okvir gola",
    descEn: "Attacking danger indicator (redistributed if unavailable pre-match).",
    descHr: "Pokazatelj napadačke opasnosti (preraspodjeljuje se ako nije dostupan).",
  },
  ppg: {
    en: "Points per game (PPG)",
    hr: "Bodovi po utakmici (PPG)",
    descEn: "Season strength & competitiveness derived from real W-D-L record.",
    descHr: "Ukupna snaga i natjecateljski ritam iz stvarnog omjera P-N-I.",
  },
  defense: {
    en: "Defensive goals conceded",
    hr: "Primljeni golovi (obrana)",
    descEn: "Defensive stability based on average goals conceded per match.",
    descHr: "Obrambena stabilnost prema prosjeku primljenih golova.",
  },
  marketRef: {
    en: "Pre-match market reference",
    hr: "Predutakmična procjena tržišta",
    descEn: "Shin de-vigged reference probability from available bookmaker odds.",
    descHr: "Referentna vjerojatnost bez marže iz dostupnih kvota.",
  },
  h2h: {
    en: "Head-to-head (H2H)",
    hr: "Međusobni omjer (H2H)",
    descEn: "Included specifically on First-Half Over 0.5 goals.",
    descHr: "Uključuje se posebno kod tržišta više od 0,5 gola u 1. poluvremenu.",
  },
};

export const MARKET_LABELS: Record<GoalPulseMarketId, { short: string; en: string; hr: string }> = {
  over15: { short: "O1.5", en: "Over 1.5 Goals", hr: "Više od 1,5 gola" },
  over25: { short: "O2.5", en: "Over 2.5 Goals", hr: "Više od 2,5 gola" },
  btts: { short: "BTTS", en: "Both Teams To Score", hr: "Oba daju gol (BTTS)" },
  htOver05: { short: "1H O0.5", en: "1st Half Over 0.5", hr: "1. pol. više od 0,5 gola" },
};

export type GoalPulseFactorBreakdown = {
  id: GoalPulseFactorId;
  fixedWeight: number;
  effectiveWeight: number;
  available: boolean;
  rawValue: string;
  factorProb: number;
  contribution: number;
};

export type GoalPulseMarketResult = {
  id: GoalPulseMarketId;
  short: string;
  labelEn: string;
  labelHr: string;
  probability: number;
  confidenceTier: GoalPulseConfidence;
  recommended: boolean;
  poissonBase: number;
  activeWeightRatio: number;
  factors: GoalPulseFactorBreakdown[];
};

export type GoalPulseEvaluation = {
  fixtureId: string;
  home: string;
  away: string;
  league: string;
  kickoff: string;
  lambdaHome: number;
  lambdaAway: number;
  lambdaTotal: number;
  hasRealOdds: boolean;
  /** Unified 11×11 matrix Over 3.5 heavy-tail & Top-4 score cluster context (fixed Poisson weights stay untouched). */
  over35TailProb: number;
  top4ClusterProb: number;
  heavyTailAlert: boolean;
  noArbitrageOk: boolean;
  markets: GoalPulseMarketResult[];
  bestMarket: GoalPulseMarketResult;
  contextOnly: {
    homeForm?: string | undefined;
    awayForm?: string | undefined;
    homeRecord?: string | undefined;
    awayRecord?: string | undefined;
    h2h?: string | undefined;
    noteEn: string;
    noteHr: string;
  };
};

export type GoalPulseRecord = {
  id: string;
  fixtureId: string;
  home: string;
  away: string;
  league: string;
  kickoff: string;
  trackedAt: string;
  markets: Record<GoalPulseMarketId, number>;
  actualFT?: string | undefined;
  actualHT?: string | undefined;
};

export type MarketHubRow = {
  id: GoalPulseMarketId;
  short: string;
  labelEn: string;
  labelHr: string;
  graded: number;
  hits: number;
  hitRate: number;
  avgBrier: number;
};

export type LeagueAnalyticsRow = {
  league: string;
  matches: number;
  avgLambda: number;
  avgOver15: number;
  avgOver25: number;
  avgBtts: number;
  avgHtOver05: number;
  gradedCount: number;
  gradedHits: number;
  hitRate: number;
};

export type LivePlayer = {
  name: string;
  jersey: string;
  position: string;
  formationPlace: number;
  starter: boolean;
};

export type LiveTeamLineup = {
  team: string;
  formation: string;
  starters: LivePlayer[];
  bench: LivePlayer[];
};

export type LiveTeamStats = {
  team: string;
  possessionPct: number | null;
  totalShots: number | null;
  shotsOnTarget: number | null;
  wonCorners: number | null;
  foulsCommitted: number | null;
  yellowCards: number | null;
  redCards: number | null;
  offsides: number | null;
  saves: number | null;
  accuratePasses: number | null;
  totalPasses: number | null;
};

export type LiveMatchEvent = {
  minute: string;
  minuteNum: number | null;
  type: string;
  text: string;
  scoringPlay: boolean;
};

export type LiveMatchSummary = {
  id: string;
  eventId: string;
  leagueId: number;
  league: string;
  home: string;
  away: string;
  homeScore: number;
  awayScore: number;
  status: "pre" | "in" | "post";
  statusText: string;
  clock: string;
  kickoff: string;
  venue?: string | undefined;
};

export type GoalTimingBucket = {
  label: string;
  count: number;
};

export type LiveMatchDetail = {
  eventId: string;
  leagueId: number;
  venue?: string | undefined;
  officials: string[];
  homeStats: LiveTeamStats | null;
  awayStats: LiveTeamStats | null;
  homeLineup: LiveTeamLineup | null;
  awayLineup: LiveTeamLineup | null;
  events: LiveMatchEvent[];
  goalBuckets: GoalTimingBucket[];
};

export type LiveAlertItem = {
  matchId: string;
  kind: "kickoff" | "goal" | "halftime" | "fulltime";
  title: string;
  detail: string;
};

export type PitchNode = {
  player: LivePlayer;
  x: number;
  y: number;
};

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const round4 = (n: number) => Math.round(n * 10000) / 10000;
const round2 = (n: number) => Math.round(n * 100) / 100;
const round1 = (n: number) => Math.round(n * 10) / 10;

export function parseScore(raw?: string): [number, number] | null {
  if (!raw) return null;
  const m = /^\s*(\d+)\s*[-–:]\s*(\d+)\s*$/.exec(raw);
  if (!m) return null;
  const h = Number(m[1]);
  const a = Number(m[2]);
  if (!Number.isFinite(h) || !Number.isFinite(a)) return null;
  return [h, a];
}

function parseRecordPpg(raw?: string): { ppg: number; played: number } | null {
  if (!raw) return null;
  const m = /(\d+)-(\d+)-(\d+)/.exec(raw);
  if (!m) return null;
  const w = Number(m[1]);
  const d = Number(m[2]);
  const l = Number(m[3]);
  const played = w + d + l;
  if (!Number.isFinite(played) || played <= 0) return null;
  return { ppg: (w * 3 + d) / played, played };
}

function parseH2hGoals(
  raw?: string,
): { avgTotal: number; count: number; over05Share: number } | null {
  if (!raw) return null;
  const pairs = raw
    .split(",")
    .map((s) => parseScore(s))
    .filter((p): p is [number, number] => p !== null);
  if (!pairs.length) return null;
  const total = pairs.reduce((s, [h, a]) => s + h + a, 0);
  const scoredMatches = pairs.filter(([h, a]) => h + a >= 1).length;
  return {
    avgTotal: total / pairs.length,
    count: pairs.length,
    over05Share: scoredMatches / pairs.length,
  };
}

/** Exact Poisson probability for Over 1.5, Over 2.5, BTTS, and First-Half Over 0.5. */
export function poissonMarketProbs(lh: number, la: number): Record<GoalPulseMarketId, number> {
  const lt = Math.max(0.1, lh + la);
  const p0 = poisson(0, lt);
  const p1 = poisson(1, lt);
  const p2 = poisson(2, lt);
  const over15 = clamp(1 - (p0 + p1), 0.02, 0.98);
  const over25 = clamp(1 - (p0 + p1 + p2), 0.02, 0.98);
  const btts = clamp(
    (1 - Math.exp(-Math.max(0.05, lh))) * (1 - Math.exp(-Math.max(0.05, la))),
    0.02,
    0.96,
  );
  const htTotal = lt * FIRST_HALF_GOAL_SHARE;
  const htOver05 = clamp(1 - Math.exp(-htTotal), 0.05, 0.96);
  return {
    over15: round4(over15),
    over25: round4(over25),
    btts: round4(btts),
    htOver05: round4(htOver05),
  };
}

function tierFromProb(p: number): GoalPulseConfidence {
  if (p >= 0.72) return "high";
  if (p >= 0.56) return "medium";
  return "low";
}

function marketRefFromOdds(
  market: GoalPulseMarketId,
  odds: Odds | null,
  fallback: number,
): { prob: number; source: string; available: boolean } {
  if (!odds) return { prob: fallback, source: "No odds", available: false };
  if (market === "over15" && odds.over15 && odds.under15) {
    const clean = removeMargin([odds.over15, odds.under15]);
    return {
      prob: clamp(clean[0] ?? fallback, 0.05, 0.96),
      source: `${odds.over15}/${odds.under15}`,
      available: true,
    };
  }
  if (market === "over25" && odds.over25 && odds.under25) {
    const clean = removeMargin([odds.over25, odds.under25]);
    return {
      prob: clamp(clean[0] ?? fallback, 0.05, 0.96),
      source: `${odds.over25}/${odds.under25}`,
      available: true,
    };
  }
  if (market === "btts" && odds.bttsYes && odds.bttsNo) {
    const clean = removeMargin([odds.bttsYes, odds.bttsNo]);
    return {
      prob: clamp(clean[0] ?? fallback, 0.05, 0.96),
      source: `${odds.bttsYes}/${odds.bttsNo}`,
      available: true,
    };
  }
  if (market === "htOver05" && odds.over25 && odds.under25) {
    // Translate de-vigged O2.5 market line into implied λ, then into 1H O0.5.
    const clean = removeMargin([odds.over25, odds.under25]);
    const o25 = clamp(clean[0] ?? 0.5, 0.1, 0.92);
    const estTotal = clamp(1.35 + o25 * 2.55, 1.3, 4.2);
    const pHt = clamp(1 - Math.exp(-estTotal * FIRST_HALF_GOAL_SHARE), 0.25, 0.92);
    return { prob: pHt, source: `O2.5 ${odds.over25}`, available: true };
  }
  return { prob: fallback, source: "Derived from 1X2", available: false };
}

/**
 * Computes transparent, deterministic fixed-weight GoalPulse probabilities for all 4 markets.
 * Optional `liveShots` can be passed when real shots-on-target stats are loaded.
 */
export function evaluateGoalPulse(
  fixture: Fixture,
  optionalShots?: { homeSot: number; awaySot: number },
): GoalPulseEvaluation {
  const odds = fixture.odds;
  let lh = 1.42;
  let la = 1.12;
  if (odds) {
    const calc = calculatePrediction(odds, fixtureModelOptions(fixture));
    lh = clamp(calc.expectedHome, 0.3, 3.8);
    la = clamp(calc.expectedAway, 0.3, 3.8);
  } else if (
    fixture.homeAvgFor !== undefined &&
    fixture.awayAvgFor !== undefined &&
    fixture.homeAvgAgainst !== undefined &&
    fixture.awayAvgAgainst !== undefined
  ) {
    lh = clamp((fixture.homeAvgFor + fixture.awayAvgAgainst) / 2, 0.3, 3.8);
    la = clamp((fixture.awayAvgFor + fixture.homeAvgAgainst) / 2, 0.3, 3.8);
  }

  const pBase = poissonMarketProbs(lh, la);
  const homePpg = parseRecordPpg(fixture.homeRecord);
  const awayPpg = parseRecordPpg(fixture.awayRecord);
  const h2h = parseH2hGoals(fixture.h2h);

  const hasSeasonTempo =
    fixture.homeAvgFor !== undefined &&
    fixture.awayAvgFor !== undefined &&
    fixture.homeAvgAgainst !== undefined &&
    fixture.awayAvgAgainst !== undefined;
  const seasonLh = hasSeasonTempo
    ? clamp(((fixture.homeAvgFor ?? 1.3) + (fixture.awayAvgAgainst ?? 1.3)) / 2, 0.25, 3.8)
    : lh;
  const seasonLa = hasSeasonTempo
    ? clamp(((fixture.awayAvgFor ?? 1.1) + (fixture.homeAvgAgainst ?? 1.3)) / 2, 0.25, 3.8)
    : la;
  const pSeason = poissonMarketProbs(seasonLh, seasonLa);

  const marketIds: GoalPulseMarketId[] = ["over15", "over25", "btts", "htOver05"];
  const markets: GoalPulseMarketResult[] = marketIds.map((mId) => {
    const weights = GOALPULSE_WEIGHTS[mId];
    const xgProb = pBase[mId];
    const mRef = marketRefFromOdds(mId, odds, xgProb);

    const hasSot =
      optionalShots !== undefined &&
      Number.isFinite(optionalShots.homeSot) &&
      Number.isFinite(optionalShots.awaySot);
    const totalSot = hasSot ? optionalShots.homeSot + optionalShots.awaySot : 0;
    const sotProb = hasSot
      ? mId === "over15"
        ? clamp(0.45 + totalSot * 0.04, 0.25, 0.94)
        : mId === "over25"
          ? clamp(0.22 + totalSot * 0.042, 0.15, 0.9)
          : mId === "btts"
            ? clamp(
                0.28 + Math.min(optionalShots.homeSot, optionalShots.awaySot) * 0.085,
                0.18,
                0.88,
              )
            : clamp(0.42 + totalSot * 0.035, 0.3, 0.91)
      : xgProb;

    const hasPpg = Boolean(homePpg && awayPpg);
    const ppgSum = hasPpg ? (homePpg?.ppg ?? 1.3) + (awayPpg?.ppg ?? 1.3) : 2.6;
    const ppgDiff = hasPpg ? Math.abs((homePpg?.ppg ?? 1.3) - (awayPpg?.ppg ?? 1.3)) : 0.2;
    const ppgProb = hasPpg
      ? mId === "btts"
        ? clamp(0.56 - ppgDiff * 0.14 + (ppgSum - 2.6) * 0.04, 0.25, 0.8)
        : mId === "over15"
          ? clamp(0.73 + (ppgSum - 2.6) * 0.05 + ppgDiff * 0.04, 0.45, 0.92)
          : mId === "over25"
            ? clamp(0.49 + (ppgSum - 2.6) * 0.06 + ppgDiff * 0.05, 0.24, 0.85)
            : clamp(0.67 + (ppgSum - 2.6) * 0.04, 0.42, 0.88)
      : xgProb;

    const hasDef = fixture.homeAvgAgainst !== undefined && fixture.awayAvgAgainst !== undefined;
    const concededSum = hasDef
      ? (fixture.homeAvgAgainst ?? 1.2) + (fixture.awayAvgAgainst ?? 1.2)
      : lh + la;
    const defProb = hasDef
      ? mId === "over15"
        ? clamp(0.42 + concededSum * 0.14, 0.3, 0.94)
        : mId === "over25"
          ? clamp(0.18 + concededSum * 0.14, 0.15, 0.88)
          : mId === "btts"
            ? clamp(
                0.24 + Math.min(fixture.homeAvgAgainst ?? 1, fixture.awayAvgAgainst ?? 1) * 0.26,
                0.18,
                0.86,
              )
            : clamp(0.44 + concededSum * 0.11, 0.3, 0.9)
      : xgProb;

    const hasH2h = Boolean(h2h && weights.h2h > 0);
    const h2hProb = hasH2h
      ? clamp(
          0.35 * (h2h?.over05Share ?? 0.8) +
            0.65 * (1 - Math.exp(-(h2h?.avgTotal ?? 2.4) * FIRST_HALF_GOAL_SHARE)),
          0.25,
          0.95,
        )
      : xgProb;

    const rawEntries: Array<{
      id: GoalPulseFactorId;
      available: boolean;
      rawValue: string;
      factorProb: number;
    }> = [
      {
        id: "xg",
        available: true,
        rawValue: `λ ${lh.toFixed(2)}–${la.toFixed(2)}`,
        factorProb: xgProb,
      },
      {
        id: "seasonRate",
        available: hasSeasonTempo,
        rawValue: hasSeasonTempo
          ? `${(fixture.homeAvgFor ?? 0).toFixed(1)}/${(fixture.awayAvgFor ?? 0).toFixed(1)} GF`
          : "N/A",
        factorProb: pSeason[mId],
      },
      {
        id: "shots",
        available: hasSot,
        rawValue: hasSot
          ? `${optionalShots?.homeSot ?? 0}–${optionalShots?.awaySot ?? 0} SoT`
          : "Pre-match N/A",
        factorProb: sotProb,
      },
      {
        id: "ppg",
        available: hasPpg,
        rawValue: hasPpg
          ? `${(homePpg?.ppg ?? 0).toFixed(2)} vs ${(awayPpg?.ppg ?? 0).toFixed(2)}`
          : "N/A",
        factorProb: ppgProb,
      },
      {
        id: "defense",
        available: hasDef,
        rawValue: hasDef
          ? `${(fixture.homeAvgAgainst ?? 0).toFixed(1)}/${(fixture.awayAvgAgainst ?? 0).toFixed(1)} GA`
          : "N/A",
        factorProb: defProb,
      },
      {
        id: "marketRef",
        available: mRef.available,
        rawValue: mRef.source,
        factorProb: mRef.prob,
      },
      {
        id: "h2h",
        available: hasH2h,
        rawValue: h2h ? `${h2h.avgTotal.toFixed(2)} avg (${h2h.count}m)` : "N/A",
        factorProb: h2hProb,
      },
    ];

    const availableWeightSum = rawEntries.reduce(
      (s, e) => s + (e.available ? weights[e.id] : 0),
      0,
    );
    const divisor = availableWeightSum > 0 ? availableWeightSum : 1;

    let finalProb = 0;
    const factors: GoalPulseFactorBreakdown[] = rawEntries
      .filter((e) => weights[e.id] > 0)
      .map((e) => {
        const fw = weights[e.id];
        const effW = e.available ? fw / divisor : 0;
        const contrib = effW * e.factorProb;
        finalProb += contrib;
        return {
          id: e.id,
          fixedWeight: fw,
          effectiveWeight: round4(effW),
          available: e.available,
          rawValue: e.rawValue,
          factorProb: round4(e.factorProb),
          contribution: round4(contrib),
        };
      });

    const probability = round4(clamp(finalProb, 0.05, 0.96));
    return {
      id: mId,
      short: MARKET_LABELS[mId].short,
      labelEn: MARKET_LABELS[mId].en,
      labelHr: MARKET_LABELS[mId].hr,
      probability,
      confidenceTier: tierFromProb(probability),
      recommended: probability >= (mId === "over25" || mId === "btts" ? 0.56 : 0.68),
      poissonBase: xgProb,
      activeWeightRatio: round2(availableWeightSum),
      factors,
    };
  });

  const bestMarket = [...markets].sort((a, b) => b.probability - a.probability)[0]!;

  const ctxPartsEn: string[] = [];
  const ctxPartsHr: string[] = [];
  if (fixture.homeRestDays !== undefined || fixture.awayRestDays !== undefined) {
    ctxPartsEn.push(`Rest: ${fixture.homeRestDays ?? "?"}d vs ${fixture.awayRestDays ?? "?"}d`);
    ctxPartsHr.push(`Odmor: ${fixture.homeRestDays ?? "?"}d vs ${fixture.awayRestDays ?? "?"}d`);
  }
  if ((fixture.homeInjuries ?? 0) > 0 || (fixture.awayInjuries ?? 0) > 0) {
    ctxPartsEn.push(`Injuries/out: ${fixture.homeInjuries ?? 0} vs ${fixture.awayInjuries ?? 0}`);
    ctxPartsHr.push(`Ozljede: ${fixture.homeInjuries ?? 0} vs ${fixture.awayInjuries ?? 0}`);
  }
  const extraCtxEn = ctxPartsEn.length ? ` (${ctxPartsEn.join(" · ")})` : "";
  const extraCtxHr = ctxPartsHr.length ? ` (${ctxPartsHr.join(" · ")})` : "";

  const unified = buildUnifiedScoreMatrix({
    lambdaHome: lh,
    lambdaAway: la,
    overdispersionSigma:
      fixture.homeAvgAgainst !== undefined &&
      fixture.awayAvgAgainst !== undefined &&
      fixture.homeAvgAgainst >= 1.35 &&
      fixture.awayAvgAgainst >= 1.35
        ? 0.24
        : 0.16,
  });

  return {
    fixtureId: fixture.id,
    home: fixture.home,
    away: fixture.away,
    league: fixture.league || "Football",
    kickoff: fixture.kickoff,
    lambdaHome: round2(lh),
    lambdaAway: round2(la),
    lambdaTotal: round2(lh + la),
    hasRealOdds: Boolean(odds && !fixture.estimated),
    over35TailProb: unified.over35,
    top4ClusterProb: unified.top4ClusterProb,
    heavyTailAlert: unified.over35 >= 0.36 || unified.heavyTailIndex >= 0.02,
    noArbitrageOk: unified.noArbitrageOk,
    markets,
    bestMarket,
    contextOnly: {
      ...(fixture.homeForm ? { homeForm: fixture.homeForm } : {}),
      ...(fixture.awayForm ? { awayForm: fixture.awayForm } : {}),
      ...(fixture.homeRecord ? { homeRecord: fixture.homeRecord } : {}),
      ...(fixture.awayRecord ? { awayRecord: fixture.awayRecord } : {}),
      ...(fixture.h2h ? { h2h: fixture.h2h } : {}),
      noteEn: `Lineups, injuries, rest turnaround, and referee are shown as match context ONLY${extraCtxEn} — they intentionally do not alter the fixed Poisson probabilities.`,
      noteHr: `Postave, ozljede, dani odmora i sudac prikazuju se ISKLJUČIVO kao kontekst${extraCtxHr} — namjerno ne mijenjaju fiksne Poisson vjerojatnosti.`,
    },
  };
}

/** Calculates next scheduled 06:00 UTC or 10:00 UTC recalculation timestamp (07:00 / 11:00 CET). */
export function nextDailyRefreshUtc(nowMs = Date.now()): {
  iso: string;
  labelUtc: string;
  labelZagreb: string;
  inMinutes: number;
} {
  const now = new Date(nowMs);
  const candidates: Date[] = [];
  for (const dayOffset of [0, 1]) {
    for (const hour of GOALPULSE_REFRESH_UTC_HOURS) {
      const d = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + dayOffset, hour, 0, 0),
      );
      if (d.getTime() > nowMs) candidates.push(d);
    }
  }
  const next = candidates[0] ?? new Date(nowMs + 3600_000);
  const utcH = String(next.getUTCHours()).padStart(2, "0");
  const zagrebFmt = new Intl.DateTimeFormat("hr-HR", {
    timeZone: "Europe/Zagreb",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(next);
  return {
    iso: next.toISOString(),
    labelUtc: `${utcH}:00 UTC`,
    labelZagreb: `${zagrebFmt} CET/CEST`,
    inMinutes: Math.max(1, Math.round((next.getTime() - nowMs) / 60_000)),
  };
}

export function gradeGoalPulseRecord(rec: GoalPulseRecord): {
  over15?: boolean;
  over25?: boolean;
  btts?: boolean;
  htOver05?: boolean;
} {
  const out: { over15?: boolean; over25?: boolean; btts?: boolean; htOver05?: boolean } = {};
  const ft = parseScore(rec.actualFT);
  if (ft) {
    const total = ft[0] + ft[1];
    out.over15 = rec.markets.over15 >= 0.5 === total >= 2;
    out.over25 = rec.markets.over25 >= 0.5 === total >= 3;
    out.btts = rec.markets.btts >= 0.5 === (ft[0] >= 1 && ft[1] >= 1);
  }
  const ht = parseScore(rec.actualHT);
  if (ht) {
    out.htOver05 = rec.markets.htOver05 >= 0.5 === ht[0] + ht[1] >= 1;
  }
  return out;
}

/** Immutable AI Hub stats across all 4 targeted markets. */
export function computeGoalPulseHub(records: GoalPulseRecord[]): MarketHubRow[] {
  const ids: GoalPulseMarketId[] = ["over15", "over25", "btts", "htOver05"];
  return ids.map((id) => {
    let graded = 0;
    let hits = 0;
    let brierSum = 0;

    for (const rec of records) {
      const prob = rec.markets[id];
      let outcome: number | null = null;
      if (id === "htOver05") {
        const ht = parseScore(rec.actualHT);
        if (ht) outcome = ht[0] + ht[1] >= 1 ? 1 : 0;
      } else {
        const ft = parseScore(rec.actualFT);
        if (ft) {
          if (id === "over15") outcome = ft[0] + ft[1] >= 2 ? 1 : 0;
          else if (id === "over25") outcome = ft[0] + ft[1] >= 3 ? 1 : 0;
          else outcome = ft[0] >= 1 && ft[1] >= 1 ? 1 : 0;
        }
      }
      if (outcome === null) continue;
      graded++;
      const predictedYes = prob >= 0.5;
      if (predictedYes === (outcome === 1)) hits++;
      brierSum += (prob - outcome) ** 2;
    }

    return {
      id,
      short: MARKET_LABELS[id].short,
      labelEn: MARKET_LABELS[id].en,
      labelHr: MARKET_LABELS[id].hr,
      graded,
      hits,
      hitRate: graded ? round1((hits / graded) * 100) : 0,
      avgBrier: graded ? round4(brierSum / graded) : 0,
    };
  });
}

/** Aggregates per-league GoalPulse projections and verified grading accuracy. */
export function buildGoalPulseLeagueAnalytics(
  evals: GoalPulseEvaluation[],
  records: GoalPulseRecord[],
): LeagueAnalyticsRow[] {
  const map = new Map<
    string,
    {
      matches: number;
      lambdaSum: number;
      o15: number;
      o25: number;
      btts: number;
      ht05: number;
      gradedCount: number;
      gradedHits: number;
    }
  >();

  const ensure = (league: string) => {
    const key = league || "Other";
    let row = map.get(key);
    if (!row) {
      row = {
        matches: 0,
        lambdaSum: 0,
        o15: 0,
        o25: 0,
        btts: 0,
        ht05: 0,
        gradedCount: 0,
        gradedHits: 0,
      };
      map.set(key, row);
    }
    return row;
  };

  for (const ev of evals) {
    const row = ensure(ev.league);
    row.matches++;
    row.lambdaSum += ev.lambdaTotal;
    for (const m of ev.markets) {
      if (m.id === "over15") row.o15 += m.probability;
      else if (m.id === "over25") row.o25 += m.probability;
      else if (m.id === "btts") row.btts += m.probability;
      else row.ht05 += m.probability;
    }
  }

  for (const rec of records) {
    const g = gradeGoalPulseRecord(rec);
    const row = ensure(rec.league);
    for (const val of [g.over15, g.over25, g.btts, g.htOver05]) {
      if (val !== undefined) {
        row.gradedCount++;
        if (val) row.gradedHits++;
      }
    }
  }

  return [...map.entries()]
    .map(([league, s]) => ({
      league,
      matches: s.matches,
      avgLambda: s.matches ? round2(s.lambdaSum / s.matches) : 0,
      avgOver15: s.matches ? round1((s.o15 / s.matches) * 100) : 0,
      avgOver25: s.matches ? round1((s.o25 / s.matches) * 100) : 0,
      avgBtts: s.matches ? round1((s.btts / s.matches) * 100) : 0,
      avgHtOver05: s.matches ? round1((s.ht05 / s.matches) * 100) : 0,
      gradedCount: s.gradedCount,
      gradedHits: s.gradedHits,
      hitRate: s.gradedCount ? round1((s.gradedHits / s.gradedCount) * 100) : 0,
    }))
    .sort((a, b) => b.matches - a.matches || b.avgLambda - a.avgLambda);
}

/** Bins real goal event minutes into standard 15-minute timing buckets. */
export function buildGoalTimingBuckets(events: LiveMatchEvent[]): GoalTimingBucket[] {
  const labels = ["0–15'", "16–30'", "31–45+'", "46–60'", "61–75'", "76–90+'"];
  const counts = [0, 0, 0, 0, 0, 0];
  for (const ev of events) {
    if (!ev.scoringPlay) continue;
    const min = ev.minuteNum;
    if (min === null || !Number.isFinite(min)) continue;
    const idx = min <= 15 ? 0 : min <= 30 ? 1 : min <= 45 ? 2 : min <= 60 ? 3 : min <= 75 ? 4 : 5;
    counts[idx] = (counts[idx] ?? 0) + 1;
  }
  return labels.map((label, i) => ({ label, count: counts[i] ?? 0 }));
}

/** Detects kickoff, goal, halftime, and full-time transitions between live snapshots. */
export function parseLiveEventDiffs(
  prev: LiveMatchSummary[],
  next: LiveMatchSummary[],
): LiveAlertItem[] {
  if (!prev.length) return [];
  const prevMap = new Map(prev.map((m) => [m.id, m]));
  const alerts: LiveAlertItem[] = [];

  for (const cur of next) {
    const old = prevMap.get(cur.id);
    if (!old) continue;

    if (old.status === "pre" && cur.status === "in") {
      alerts.push({
        matchId: cur.id,
        kind: "kickoff",
        title: `Kickoff: ${cur.home} – ${cur.away}`,
        detail: `${cur.league}`,
      });
    }
    if (cur.homeScore > old.homeScore || cur.awayScore > old.awayScore) {
      alerts.push({
        matchId: cur.id,
        kind: "goal",
        title: `GOAL! ${cur.home} ${cur.homeScore}–${cur.awayScore} ${cur.away}`,
        detail: `${cur.clock || "Live"} · ${cur.league}`,
      });
    }
    if (!/HT|Halftime|Half/i.test(old.statusText) && /HT|Halftime|Half/i.test(cur.statusText)) {
      alerts.push({
        matchId: cur.id,
        kind: "halftime",
        title: `Halftime: ${cur.home} ${cur.homeScore}–${cur.awayScore} ${cur.away}`,
        detail: cur.league,
      });
    }
    if (old.status !== "post" && cur.status === "post") {
      alerts.push({
        matchId: cur.id,
        kind: "fulltime",
        title: `Full Time: ${cur.home} ${cur.homeScore}–${cur.awayScore} ${cur.away}`,
        detail: cur.league,
      });
    }
  }
  return alerts;
}

/**
 * Computes responsive 0–100 pitch coordinates for a team's starting XI from formation string.
 * Home occupies left-to-right (x: 8 -> 44); away occupies right-to-left (x: 92 -> 56).
 */
export function layoutFormationPlayers(lineup: LiveTeamLineup, side: "home" | "away"): PitchNode[] {
  const starters = [...lineup.starters]
    .sort((a, b) => (a.formationPlace || 99) - (b.formationPlace || 99))
    .slice(0, 11);
  if (!starters.length) return [];

  const parsedLines = lineup.formation
    .split("-")
    .map((n) => Number(n.trim()))
    .filter((n) => Number.isFinite(n) && n > 0 && n <= 6);
  const sumLines = parsedLines.reduce((s, n) => s + n, 0);
  const lines =
    sumLines === starters.length - 1
      ? [1, ...parsedLines]
      : [1, 4, 3, Math.max(1, starters.length - 8)];

  const nodes: PitchNode[] = [];
  let cursor = 0;
  const totalLines = Math.max(1, lines.length - 1);

  for (let li = 0; li < lines.length; li++) {
    const count = Math.min(lines[li] ?? 0, starters.length - cursor);
    if (count <= 0) continue;
    const depth = li / totalLines; // 0 = GK, 1 = strikers
    const x = side === "home" ? 7 + depth * 37 : 93 - depth * 37;

    for (let pi = 0; pi < count; pi++) {
      const player = starters[cursor++];
      if (!player) break;
      const y = count === 1 ? 50 : 14 + (pi / (count - 1)) * 72;
      nodes.push({ player, x: round1(x), y: round1(y) });
    }
  }
  return nodes;
}
