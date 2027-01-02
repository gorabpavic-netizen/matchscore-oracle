import { GoogleGenAI } from "@google/genai";
import type { Fixture } from "@/lib/appData";
import {
  calculatePrediction,
  effectiveFixtureOdds,
  fixtureModelOptions,
  poisson,
} from "@/lib/calculationEngine";
import { evaluateGoalMatrix } from "@/lib/goalMatrixEngine";
import { HtFtMatchRecord } from "@/features/htft/model/types";

export type MasterTicketMarketType =
  | "1x2"
  | "double_chance"
  | "btts"
  | "over_under_25"
  | "over_under_15"
  | "ht_05_goals"
  | "ht_15_goals"
  | "htft"
  | "team_goals";

export interface TicketLegItem {
  id: string;
  fixture: Fixture;
  marketType: MasterTicketMarketType;
  marketLabelHr: string;
  marketLabelEn: string;
  selectionHr: string;
  selectionEn: string;
  probability: number;
  estimatedOdd: number;
  oddIsBookmaker: boolean;
  evPct: number | null;
  confidence: number;
  aiRationaleHr: string;
  aiRationaleEn: string;
  analysisBreakdown: {
    lambdaHome: number;
    lambdaAway: number;
    bttsProb: number;
    over25Prob: number;
    homeWinProb: number;
    drawProb: number;
    awayWinProb: number;
  };
}

export interface MasterTicket {
  weekId: string;
  startDateIso: string;
  endDateIso: string;
  legs: TicketLegItem[];
  combinedProbability: number;
  combinedEstimatedOdd: number;
  riskRating: "Nizak" | "Umjeren" | "Visok" | "Sistem";
  generatedAtIso: string;
}

