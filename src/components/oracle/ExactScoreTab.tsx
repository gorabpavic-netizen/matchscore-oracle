import { useState, useMemo } from "react";
import {
  Target,
  RefreshCw,
  ArrowRight,
  Zap,
  ChevronDown,
  ChevronUp,
  BarChart3,
  CheckCircle2,
  AlertTriangle,
  Sliders,
} from "lucide-react";
import type { Fixture, Entry } from "@/lib/appData";
import { evaluateExactScoreMatch, type ExactScoreMatchEvaluation } from "@/lib/exactScoreEngine";

type Props = {
  lang: "en" | "hr";
  fixtures: Fixture[];
  entries: Entry[];
  loadingFixtures: boolean;
  onRefreshFixtures: () => void;
  onOpenFixture: (f: Fixture) => void;
};

const pct = (n: number) => `${(n * 100).toFixed(2)}%`;

export function ExactScoreTab({
  lang,
  fixtures,
  entries,
  loadingFixtures,
  onRefreshFixtures,
  onOpenFixture,
}: Props) {
  const hr = lang === "hr";
  const t = (en: string, h: string) => (hr ? h : en);

  const [selectedFixtureId, setSelectedFixtureId] = useState<string | number>(
    fixtures[0]?.id ?? "",
  );
  const [predictionMode, setPredictionMode] = useState<"realistic" | "value">("realistic");
  const [expandHeatmap, setExpandHeatmap] = useState(false);
  const [showMethodology, setShowMethodology] = useState(false);

  const currentEval = useMemo(() => {
    const f = fixtures.find((x) => String(x.id) === String(selectedFixtureId)) ?? fixtures[0];
    if (!f) {
      return evaluateExactScoreMatch({
        id: "empty",
        home: "—",
        away: "—",
        league: "—",
        kickoff: new Date().toISOString(),
        odds: null,
      }, predictionMode);
    }
    return evaluateExactScoreMatch(f, predictionMode);
  }, [fixtures, selectedFixtureId, predictionMode]);

  return (
    <section className="panel tab-panel space-y-6">
      <div className="panel-heading">
        <div>
          <h2>
            <Target size={20} />
            {t("Correct Score Quantitative Engine", "Kvantitativni alat · Točan rezultat")}
          </h2>
          <p>
            {t(
              "Strictly one primary dynamically calculated score per match, filtered by tactical & xG compatibility. Zero hardcoded fallbacks.",
              "Točno jedan glavni, dinamički izračunat rezultat po utakmici, filtriran prema taktičkoj i xG kompatibilnosti. Bez hardkodiranih primjera.",
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            className="primary-button"
            disabled={loadingFixtures}
            onClick={onRefreshFixtures}
          >
            <RefreshCw size={15} className={loadingFixtures ? "animate-spin" : ""} />
            {t("Load 7-day ESPN slate", "Učitaj 7 dana ESPN")}
          </button>
        </div>
      </div>

      {/* Fixture Selector Bar */}
      {fixtures.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card p-3">
          <span className="text-xs font-medium text-muted-foreground">
            {t("Select match", "Odaberi utakmicu")}:
          </span>
          <div className="flex max-w-full overflow-x-auto gap-1.5 py-1">
            {fixtures.slice(0, 12).map((f) => {
              const active = String(f.id) === String(selectedFixtureId);
              return (
                <button
                  key={f.id}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition ${
                    active
                      ? "bg-primary text-primary-foreground shadow"
                      : "bg-secondary text-secondary-foreground hover:bg-secondary/80"
                  }`}
                  onClick={() => setSelectedFixtureId(f.id)}
                >
                  {f.home} vs {f.away}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {!currentEval.dataReady ? (
        <div className="rounded-xl border border-border bg-card p-12 text-center space-y-3">
          <AlertTriangle size={36} className="mx-auto text-amber-500" />
          <h3 className="text-lg font-bold text-foreground">
            {t("Data missing for calculation", "Nedostaju podaci za izračun")}
          </h3>
          <p className="text-sm text-muted-foreground max-w-md mx-auto">
            {t(
              currentEval.missingDataReason ?? "Team names or expected goals are missing for this fixture. Load live ESPN matches to compute matrix probabilities.",
              currentEval.missingDataReason ?? "Nazivi momčadi ili očekivani golovi nedostaju za ovu utakmicu. Učitajte žive ESPN utakmice.",
            )}
          </p>
          <button className="primary-button mt-2" onClick={onRefreshFixtures}>
            {t("Load ESPN Matches", "Učitaj ESPN utakmice")}
          </button>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Header Analysis Summary & Mode Toggle */}
          <div className="rounded-xl border border-border bg-card p-5 space-y-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span className="font-semibold text-foreground/90">{currentEval.league}</span>
                  <span>·</span>
                  <span>
                    {new Date(currentEval.kickoff).toLocaleString(hr ? "hr-HR" : "en-GB", {
                      day: "2-digit",
                      month: "2-digit",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                  <span>·</span>
                  <span className="text-emerald-500 font-medium">
                    {hr ? currentEval.lineupStatusHr : currentEval.lineupStatusEn}
                  </span>
                </div>
                <h3 className="text-xl font-extrabold text-foreground mt-1">
                  {currentEval.home} <span className="text-primary font-normal">vs</span> {currentEval.away}
                </h3>
              </div>

              <div className="flex items-center gap-3">
                <div className="rounded-lg bg-secondary px-3 py-2 text-right">
                  <span className="text-[10px] uppercase tracking-wider text-muted-foreground block">
                    {t("Expected Goals (xG)", "Očekivani golovi (xG)")}
                  </span>
                  <span className="text-sm font-bold text-foreground tabular-nums">
                    {currentEval.lambdaHome} – {currentEval.lambdaAway} <span className="text-xs text-muted-foreground">({currentEval.expectedTotal})</span>
                  </span>
                </div>
                <div className="flex rounded-lg bg-secondary p-1 text-xs font-semibold">
                  <button
                    className={`rounded-md px-3 py-1.5 transition ${
                      predictionMode === "realistic" ? "bg-primary text-primary-foreground shadow" : "text-muted-foreground"
                    }`}
                    onClick={() => setPredictionMode("realistic")}
                  >
                    {t("Most Realistic", "Najrealniji")}
                  </button>
                  <button
                    className={`rounded-md px-3 py-1.5 transition ${
                      predictionMode === "value" ? "bg-primary text-primary-foreground shadow" : "text-muted-foreground"
                    }`}
                    onClick={() => setPredictionMode("value")}
                  >
                    {t("Value (EV)", "Vrijednost (EV)")}
                  </button>
                </div>
              </div>
            </div>

            {/* MAIN PREDICTED SCORE HIGHLIGHT (EXACTLY ONE) */}
            <div className="rounded-xl border border-primary/40 bg-gradient-to-br from-primary/10 via-card to-card p-6 space-y-4 shadow-inner">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <span className="text-xs font-bold uppercase tracking-wider text-primary">
                    {t("Primary Compatible Correct Score", "Glavni kompatibilni točan rezultat")}
                  </span>
                  <div className="text-4xl font-black text-foreground tabular-nums mt-1">
                    {currentEval.selectedScore.home} : {currentEval.selectedScore.away}
                  </div>
                </div>
                <div className="flex flex-wrap gap-4 text-right">
                  <div>
                    <span className="text-[11px] uppercase text-muted-foreground block">
                      {t("Probability", "Vjerojatnost")}
                    </span>
                    <strong className="text-xl font-bold text-primary tabular-nums">
                      {pct(currentEval.selectedScore.probability)}
                    </strong>
                  </div>
                  <div>
                    <span className="text-[11px] uppercase text-muted-foreground block">
                      {t("Fair Odd", "Fer tečaj")}
                    </span>
                    <strong className="text-xl font-bold text-foreground tabular-nums">
                      {currentEval.selectedScore.fairOdd.toFixed(2)}
                    </strong>
                  </div>
                  <div>
                    <span className="text-[11px] uppercase text-muted-foreground block">
                      {t("Expected Value (EV)", "Očekivana vrijednost")}
                    </span>
                    <strong className={`text-xl font-bold tabular-nums ${
                      (currentEval.selectedScore.evPct ?? 0) > 0 ? "text-emerald-500" : "text-foreground"
                    }`}>
                      {currentEval.selectedScore.evPct !== null ? `${currentEval.selectedScore.evPct > 0 ? "+" : ""}${currentEval.selectedScore.evPct}%` : "—"}
                    </strong>
                  </div>
                </div>
              </div>

              {/* Automated Rationale */}
              <div className="rounded-lg bg-background/80 p-3.5 border border-border/80 text-xs text-foreground/90 leading-relaxed">
                <strong className="text-primary block mb-0.5">
                  {t("Tactical & Statistical Rationale", "Taktičko i statističko obrazloženje")}:
                </strong>
                {hr ? currentEval.rationaleHr : currentEval.rationaleEn}
              </div>

              <div className="flex items-center justify-between pt-1 text-xs">
                <span className="text-muted-foreground">
                  {t("Recommended 0.25× Kelly stake", "Preporučeni 0,25× Kelly ulog")}:{" "}
                  <strong className="text-foreground">{currentEval.selectedScore.quarterKellyPct}%</strong>
                </span>
                <button
                  className="subtle-button text-xs"
                  onClick={() => {
                    const matchObj = fixtures.find((f) => String(f.id) === String(currentEval.fixtureId));
                    if (matchObj) onOpenFixture(matchObj);
                  }}
                >
                  {t("Open full calculator", "Otvori cijeli kalkulator")}
                  <ArrowRight size={13} />
                </button>
              </div>
            </div>
          </div>

          {/* Collapsible Secondary Heatmap */}
          <div className="rounded-xl border border-border bg-card p-5 space-y-4">
            <button
              className="flex w-full items-center justify-between text-sm font-bold text-foreground"
              onClick={() => setExpandHeatmap(!expandHeatmap)}
            >
              <span className="flex items-center gap-2">
                <BarChart3 size={18} className="text-primary" />
                {t("Secondary Score Matrix (0..5 Heatmap)", "Pomoćna matrica rezultata (0..5 Toplinska karta)")}
              </span>
              {expandHeatmap ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            </button>
            {expandHeatmap && (
              <div className="pt-3 border-t border-border overflow-x-auto">
                <div className="inline-block min-w-full">
                  <div className="flex items-center gap-1 mb-1 text-[11px] font-semibold text-muted-foreground">
                    <span className="w-16 text-right pr-2">G \ G</span>
                    {Array.from({ length: 6 }, (_, i) => (
                      <span key={i} className="w-12 text-center">{i}</span>
                    ))}
                    <span className="ml-2">Gostujući golovi →</span>
                  </div>
                  {Array.from({ length: 6 }, (_, h) => (
                    <div key={h} className="flex items-center gap-1 mb-1 text-xs">
                      <span className="w-16 text-right pr-2 font-semibold text-muted-foreground">
                        {h} (Dom)
                      </span>
                      {Array.from({ length: 6 }, (_, a) => {
                        const p = currentEval.matrix11x11[h * 11 + a] ?? 0;
                        const intensity = Math.min(1, p * 12);
                        const isSelected = h === currentEval.selectedScore.home && a === currentEval.selectedScore.away;
                        return (
                          <div
                            key={a}
                            title={`${h}-${a}: ${pct(p)}`}
                            className={`w-12 h-10 rounded flex flex-col items-center justify-center text-[10px] font-bold transition cursor-default ${
                              isSelected ? "ring-2 ring-primary ring-offset-1 bg-primary text-primary-foreground" : ""
                            }`}
                            style={
                              isSelected
                                ? {}
                                : {
                                    backgroundColor: `rgba(14, 165, 233, ${Math.max(0.06, intensity)})`,
                                    color: intensity > 0.45 ? "#ffffff" : "var(--foreground)",
                                  }
                            }
                          >
                            <span>{h}–{a}</span>
                            <span className="text-[9px] opacity-90">{Math.round(p * 100)}%</span>
                          </div>
                        );
                      })}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Market Consistency Bar in Footer */}
          <div className="rounded-xl border border-border bg-card p-4 space-y-3">
            <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
              <span>{t("Coherent Market Probabilities (Derived from Same Matrix)", "Usklađena tržišna vjerojatnost (iz iste matrice)")}</span>
              <span className="text-emerald-500 font-bold flex items-center gap-1">
                <CheckCircle2 size={13} /> {currentEval.coherenceChecks.join(" · ")}
              </span>
            </div>
            <div className="grid gap-2 sm:grid-cols-4 text-xs">
              <div className="rounded-lg bg-secondary/60 p-2.5 text-center">
                <span className="text-muted-foreground block">1X2 Ishod</span>
                <strong className="text-foreground text-sm">
                  1: {pct(currentEval.homeWin)} · X: {pct(currentEval.draw)} · 2: {pct(currentEval.awayWin)}
                </strong>
              </div>
              <div className="rounded-lg bg-secondary/60 p-2.5 text-center">
                <span className="text-muted-foreground block">BTTS (Oba daju gol)</span>
                <strong className="text-foreground text-sm">
                  Da: {pct(currentEval.bttsYes)} · Ne: {pct(currentEval.bttsNo)}
                </strong>
              </div>
              <div className="rounded-lg bg-secondary/60 p-2.5 text-center">
                <span className="text-muted-foreground block">Over / Under 2.5</span>
                <strong className="text-foreground text-sm">
                  Over: {pct(currentEval.over25)} · Under: {pct(currentEval.under25)}
                </strong>
              </div>
              <div className="rounded-lg bg-secondary/60 p-2.5 text-center">
                <span className="text-muted-foreground block">Over / Under 3.5</span>
                <strong className="text-foreground text-sm">
                  Over: {pct(currentEval.over35)} · Under: {pct(currentEval.under35)}
                </strong>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
