import {
  calculatePrediction,
  fixtureModelOptions,
  valueBet,
  type BookOdds,
  type Odds,
  type Prediction,
} from "./calculationEngine";
import type { Fixture } from "./appData";

export type PickTier = "safe" | "balanced" | "value";

export type TicketPick = {
  id: string;
  labelEn: string;
  labelHr: string;
  probability: number;
  fairOdd: number;
  bookOdd?: number;
  bookName?: string;
  ev?: number;
  tier: PickTier;
  /** Composite quality score balancing hit probability and market edge. */
  score: number;
};

const round2 = (n: number) => Math.round(n * 100) / 100;
const round4 = (n: number) => Math.round(n * 10000) / 10000;

function safeFairOdd(p: number): number {
  return round2(Math.min(100, Math.max(1.01, 1 / Math.max(p, 0.005))));
}

function bestPriceFromBooks(
  books: BookOdds[] | undefined,
  odds: Odds | undefined,
  key: keyof Odds,
): { price: number; name?: string } | undefined {
  let best: { price: number; name?: string } | undefined;
  for (const b of books ?? []) {
    const v = b.odds[key];
    if (typeof v === "number" && Number.isFinite(v) && v >= 1.01 && v <= 100) {
      if (!best || v > best.price) best = { price: v, name: b.name };
    }
  }
  const base = odds?.[key];
  if (typeof base === "number" && Number.isFinite(base) && base >= 1.01 && base <= 100) {
    if (!best || base > best.price) best = { price: base };
  }
  return best;
}

/**
 * Derives practical, higher-hit-rate betting markets (1X, X2, DNB, O/U, BTTS, team to score)
 * from a Prediction distribution, along with fair odds and EV when prices are available.
 */
export function buildTicketPicks(
  prediction: Prediction,
  odds?: Odds,
  books?: BookOdds[],
): TicketPick[] {
  const dc1x = prediction.homeWin + prediction.draw;
  const dcx2 = prediction.draw + prediction.awayWin;
  const dc12 = prediction.homeWin + prediction.awayWin;
  const nonDraw = Math.max(dc12, 1e-9);
  const dnb1 = prediction.homeWin / nonDraw;
  const dnb2 = prediction.awayWin / nonDraw;
  const under15 = 1 - prediction.over15;
  const under25 = 1 - prediction.over25;
  const under35 = 1 - prediction.over35;
  const bttsNo = 1 - prediction.btts;
  const homeScores = 1 - prediction.awayCleanSheet;
  const awayScores = 1 - prediction.homeCleanSheet;

  type Candidate = {
    id: string;
    labelEn: string;
    labelHr: string;
    probability: number;
    oddKey?: keyof Odds;
  };

  const candidates: Candidate[] = [
    {
      id: "1",
      labelEn: "Home win (1)",
      labelHr: "Pobjeda domaćina (1)",
      probability: prediction.homeWin,
      oddKey: "home",
    },
    {
      id: "X",
      labelEn: "Draw (X)",
      labelHr: "Neriješeno (X)",
      probability: prediction.draw,
      oddKey: "draw",
    },
    {
      id: "2",
      labelEn: "Away win (2)",
      labelHr: "Pobjeda gosta (2)",
      probability: prediction.awayWin,
      oddKey: "away",
    },
    { id: "1X", labelEn: "Double chance 1X", labelHr: "Dupla šansa 1X", probability: dc1x },
    { id: "X2", labelEn: "Double chance X2", labelHr: "Dupla šansa X2", probability: dcx2 },
    { id: "12", labelEn: "Double chance 12", labelHr: "Dupla šansa 12", probability: dc12 },
    { id: "DNB1", labelEn: "Home DNB", labelHr: "Domaćin DNB (bez X)", probability: dnb1 },
    { id: "DNB2", labelEn: "Away DNB", labelHr: "Gost DNB (bez X)", probability: dnb2 },
    {
      id: "O15",
      labelEn: "Over 1.5 goals",
      labelHr: "Više 1.5 golova",
      probability: prediction.over15,
      oddKey: "over15",
    },
    {
      id: "U25",
      labelEn: "Under 2.5 goals",
      labelHr: "Manje 2.5 golova",
      probability: under25,
      oddKey: "under25",
    },
    {
      id: "O25",
      labelEn: "Over 2.5 goals",
      labelHr: "Više 2.5 golova",
      probability: prediction.over25,
      oddKey: "over25",
    },
    {
      id: "U35",
      labelEn: "Under 3.5 goals",
      labelHr: "Manje 3.5 golova",
      probability: under35,
      oddKey: "under35",
    },
    {
      id: "O35",
      labelEn: "Over 3.5 goals",
      labelHr: "Više 3.5 golova",
      probability: prediction.over35,
      oddKey: "over35",
    },
    {
      id: "BTTS_Y",
      labelEn: "BTTS Yes",
      labelHr: "Oba daju gol (GG)",
      probability: prediction.btts,
      oddKey: "bttsYes",
    },
    {
      id: "BTTS_N",
      labelEn: "BTTS No",
      labelHr: "Ne oba daju (NG)",
      probability: bttsNo,
      oddKey: "bttsNo",
    },
    {
      id: "H05",
      labelEn: "Home team scores",
      labelHr: "Domaćin daje gol",
      probability: homeScores,
      oddKey: "homeScores",
    },
    {
      id: "A05",
      labelEn: "Away team scores",
      labelHr: "Gost daje gol",
      probability: awayScores,
      oddKey: "awayScores",
    },
    {
      id: "U15",
      labelEn: "Under 1.5 goals",
      labelHr: "Manje 1.5 golova",
      probability: under15,
      oddKey: "under15",
    },
  ];

  const picks: TicketPick[] = [];
  for (const c of candidates) {
    if (!Number.isFinite(c.probability) || c.probability <= 0.05 || c.probability >= 0.995)
      continue;
    const price = c.oddKey ? bestPriceFromBooks(books, odds, c.oddKey) : undefined;
    const ev = price ? valueBet(c.probability, price.price) : undefined;
    let tier: PickTier | null = null;
    if (ev !== undefined && ev >= 0.03 && c.probability >= 0.32) {
      tier = "value";
    } else if (c.probability >= 0.7) {
      tier = "safe";
    } else if (c.probability >= 0.56) {
      tier = "balanced";
    }
    if (!tier) continue;
    const evBonus = ev !== undefined ? Math.max(-0.2, Math.min(0.25, ev)) * 0.6 : 0;
    picks.push({
      id: c.id,
      labelEn: c.labelEn,
      labelHr: c.labelHr,
      probability: round4(c.probability),
      fairOdd: safeFairOdd(c.probability),
      ...(price ? { bookOdd: round2(price.price) } : {}),
      ...(price?.name ? { bookName: price.name } : {}),
      ...(ev !== undefined ? { ev: round4(ev) } : {}),
      tier,
      score: round4(c.probability + evBonus),
    });
  }

  return picks.sort((a, b) => b.score - a.score);
}

