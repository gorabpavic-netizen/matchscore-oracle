import {
  calculatePrediction,
  effectiveFixtureOdds,
  fixtureModelOptions,
  removeMargin,
  type Odds,
} from "./calculationEngine";
import { computeMarkovHtFtMatrix, type MarkovHtFtOptions } from "./syndicateEngine";
import { buildUnifiedScoreMatrix, computeQuarterKelly } from "./unifiedEngine";
import { shinProbabilities } from "./marketSharpness";
import { resolveLeagueProfile } from "./leagueProfiles";
import type { Fixture } from "./appData";

export type DeskMarketId = "btts" | "ou25" | "dc" | "result1x2" | "htft";
export type DeskRiskLevel = "low" | "medium" | "medium-high" | "high";
export type HtFtCode = "1/1" | "1/X" | "1/2" | "X/1" | "X/X" | "X/2" | "2/1" | "2/X" | "2/2";

export type HtFtCell = {
  code: HtFtCode;
  probability: number;
  fairOdd: number;
  labelEn: string;
  labelHr: string;
};

export type DeskMarketAnalysis = {
  id: DeskMarketId;
  titleEn: string;
  titleHr: string;
  pick: string;
  pickLabelEn: string;
  pickLabelHr: string;
  probability: number;
  fairOdd: number;
  bookOdd: number | null;
  edgePct: number | null;
  quarterKellyPct?: number | undefined;
  risk: DeskRiskLevel;
  outcomesCount: 2 | 3 | 9;
  prosEn: string[];
  prosHr: string[];
  consEn: string[];
  consHr: string[];
};

export type AnalystContextFlags = {
  congestion: boolean;
  highStakes: boolean;
  keyInjury: boolean;
  rotationRisk: boolean;
  note: string;
};

export type MarketDeskEvaluation = {
  fixtureId: string;
  home: string;
  away: string;
  league: string;
  kickoff: string;
  lambdaHome: number;
  lambdaAway: number;
  lambda1H: number;
  lambda2H: number;
  odds: Odds | null;
  homeForm?: string | undefined;
  awayForm?: string | undefined;
  homeRecord?: string | undefined;
  awayRecord?: string | undefined;
  h2h?: string | undefined;
  hasRealOdds: boolean;
  markets: DeskMarketAnalysis[];
  htftMatrix: HtFtCell[];
  topHtFt: HtFtCell;
  top3HtFt: HtFtCell[];
  top2Prob: number;
  top3Coverage: number;
  equalizerProb: number;
  reversalProb: number;
  over35Prob?: number | undefined;
  top4ClusterProb?: number | undefined;
  stoppageMinutes2H?: number | undefined;
  noArbitrageOk?: boolean | undefined;
};

export type DeskRecord = {
  id: string;
  fixtureId: string;
  home: string;
  away: string;
  league: string;
  kickoff: string;
  trackedAt: string;
  picks: Record<DeskMarketId, { pick: string; prob: number; fairOdd: number }>;
  actualFT?: string | undefined;
  actualHT?: string | undefined;
};

export type DeskHubRow = {
  id: DeskMarketId;
  labelEn: string;
  labelHr: string;
  risk: DeskRiskLevel;
  graded: number;
  hits: number;
  hitRate: number;
  avgBrier: number;
};

const FIRST_HALF_SHARE = 0.45;
const SECOND_HALF_SHARE = 0.55;

const round4 = (n: number) => Math.round(n * 10000) / 10000;
const round2 = (n: number) => Math.round(n * 100) / 100;
const round1 = (n: number) => Math.round(n * 10) / 10;
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

const fair = (p: number) => (p > 0.001 ? round2(1 / p) : 999);

export function parseScorePair(raw?: string): [number, number] | null {
  if (!raw) return null;
  const m = /^\s*(\d+)\s*[-–:]\s*(\d+)\s*$/.exec(raw);
  if (!m) return null;
  const h = Number(m[1]);
  const a = Number(m[2]);
  if (!Number.isFinite(h) || !Number.isFinite(a)) return null;
  return [h, a];
}

function formWinRate(form?: string): number | null {
  if (!form) return null;
  const clean = form
    .toUpperCase()
    .replace(/[^WDL]/g, "")
    .slice(0, 5);
  if (!clean.length) return null;
  let pts = 0;
  for (const ch of clean) pts += ch === "W" ? 3 : ch === "D" ? 1 : 0;
  return pts / (clean.length * 3);
}

