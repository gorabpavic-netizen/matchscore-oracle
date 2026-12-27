import type { Odds } from "./calculationEngine";

export type MarketIssue = {
  code:
    | "invalid_1x2"
    | "low_overround"
    | "high_overround"
    | "incomplete_pair"
    | "extreme_price";
  severity: "warning" | "error";
  en: string;
  hr: string;
};

const validOdd = (v: number | undefined): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= 1.01 && v <= 100;

const PAIRS: { a: keyof Odds; b: keyof Odds; label: string }[] = [
  { a: "bttsYes", b: "bttsNo", label: "BTTS" },
  { a: "over15", b: "under15", label: "O/U 1.5" },
  { a: "over25", b: "under25", label: "O/U 2.5" },
  { a: "over35", b: "under35", label: "O/U 3.5" },
];

/** Checks bookmaker odds for broken lines, excessive margin, or incomplete market pairs. */
export function validateMarketOdds(odds: Odds): {
  valid: boolean;
  overround: number;
  marginPercent: number;
  issues: MarketIssue[];
} {
  const issues: MarketIssue[] = [];

  if (!validOdd(odds.home) || !validOdd(odds.draw) || !validOdd(odds.away)) {
    issues.push({
      code: "invalid_1x2",
      severity: "error",
      en: "1X2 odds must all be between 1.01 and 100.",
      hr: "Sve 1X2 kvote moraju biti između 1.01 i 100.",
    });
    return { valid: false, overround: 0, marginPercent: 0, issues };
  }

  const overround = 1 / odds.home + 1 / odds.draw + 1 / odds.away;
  const marginPercent = Math.round((overround - 1) * 1000) / 10;

  if (overround < 1.0) {
    issues.push({
      code: "low_overround",
      severity: "warning",
      en: "1X2 implied sum is under 100%. Odds may be stale or from different bookmakers.",
      hr: "Zbroj vjerojatnosti 1X2 je ispod 100%. Kvote su možda stare ili s različitih kladionica.",
    });
  } else if (overround > 1.15) {
    issues.push({
      code: "high_overround",
      severity: "warning",
      en: `High bookmaker margin (${marginPercent}%). Prediction reliability is lower.`,
      hr: `Visoka marža kladionice (${marginPercent}%). Pouzdanost prognoze je niža.`,
    });
  }

  for (const pair of PAIRS) {
    const hasA = odds[pair.a] !== undefined;
    const hasB = odds[pair.b] !== undefined;
    if (hasA !== hasB) {
      issues.push({
        code: "incomplete_pair",
        severity: "warning",
        en: `${pair.label} is missing one side; enter both odds for better accuracy.`,
        hr: `${pair.label} nema obje strane; unesite obje kvote za bolju točnost.`,
      });
    }
  }

  const allValues = Object.values(odds).filter((v): v is number => typeof v === "number");
  if (allValues.some((v) => v < 1.05 || v > 40)) {
    issues.push({
      code: "extreme_price",
      severity: "warning",
      en: "One or more odds are extreme (< 1.05 or > 40). Double-check for typos.",
      hr: "Jedna ili više kvota su ekstremne (< 1.05 ili > 40). Provjerite da nema tipfelera.",
    });
  }

  return {
    valid: !issues.some((i) => i.severity === "error"),
    overround: Math.round(overround * 1000) / 1000,
    marginPercent,
    issues,
  };
}