/**
 * Selects a compact, non-redundant recommendation set for UI display:
 * top safe picks, best value edges (if any), and strongest balanced picks.
 */
export function topTicketPicks(
  prediction: Prediction,
  odds?: Odds,
  books?: BookOdds[],
  limit = 5,
): TicketPick[] {
  const all = buildTicketPicks(prediction, odds, books);
  const chosen: TicketPick[] = [];
  const seen = new Set<string>();
  const add = (item: TicketPick | undefined) => {
    if (!item || seen.has(item.id) || chosen.length >= limit) return;
    seen.add(item.id);
    chosen.push(item);
  };

  // Prefer genuine value edges first if any exist with sensible probability.
  add(all.find((p) => p.tier === "value" && p.probability >= 0.42));
  // Prefer highest-probability non-trivial safe picks (avoid ultra-low 1.05 odds when priced).
  const realisticSafe = all.filter(
    (p) =>
      p.tier === "safe" && p.probability <= 0.89 && (p.bookOdd === undefined || p.bookOdd >= 1.15),
  );
  for (const s of realisticSafe.slice(0, 2)) add(s);
  // Add strongest balanced option for ticket odds balance.
  for (const b of all.filter((p) => p.tier === "balanced").slice(0, 2)) add(b);
  // Fill any remaining slots with best overall picks.
  for (const p of all) add(p);

  return chosen;
}

export type RankedMatchPick = {
  fixture: Fixture;
  prediction: Prediction;
  bestSafe: TicketPick | undefined;
  bestValue: TicketPick | undefined;
  margin: number;
  qualityScore: number;
};

/**
 * Ranks upcoming priced fixtures to help the AI analyst build realistic 2–3 leg tickets
 * and avoid noisy, high-margin, or contradictory matches.
 */
export function rankFixturesForTicket(fixtures: Fixture[], limit = 8): RankedMatchPick[] {
  const now = Date.now();
  const ranked: RankedMatchPick[] = [];

  for (const f of fixtures) {
    if (!f.odds || f.actual) continue;
    if (f.status && f.status !== "NS") continue;
    const kickoffMs = Date.parse(f.kickoff);
    if (Number.isFinite(kickoffMs) && kickoffMs < now - 5 * 60 * 1000) continue;
    try {
      const p = calculatePrediction(f.odds, fixtureModelOptions(f));
      if (p.warnings.length > 0 && !f.estimated) continue;
      const picks = buildTicketPicks(p, f.odds, f.books);
      const bestSafe = picks.find((x) => x.tier === "safe" && x.probability <= 0.88);
      const bestValue = picks.find((x) => x.tier === "value" && x.probability >= 0.38);
      const margin = (1 / f.odds.home + 1 / f.odds.draw + 1 / f.odds.away - 1) * 100;
      const realOddsBonus = f.estimated ? -0.25 : 0.12;
      const lowMarginBonus = margin < 6 ? 0.06 : margin > 9 ? -0.08 : 0;
      const qualityScore =
        (bestSafe?.probability ?? 0.5) * 0.65 +
        (bestValue?.ev ? Math.min(bestValue.ev, 0.2) : 0) +
        realOddsBonus +
        lowMarginBonus;
      ranked.push({
        fixture: f,
        prediction: p,
        bestSafe,
        bestValue,
        margin: round2(margin),
        qualityScore: round4(qualityScore),
      });
    } catch {
      continue;
    }
  }

  return ranked.sort((a, b) => b.qualityScore - a.qualityScore).slice(0, limit);
}

