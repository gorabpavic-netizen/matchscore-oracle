import { type BookOdds, type Odds, type Prediction, removeMargin } from "@/lib/calculationEngine";
import { shinProbabilities } from "@/lib/marketSharpness";
import { topTicketPicks } from "@/lib/ticketPicks";
import { buildUnifiedScoreMatrix } from "@/lib/unifiedEngine";
import { type Preferences } from "@/lib/appData";

function FormBadges({ form }: { form: string }) {
  return (
    <span className="form-pills" aria-label={form}>
      {form
        .slice(0, 5)
        .split("")
        .map((ch, i) => (
          <span key={i} className={`form-pill ${ch.toLowerCase()}`}>
            {ch}
          </span>
        ))}
    </span>
  );
}

export function ResultsExtras({
  result,
  odds,
  prefs,
  books,
  homeTeam,
  awayTeam,
  homeForm,
  awayForm,
  homeRecord,
  awayRecord,
}: {
  result: Prediction;
  odds: Odds;
  prefs: Preferences;
  books?: BookOdds[] | undefined;
  homeTeam?: string | undefined;
  awayTeam?: string | undefined;
  homeForm?: string | undefined;
  awayForm?: string | undefined;
  homeRecord?: string | undefined;
  awayRecord?: string | undefined;
}) {
  const t = (en: string, hr: string) => (prefs.lang === "hr" ? hr : en);
  const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
  const shin = shinProbabilities(odds.home, odds.draw, odds.away);
  const implied = shin
    ? [shin.home, shin.draw, shin.away]
    : removeMargin([odds.home, odds.draw, odds.away]);
  const unified = buildUnifiedScoreMatrix({
    lambdaHome: result.expectedHome,
    lambdaAway: result.expectedAway,
  });
  const top4Cluster = result.topScores.slice(0, 4).reduce((sum, item) => sum + item.probability, 0);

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
    {
      name: t("Over 3.5 (tail)", "Više 3.5 (rep)"),
      p: unified.over35,
      market:
        odds.over35 && odds.under35 ? removeMargin([odds.over35, odds.under35])[0] : undefined,
    },
  ];
  const ticketPicks = topTicketPicks(result, odds, books, 5);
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
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/70 bg-card/50 px-3 py-2 text-xs">
          <span className="text-muted-foreground">
            {t("Expected goals (xG)", "Očekivani golovi (xG)")}:{" "}
            <strong className="text-foreground">
              {result.expectedHome.toFixed(2)} – {result.expectedAway.toFixed(2)}
            </strong>{" "}
            <span className="text-muted-foreground">
              ({t("total", "ukupno")} {(result.expectedHome + result.expectedAway).toFixed(2)})
            </span>
          </span>
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-muted-foreground">
              {t("Top-4 Cluster", "Top-4 klaster")}:{" "}
              <strong className="text-primary">{pct(top4Cluster)}</strong>
            </span>
            <span className="text-muted-foreground">
              O3.5: <strong className="text-foreground">{pct(unified.over35)}</strong>
            </span>
            <span className="text-muted-foreground">
              {t("Margin", "Marža")}:{" "}
              <strong className="text-foreground">
                {((1 / odds.home + 1 / odds.draw + 1 / odds.away - 1) * 100).toFixed(1)}%
              </strong>
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-emerald-500/25 bg-emerald-500/5 px-3 py-1.5 text-[11px]">
          <span className="font-medium text-emerald-400">
            {unified.noArbitrageOk
              ? t(
                  "✓ Unified 11×11 Matrix · No-Arbitrage Coherent",
                  "✓ Jedinstvena 11×11 matrica · Konzistentna bez kontradikcija",
                )
              : t("Unified 11×11 Matrix check", "Provjera 11×11 matrice")}
          </span>
          <span className="font-mono text-[10px] text-muted-foreground">
            {unified.coherenceChecks.join(" · ")}
          </span>
        </div>

        {(homeForm || awayForm) && (
          <div className="grid gap-1.5 rounded-md border border-border/70 bg-card/40 px-3 py-2 text-xs sm:grid-cols-2">
            {homeForm && (
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-medium text-foreground">
                  {homeTeam || t("Home", "Domaćin")}
                  {homeRecord ? (
                    <small className="ml-1 font-normal text-muted-foreground">{homeRecord}</small>
                  ) : null}
                </span>
                <FormBadges form={homeForm} />
              </div>
            )}
            {awayForm && (
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-medium text-foreground">
                  {awayTeam || t("Away", "Gost")}
                  {awayRecord ? (
                    <small className="ml-1 font-normal text-muted-foreground">{awayRecord}</small>
                  ) : null}
                </span>
                <FormBadges form={awayForm} />
              </div>
            )}
          </div>
        )}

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
                      {pk.bookOdd !== undefined
                        ? ` · ${t("Odd", "Kvota")} ${pk.bookOdd.toFixed(2)}`
                        : ""}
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