function parseH2hSummary(
  raw?: string,
): { avgGoals: number; bttsRate: number; count: number } | null {
  if (!raw) return null;
  const pairs = raw
    .split(",")
    .map((s) => parseScorePair(s))
    .filter((p): p is [number, number] => p !== null);
  if (!pairs.length) return null;
  const avgGoals = pairs.reduce((s, [h, a]) => s + h + a, 0) / pairs.length;
  const bttsRate = pairs.filter(([h, a]) => h >= 1 && a >= 1).length / pairs.length;
  return { avgGoals, bttsRate, count: pairs.length };
}

function outcomeChar(h: number, a: number): "1" | "X" | "2" {
  if (h > a) return "1";
  if (a > h) return "2";
  return "X";
}

const HTFT_DESCRIPTIONS: Record<HtFtCode, { en: string; hr: string }> = {
  "1/1": { en: "Home leads HT & wins FT", hr: "Domaćin vodi HT i dobiva FT" },
  "1/X": { en: "Home leads HT, finishes Draw", hr: "Domaćin vodi HT, završava remi" },
  "1/2": { en: "Home leads HT, Away comeback", hr: "Domaćin vodi HT, preokret gosta" },
  "X/1": { en: "Draw HT, Home wins FT", hr: "Remi HT, domaćin dobiva FT" },
  "X/X": { en: "Draw HT & Draw FT", hr: "Remi HT i remi FT" },
  "X/2": { en: "Draw HT, Away wins FT", hr: "Remi HT, gost dobiva FT" },
  "2/1": { en: "Away leads HT, Home comeback", hr: "Gost vodi HT, preokret domaćina" },
  "2/X": { en: "Away leads HT, finishes Draw", hr: "Gost vodi HT, završava remi" },
  "2/2": { en: "Away leads HT & wins FT", hr: "Gost vodi HT i dobiva FT" },
};

