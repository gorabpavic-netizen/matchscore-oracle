import { type Odds, type Prediction, removeMargin } from "@/lib/calculationEngine";
import { shinProbabilities } from "@/lib/marketSharpness";
import { topTicketPicks } from "@/lib/ticketPicks";
import { type Preferences } from "@/lib/appData";

export function ResultsExtras({
  result,
  odds,
  prefs,
}: {
  result: Prediction;
  odds: Odds;
  prefs: Preferences;
}) {
  const t = (en: string, hr: string) => (prefs.lang === "hr" ? hr : en);
  const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
  const shin = shinProbabilities(odds.home, odds.draw, odds.away);
  const implied = shin
    ? [shin.home, shin.draw, shin.away]
    : removeMargin([odds.home, odds.draw, odds.away]);
  const rows = [
    { name: t("Home win", "Domaćin"), p: result.homeWin, market: implied[0] },
    { name: t("Draw", "Neriješeno"), p: result.draw, market: implied[1] },
    { name: t("Away win", "Gost"), p: result.awayWin, market: implied[2] },
    {
      name: "BTTS",
      p: result.btts,
      market:
        odds.bttsYes && odds.bttsNo ? removeMargin([odds.bttsYes, odds.bttsNo])[0] : undefined,
    },
    {
      name: t("Over 2.5", "Više 2.5"),
      p: result.over25,
      market:
        odds.over25 && odds.under25 ? removeMargin([odds.over25, odds.under25])[0] : undefined,
    },
  ];
  const ticketPicks = topTicketPicks(result, odds, undefined, 5);
  const tierLabel = (tier: "safe" | "balanced" | "value") =>
    tier === "value"
      ? t("VALUE", "VALUE")
      : tier === "safe"
        ? t("SAFER", "SIGURNIJE")
        : t("BALANCED", "BALANS");

  return (
    <section className="panel extras-panel">
      <div className="panel-heading">
        <h2>{t("The complete picture", "Potpuna slika utakmice")}</h2>
      </div>
      <div className="extras-body">
        <div className="score-alternatives">
          {result.topScores.slice(0, prefs.alternatives).map((c, i) => (
            <span key={`${c.home}-${c.away}`}>
              <small>#{i + 1}</small>
              <b>
                {c.home}–{c.away}
              </b>
              {pct(c.probability)}
            </span>
          ))}
        </div>

        {ticketPicks.length > 0 && (
          <div className="rounded-lg border border-border bg-secondary/40 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <strong className="text-xs uppercase tracking-wider text-primary">
                {t("Smart ticket picks", "Pametni pickovi za tiket")}
              </strong>
              <span className="text-[11px] text-muted-foreground">
                {t("Higher hit-rate than exact score", "Veća šansa od točnog rezultata")}
              </span>
            </div>
            <div className="grid gap-1.5 sm:grid-cols-2">
              {ticketPicks.map((pk, idx) => (
                <div
                  key={pk.id}
                  className={`flex items-center justify-between gap-2 rounded-md border border-border/80 bg-card px-2.5 py-2 text-xs ${
                    ticketPicks.length % 2 === 1 && idx === ticketPicks.length - 1
                      ? "sm:col-span-2"
                      : ""
                  }`}
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-foreground truncate">
                      {prefs.lang === "hr" ? pk.labelHr : pk.labelEn}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {t("Fair", "Fer")} {pk.fairOdd.toFixed(2)}
                      {pk.bookOdd !== undefined ? ` · ${t("Odd", "Kvota")} ${pk.bookOdd.toFixed(2)}` : ""}
                      {pk.ev !== undefined
                        ? ` · EV ${pk.ev >= 0 ? "+" : ""}${(pk.ev * 100).toFixed(1)}%`
                        : ""}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-bold text-foreground">{pct(pk.probability)}</div>
                    <div
                      className={`text-[10px] font-semibold ${
                        pk.tier === "value"
                          ? "text-gold"
                          : pk.tier === "safe"
                            ? "text-primary"
                            : "text-muted-foreground"
                      }`}
                    >
                      {tierLabel(pk.tier)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
            <p className="text-[11px] text-muted-foreground">
              {t(
                "Tip: keep tickets to 2–3 selections. Combining 6+ legs multiplies variance even on strong favorites.",
                "Savjet: drži tiket na 2–3 para. Spajanje 6+ parova naglo ruši vjerojatnost prolaza čak i na favoritima.",
              )}
            </p>
          </div>
        )}

        <div className="probability-rows">
          {rows.slice(0, 3).map((row, i) => (
            <div key={row.name}>
              <span>{row.name}</span>
              <div>
                <i className={`outcome-${i}`} style={{ width: pct(row.p) }} />
              </div>
              <b>{pct(row.p)}</b>
            </div>
          ))}
        </div>
        <p className="first-scorer">
          {t("First scoring team (conditional on a goal)", "Prvi strijelac (ako bude gola)")}:{" "}
          {result.firstScorerHome >= 0.5 ? t("Home", "Domaćin") : t("Away", "Gost")} ·{" "}
          {pct(Math.max(result.firstScorerHome, 1 - result.firstScorerHome))}
        </p>
        {prefs.comparison && (
          <table className="market-table">
            <caption>{t("Market vs. ensemble (Shin)", "Tržište i ensemble (Shin)")}</caption>
            <thead>
              <tr>
                <th>{t("Market", "Tržište")}</th>
                <th>{t("Implied", "Kvote")}</th>
                <th>{t("Model", "Model")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.name}>
                  <td>{row.name}</td>
                  <td>{row.market === undefined ? "—" : pct(row.market)}</td>
                  <td>
                    {pct(row.p)}{" "}
                    {row.market !== undefined && Math.abs(row.market - row.p) > 0.1 && (
                      <span
                        title={t(
                          "Model and market differ by more than 10 percentage points. This is not guaranteed value.",
                          "Model i tržište razlikuju se više od 10 postotnih bodova. To nije zajamčena vrijednost.",
                        )}
                      >
                        ⚠
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <details className="breakdown">
          <summary>{t("Detailed model breakdown", "Detaljna analiza modela")}</summary>
          <p>
            λ {t("Home", "Domaćin")} {result.lambdaHome.toFixed(2)} · λ {t("Away", "Gost")}{" "}
            {result.lambdaAway.toFixed(2)}
          </p>
          <p>
            {t("Market fit", "Tržišna procjena")}: {result.marketLambdaHome.toFixed(2)} /{" "}
            {result.marketLambdaAway.toFixed(2)}
          </p>
          {result.models.map((m) => (
            <div key={m.name}>
              <strong>
                {m.name} · {pct(m.weight)}
              </strong>
              <span>
                {m.topScores.map((c) => `${c.home}-${c.away} (${pct(c.probability)})`).join(" · ")}
              </span>
            </div>
          ))}
          <p>
            {t(
              "Bivariate uses a signed dependence approximation, not a classical shared-component Poisson. Dixon–Coles uses canonical signs to preserve probability mass. Confidence measures input quality, not betting success.",
              "Bivarijatni model koristi aproksimaciju ovisnosti. Dixon–Coles koristi kanonske predznake radi očuvanja vjerojatnosti. Pouzdanost opisuje kvalitetu podataka, ne uspjeh klađenja.",
            )}
          </p>
        </details>
      </div>
    </section>
  );
}