function addDaysYmd(ymd: string, days: number): string {
  const dt = new Date(`${ymd}T12:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export function getWeekKey(ymd: string): string {
  const dt = new Date(`${ymd}T12:00:00Z`);
  const year = dt.getUTCFullYear();
  const firstJan = new Date(Date.UTC(year, 0, 1));
  const days = Math.floor((dt.getTime() - firstJan.getTime()) / (24 * 60 * 60 * 1000));
  const weekNum = Math.floor(days / 7) + 1;
  return `${year}-W${String(weekNum).padStart(2, "0")}`;
}

interface CandidateLeg {
  marketType: MasterTicketMarketType;
  marketLabelHr: string;
  marketLabelEn: string;
  selectionHr: string;
  selectionEn: string;
  probability: number;
  bookOdd: number | null;
  fairOdd: number;
  evPct: number | null;
  aiRationaleHr: string;
  aiRationaleEn: string;
  convictionScore: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function evaluateFixtureCandidates(f: Fixture): {
  candidates: CandidateLeg[];
  breakdown: TicketLegItem["analysisBreakdown"];
} | null {
  if (f.actual) return null;
  if (f.status && f.status !== "NS") return null;

  const resolved = effectiveFixtureOdds(f);
  if (!resolved) return null;

  const matrix = evaluateGoalMatrix(f);
  const pred = calculatePrediction(resolved.odds, {
    ...fixtureModelOptions(f),
    estimated: resolved.estimated,
    estimatedMarkets: resolved.estimatedMarkets,
  });

  const hasRealBook = Boolean(!f.estimated && !resolved.estimated && f.odds);
  const estSet = new Set([...(f.estimatedMarkets ?? []), ...(resolved.estimatedMarkets ?? [])]);
  const realOdd = (key: keyof NonNullable<Fixture["odds"]>): number | null => {
    if (!hasRealBook || !f.odds || estSet.has(key)) return null;
    const val = f.odds[key];
    return typeof val === "number" && Number.isFinite(val) && val > 1.01 ? round2(val) : null;
  };

  const lambdaH = matrix.lambdaHome;
  const lambdaA = matrix.lambdaAway;
  const homeProb = pred.homeWin;
  const drawProb = pred.draw;
  const awayProb = pred.awayWin;
  const bttsYes = matrix.bttsYes;
  const bttsNo = matrix.bttsNo;
  const over25 = matrix.over25;
  const under25 = matrix.under25;
  const over15 = matrix.over15;

  // First-half Poisson rates (~44% of full-match xG rate)
  const lh1 = clamp(lambdaH * 0.44, 0.08, 2.4);
  const la1 = clamp(lambdaA * 0.44, 0.08, 2.4);
  const htTotal = lh1 + la1;
  const pHt00 = Math.exp(-htTotal);
  const pHtOver05 = clamp(1 - pHt00, 0.05, 0.96);
  const pHtUnder15 = clamp(Math.exp(-htTotal) * (1 + htTotal), 0.05, 0.95);

  // Team goals Poisson
  const pHomeOver05 = clamp(1 - poisson(0, lambdaH), 0.05, 0.97);
  const pHomeOver15 = clamp(1 - poisson(0, lambdaH) - poisson(1, lambdaH), 0.05, 0.92);
  const pAwayOver05 = clamp(1 - poisson(0, lambdaA), 0.05, 0.96);

  // Half-Time / Full-Time analytical probability
  const lh2 = clamp(lambdaH * 0.56, 0.1, 3.0);
  const la2 = clamp(lambdaA * 0.56, 0.1, 3.0);
  let p11 = 0;
  let p22 = 0;
  for (let h1 = 0; h1 <= 4; h1++) {
    for (let a1 = 0; a1 <= 4; a1++) {
      const p1 = poisson(h1, lh1) * poisson(a1, la1);
      for (let h2 = 0; h2 <= 4; h2++) {
        for (let a2 = 0; a2 <= 4; a2++) {
          const p2 = poisson(h2, lh2) * poisson(a2, la2);
          if (h1 > a1 && h1 + h2 > a1 + a2) p11 += p1 * p2;
          if (a1 > h1 && a1 + a2 > h1 + h2) p22 += p1 * p2;
        }
      }
    }
  }

  const candidates: CandidateLeg[] = [];
  const pushCandidate = (
    c: Omit<CandidateLeg, "fairOdd" | "evPct" | "convictionScore"> & {
      bookOdd: number | null;
    },
  ) => {
    const p = clamp(c.probability, 0.05, 0.97);
    const fairOdd = round2(1 / p);
    const evPct = c.bookOdd ? round1((p * c.bookOdd - 1) * 100) : null;
    // Conviction rewards realistic hit probability + verified positive market EV; penalizes extreme coin-flips
    const evBonus = evPct !== null ? clamp(evPct * 0.008, -0.06, 0.12) : hasRealBook ? 0 : -0.04;
    const bookBonus = c.bookOdd ? 0.035 : 0;
    const convictionScore = p + evBonus + bookBonus;
    candidates.push({
      ...c,
      probability: p,
      fairOdd,
      evPct,
      convictionScore,
    });
  };

  // 1) 1X2 (only when a side has genuine advantage)
  if (homeProb >= awayProb && homeProb >= drawProb && homeProb >= 0.45) {
    pushCandidate({
      marketType: "1x2",
      marketLabelHr: "Konačni ishod (1X2)",
      marketLabelEn: "Match Result (1X2)",
      selectionHr: `1 · Pobjeda ${f.home}`,
      selectionEn: `1 · ${f.home} Win`,
      probability: homeProb,
      bookOdd: realOdd("home"),
      aiRationaleHr: `Dixon–Coles xG (${lambdaH.toFixed(2)} : ${lambdaA.toFixed(2)}) i forma daju ${f.home} ${Math.round(homeProb * 100)}% vjerojatnosti pobjede.`,
      aiRationaleEn: `Dixon–Coles xG (${lambdaH.toFixed(2)} vs ${lambdaA.toFixed(2)}) gives ${f.home} a ${Math.round(homeProb * 100)}% win chance.`,
    });
  } else if (awayProb > homeProb && awayProb >= drawProb && awayProb >= 0.45) {
    pushCandidate({
      marketType: "1x2",
      marketLabelHr: "Konačni ishod (1X2)",
      marketLabelEn: "Match Result (1X2)",
      selectionHr: `2 · Pobjeda ${f.away}`,
      selectionEn: `2 · ${f.away} Win`,
      probability: awayProb,
      bookOdd: realOdd("away"),
      aiRationaleHr: `Gost ${f.away} dominira u modelu (${Math.round(awayProb * 100)}% šanse, xG ${lambdaA.toFixed(2)} : ${lambdaH.toFixed(2)}).`,
      aiRationaleEn: `Away side ${f.away} leads the projection (${Math.round(awayProb * 100)}%, xG ${lambdaA.toFixed(2)} vs ${lambdaH.toFixed(2)}).`,
    });
  }

  // 2) Double Chance
  const p1X = clamp(homeProb + drawProb, 0.2, 0.96);
  const pX2 = clamp(awayProb + drawProb, 0.2, 0.96);
  if (p1X >= pX2) {
    pushCandidate({
      marketType: "double_chance",
      marketLabelHr: "Dvostruka šansa",
      marketLabelEn: "Double Chance",
      selectionHr: `1X (${f.home} ne gubi)`,
      selectionEn: `1X (${f.home} or Draw)`,
      probability: p1X,
      bookOdd: null,
      aiRationaleHr: `Prednost domaćeg terena i omjer golova pokrivaju pobjedu domaćina i remi (${Math.round(p1X * 100)}%).`,
      aiRationaleEn: `Home solidity covers win or draw with ${Math.round(p1X * 100)}% combined probability.`,
    });
  } else {
    pushCandidate({
      marketType: "double_chance",
      marketLabelHr: "Dvostruka šansa",
      marketLabelEn: "Double Chance",
      selectionHr: `X2 (${f.away} ne gubi)`,
      selectionEn: `X2 (${f.away} or Draw)`,
      probability: pX2,
      bookOdd: null,
      aiRationaleHr: `Gostujući učinak i obrana pokrivaju X ili pobjedu gosta (${Math.round(pX2 * 100)}%).`,
      aiRationaleEn: `Away edge covers draw or away victory (${Math.round(pX2 * 100)}%).`,
    });
  }

  // 3) Over/Under 2.5
  if (over25 >= under25) {
    pushCandidate({
      marketType: "over_under_25",
      marketLabelHr: "Zbroj golova (2.5)",
      marketLabelEn: "Total Goals (2.5)",
      selectionHr: "Više od 2.5 gola (Over 2.5)",
      selectionEn: "Over 2.5 Goals",
      probability: over25,
      bookOdd: realOdd("over25"),
      aiRationaleHr: `Zbroj očekivanih golova (${(lambdaH + lambdaA).toFixed(2)}) podržava Over 2.5 (${Math.round(over25 * 100)}%).`,
      aiRationaleEn: `Projected total xG (${(lambdaH + lambdaA).toFixed(2)}) supports Over 2.5 (${Math.round(over25 * 100)}%).`,
    });
  } else {
    pushCandidate({
      marketType: "over_under_25",
      marketLabelHr: "Zbroj golova (2.5)",
      marketLabelEn: "Total Goals (2.5)",
      selectionHr: "Manje od 2.5 gola (Under 2.5)",
      selectionEn: "Under 2.5 Goals",
      probability: under25,
      bookOdd: realOdd("under25"),
      aiRationaleHr: `Kontrolirani ritam i niski xG (${(lambdaH + lambdaA).toFixed(2)}) naginju na Under 2.5 (${Math.round(under25 * 100)}%).`,
      aiRationaleEn: `Tight tempo and lower total xG (${(lambdaH + lambdaA).toFixed(2)}) favor Under 2.5 (${Math.round(under25 * 100)}%).`,
    });
  }

  // 4) Over 1.5 Goals
  pushCandidate({
    marketType: "over_under_15",
    marketLabelHr: "Zbroj golova (1.5)",
    marketLabelEn: "Total Goals (1.5)",
    selectionHr: over15 >= 0.68 ? "Više od 1.5 gola (Over 1.5)" : "Manje od 3.5 gola (Under 3.5)",
    selectionEn: over15 >= 0.68 ? "Over 1.5 Goals" : "Under 3.5 Goals",
    probability: over15 >= 0.68 ? over15 : matrix.under35,
    bookOdd: over15 >= 0.68 ? realOdd("over15") : realOdd("under35"),
    aiRationaleHr: `Matrica golova daje ${Math.round((over15 >= 0.68 ? over15 : matrix.under35) * 100)}% vjerojatnosti za siguran raspon golova.`,
    aiRationaleEn: `Goal matrix assigns ${Math.round((over15 >= 0.68 ? over15 : matrix.under35) * 100)}% probability to this goal band.`,
  });

  // 5) BTTS
  if (bttsYes >= bttsNo) {
    pushCandidate({
      marketType: "btts",
      marketLabelHr: "Oba tima daju gol (GG)",
      marketLabelEn: "Both Teams To Score",
      selectionHr: "Da (Oba daju gol)",
      selectionEn: "Yes (BTTS)",
      probability: bttsYes,
      bookOdd: realOdd("bttsYes"),
      aiRationaleHr: `Napadački indeksi (${lambdaH.toFixed(2)} i ${lambdaA.toFixed(2)}) daju ${Math.round(bttsYes * 100)}% za oba daju gol.`,
      aiRationaleEn: `Dual attacking threats (${lambdaH.toFixed(2)} & ${lambdaA.toFixed(2)}) yield ${Math.round(bttsYes * 100)}% BTTS Yes.`,
    });
  } else {
    pushCandidate({
      marketType: "btts",
      marketLabelHr: "Oba tima daju gol (GG)",
      marketLabelEn: "Both Teams To Score",
      selectionHr: "Ne (BTTS Ne)",
      selectionEn: "No (BTTS No)",
      probability: bttsNo,
      bookOdd: realOdd("bttsNo"),
      aiRationaleHr: `Visoka šansa čiste mreže (${Math.max(matrix.homeCleanSheetPct, matrix.awayCleanSheetPct).toFixed(0)}%) drži BTTS Ne na ${Math.round(bttsNo * 100)}%.`,
      aiRationaleEn: `Clean-sheet profile (${Math.max(matrix.homeCleanSheetPct, matrix.awayCleanSheetPct).toFixed(0)}%) puts BTTS No at ${Math.round(bttsNo * 100)}%.`,
    });
  }

  // 6) First-half 0.5 / 1.5
  if (pHtOver05 >= 0.7) {
    pushCandidate({
      marketType: "ht_05_goals",
      marketLabelHr: "1. poluvrijeme (0.5+)",
      marketLabelEn: "1st Half Over 0.5",
      selectionHr: "1. poluvrijeme 1+ golova",
      selectionEn: "1st Half Over 0.5 Goals",
      probability: pHtOver05,
      bookOdd: null,
      aiRationaleHr: `Očekivani rani xG tempo (${htTotal.toFixed(2)} u 1P) daje ${Math.round(pHtOver05 * 100)}% za barem 1 gol do odmora.`,
      aiRationaleEn: `First-half Poisson pace (${htTotal.toFixed(2)} xG) projects ${Math.round(pHtOver05 * 100)}% chance of a 1H goal.`,
    });
  }
  if (pHtUnder15 >= 0.7) {
    pushCandidate({
      marketType: "ht_15_goals",
      marketLabelHr: "1. poluvrijeme (1.5-)",
      marketLabelEn: "1st Half Under 1.5",
      selectionHr: "1. poluvrijeme manje od 1.5",
      selectionEn: "1st Half Under 1.5 Goals",
      probability: pHtUnder15,
      bookOdd: null,
      aiRationaleHr: `Umjereni xG prvog poluvremena (${htTotal.toFixed(2)}) drži najviše 1 gol u 1P na ${Math.round(pHtUnder15 * 100)}%.`,
      aiRationaleEn: `Contained 1H pace (${htTotal.toFixed(2)} xG) gives ${Math.round(pHtUnder15 * 100)}% probability of Under 1.5 HT.`,
    });
  }

  // 7) Team Goals
  if (lambdaH >= lambdaA && pHomeOver15 >= 0.54) {
    pushCandidate({
      marketType: "team_goals",
      marketLabelHr: "Golovi momčadi",
      marketLabelEn: "Team Goals",
      selectionHr: `${f.home} daje 2+ gola (Over 1.5)`,
      selectionEn: `${f.home} Over 1.5 Goals`,
      probability: pHomeOver15,
      bookOdd: null,
      aiRationaleHr: `Domaćin projicira ${lambdaH.toFixed(2)} xG, što prema Poissonu donosi ${Math.round(pHomeOver15 * 100)}% za 2+ pogotka.`,
      aiRationaleEn: `Home xG of ${lambdaH.toFixed(2)} gives a ${Math.round(pHomeOver15 * 100)}% Poisson chance for 2+ home goals.`,
    });
  } else if (pHomeOver05 >= pAwayOver05) {
    pushCandidate({
      marketType: "team_goals",
      marketLabelHr: "Golovi momčadi",
      marketLabelEn: "Team Goals",
      selectionHr: `${f.home} daje 1+ gol (Over 0.5)`,
      selectionEn: `${f.home} Over 0.5 Goals`,
      probability: pHomeOver05,
      bookOdd: realOdd("homeScores"),
      aiRationaleHr: `Napad domaćina (xG ${lambdaH.toFixed(2)}) zabija barem jednom u ${Math.round(pHomeOver05 * 100)}% simulacija.`,
      aiRationaleEn: `Home offense (xG ${lambdaH.toFixed(2)}) scores at least once in ${Math.round(pHomeOver05 * 100)}% of scenarios.`,
    });
  } else {
    pushCandidate({
      marketType: "team_goals",
      marketLabelHr: "Golovi momčadi",
      marketLabelEn: "Team Goals",
      selectionHr: `${f.away} daje 1+ gol (Over 0.5)`,
      selectionEn: `${f.away} Over 0.5 Goals`,
      probability: pAwayOver05,
      bookOdd: realOdd("awayScores"),
      aiRationaleHr: `Gost (xG ${lambdaA.toFixed(2)}) probija domaću obranu s ${Math.round(pAwayOver05 * 100)}% vjerojatnosti.`,
      aiRationaleEn: `Away side (xG ${lambdaA.toFixed(2)}) scores at least once with ${Math.round(pAwayOver05 * 100)}% probability.`,
    });
  }

  // 8) HT/FT ONLY when dominant (true Markov/Poisson probability)
  if (p11 >= 0.42) {
    pushCandidate({
      marketType: "htft",
      marketLabelHr: "Poluvrijeme / Kraj (HT/FT)",
      marketLabelEn: "Half-Time / Full-Time",
      selectionHr: `1 / 1 (${f.home} HT / ${f.home} FT)`,
      selectionEn: `1 / 1 (${f.home} HT / FT)`,
      probability: p11,
      bookOdd: null,
      aiRationaleHr: `Rani pritisak domaćina donosi 1/1 s realnih ${Math.round(p11 * 100)}% vjerojatnosti.`,
      aiRationaleEn: `Dominant home projection puts 1/1 at a realistic ${Math.round(p11 * 100)}%.`,
    });
  } else if (p22 >= 0.42) {
    pushCandidate({
      marketType: "htft",
      marketLabelHr: "Poluvrijeme / Kraj (HT/FT)",
      marketLabelEn: "Half-Time / Full-Time",
      selectionHr: `2 / 2 (${f.away} HT / ${f.away} FT)`,
      selectionEn: `2 / 2 (${f.away} HT / FT)`,
      probability: p22,
      bookOdd: null,
      aiRationaleHr: `Izražena nadmoć gosta nosi 2/2 u ${Math.round(p22 * 100)}% simulacija.`,
      aiRationaleEn: `Clear away superiority drives 2/2 at ${Math.round(p22 * 100)}%.`,
    });
  }

  return {
    candidates: candidates.sort((a, b) => b.convictionScore - a.convictionScore),
    breakdown: {
      lambdaHome: round2(lambdaH),
      lambdaAway: round2(lambdaA),
      bttsProb: round2(bttsYes),
      over25Prob: round2(over25),
      homeWinProb: round2(homeProb),
      drawProb: round2(drawProb),
      awayWinProb: round2(awayProb),
    },
  };
}

export function buildMasterTicketFromFixtures(
  fixtures: Fixture[],
  windowDate: string,
): MasterTicket {
  const evaluated = fixtures
    .map((f) => {
      const res = evaluateFixtureCandidates(f);
      if (!res || res.candidates.length === 0) return null;
      return { fixture: f, ...res };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort(
      (a, b) => (b.candidates[0]?.convictionScore ?? 0) - (a.candidates[0]?.convictionScore ?? 0),
    );

  const legs: TicketLegItem[] = [];
  const marketUsage = new Map<MasterTicketMarketType, number>();

  for (const item of evaluated) {
    if (legs.length >= 20) break;
    // Choose each match's strongest real candidate while gently avoiding putting all 20 legs on the exact same market type
    const topConv = item.candidates[0]!.convictionScore;
    const picked =
      item.candidates.find(
        (c) => (marketUsage.get(c.marketType) ?? 0) < 4 && c.convictionScore >= topConv - 0.06,
      ) ?? item.candidates[0]!;

    marketUsage.set(picked.marketType, (marketUsage.get(picked.marketType) ?? 0) + 1);
    const displayOdd = picked.bookOdd ?? picked.fairOdd;

    legs.push({
      id: `leg-${item.fixture.id}-${picked.marketType}`,
      fixture: item.fixture,
      marketType: picked.marketType,
      marketLabelHr: picked.marketLabelHr,
      marketLabelEn: picked.marketLabelEn,
      selectionHr: picked.selectionHr,
      selectionEn: picked.selectionEn,
      probability: round2(picked.probability),
      estimatedOdd: round2(Math.max(1.08, displayOdd)),
      oddIsBookmaker: picked.bookOdd !== null,
      evPct: picked.evPct,
      confidence: Math.round(picked.probability * 100),
      aiRationaleHr: picked.aiRationaleHr,
      aiRationaleEn: picked.aiRationaleEn,
      analysisBreakdown: item.breakdown,
    });
  }

  legs.sort((a, b) => b.probability - a.probability);
  const combinedProbability = legs.reduce((acc, l) => acc * l.probability, 1);
  const combinedEstimatedOdd = legs.reduce((acc, l) => acc * l.estimatedOdd, 1);

  return {
    weekId: getWeekKey(windowDate),
    startDateIso: windowDate,
    endDateIso: addDaysYmd(windowDate, 6),
    legs,
    combinedProbability: Number(Math.max(0.0001, combinedProbability).toFixed(4)),
    combinedEstimatedOdd: Number(Math.min(150000, combinedEstimatedOdd).toFixed(2)),
    riskRating: legs.length >= 15 ? "Sistem" : legs.length >= 8 ? "Visok" : "Umjeren",
    generatedAtIso: new Date().toISOString(),
  };
}

// Legacy HT/FT-compatible TicketBuilder helper upgraded to use real match data & valid Gemini model
export type TicketMarketType =
  | "1X2"
  | "DUPLA_SANSA"
  | "BTTS"
  | "OVER_25"
  | "UNDER_25"
  | "HT_05_OVER"
  | "HT_15_UNDER"
  | "HOME_OVER_05"
  | "AWAY_OVER_05"
  | "HTFT";

export interface TicketPickItem {
  id: string;
  match: HtFtMatchRecord;
  market: TicketMarketType;
  marketLabel: string;
  selection: string;
  estimatedOdds: number;
  confidencePct: number;
  expectedValuePct: number;
  reasoning: string;
  aiAnalysis?: string | null;
}

export interface WeeklyTicket {
  weekStart: string;
  weekEnd: string;
  picks: TicketPickItem[];
  combinedOdds: number;
  averageConfidence: number;
  generatedAtIso: string;
}

export const TICKET_MARKET_LABELS: Record<TicketMarketType, string> = {
  "1X2": "1X2 Konačni ishod",
  DUPLA_SANSA: "Dupla šansa (1X / X2)",
  BTTS: "Oba tima daju gol (BTTS)",
  OVER_25: "Više od 2.5 golova",
  UNDER_25: "Manje od 2.5 golova",
  HT_05_OVER: "1. Poluvrijeme više od 0.5 golova",
  HT_15_UNDER: "1. Poluvrijeme manje od 1.5 golova",
  HOME_OVER_05: "Domaćin daje više od 0.5 golova",
  AWAY_OVER_05: "Gost daje više od 0.5 golova",
  HTFT: "Poluvrijeme / Kraj (HT/FT)",
};

export function buildWeeklyTicketPicks(matches: HtFtMatchRecord[]): WeeklyTicket {
  const scheduled = matches
    .filter((m) => m.statusKind === "scheduled")
    .sort((a, b) => a.kickoffIso.localeCompare(b.kickoffIso));

  const fixtures: Fixture[] = scheduled.map((m) => {
    const ext = m as HtFtMatchRecord & {
      oddsHome?: number | null;
      oddsDraw?: number | null;
      oddsAway?: number | null;
    };
    return {
      id: m.eventId,
      home: m.homeTeamName,
      away: m.awayTeamName,
      league: m.leagueName,
      kickoff: m.kickoffIso,
      status: "NS",
      odds:
        ext.oddsHome && ext.oddsDraw && ext.oddsAway
          ? { home: ext.oddsHome, draw: ext.oddsDraw, away: ext.oddsAway }
          : null,
    };
  });

  const now = new Date();
  const weekStart = now.toISOString().slice(0, 10);
  const master = buildMasterTicketFromFixtures(fixtures, weekStart);

  const mapType = (m: MasterTicketMarketType, sel: string): TicketMarketType => {
    switch (m) {
      case "1x2":
        return "1X2";
      case "double_chance":
        return "DUPLA_SANSA";
      case "btts":
        return "BTTS";
      case "over_under_25":
        return sel.toLowerCase().includes("manje") || sel.toLowerCase().includes("under")
          ? "UNDER_25"
          : "OVER_25";
      case "ht_05_goals":
        return "HT_05_OVER";
      case "ht_15_goals":
        return "HT_15_UNDER";
      case "team_goals":
        return sel.includes("0.5") && sel.includes("Gost") ? "AWAY_OVER_05" : "HOME_OVER_05";
      case "htft":
        return "HTFT";
      default:
        return "OVER_25";
    }
  };

  const picks: TicketPickItem[] = [];
  for (const leg of master.legs) {
    const match = scheduled.find((m) => m.eventId === String(leg.fixture.id));
    if (!match) continue;
    const market = mapType(leg.marketType, leg.selectionHr);
    picks.push({
      id: leg.id,
      match,
      market,
      marketLabel: TICKET_MARKET_LABELS[market],
      selection: leg.selectionHr,
      estimatedOdds: leg.estimatedOdd,
      confidencePct: leg.confidence,
      expectedValuePct: leg.evPct ?? 0,
      reasoning: leg.aiRationaleHr,
      aiAnalysis: null,
    });
  }

  const combinedOdds = Number(picks.reduce((acc, p) => acc * p.estimatedOdds, 1).toFixed(2));
  const avgConf =
    picks.length > 0
      ? Math.round(picks.reduce((s, p) => s + p.confidencePct, 0) / picks.length)
      : 0;

  return {
    weekStart,
    weekEnd: addDaysYmd(weekStart, 7),
    picks,
    combinedOdds: combinedOdds > 10000 ? 9999.99 : combinedOdds,
    averageConfidence: avgConf,
    generatedAtIso: now.toISOString(),
  };
}

export async function enhanceTicketPickWithAi(
  pick: TicketPickItem,
  userApiKey?: string,
): Promise<string> {
  const envObj = typeof process !== "undefined" ? process.env : undefined;
  const serverKey = envObj?.["GEMINI_API_KEY"]?.trim() || envObj?.["GOOGLE_API_KEY"]?.trim();
  const trimmedUser = userApiKey?.trim();
  const safeUserKey = trimmedUser && /^[\w.-]{20,300}$/.test(trimmedUser) ? trimmedUser : "";
  const apiKey = serverKey || safeUserKey;

  if (!apiKey) {
    return `AI Analiza: Statistička procjena za ${pick.selection} na susretu ${pick.match.homeTeamName} vs ${pick.match.awayTeamName} (${pick.confidencePct}% modela).`;
  }

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { "User-Agent": "aistudio-build" } },
    });
    const resp = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: `Analiziraj nogometni par ${pick.match.homeTeamName} vs ${pick.match.awayTeamName} (${pick.match.leagueName}). Preporuka tržišta: ${pick.marketLabel} -> ${pick.selection}. Napiši kratku, stručnu i dubinsku taktičku analizu i obrazloženje na hrvatskom jeziku (maksimalno 3 rečenice).`,
      config: {
        systemInstruction:
          "Ti si vrhunski nogometni analitičar i ekspert za sportsko klađenje. Piši isključivo na hrvatskom jeziku stručno, oštro i sažeto.",
      },
    });
    return resp.text?.trim() ?? "Stručna AI analiza uspješno generirana.";
  } catch {
    return `AI Analiza (fallback): ${pick.reasoning} Pouzdanost: ${pick.confidencePct}%.`;
  }
}