export const HTFT_ORDER: readonly HtFtCode[] = [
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

/**
 * Computes calibrated 9-combination HT/FT probabilities using 6-segment Weibull intensity,
 * Markov 2nd-half game-state transitions, Bayesian reversal shrinkage, and temperature scaling.
 * Guaranteed to sum to 1.000.
 */
export function computeHtFtMatrix(
  lambdaHome: number,
  lambdaAway: number,
  opts?: MarkovHtFtOptions,
): HtFtCell[] {
  const res = computeMarkovHtFtMatrix(lambdaHome, lambdaAway, opts);
  return res.matrix.map((c) => ({
    code: c.code,
    probability: c.probability,
    fairOdd: c.fairOdd,
    labelEn: HTFT_DESCRIPTIONS[c.code].en,
    labelHr: HTFT_DESCRIPTIONS[c.code].hr,
  }));
}

/** Expected value percentage given model probability (0–1) and decimal bookmaker odd. */
export function computeEvPct(probability: number, bookOdd: number): number | null {
  if (!Number.isFinite(probability) || !Number.isFinite(bookOdd) || bookOdd <= 1.01) return null;
  return round1((probability * bookOdd - 1) * 100);
}

/**
 * Evaluates a match independently market by market (BTTS, Over/Under 2.5, Double Chance,
 * 1X2, and 9-way HT/FT), generating separate Case FOR and Case AGAINST arguments for each.
 */
export function evaluateMarketDesk(fixture: Fixture): MarketDeskEvaluation {
  const odds = fixture.odds;
  const resolved = effectiveFixtureOdds(fixture);
  let lh = 1.42;
  let la = 1.12;
  let pHome = 0.43;
  let pDraw = 0.28;
  let pAway = 0.29;
  let pBttsYes = 0.52;
  let pOver25 = 0.49;

  if (resolved) {
    const calc = calculatePrediction(resolved.odds, {
      ...fixtureModelOptions(fixture),
      estimated: resolved.estimated,
      estimatedMarkets: resolved.estimatedMarkets,
    });
    lh = clamp(calc.expectedHome, 0.3, 3.8);
    la = clamp(calc.expectedAway, 0.3, 3.8);
    pHome = calc.homeWin;
    pDraw = calc.draw;
    pAway = calc.awayWin;
    pBttsYes = calc.btts;
    pOver25 = calc.over25;
  }

  const hForm = formWinRate(fixture.homeForm);
  const aForm = formWinRate(fixture.awayForm);
  const h2h = parseH2hSummary(fixture.h2h);
  const margin = odds ? (1 / odds.home + 1 / odds.draw + 1 / odds.away - 1) * 100 : null;

  // 1) BTTS (2 outcomes, Medium risk)
  const bttsPick = pBttsYes >= 0.5 ? "Yes" : "No";
  const bttsProb = round4(bttsPick === "Yes" ? pBttsYes : 1 - pBttsYes);
  const bttsBook =
    odds && bttsPick === "Yes"
      ? (odds.bttsYes ?? null)
      : odds && bttsPick === "No"
        ? (odds.bttsNo ?? null)
        : null;
  const bttsKelly = bttsBook !== null ? computeQuarterKelly(bttsProb, bttsBook) : null;
  const bttsMarket: DeskMarketAnalysis = {
    id: "btts",
    titleEn: "Both Teams To Score (BTTS)",
    titleHr: "Oba daju gol (BTTS)",
    pick: bttsPick,
    pickLabelEn: bttsPick === "Yes" ? "BTTS Yes" : "BTTS No",
    pickLabelHr: bttsPick === "Yes" ? "BTTS Da" : "BTTS Ne",
    probability: bttsProb,
    fairOdd: fair(bttsProb),
    bookOdd: bttsBook,
    edgePct: bttsBook ? computeEvPct(bttsProb, bttsBook) : null,
    ...(bttsKelly && bttsKelly.quarterKellyPct > 0
      ? { quarterKellyPct: bttsKelly.quarterKellyPct }
      : {}),
    risk: "medium",
    outcomesCount: 2,
    prosEn:
      bttsPick === "Yes"
        ? [
            `Both sides carry solid scoring expectation (xG ${lh.toFixed(2)}–${la.toFixed(2)}).`,
            ...(h2h && h2h.bttsRate >= 0.5
              ? [
                  `${Math.round(h2h.bttsRate * 100)}% of last ${h2h.count} H2H meetings saw both teams score.`,
                ]
              : []),
            ...(fixture.homeAvgAgainst !== undefined && fixture.awayAvgAgainst !== undefined
              ? [
                  `Recent defenses concede ${fixture.homeAvgAgainst.toFixed(1)} & ${fixture.awayAvgAgainst.toFixed(1)} goals/game.`,
                ]
              : ["Two-outcome market keeps variance lower than exact score or HT/FT."]),
          ]
        : [
            `Low offensive threat on at least one side (λ ${Math.min(lh, la).toFixed(2)} goals).`,
            ...(h2h && h2h.bttsRate < 0.5
              ? [`Only ${Math.round(h2h.bttsRate * 100)}% BTTS in recent ${h2h.count} H2H games.`]
              : ["Clean-sheet probability is meaningfully elevated."]),
          ],
    prosHr:
      bttsPick === "Yes"
        ? [
            `Obje momčadi imaju solidan napadački potencijal (xG ${lh.toFixed(2)}–${la.toFixed(2)}).`,
            ...(h2h && h2h.bttsRate >= 0.5
              ? [
                  `U ${Math.round(h2h.bttsRate * 100)}% od zadnjih ${h2h.count} H2H susreta obje momčadi su zabile.`,
                ]
              : []),
            ...(fixture.homeAvgAgainst !== undefined && fixture.awayAvgAgainst !== undefined
              ? [
                  `Obrane u zadnjim susretima primaju ${fixture.homeAvgAgainst.toFixed(1)} i ${fixture.awayAvgAgainst.toFixed(1)} gola po utakmici.`,
                ]
              : ["Tržište s 2 ishoda ima manju varijancu od točnog rezultata ili HT/FT."]),
          ]
        : [
            `Slabiji napadački učinak barem jedne strane (λ ${Math.min(lh, la).toFixed(2)} gola).`,
            ...(h2h && h2h.bttsRate < 0.5
              ? [
                  `Samo ${Math.round(h2h.bttsRate * 100)}% BTTS u zadnjih ${h2h.count} međusobnih susreta.`,
                ]
              : ["Povišena vjerojatnost da barem jedna momčad sačuva mrežu."]),
          ],
    consEn:
      bttsPick === "Yes"
        ? [
            "A cautious opening half or early tactical shutdown can kill scoring rhythm.",
            "Missing a starting striker or goalkeeper overperformance easily breaks BTTS.",
          ]
        : [
            "One late deflection, penalty, or defensive mistake immediately settles BTTS No as a loss.",
            "Chasing teams late in the 2nd half open up spaces for counter-attack goals.",
          ],
    consHr:
      bttsPick === "Yes"
        ? [
            "Oprezno prvo poluvrijeme ili zatvorena taktika mogu ubiti ritam golova.",
            "Izostanak glavnog napadača ili sjajan dan vratara lako ruše BTTS Da.",
          ]
        : [
            "Jedan kasni odbijanac, penal ili greška obrane odmah ruše BTTS Ne.",
            "Momčad koja gubi u završnici ostavlja prostor za kontranapad.",
          ],
  };

  // 2) Over / Under 2.5 Goals (2 outcomes, Medium risk)
  const ouPick = pOver25 >= 0.5 ? "Over 2.5" : "Under 2.5";
  const ouProb = round4(ouPick === "Over 2.5" ? pOver25 : 1 - pOver25);
  const ouBook =
    odds && ouPick === "Over 2.5"
      ? (odds.over25 ?? null)
      : odds && ouPick === "Under 2.5"
        ? (odds.under25 ?? null)
        : null;
  const ouKelly = ouBook !== null ? computeQuarterKelly(ouProb, ouBook) : null;
  const ouMarket: DeskMarketAnalysis = {
    id: "ou25",
    titleEn: "Total Goals (Over/Under 2.5)",
    titleHr: "Ukupno golova (O/U 2.5)",
    pick: ouPick,
    pickLabelEn: ouPick,
    pickLabelHr: ouPick === "Over 2.5" ? "Više od 2,5" : "Manje od 2,5",
    probability: ouProb,
    fairOdd: fair(ouProb),
    bookOdd: ouBook,
    edgePct: ouBook ? computeEvPct(ouProb, ouBook) : null,
    ...(ouKelly && ouKelly.quarterKellyPct > 0 ? { quarterKellyPct: ouKelly.quarterKellyPct } : {}),
    risk: "medium",
    outcomesCount: 2,
    prosEn:
      ouPick === "Over 2.5"
        ? [
            `Combined expected tempo is ${(lh + la).toFixed(2)} goals — comfortably above 2.5.`,
            ...(h2h && h2h.avgGoals >= 2.6
              ? [`H2H averages ${h2h.avgGoals.toFixed(2)} goals over ${h2h.count} meetings.`]
              : ["Game profile favors open transitions and repeated box entries."]),
          ]
        : [
            `Tight combined expected tempo of ${(lh + la).toFixed(2)} goals suppresses 3+ goal outcomes.`,
            ...(h2h && h2h.avgGoals < 2.5
              ? [`H2H averages just ${h2h.avgGoals.toFixed(2)} goals across ${h2h.count} games.`]
              : ["High probability of 0–0, 1–0, 0–1, 1–1, or 2–0 scorelines."]),
          ],
    prosHr:
      ouPick === "Over 2.5"
        ? [
            `Ukupni očekivani tempo iznosi ${(lh + la).toFixed(2)} gola — iznad granice 2,5.`,
            ...(h2h && h2h.avgGoals >= 2.6
              ? [
                  `Međusobni susreti prosječno donose ${h2h.avgGoals.toFixed(2)} gola (${h2h.count} utak.).`,
                ]
              : ["Profil utakmice pogoduje otvorenijoj igri s više prilika."]),
          ]
        : [
            `Zatvoreniji očekivani tempo od ${(lh + la).toFixed(2)} gola smanjuje šansu za 3+ gola.`,
            ...(h2h && h2h.avgGoals < 2.5
              ? [`H2H prosjek je samo ${h2h.avgGoals.toFixed(2)} gola (${h2h.count} utak.).`]
              : ["Velik udio vjerojatnosti otpada na rezultate 0–0, 1–0, 1–1 i 2–0."]),
          ],
    consEn:
      ouPick === "Over 2.5"
        ? [
            "Poor finishing or bad weather (wind/heavy pitch) can stall matches at 1–1 or 2–0.",
            "Teams protecting a narrow lead late reduce overall shot volume.",
          ]
        : [
            "An early red card or quick opening goal forces the trailing team forward and breaks Under lines.",
            "Set-piece chaos and stoppage-time goals frequently turn 2–0 into 2–1 or 3–0.",
          ],
    consHr:
      ouPick === "Over 2.5"
        ? [
            "Slabija realizacija ili loši vremenski uvjeti lako ostave utakmicu na 1–1 ili 2–0.",
            "Čuvanje minimalnog vodstva u završnici drastično smanjuje tempo.",
          ]
        : [
            "Rani crveni karton ili brzi prvi gol tjeraju protivnika na rizik i ruše Manje 2,5.",
            "Gol iz prekida u sudačkoj nadoknadi često pretvori 2–0 u 2–1 ili 3–0.",
          ],
  };

  // 3) Double Chance (2 of 3 outcomes, Low risk)
  const dc1X = pHome + pDraw;
  const dcX2 = pDraw + pAway;
  const dc12 = pHome + pAway;
  const dcBest = [
    {
      pick: "1X",
      prob: dc1X,
      en: `${fixture.home} or Draw (1X)`,
      hr: `${fixture.home} ili remi (1X)`,
    },
    {
      pick: "X2",
      prob: dcX2,
      en: `Draw or ${fixture.away} (X2)`,
      hr: `Remi ili ${fixture.away} (X2)`,
    },
    {
      pick: "12",
      prob: dc12,
      en: `${fixture.home} or ${fixture.away} (12)`,
      hr: `Netko pobjeđuje (12)`,
    },
  ].sort((a, b) => b.prob - a.prob)[0]!;
  const dcImpliedBook = (() => {
    if (!odds) return null;
    const shinRes = shinProbabilities(odds.home, odds.draw, odds.away);
    const clean = shinRes
      ? [shinRes.home, shinRes.draw, shinRes.away]
      : removeMargin([odds.home, odds.draw, odds.away]);
    const ch = clean[0] ?? pHome;
    const cd = clean[1] ?? pDraw;
    const ca = clean[2] ?? pAway;
    const rawP = dcBest.pick === "1X" ? ch + cd : dcBest.pick === "X2" ? cd + ca : ch + ca;
    return rawP > 0.05 ? round2((1 / rawP) * 0.94) : null;
  })();
  const dcMarket: DeskMarketAnalysis = {
    id: "dc",
    titleEn: "Double Chance (Safer Coverage)",
    titleHr: "Dupla šansa (sigurniji izbor)",
    pick: dcBest.pick,
    pickLabelEn: dcBest.en,
    pickLabelHr: dcBest.hr,
    probability: round4(dcBest.prob),
    fairOdd: fair(dcBest.prob),
    bookOdd: dcImpliedBook,
    edgePct: null,
    risk: "low",
    outcomesCount: 2,
    prosEn: [
      `Covers 2 of the 3 full-time outcomes (${Math.round(dcBest.prob * 100)}% model safety).`,
      ...(hForm !== null && aForm !== null
        ? [`Form profile: ${fixture.homeForm} vs ${fixture.awayForm} aligns with ${dcBest.pick}.`]
        : ["Buffers draw variance that often defeats straight 1X2 favorites."]),
    ],
    prosHr: [
      `Pokriva 2 od 3 konačna ishoda (${Math.round(dcBest.prob * 100)}% sigurnosti po modelu).`,
      ...(hForm !== null && aForm !== null
        ? [`Nedavna forma (${fixture.homeForm} vs ${fixture.awayForm}) podržava ${dcBest.pick}.`]
        : ["Štiti od remija koji najčešće ruši čiste 1X2 favorite."]),
    ],
    consEn: [
      `Lower payout odds (fair odd ≈ ${fair(dcBest.prob).toFixed(2)}) require higher hit rates to stay profitable.`,
      "One surprise defeat wipes out several winning Double Chance plays.",
    ],
    consHr: [
      `Niža kvota (fer kvota ≈ ${fair(dcBest.prob).toFixed(2)}) traži visok postotak pogodaka za dugoročni plus.`,
      "Jedan iznenađujući poraz poništava više pogođenih duplih šansi.",
    ],
  };

  // 4) 1X2 Full-Time Result (3 outcomes, Medium-High risk)
  const ftBest = [
    {
      pick: "1",
      prob: pHome,
      en: `${fixture.home} Win (1)`,
      hr: `Pobjeda ${fixture.home} (1)`,
      odd: odds?.home ?? null,
    },
    { pick: "X", prob: pDraw, en: "Draw (X)", hr: "Remi (X)", odd: odds?.draw ?? null },
    {
      pick: "2",
      prob: pAway,
      en: `${fixture.away} Win (2)`,
      hr: `Pobjeda ${fixture.away} (2)`,
      odd: odds?.away ?? null,
    },
  ].sort((a, b) => b.prob - a.prob)[0]!;
  const ftKelly = ftBest.odd !== null ? computeQuarterKelly(ftBest.prob, ftBest.odd) : null;
  const ftMarket: DeskMarketAnalysis = {
    id: "result1x2",
    titleEn: "Full-Time Result (1X2)",
    titleHr: "Konačni ishod (1X2)",
    pick: ftBest.pick,
    pickLabelEn: ftBest.en,
    pickLabelHr: ftBest.hr,
    probability: round4(ftBest.prob),
    fairOdd: fair(ftBest.prob),
    bookOdd: ftBest.odd,
    edgePct: ftBest.odd ? computeEvPct(ftBest.prob, ftBest.odd) : null,
    ...(ftKelly && ftKelly.quarterKellyPct > 0 ? { quarterKellyPct: ftKelly.quarterKellyPct } : {}),
    risk: "medium-high",
    outcomesCount: 3,
    prosEn: [
      `Strongest single-outcome probability at ${Math.round(ftBest.prob * 100)}% across 3 choices.`,
      ...(fixture.homeRecord || fixture.awayRecord
        ? [`Season context: ${fixture.homeRecord ?? "?"} vs ${fixture.awayRecord ?? "?"}.`]
        : ["Supported by underlying expected goals advantage."]),
    ],
    prosHr: [
      `Najviša vjerojatnost jednog ishoda (${Math.round(ftBest.prob * 100)}%) među 3 mogućnosti.`,
      ...(fixture.homeRecord || fixture.awayRecord
        ? [`Sezonski učinak: ${fixture.homeRecord ?? "?"} protiv ${fixture.awayRecord ?? "?"}.`]
        : ["Podržano prednošću u očekivanim golovima (xG)."]),
    ],
    consEn: [
      `Draw risk remains ${Math.round(pDraw * 100)}% — verifiable 1X2 systems typically hit ~45–55%.`,
      ...(margin !== null && margin > 6.5
        ? [`Higher bookmaker margin (${margin.toFixed(1)}%) erodes long-term value.`]
        : ["Late equalizers turn winning positions into draws immediately."]),
    ],
    consHr: [
      `Rizik remija iznosi ${Math.round(pDraw * 100)}% — provjerljivi 1X2 sustavi realno pogađaju 45–55%.`,
      ...(margin !== null && margin > 6.5
        ? [`Viša marža kladionice (${margin.toFixed(1)}%) umanjuje vrijednost.`]
        : ["Kasni gol za izjednačenje u trenu pretvara dobitak u promašaj."]),
    ],
  };

  // 5) HT/FT (All 9 combinations, High risk — 6-segment Markov state + Bayesian reversal shrinkage)
  const leakyPair =
    fixture.homeAvgAgainst !== undefined &&
    fixture.awayAvgAgainst !== undefined &&
    fixture.homeAvgAgainst >= 1.35 &&
    fixture.awayAvgAgainst >= 1.35;
  const homeFatigue = (fixture.homeRestDays ?? 7) <= 3;
  const awayFatigue = (fixture.awayRestDays ?? 7) <= 3;
  const leagueProf = resolveLeagueProfile(fixture.league);
  const leagueSecondHalf = leagueProf.secondHalfShare;
  const leagueFirstHalf = Math.round((1 - leagueSecondHalf) * 1000) / 1000;
  const htftRaw = computeMarkovHtFtMatrix(lh, la, {
    homeFatigue,
    awayFatigue,
    highVarianceTempo: leakyPair,
    firstHalfShare: leagueFirstHalf,
  });
  const htftMatrix: HtFtCell[] = htftRaw.matrix.map((c) => ({
    code: c.code,
    probability: c.probability,
    fairOdd: c.fairOdd,
    labelEn: HTFT_DESCRIPTIONS[c.code].en,
    labelHr: HTFT_DESCRIPTIONS[c.code].hr,
  }));
  const sortedHtFt = [...htftMatrix].sort((a, b) => b.probability - a.probability);
  const topHtFt = sortedHtFt[0]!;
  const top3HtFt = sortedHtFt.slice(0, 3);
  const cell1X = htftMatrix.find((c) => c.code === "1/X");
  const cell2X = htftMatrix.find((c) => c.code === "2/X");
  const equalizerProb = htftRaw.equalizerProb;
  const reversalProb = htftRaw.reversalProb;
  const top2Prob = htftRaw.top2Prob;
  const top3Coverage = htftRaw.top3Prob;
  const relevantEq = topHtFt.code.startsWith("2") ? cell2X : cell1X;
  const eqWarnEn =
    pDraw >= 0.23 || pBttsYes >= 0.53 || leakyPair
      ? [
          `Equalizer risk (${relevantEq?.code ?? "1/X"} at ${Math.round((relevantEq?.probability ?? 0) * 100)}% · total 1/X+2/X ${Math.round(equalizerProb * 100)}%): ${leakyPair ? "leaky defenses" : "elevated draw/BTTS rate"} often convert HT leads into FT draws.`,
        ]
      : [];
  const eqWarnHr =
    pDraw >= 0.23 || pBttsYes >= 0.53 || leakyPair
      ? [
          `Rizik izjednačenja (${relevantEq?.code ?? "1/X"} ima ${Math.round((relevantEq?.probability ?? 0) * 100)}% · ukupno 1/X+2/X ${Math.round(equalizerProb * 100)}%): ${leakyPair ? "propusne obrane" : "visok remi/BTTS"} često pretvaraju vodstvo na poluvremenu u remi.`,
        ]
      : [];

  const htftMarket: DeskMarketAnalysis = {
    id: "htft",
    titleEn: "Half-Time / Full-Time (HT/FT)",
    titleHr: "Poluvrijeme / Kraj (HT/FT)",
    pick: topHtFt.code,
    pickLabelEn: `${topHtFt.code} (${topHtFt.labelEn})`,
    pickLabelHr: `${topHtFt.code} (${topHtFt.labelHr})`,
    probability: topHtFt.probability,
    fairOdd: topHtFt.fairOdd,
    bookOdd: null,
    edgePct: null,
    risk: "high",
    outcomesCount: 9,
    prosEn: [
      `6-segment Markov HT/FT ranks ${topHtFt.code} #1 (${Math.round(topHtFt.probability * 100)}%, fair ≈ ${topHtFt.fairOdd.toFixed(2)}). Top-3 coverage: ${Math.round(top3Coverage * 100)}% (${top3HtFt.map((c) => `${c.code} ${Math.round(c.probability * 100)}%`).join(" · ")}).`,
      `Non-homogeneous tempo (1H λ=${(lh * leagueFirstHalf + la * leagueFirstHalf).toFixed(2)}, 2H λ=${(lh * leagueSecondHalf + la * leagueSecondHalf).toFixed(2)})${homeFatigue || awayFatigue ? " + short-rest 2H fatigue shift" : ""}.`,
      "Use the EV Checker below to compare your bookmaker odd before considering any high-variance HT/FT pick.",
    ],
    prosHr: [
      `6-segmentni Markov HT/FT rangira ${topHtFt.code} kao #1 (${Math.round(topHtFt.probability * 100)}%, fer ≈ ${topHtFt.fairOdd.toFixed(2)}). Top-3 pokrivenost: ${Math.round(top3Coverage * 100)}% (${top3HtFt.map((c) => `${c.code} ${Math.round(c.probability * 100)}%`).join(" · ")}).`,
      `Nehomogeni tempo (1H λ=${(lh * leagueFirstHalf + la * leagueFirstHalf).toFixed(2)}, 2H λ=${(lh * leagueSecondHalf + la * leagueSecondHalf).toFixed(2)})${homeFatigue || awayFatigue ? " + pomak zbog kratkog odmora u 2H" : ""}.`,
      "Koristi EV kalkulator ispod za provjeru isplativosti kvote prije bilo kakvog rizičnog HT/FT odabira.",
    ],
    consEn: [
      ...eqWarnEn,
      `Even top models hit ~28–35% on exact Top-1 HT/FT (9 outcomes); full reversals (1/2 + 2/1) sit at ${Math.round(reversalProb * 100)}% after Bayesian shrinkage.`,
      "A single early goal, missed penalty, or red card ruins the HT leg even when your team still wins FT.",
      "Check fatigue, rotation, and derby tension in Step 2 Analyst Context before trusting HT/FT.",
    ],
    consHr: [
      ...eqWarnHr,
      `Čak i najjači modeli realno pogađaju ~28–35% na Top-1 HT/FT (9 kombinacija); potpuni preokreti (1/2 + 2/1) su ${Math.round(reversalProb * 100)}% nakon Bayesove korekcije.`,
      "Jedan rani gol, promašeni penal ili crveni karton ruše poluvrijeme čak i ako momčad na kraju pobijedi.",
      "Obavezno provjeri umor, rotaciju i tenzije derbija u Koraku 2 prije odluke za HT/FT.",
    ],
  };

  const unified = buildUnifiedScoreMatrix({
    lambdaHome: lh,
    lambdaAway: la,
    overdispersionSigma: leakyPair ? 0.22 : 0.16,
    stoppageMinutes2H: leakyPair ? 5.6 : 5.0,
    homeFatigue,
    awayFatigue,
  });

  return {
    fixtureId: fixture.id,
    home: fixture.home,
    away: fixture.away,
    league: fixture.league || "Football",
    kickoff: fixture.kickoff,
    lambdaHome: round2(lh),
    lambdaAway: round2(la),
    lambda1H: round2((lh + la) * leagueFirstHalf),
    lambda2H: round2((lh + la) * leagueSecondHalf),
    odds,
    ...(fixture.homeForm ? { homeForm: fixture.homeForm } : {}),
    ...(fixture.awayForm ? { awayForm: fixture.awayForm } : {}),
    ...(fixture.homeRecord ? { homeRecord: fixture.homeRecord } : {}),
    ...(fixture.awayRecord ? { awayRecord: fixture.awayRecord } : {}),
    ...(fixture.h2h ? { h2h: fixture.h2h } : {}),
    hasRealOdds: Boolean(odds && !fixture.estimated),
    markets: [bttsMarket, ouMarket, dcMarket, ftMarket, htftMarket],
    htftMatrix,
    topHtFt,
    top3HtFt,
    equalizerProb,
    top2Prob,
    top3Coverage,
    reversalProb,
    over35Prob: unified.over35,
    top4ClusterProb: unified.top4ClusterProb,
    stoppageMinutes2H: unified.stoppageMinutes2H,
    noArbitrageOk: unified.noArbitrageOk,
  };
}

export function gradeDeskRecord(rec: DeskRecord): Partial<Record<DeskMarketId, boolean>> {
  const out: Partial<Record<DeskMarketId, boolean>> = {};
  const ft = parseScorePair(rec.actualFT);
  const ht = parseScorePair(rec.actualHT);

  if (ft) {
    const [h, a] = ft;
    const ftChar = outcomeChar(h, a);
    const total = h + a;
    out.btts = (rec.picks.btts.pick === "Yes") === (h >= 1 && a >= 1);
    out.ou25 = (rec.picks.ou25.pick === "Over 2.5") === total >= 3;
    const dc = rec.picks.dc.pick;
    out.dc = dc === "1X" ? ftChar !== "2" : dc === "X2" ? ftChar !== "1" : ftChar !== "X";
    out.result1x2 = rec.picks.result1x2.pick === ftChar;
  }
  if (ft && ht) {
    const actualCode = `${outcomeChar(ht[0], ht[1])}/${outcomeChar(ft[0], ft[1])}`;
    out.htft = rec.picks.htft.pick === actualCode;
  }
  return out;
}

export function computeDeskHub(records: DeskRecord[]): DeskHubRow[] {
  const meta: Array<{ id: DeskMarketId; en: string; hr: string; risk: DeskRiskLevel }> = [
    { id: "dc", en: "Double Chance", hr: "Dupla šansa", risk: "low" },
    { id: "btts", en: "BTTS", hr: "Oba daju gol", risk: "medium" },
    { id: "ou25", en: "Over/Under 2.5", hr: "Više/Manje 2,5", risk: "medium" },
    { id: "result1x2", en: "1X2 Result", hr: "Konačni ishod 1X2", risk: "medium-high" },
    { id: "htft", en: "HT/FT (9 combos)", hr: "Poluvrijeme/Kraj", risk: "high" },
  ];

  return meta.map(({ id, en, hr, risk }) => {
    let graded = 0;
    let hits = 0;
    let brierSum = 0;
    for (const rec of records) {
      const g = gradeDeskRecord(rec);
      const val = g[id];
      if (val === undefined) continue;
      graded++;
      if (val) hits++;
      const p = rec.picks[id].prob;
      brierSum += (p - (val ? 1 : 0)) ** 2;
    }
    return {
      id,
      labelEn: en,
      labelHr: hr,
      risk,
      graded,
      hits,
      hitRate: graded ? round1((hits / graded) * 100) : 0,
      avgBrier: graded ? round4(brierSum / graded) : 0,
    };
  });
}

/** Generates a clean CSV export of the filtered MarketDesk slate (inspired by FootyStats export). */
export function buildMarketDeskCsv(evals: MarketDeskEvaluation[]): string {
  const esc = (v: string | number) => {
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const header = [
    "League",
    "Kickoff",
    "Home",
    "Away",
    "xG_Home",
    "xG_Away",
    "BTTS_Pick",
    "BTTS_Prob%",
    "OU25_Pick",
    "OU25_Prob%",
    "DC_Pick",
    "DC_Prob%",
    "1X2_Pick",
    "1X2_Prob%",
    "HTFT_Top",
    "HTFT_Prob%",
    "HTFT_FairOdd",
  ];
  const rows = evals.map((e) => {
    const m = (id: DeskMarketId) => e.markets.find((x) => x.id === id);
    return [
      e.league,
      e.kickoff,
      e.home,
      e.away,
      e.lambdaHome.toFixed(2),
      e.lambdaAway.toFixed(2),
      m("btts")?.pick ?? "",
      Math.round((m("btts")?.probability ?? 0) * 100),
      m("ou25")?.pick ?? "",
      Math.round((m("ou25")?.probability ?? 0) * 100),
      m("dc")?.pick ?? "",
      Math.round((m("dc")?.probability ?? 0) * 100),
      m("result1x2")?.pick ?? "",
      Math.round((m("result1x2")?.probability ?? 0) * 100),
      e.topHtFt.code,
      Math.round(e.topHtFt.probability * 100),
      e.topHtFt.fairOdd.toFixed(2),
    ].map(esc);
  });
  return [header.join(","), ...rows.map((r) => r.join(","))].join("\n");
}
