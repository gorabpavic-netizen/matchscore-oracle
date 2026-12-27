import { ArrowRight } from "lucide-react";
import type { BookOdds, Odds } from "@/lib/calculationEngine";
import { BOOK_MARKETS, bestOdds, oddsForCalculator } from "@/lib/bookmakers";

type Props = {
  books: BookOdds[];
  base: Odds | null;
  lang: "en" | "hr";
  /** Loads this bookmaker's prices into the calculator. */
  onUse: (odds: Odds, name: string) => void;
};
/** Every bookmaker's prices for one match, the best price of each market highlighted. */
export function BookmakerTable({ books, base, lang, onUse }: Props) {
  const t = (en: string, h: string) => (lang === "hr" ? h : en);
  if (!books.length) return null;
  const best = bestOdds(books);
  const columns = BOOK_MARKETS.filter((m) => books.some((b) => b.odds[m.key]));
  const rows: { name: string; odds: Partial<Odds>; best?: boolean }[] = [
    ...(books.length > 1
      ? [{ name: t("Best odds", "Najbolje kvote"), odds: best.odds, best: true }]
      : []),
    ...books,
  ];
  return (
    <details className="mt-2">
      <summary className="cursor-pointer text-sm text-primary">
        {t("Compare bookmakers", "Usporedba kladionica")} ({books.length})
      </summary>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left text-muted-foreground">
              <th className="py-1 pr-2 font-medium">{t("Bookmaker", "Kladionica")}</th>
              {columns.map((c) => (
                <th key={c.key} className="px-1 py-1 text-right font-medium">
                  {c.label}
                </th>
              ))}
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const odds = oddsForCalculator(base, r.odds);
              return (
                <tr key={r.name} className={r.best ? "font-semibold" : ""}>
                  <td className="py-1 pr-2 whitespace-nowrap">{r.name}</td>
                  {columns.map((c) => {
                    const v = r.odds[c.key];
                    const top = !r.best && v && v === best.odds[c.key] && books.length > 1;
                    return (
                      <td
                        key={c.key}
                        className={`px-1 py-1 text-right tabular-nums ${top ? "text-primary font-semibold" : ""}`}
                        title={r.best && best.by[c.key] ? best.by[c.key] : undefined}
                      >
                        {v ? v.toFixed(2) : "–"}
                      </td>
                    );
                  })}
                  <td className="py-1 pl-2 text-right">
                    {odds && (
                      <button
                        className="subtle-button"
                        aria-label={`${t("Use in calculator", "U kalkulator")}: ${r.name}`}
                        onClick={() => onUse(odds, r.name)}
                      >
                        <ArrowRight size={13} />
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </details>
  );
}
