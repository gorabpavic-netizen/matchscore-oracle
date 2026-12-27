import type { BookOdds, Odds } from "./calculationEngine";

type Key = keyof Odds;
/** The markets shown per bookmaker, in table order. */
export const BOOK_MARKETS: { key: Key; label: string }[] = [
  { key: "home", label: "1" },
  { key: "draw", label: "X" },
  { key: "away", label: "2" },
  { key: "bttsYes", label: "GG" },
  { key: "bttsNo", label: "NG" },
  { key: "over25", label: "2.5+" },
  { key: "under25", label: "2.5-" },
];
const CONTEXT_LABELS: Partial<Record<Key, string>> = {
  home: "1",
  draw: "X",
  away: "2",
  bttsYes: "oba daju gol DA",
  bttsNo: "oba daju gol NE",
  over15: "više 1.5",
  under15: "manje 1.5",
  over25: "više 2.5",
  under25: "manje 2.5",
  over35: "više 3.5",
  under35: "manje 3.5",
};

/** "1 2.10, X 3.30, oba daju gol DA 1.95…" for the AI. */
export function bookLine(odds: Partial<Odds>): string {
  return (Object.keys(CONTEXT_LABELS) as Key[])
    .flatMap((k) => (odds[k] ? [`${CONTEXT_LABELS[k]} ${odds[k]?.toFixed(2)}`] : []))
    .join(", ");
}

/** The highest price of each market and the bookmaker that offers it. */
export function bestOdds(books: BookOdds[]) {
  const odds: Partial<Odds> = {};
  const by: Partial<Record<Key, string>> = {};
  for (const b of books)
    for (const [k, v] of Object.entries(b.odds) as [Key, number][])
      if (v && v > (odds[k] ?? 0)) {
        odds[k] = v;
        by[k] = b.name;
      }
  const line = (Object.keys(CONTEXT_LABELS) as Key[])
    .flatMap((k) =>
      odds[k] ? [`${CONTEXT_LABELS[k]} ${odds[k]?.toFixed(2)} (${by[k] ?? ""})`] : [],
    )
    .join(", ");
  return { odds, by, line };
}

/** A bookmaker's prices on top of the match's own, so the calculator always gets a full 1X2. */
export function oddsForCalculator(base: Odds | null, book: Partial<Odds>): Odds | null {
  const merged = { ...(base ?? {}), ...book };
  const { home, draw, away } = merged;
  return home && draw && away ? { ...merged, home, draw, away } : null;
}