/**
 * Formats exact bookmaker EV comparisons for 1X2 / O2.5 / BTTS so the AI quotes verified arithmetic.
 */
export function verifiedEvSummary(prediction: Prediction, odds: Odds, books?: BookOdds[]): string {
  const checks: { label: string; p: number; key: keyof Odds }[] = [
    { label: "1", p: prediction.homeWin, key: "home" },
    { label: "X", p: prediction.draw, key: "draw" },
    { label: "2", p: prediction.awayWin, key: "away" },
    { label: "O2.5", p: prediction.over25, key: "over25" },
    { label: "U2.5", p: 1 - prediction.over25, key: "under25" },
    { label: "GG", p: prediction.btts, key: "bttsYes" },
    { label: "NG", p: 1 - prediction.btts, key: "bttsNo" },
  ];
  const parts: string[] = [];
  for (const c of checks) {
    const best = bestPriceFromBooks(books, odds, c.key);
    if (!best) continue;
    const ev = valueBet(c.p, best.price) * 100;
    const src = best.name ? ` (${best.name})` : "";
    parts.push(
      `${c.label} @${best.price.toFixed(2)}${src}: EV ${ev >= 0 ? "+" : ""}${ev.toFixed(1)}%`,
    );
  }
  return parts.join(" · ");
}

export type SuggestedTicketLeg = {
  fixture: Fixture;
  pick: TicketPick;
  margin: number;
  confidence: number;
  predictedScore: string;
};

export type SuggestedTicket = {
  legs: SuggestedTicketLeg[];
  combinedProbability: number;
  combinedFairOdd: number;
  combinedBookOdd: number | null;
  mode: "bookmaker" | "mixed";
};

/**
 * Picks up to `maxLegs` (2–3 recommended) clean upcoming fixtures for a disciplined ticket.
 * Prioritizes real bookmaker odds with lower margin and realistic safe/value selections.
 */
export function buildSuggestedTicket(fixtures: Fixture[], maxLegs = 3): SuggestedTicket | null {
  const ranked = rankFixturesForTicket(fixtures, Math.max(maxLegs * 3, 9));
  const legs: SuggestedTicketLeg[] = [];
  for (const item of ranked) {
    if (legs.length >= maxLegs) break;
    // Pick the strongest non-trivial ticket market (prefer 62–86% hit probability or genuine value).
    const all = buildTicketPicks(
      item.prediction,
      item.fixture.odds ?? undefined,
      item.fixture.books,
    );
    const chosen =
      all.find(
        (x) =>
          x.tier === "value" &&
          x.probability >= 0.48 &&
          (x.bookOdd === undefined || x.bookOdd >= 1.25),
      ) ??
      all.find(
        (x) =>
          x.tier === "safe" &&
          x.probability >= 0.65 &&
          x.probability <= 0.87 &&
          (x.bookOdd === undefined || x.bookOdd >= 1.15),
      ) ??
      all.find((x) => x.tier === "balanced" && x.probability >= 0.56) ??
      item.bestSafe ??
      item.bestValue;
    if (!chosen) continue;
    legs.push({
      fixture: item.fixture,
      pick: chosen,
      margin: item.margin,
      confidence: item.prediction.confidence,
      predictedScore: `${item.prediction.predictedScore.home}–${item.prediction.predictedScore.away}`,
    });
  }
  if (!legs.length) return null;
  const combinedProbability = legs.reduce((acc, l) => acc * l.pick.probability, 1);
  const combinedFairOdd = round2(1 / Math.max(combinedProbability, 0.005));
  const allHaveBook = legs.every((l) => l.pick.bookOdd !== undefined);
  const combinedBookOdd = allHaveBook
    ? round2(legs.reduce((acc, l) => acc * (l.pick.bookOdd ?? 1), 1))
    : null;
  return {
    legs,
    combinedProbability: round4(combinedProbability),
    combinedFairOdd,
    combinedBookOdd,
    mode: legs.every((l) => !l.fixture.estimated) ? "bookmaker" : "mixed",
  };
}
