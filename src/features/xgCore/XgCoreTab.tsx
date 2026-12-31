import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  Activity,
  AlertTriangle,
  Calculator,
  Calendar,
  Filter,
  Flame,
  Info,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  TrendingUp,
  Wallet,
  X,
} from "lucide-react";
import { fetchXgCoreDaily } from "./api";
import {
  XG_CORE_MIN_DATE,
  addDaysYmd,
  applyHumanFactor,
  buildPoissonScoreMatrix,
  classifyGoalRegime,
  computeBookmakerMargin,
  computePrimaryPick,
  computeScoreAdvice,
  computeSurebet,
  evaluateValueBets,
  formatZagrebDate,
} from "./model/xgCoreEngine";
import type {
  CategorizedGame,
  GoalRegimeKind,
  HumanFactorAdjustment,
  MotivationLevel,
  XgCoreDailyResponse,
  XgCoreMatchAnalysis,
} from "./model/types";

type XgSubView = "predictions" | "manager" | "bankroll" | "streaks" | "calculators";

const BANKROLL_STORAGE_KEY = "scoreoracle-xgcore-bankroll";

function formatTimeZagreb(iso: string): string {
  const dt = new Date(iso);
  if (!Number.isFinite(dt.getTime())) return "--:--";
  return new Intl.DateTimeFormat("hr-HR", {
    timeZone: "Europe/Zagreb",
    hour: "2-digit",
    minute: "2-digit",
  }).format(dt);
}

function formatDayShort(ymd: string, lang: "hr" | "en"): string {
  const dt = new Date(`${ymd}T12:00:00Z`);
  if (!Number.isFinite(dt.getTime())) return ymd;
  return new Intl.DateTimeFormat(lang === "hr" ? "hr-HR" : "en-GB", {
    timeZone: "Europe/Zagreb",
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
  }).format(dt);
}

function ScoreMatrixHeatmap({ grid, topScoreStr }: { grid: number[][]; topScoreStr: string }) {
  let maxP = 0.01;
  for (const row of grid) {
    for (const p of row) {
      if (p > maxP) maxP = p;
    }
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-center text-[11px] border-separate border-spacing-1">
        <thead>
          <tr className="text-muted-foreground">
            <th className="w-8">D\G</th>
            {[0, 1, 2, 3, 4, 5].map((a) => (
              <th key={a} className="font-semibold">
                {a}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {grid.map((row, h) => (
            <tr key={h}>
              <th className="text-muted-foreground font-semibold">{h}</th>
              {row.map((p, a) => {
                const intensity = Math.min(1, p / maxP);
                const isTop = `${h}:${a}` === topScoreStr;
                const bgClass = isTop
                  ? "bg-primary text-primary-foreground font-black ring-1 ring-primary"
                  : intensity >= 0.72
                    ? "bg-emerald-500/35 text-foreground font-bold"
                    : intensity >= 0.42
                      ? "bg-emerald-500/20 text-foreground"
                      : intensity >= 0.18
                        ? "bg-primary/10 text-foreground/80"
                        : "bg-background/40 text-muted-foreground";
                return (
                  <td key={a} className={`rounded-md px-1.5 py-1.5 ${bgClass}`}>
                    {(p * 100).toFixed(1)}%
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function BucketList({
  title,
  games,
  emptyText,
}: {
  title: string;
  games: CategorizedGame[];
  emptyText: string;
}) {
  return (
    <div className="rounded-xl border border-border/70 bg-background/40 p-2.5 space-y-1.5">
      <div className="flex items-center justify-between text-[11px] font-bold text-foreground">
        <span>{title}</span>
        <span className="text-primary">{games.length}</span>
      </div>
      {games.length === 0 ? (
        <div className="text-[11px] text-muted-foreground">{emptyText}</div>
      ) : (
        <div className="space-y-1">
          {games.slice(0, 4).map((g, idx) => (
            <div
              key={`${title}-${g.id}-${idx}`}
              className="flex items-center justify-between gap-2 text-[11px] rounded bg-card/70 px-2 py-1"
            >
              <div className="min-w-0 flex items-center gap-1.5 text-foreground/90">
                <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded bg-muted/70 text-[9px] font-bold text-muted-foreground">
                  {g.isHome ? "D" : "G"}
                </span>
                <span className="truncate">{g.opponentName}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="font-bold text-foreground">
                  {g.goalsFor}:{g.goalsAgainst}
                </span>
                <span className="text-[10px] text-muted-foreground">w:{g.weight.toFixed(2)}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function MatchDetailModal({
  match,
  lang,
  onClose,
}: {
  match: XgCoreMatchAnalysis;
  lang: "hr" | "en";
  onClose: () => void;
}) {
  const t = (en: string, hr: string) => (lang === "hr" ? hr : en);
  const [factor, setFactor] = useState<HumanFactorAdjustment>(match.humanFactorDefaults);

  const liveAdj = useMemo(
    () => applyHumanFactor(match.baseLambdaHome, match.baseLambdaAway, factor),
    [match.baseLambdaHome, match.baseLambdaAway, factor],
  );
  const liveMatrix = useMemo(
    () => buildPoissonScoreMatrix(liveAdj.lambdaHome, liveAdj.lambdaAway),
    [liveAdj],
  );
  const liveComparisons = useMemo(
    () => evaluateValueBets(liveMatrix, match.odds),
    [liveMatrix, match.odds],
  );
  const liveRegime = useMemo(() => classifyGoalRegime(liveMatrix), [liveMatrix]);
  const livePrimary = useMemo(
    () => computePrimaryPick(liveMatrix, liveRegime),
    [liveMatrix, liveRegime],
  );
  const liveScoreAdvice = useMemo(() => computeScoreAdvice(liveMatrix), [liveMatrix]);

  const content = (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 p-3 sm:p-5 backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-2xl border border-border bg-background p-4 sm:p-5 shadow-2xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-border/70 pb-3">
          <div className="min-w-0">
            <div className="text-[11px] font-semibold text-primary">
              {match.leagueName} · {formatDayShort(match.dateZagreb, lang)}{" "}
              {formatTimeZagreb(match.kickoffIso)}
            </div>
            <h3 className="text-base sm:text-lg font-black text-foreground mt-0.5">
              {match.homeTeamName} <span className="font-normal text-muted-foreground">vs</span>{" "}
              {match.awayTeamName}
            </h3>
            {match.h2hSummary && (
              <div className="text-[11px] text-muted-foreground mt-0.5">
                H2H: {match.h2hSummary}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-border p-1.5 text-muted-foreground hover:text-foreground"
            aria-label={t("Close", "Zatvori")}
          >
            <X size={16} />
          </button>
        </div>

        {/* Hero: ONE Clear Primary Pick + Goal Regime + Exact Score Scenario */}
        <div className="space-y-3">
          <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5 min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] uppercase tracking-wider font-black text-emerald-400">
                  {t("RECOMMENDED MAIN PICK", "GLAVNI PREPORUČENI TIP")}
                </span>
                <span
                  className={`rounded px-1.5 py-0.5 text-[9px] font-black ${
                    livePrimary.confidence === "high"
                      ? "bg-emerald-500/25 text-emerald-300"
                      : livePrimary.confidence === "medium"
                        ? "bg-sky-500/25 text-sky-300"
                        : "bg-amber-500/25 text-amber-300"
                  }`}
                >
                  {livePrimary.confidence === "high"
                    ? t("HIGH CONF.", "VISOKA SIG.")
                    : livePrimary.confidence === "medium"
                      ? t("MEDIUM CONF.", "SREDNJA SIG.")
                      : t("CAUTION", "OPREZ")}
                </span>
              </div>
              <div className="text-xl sm:text-2xl font-black text-foreground">
                {lang === "hr" ? livePrimary.labelHr : livePrimary.labelEn}
              </div>
              <div className="text-xs text-muted-foreground">
                {lang === "hr" ? livePrimary.reasonHr : livePrimary.reasonEn}
              </div>
            </div>
            <div className="shrink-0 text-right">
              <div className="text-3xl font-black text-emerald-400 leading-none">
                {Math.round(livePrimary.prob * 100)}%
              </div>
              <div className="text-[11px] text-muted-foreground mt-1">
                {t("Fair odd", "Fer kvota")}:{" "}
                <strong className="text-foreground">{livePrimary.fairOdd.toFixed(2)}</strong>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-primary/30 bg-primary/8 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] uppercase tracking-wider text-muted-foreground font-bold">
                  {t("Exact Score Scenario", "Scenarij točnog rezultata")}
                </span>
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] font-black ${
                    liveRegime.kind === "goalfest"
                      ? "bg-rose-500/20 text-rose-400"
                      : liveRegime.kind === "open"
                        ? "bg-amber-500/20 text-amber-400"
                        : liveRegime.kind === "low"
                          ? "bg-sky-500/20 text-sky-400"
                          : "bg-muted text-muted-foreground"
                  }`}
                >
                  {lang === "hr" ? liveRegime.labelHr : liveRegime.labelEn} ·{" "}
                  {lang === "hr" ? liveRegime.rangeHr : liveRegime.rangeEn}
                </span>
              </div>
              <div className="flex items-baseline gap-3 mt-1">
                <span className="text-4xl font-black text-primary tracking-tight">
                  {liveMatrix.topScore.score}
                </span>
                {liveScoreAdvice.alternativeScore && (
                  <span className="text-xs text-muted-foreground">
                    {t("Alt. (most frequent)", "Alt. (najčešći)")}:{" "}
                    <strong className="text-foreground">
                      {liveScoreAdvice.alternativeScore.score}
                    </strong>{" "}
                    ({(liveScoreAdvice.alternativeScore.prob * 100).toFixed(1)}%)
                  </span>
                )}
              </div>
              <div className="text-xs text-muted-foreground mt-0.5">
                {t("Score reliability", "Pouzdanost rezultata")}:{" "}
                <strong
                  className={
                    liveScoreAdvice.reliability === "solid"
                      ? "text-emerald-400"
                      : liveScoreAdvice.reliability === "moderate"
                        ? "text-amber-300"
                        : "text-rose-400"
                  }
                >
                  {lang === "hr" ? liveScoreAdvice.labelHr : liveScoreAdvice.labelEn}
                </strong>
              </div>
              <div className="text-[11px] text-muted-foreground/90 mt-1">
                {lang === "hr" ? liveRegime.adviceHr : liveRegime.adviceEn}
              </div>
            </div>

            <div className="flex flex-wrap gap-2 text-center text-xs">
              <div className="rounded-lg border border-border bg-background/70 px-3 py-2">
                <div className="text-[10px] text-muted-foreground">
                  xG ({liveMatrix.expectedTotal.toFixed(2)})
                </div>
                <div className="text-base font-black text-foreground">
                  {liveAdj.lambdaHome.toFixed(2)} – {liveAdj.lambdaAway.toFixed(2)}
                </div>
              </div>
              <div className="rounded-lg border border-border bg-background/70 px-3 py-2">
                <div className="text-[10px] text-muted-foreground">1X2</div>
                <div className="font-bold text-foreground">
                  {Math.round(liveMatrix.homeWin * 100)}% / {Math.round(liveMatrix.draw * 100)}% /{" "}
                  {Math.round(liveMatrix.awayWin * 100)}%
                </div>
              </div>
              <div className="rounded-lg border border-border bg-background/70 px-3 py-2">
                <div className="text-[10px] text-muted-foreground">
                  {match.odds.overLine === 3.5 ? "O3.5 / BTTS" : "O2.5 / BTTS"}
                </div>
                <div className="font-bold text-foreground">
                  {Math.round(
                    (match.odds.overLine === 3.5 ? liveMatrix.over35 : liveMatrix.over25) * 100,
                  )}
                  % / {Math.round(liveMatrix.bttsYes * 100)}%
                </div>
              </div>
            </div>
          </div>

          {match.anomalies.length > 0 && (
            <div className="rounded-xl border border-amber-500/35 bg-amber-500/8 p-3 space-y-1.5">
              <div className="text-[11px] font-black uppercase tracking-wider text-amber-400 flex items-center gap-1.5">
                <AlertTriangle size={13} />
                {t("Detected Anomalies & Signals", "Otkrivene anomalije i signali")} (
                {match.anomalies.length})
              </div>
              <div className="space-y-1">
                {match.anomalies.map((an, idx) => (
                  <div key={`${an.kind}-${idx}`} className="text-xs text-foreground/90 flex gap-2">
                    <span
                      className={`shrink-0 h-fit rounded px-1.5 py-0.5 text-[9px] font-black ${
                        an.severity === "high"
                          ? "bg-rose-500/25 text-rose-300"
                          : "bg-amber-500/20 text-amber-300"
                      }`}
                    >
                      {lang === "hr" ? an.badgeHr : an.badgeEn}
                    </span>
                    <span>{lang === "hr" ? an.detailHr : an.detailEn}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Step 3: Live Human Factor Controls */}
        <div className="rounded-xl border border-border bg-card/70 p-3.5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-extrabold text-foreground flex items-center gap-1.5">
              <SlidersHorizontal size={14} className="text-primary" />
              {t(
                "Step 3 — Human Factor (live recalculation)",
                "Korak 3 — Ljudski faktor (preračun uživo)",
              )}
            </h4>
            <button
              type="button"
              onClick={() => setFactor(match.humanFactorDefaults)}
              className="text-[11px] font-bold text-primary hover:underline"
            >
              {t("Reset", "Vrati na zadano")}
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <label className="space-y-1">
              <div className="flex justify-between text-muted-foreground">
                <span>{t("Home injuries/suspensions", "Ozljede/suspenzije domaćin")}</span>
                <strong className="text-foreground">-{factor.homeInjuryPenaltyPct}%</strong>
              </div>
              <input
                type="range"
                min={0}
                max={30}
                step={2}
                value={factor.homeInjuryPenaltyPct}
                onChange={(e) =>
                  setFactor((f) => ({ ...f, homeInjuryPenaltyPct: Number(e.target.value) }))
                }
                className="w-full accent-primary"
              />
            </label>
            <label className="space-y-1">
              <div className="flex justify-between text-muted-foreground">
                <span>{t("Away injuries/suspensions", "Ozljede/suspenzije gost")}</span>
                <strong className="text-foreground">-{factor.awayInjuryPenaltyPct}%</strong>
              </div>
              <input
                type="range"
                min={0}
                max={30}
                step={2}
                value={factor.awayInjuryPenaltyPct}
                onChange={(e) =>
                  setFactor((f) => ({ ...f, awayInjuryPenaltyPct: Number(e.target.value) }))
                }
                className="w-full accent-primary"
              />
            </label>
            <label className="space-y-1">
              <span className="text-muted-foreground block">
                {t("Home motivation", "Motivacija domaćina")}
              </span>
              <select
                value={factor.homeMotivation}
                onChange={(e) =>
                  setFactor((f) => ({ ...f, homeMotivation: e.target.value as MotivationLevel }))
                }
                className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs text-foreground"
              >
                <option value="high">
                  {t("High (title/relegation)", "Visoka (naslov / opstanak)")}
                </option>
                <option value="normal">{t("Standard", "Standardna")}</option>
                <option value="low">{t("Low / rotation", "Niska / rotacija sastava")}</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-muted-foreground block">
                {t("Away motivation", "Motivacija gosta")}
              </span>
              <select
                value={factor.awayMotivation}
                onChange={(e) =>
                  setFactor((f) => ({ ...f, awayMotivation: e.target.value as MotivationLevel }))
                }
                className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs text-foreground"
              >
                <option value="high">
                  {t("High (title/relegation)", "Visoka (naslov / opstanak)")}
                </option>
                <option value="normal">{t("Standard", "Standardna")}</option>
                <option value="low">{t("Low / rotation", "Niska / rotacija sastava")}</option>
              </select>
            </label>
          </div>
        </div>

        {/* Own Probabilities vs Bookmaker Odds */}
        <div className="space-y-1.5">
          <h4 className="text-xs font-extrabold text-foreground">
            {t(
              "Own Probabilities vs Bookmaker Odds (Value ≥ +5%)",
              "Vlastite vjerojatnosti vs Kladioničarski tečajevi (Value Bet ≥ +5%)",
            )}
          </h4>
          <div className="overflow-x-auto rounded-xl border border-border/70">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-card/80 text-[10px] uppercase text-muted-foreground border-b border-border/70">
                  <th className="px-2.5 py-2 text-left">{t("Market", "Tržište")}</th>
                  <th className="px-2 py-2 text-center">{t("Model %", "Model %")}</th>
                  <th className="px-2 py-2 text-center">{t("Fair Odd", "Fer tečaj")}</th>
                  <th className="px-2 py-2 text-center">{t("Book Odd", "Kladionica")}</th>
                  <th className="px-2 py-2 text-center">Edge</th>
                  <th className="px-2.5 py-2 text-right">{t("Stake", "Ulog")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/50">
                {liveComparisons.map((c) => (
                  <tr key={c.marketKey} className={c.isValue ? "bg-emerald-500/8" : ""}>
                    <td className="px-2.5 py-2 font-semibold text-foreground">
                      {lang === "hr" ? c.labelHr : c.labelEn}
                      {c.isValue && (
                        <span className="ml-1.5 rounded bg-emerald-500/20 px-1.5 py-0.5 text-[9px] font-black text-emerald-400">
                          VALUE
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-2 text-center font-bold text-primary">
                      {Math.round(c.modelProb * 100)}%
                    </td>
                    <td className="px-2 py-2 text-center text-foreground">
                      {c.fairOdd.toFixed(2)}
                    </td>
                    <td className="px-2 py-2 text-center font-bold text-foreground">
                      {c.bookOdd ? c.bookOdd.toFixed(2) : "—"}
                    </td>
                    <td
                      className={`px-2 py-2 text-center font-bold ${
                        c.edgePct === null
                          ? "text-muted-foreground"
                          : c.edgePct >= 5
                            ? "text-emerald-400"
                            : c.edgePct < 0
                              ? "text-rose-400"
                              : "text-foreground/80"
                      }`}
                    >
                      {c.edgePct !== null ? `${c.edgePct > 0 ? "+" : ""}${c.edgePct}%` : "—"}
                    </td>
                    <td className="px-2.5 py-2 text-right font-bold text-foreground">
                      {c.recommendedStakePct > 0 ? `${c.recommendedStakePct}%` : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Step 4: Score Matrix Heatmap */}
        <div className="space-y-1.5">
          <h4 className="text-xs font-extrabold text-foreground">
            {t(
              "Step 4 — Poisson Exact Score Matrix (0–5)",
              "Korak 4 — Poissonova matrica točnih rezultata (0–5)",
            )}
          </h4>
          <ScoreMatrixHeatmap grid={liveMatrix.grid} topScoreStr={liveMatrix.topScore.score} />
        </div>

        {/* Step 1: 4 Categorized Match Buckets */}
        <div className="space-y-1.5">
          <h4 className="text-xs font-extrabold text-foreground">
            {t(
              "Step 1 & 2 — 4 Historical Categories & Recency Weights",
              "Korak 1 & 2 — 4 kategorije utakmica i ponderi težine",
            )}
          </h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <BucketList
              title={t("Home at Home", "Domaćin kod kuće")}
              games={match.buckets.homeAtHome}
              emptyText={t("No recent home games.", "Nema nedavnih domaćih utakmica.")}
            />
            <BucketList
              title={t("Away at Away", "Gost u gostima")}
              games={match.buckets.awayAtAway}
              emptyText={t("No recent away games.", "Nema nedavnih gostujućih utakmica.")}
            />
            <BucketList
              title={t("Head-to-Head (H2H)", "Međusobni omjeri (H2H)")}
              games={match.buckets.h2h}
              emptyText={t("No recent H2H recorded.", "Nema nedavnih H2H susreta.")}
            />
            <BucketList
              title={t("Similar Quality Opponents", "Protivnici slične kvalitete")}
              games={match.buckets.similarTier}
              emptyText={t("Insufficient sample.", "Nedovoljan uzorak.")}
            />
          </div>
        </div>

        <div className="rounded-xl border border-amber-500/25 bg-amber-500/8 p-3 text-[11px] text-amber-200/90">
          {t(
            "Expert tip: Football is low-scoring. Prefer disciplined single bets (1–5% bankroll) rather than combining many exact scores on one ticket.",
            "Savjet stručnjaka: Nogomet je sport s malo golova (crveni karton ili penal mijenjaju sve). Preporučuju se pojedinačne oklade s 1–5% banke umjesto spajanja puno točnih rezultata na jedan listić.",
          )}
        </div>
      </div>
    </div>
  );

  if (typeof document === "undefined") return null;
  return createPortal(content, document.body);
}

function BuiltInCalculators({ lang }: { lang: "hr" | "en" }) {
  const t = (en: string, hr: string) => (lang === "hr" ? hr : en);

  // 1. Poisson
  const [xgH, setXgH] = useState("1.75");
  const [xgA, setXgA] = useState("0.90");
  const poissonRes = useMemo(
    () =>
      buildPoissonScoreMatrix(Math.max(0.1, Number(xgH) || 1.5), Math.max(0.1, Number(xgA) || 1.0)),
    [xgH, xgA],
  );

  // 2. Margin
  const [mO1, setMO1] = useState("1.95");
  const [mOX, setMOX] = useState("3.40");
  const [mO2, setMO2] = useState("4.10");
  const marginRes = useMemo(
    () => computeBookmakerMargin([Number(mO1), Number(mOX), Number(mO2)]),
    [mO1, mOX, mO2],
  );

  // 3. Surebet
  const [sO1, setSO1] = useState("2.12");
  const [sO2, setSO2] = useState("2.08");
  const [sBank, setSBank] = useState("100");
  const sureRes = useMemo(
    () => computeSurebet([Number(sO1), Number(sO2)], Number(sBank) || 100),
    [sO1, sO2, sBank],
  );

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      {/* Poisson Calculator */}
      <div className="rounded-xl border border-border bg-card/80 p-4 space-y-3 lg:col-span-2">
        <h3 className="text-sm font-black text-foreground flex items-center gap-2">
          <Calculator size={16} className="text-primary" />
          {t("Poisson Exact Score Calculator", "Poissonov kalkulator točnih rezultata")}
        </h3>
        <div className="flex flex-wrap gap-3 text-xs">
          <label className="space-y-1">
            <span className="text-muted-foreground block">{t("Home xG", "xG Domaćin")}</span>
            <input
              type="number"
              step="0.05"
              min="0.1"
              max="6"
              value={xgH}
              onChange={(e) => setXgH(e.target.value)}
              className="w-28 rounded-lg border border-border bg-background px-3 py-1.5 font-bold text-foreground"
            />
          </label>
          <label className="space-y-1">
            <span className="text-muted-foreground block">{t("Away xG", "xG Gost")}</span>
            <input
              type="number"
              step="0.05"
              min="0.1"
              max="6"
              value={xgA}
              onChange={(e) => setXgA(e.target.value)}
              className="w-28 rounded-lg border border-border bg-background px-3 py-1.5 font-bold text-foreground"
            />
          </label>
          <div className="flex flex-wrap items-end gap-2">
            <div className="rounded-lg border border-primary/40 bg-primary/15 px-3 py-1.5">
              <span className="text-[10px] text-muted-foreground block">
                {t("Top score", "Top rezultat")}
              </span>
              <strong className="text-primary text-base">{poissonRes.topScore.score}</strong>{" "}
              <span className="text-muted-foreground">
                ({(poissonRes.topScore.prob * 100).toFixed(1)}%)
              </span>
            </div>
            <div className="rounded-lg border border-border bg-background/60 px-3 py-1.5">
              <span className="text-[10px] text-muted-foreground block">1 / X / 2</span>
              <strong>
                {Math.round(poissonRes.homeWin * 100)}% / {Math.round(poissonRes.draw * 100)}% /{" "}
                {Math.round(poissonRes.awayWin * 100)}%
              </strong>
            </div>
            <div className="rounded-lg border border-border bg-background/60 px-3 py-1.5">
              <span className="text-[10px] text-muted-foreground block">O2.5 / BTTS</span>
              <strong>
                {Math.round(poissonRes.over25 * 100)}% / {Math.round(poissonRes.bttsYes * 100)}%
              </strong>
            </div>
          </div>
        </div>
        <ScoreMatrixHeatmap grid={poissonRes.grid} topScoreStr={poissonRes.topScore.score} />
      </div>

      {/* Bookmaker Margin Calculator */}
      <div className="rounded-xl border border-border bg-card/80 p-4 space-y-3">
        <h3 className="text-sm font-black text-foreground">
          {t("Bookmaker Margin (Vig) Calculator", "Kalkulator marže kladionice")}
        </h3>
        <div className="grid grid-cols-3 gap-2 text-xs">
          {[
            { label: "1", val: mO1, set: setMO1 },
            { label: "X", val: mOX, set: setMOX },
            { label: "2", val: mO2, set: setMO2 },
          ].map((f) => (
            <label key={f.label} className="space-y-1">
              <span className="text-muted-foreground block">
                {t("Odd", "Kvota")} {f.label}
              </span>
              <input
                type="number"
                step="0.01"
                min="1.01"
                value={f.val}
                onChange={(e) => f.set(e.target.value)}
                className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 font-bold text-foreground"
              />
            </label>
          ))}
        </div>
        {marginRes.valid && (
          <div className="space-y-2 text-xs">
            <div className="flex justify-between rounded-lg bg-background/60 border border-border/60 px-3 py-2">
              <span className="text-muted-foreground">
                {t("Margin (Overround)", "Marža kladionice")}
              </span>
              <strong className={marginRes.marginPct > 7 ? "text-rose-400" : "text-primary"}>
                {marginRes.marginPct}% ({marginRes.overroundPct}%)
              </strong>
            </div>
            <div className="grid grid-cols-3 gap-2 text-center">
              {["1", "X", "2"].map((lbl, idx) => (
                <div key={lbl} className="rounded-lg bg-background/50 border border-border/60 p-2">
                  <div className="text-[10px] text-muted-foreground">
                    {t("Fair", "Fer")} {lbl}
                  </div>
                  <div className="font-black text-foreground">
                    {marginRes.fairOdds[idx]?.toFixed(2)}
                  </div>
                  <div className="text-[10px] text-primary">{marginRes.fairProbs[idx]}%</div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Surebet Calculator */}
      <div className="rounded-xl border border-border bg-card/80 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-black text-foreground">
            {t("Surebet (Arbitrage) Calculator", "Surebet (Arbitraža) kalkulator")}
          </h3>
          {sureRes.valid && (
            <span
              className={`rounded-md px-2 py-0.5 text-[10px] font-black border ${
                sureRes.isSurebet
                  ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-400"
                  : "border-rose-500/40 bg-rose-500/15 text-rose-400"
              }`}
            >
              {sureRes.isSurebet ? "SUREBET ✓" : t("NO ARB", "NEMA ARB")}
            </span>
          )}
        </div>
        <div className="grid grid-cols-3 gap-2 text-xs">
          <label className="space-y-1">
            <span className="text-muted-foreground block">{t("Odd A", "Kvota A")}</span>
            <input
              type="number"
              step="0.01"
              min="1.01"
              value={sO1}
              onChange={(e) => setSO1(e.target.value)}
              className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 font-bold text-foreground"
            />
          </label>
          <label className="space-y-1">
            <span className="text-muted-foreground block">{t("Odd B", "Kvota B")}</span>
            <input
              type="number"
              step="0.01"
              min="1.01"
              value={sO2}
              onChange={(e) => setSO2(e.target.value)}
              className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 font-bold text-foreground"
            />
          </label>
          <label className="space-y-1">
            <span className="text-muted-foreground block">{t("Total €", "Ulog €")}</span>
            <input
              type="number"
              step="10"
              min="1"
              value={sBank}
              onChange={(e) => setSBank(e.target.value)}
              className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 font-bold text-foreground"
            />
          </label>
        </div>
        {sureRes.valid && (
          <div className="space-y-2 text-xs">
            <div className="flex justify-between rounded-lg bg-background/60 border border-border/60 px-3 py-2">
              <span className="text-muted-foreground">{t("Profit / ROI", "Sigurna dobit")}</span>
              <strong className={sureRes.isSurebet ? "text-emerald-400" : "text-rose-400"}>
                {sureRes.profitPct > 0 ? "+" : ""}
                {sureRes.profitPct}% ({sureRes.guaranteedProfit > 0 ? "+" : ""}
                {sureRes.guaranteedProfit.toFixed(2)} €)
              </strong>
            </div>
            <div className="grid grid-cols-2 gap-2 text-center">
              {["A", "B"].map((lbl, idx) => (
                <div key={lbl} className="rounded-lg bg-background/50 border border-border/60 p-2">
                  <div className="text-[10px] text-muted-foreground">
                    {t("Stake", "Ulog")} {lbl}
                  </div>
                  <div className="font-black text-foreground">
                    {sureRes.stakes[idx]?.toFixed(2)} €
                  </div>
                  <div className="text-[10px] text-primary">
                    {t("Payout", "Isplata")}: {sureRes.payouts[idx]?.toFixed(2)} €
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function XgCoreTab({ lang = "hr" }: { lang?: "hr" | "en" }) {
  const t = (en: string, hr: string) => (lang === "hr" ? hr : en);
  const todayZagreb = useMemo(() => formatZagrebDate(new Date()), []);
  const yesterdayZagreb = useMemo(() => addDaysYmd(todayZagreb, -1), [todayZagreb]);
  const tomorrowZagreb = useMemo(() => addDaysYmd(todayZagreb, 1), [todayZagreb]);

  const [selectedDate, setSelectedDate] = useState<string>(tomorrowZagreb);
  const [subView, setSubView] = useState<XgSubView>("predictions");
  const [data, setData] = useState<XgCoreDailyResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeMatch, setActiveMatch] = useState<XgCoreMatchAnalysis | null>(null);

  // Quick regime / anomaly filter for Predictions view
  const [quickFilter, setQuickFilter] = useState<"all" | GoalRegimeKind | "anomaly" | "value">(
    "all",
  );

  // Prediction Manager filters
  const [pmLeague, setPmLeague] = useState("all");
  const [pmScore, setPmScore] = useState("all");
  const [pmMinProb, setPmMinProb] = useState(0);
  const [pmOnlyValue, setPmOnlyValue] = useState(false);
  const [pmSort, setPmSort] = useState<"value" | "prob" | "time">("value");

  // Bankroll (€) persisted locally
  const [bankroll, setBankroll] = useState<number>(500);
  useEffect(() => {
    try {
      const saved = Number(localStorage.getItem(BANKROLL_STORAGE_KEY));
      if (Number.isFinite(saved) && saved >= 10) setBankroll(saved);
    } catch {
      // Ignore
    }
  }, []);

  const updateBankroll = (val: number) => {
    const clean = Math.max(10, Math.min(1_000_000, val));
    setBankroll(clean);
    try {
      localStorage.setItem(BANKROLL_STORAGE_KEY, String(clean));
    } catch {
      // Ignore
    }
  };

  const loadDay = useCallback(
    async (dateYmd: string, forceRefresh = false) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetchXgCoreDaily({ dateZagreb: dateYmd, forceRefresh });
        setData(res);
      } catch (e) {
        setError(
          e instanceof Error
            ? e.message
            : lang === "hr"
              ? "Greška pri dohvaćanju xG Core analiza."
              : "Failed to load xG Core analyses.",
        );
      } finally {
        setLoading(false);
      }
    },
    [lang],
  );

  useEffect(() => {
    void loadDay(selectedDate, false);
  }, [selectedDate, loadDay]);

  const uniqueScores = useMemo(() => {
    const s = new Set<string>();
    for (const m of data?.matches ?? []) s.add(m.matrix.topScore.score);
    return Array.from(s).sort();
  }, [data]);

  const managerMatches = useMemo(() => {
    const list = (data?.matches ?? []).filter((m) => {
      if (pmLeague !== "all" && m.leagueSlug !== pmLeague) return false;
      if (pmScore !== "all" && m.matrix.topScore.score !== pmScore) return false;
      if (pmOnlyValue && !m.bestValueBet) return false;
      const topP = m.bestValueBet ? m.bestValueBet.modelProb * 100 : m.matrix.topScore.prob * 100;
      if (pmMinProb > 0 && topP < pmMinProb) return false;
      return true;
    });
    return [...list].sort((a, b) => {
      if (pmSort === "value") {
        return (b.bestValueBet?.edgePct ?? -99) - (a.bestValueBet?.edgePct ?? -99);
      }
      if (pmSort === "prob") {
        return b.matrix.topScore.prob - a.matrix.topScore.prob;
      }
      return new Date(a.kickoffIso).getTime() - new Date(b.kickoffIso).getTime();
    });
  }, [data, pmLeague, pmScore, pmMinProb, pmOnlyValue, pmSort]);

  const valueMatches = useMemo(
    () =>
      (data?.matches ?? [])
        .filter((m) => m.bestValueBet !== null)
        .sort((a, b) => (b.bestValueBet?.edgePct ?? 0) - (a.bestValueBet?.edgePct ?? 0)),
    [data],
  );

  const predictionCounts = useMemo(() => {
    const all = data?.matches ?? [];
    return {
      all: all.length,
      goalfest: all.filter((m) => m.goalRegime.kind === "goalfest").length,
      low: all.filter((m) => m.goalRegime.kind === "low").length,
      anomaly: all.filter((m) => m.anomalies.length > 0).length,
      value: all.filter((m) => m.bestValueBet !== null).length,
    };
  }, [data]);

  const filteredPredictions = useMemo(() => {
    const all = data?.matches ?? [];
    if (quickFilter === "all") return all;
    if (quickFilter === "anomaly") return all.filter((m) => m.anomalies.length > 0);
    if (quickFilter === "value") return all.filter((m) => m.bestValueBet !== null);
    return all.filter((m) => m.goalRegime.kind === quickFilter);
  }, [data, quickFilter]);

  return (
    <section className="panel tab-panel space-y-4">
      <div className="panel-heading flex-wrap gap-3">
        <div>
          <h2 className="flex items-center gap-2">
            <Sparkles size={20} className="text-primary" />
            <span>xG Core</span>
            <span className="rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-black text-emerald-400">
              {t("ALL PREMIUM FREE", "SVE PREMIUM BESPLATNO")}
            </span>
          </h2>
          <p>
            {t(
              "4-step weighted xG + Dixon-Coles Poisson exact score engine, live human factor controls, Value Bets (1–5% stake), Prediction Manager, Streaks & ROI, and free Pro Calculators.",
              "4-koraka ponderirani xG + Dixon-Coles Poisson sustav točnih rezultata, ljudski faktor uživo, Value Betovi (1–5% ulog), Prediction Manager, Serije & ROI i besplatni kalkulatori.",
            )}
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadDay(selectedDate, true)}
          disabled={loading}
          className="rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-bold text-foreground hover:border-primary/50 inline-flex items-center gap-1.5 disabled:opacity-50"
        >
          <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
          {t("Refresh", "Osvježi")}
        </button>
      </div>

      {/* Sub-navigation (all free & unlocked) */}
      <div className="flex flex-wrap items-center gap-1.5">
        {(
          [
            {
              id: "predictions",
              hr: "Predikcije",
              en: "Predictions",
              icon: <Activity size={14} />,
            },
            {
              id: "manager",
              hr: "Prediction Manager",
              en: "Prediction Manager",
              icon: <Filter size={14} />,
            },
            {
              id: "bankroll",
              hr: `Value Plan (${valueMatches.length})`,
              en: `Value Plan (${valueMatches.length})`,
              icon: <Wallet size={14} />,
            },
            { id: "streaks", hr: "Serije & ROI", en: "Streaks & ROI", icon: <Flame size={14} /> },
            {
              id: "calculators",
              hr: "Kalkulatori",
              en: "Calculators",
              icon: <Calculator size={14} />,
            },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setSubView(tab.id)}
            className={`shrink-0 inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-bold transition ${
              subView === tab.id
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-card/80 text-muted-foreground hover:text-foreground hover:border-primary/40"
            }`}
          >
            {tab.icon}
            {lang === "hr" ? tab.hr : tab.en}
          </button>
        ))}
      </div>

      {/* Date bar (hidden on Calculators) */}
      {subView !== "calculators" && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-border bg-card/70 p-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { date: yesterdayZagreb, label: t("Yesterday", "Jučer") },
              { date: todayZagreb, label: t("Today", "Danas") },
              { date: tomorrowZagreb, label: t("Tomorrow", "Sutra") },
            ].map((b) => (
              <button
                key={b.date}
                type="button"
                onClick={() => setSelectedDate(b.date)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-bold transition ${
                  selectedDate === b.date
                    ? "border-primary bg-primary/20 text-primary"
                    : "border-border bg-background/60 text-muted-foreground hover:text-foreground"
                }`}
              >
                {b.label}
                <span className="ml-1.5 opacity-70 hidden sm:inline">
                  {formatDayShort(b.date, lang)}
                </span>
              </button>
            ))}
            <label className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background/60 px-2.5 py-1.5 text-xs font-semibold text-foreground">
              <Calendar size={13} className="text-primary" />
              <input
                type="date"
                min={XG_CORE_MIN_DATE}
                value={selectedDate}
                onChange={(e) => {
                  if (e.target.value && e.target.value >= XG_CORE_MIN_DATE) {
                    setSelectedDate(e.target.value);
                  }
                }}
                className="bg-transparent outline-none text-foreground"
              />
            </label>
          </div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <ShieldCheck size={14} className="text-emerald-400" />
            <span>
              {data
                ? `${data.matches.length} ${t("matches", "utakmica")} · ${data.valueCount} Value Bet`
                : t("Loading...", "Učitavanje...")}
            </span>
          </div>
        </div>
      )}

      {data && subView !== "calculators" && (
        <div className="rounded-xl border border-sky-500/25 bg-sky-500/8 px-3.5 py-2 text-xs text-sky-100/90 flex items-start gap-2">
          <Info size={14} className="text-sky-400 shrink-0 mt-0.5" />
          <span>{lang === "hr" ? data.dataNoteHr : data.dataNoteEn}</span>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-sm text-rose-300">
          {error}
        </div>
      )}

      {subView === "calculators" ? (
        <BuiltInCalculators lang={lang} />
      ) : loading && !data ? (
        <div className="rounded-xl border border-border bg-card/60 p-10 text-center text-sm text-muted-foreground">
          <RefreshCw size={22} className="mx-auto mb-2 animate-spin text-primary" />
          {t(
            "Running 4-step xG Core analysis on real ESPN matches...",
            "Pokrećem 4-koraka xG Core analizu na stvarnim ESPN utakmicama...",
          )}
        </div>
      ) : subView === "streaks" ? (
        <div className="space-y-3">
          <div className="text-xs text-muted-foreground">
            {t(
              `Active streaks & flat-1u ROI scanned across ${data?.historyGamesScanned ?? 0} real completed matches.`,
              `Aktivne serije i ROI (ulog 1 jedinica) skenirani na ${data?.historyGamesScanned ?? 0} stvarnih odigranih utakmica.`,
            )}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {(data?.streaks ?? []).map((st, idx) => (
              <div
                key={`${st.teamName}-${st.kind}-${idx}`}
                className="rounded-xl border border-border bg-card/80 p-3.5 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[10px] font-semibold text-primary truncate">
                      {st.leagueName}
                    </div>
                    <div className="text-sm font-black text-foreground truncate">{st.teamName}</div>
                  </div>
                  <span className="shrink-0 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-xs font-black text-amber-400">
                    {st.length}×
                  </span>
                </div>
                <div className="text-xs font-bold text-foreground/90">
                  {lang === "hr" ? st.labelHr : st.labelEn}
                </div>
                <div className="flex flex-wrap gap-1 text-[10px]">
                  {st.recentScores.map((sc, i) => (
                    <span
                      key={i}
                      className="rounded bg-background/70 border border-border/60 px-1.5 py-0.5 font-mono text-foreground/80"
                    >
                      {sc}
                    </span>
                  ))}
                </div>
                {st.roiPct !== null && (
                  <div className="text-[11px] pt-1 border-t border-border/50 flex justify-between">
                    <span className="text-muted-foreground">
                      {t("Team Win ROI", "ROI pobjeda")}
                    </span>
                    <strong className={st.roiPct >= 0 ? "text-emerald-400" : "text-rose-400"}>
                      {st.roiPct > 0 ? "+" : ""}
                      {st.roiPct}%
                    </strong>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      ) : subView === "bankroll" ? (
        <div className="space-y-4">
          <div className="rounded-xl border border-border bg-card/80 p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-sm font-black text-foreground">
                {t("Single-Bet Bankroll Plan (1–5%)", "Single-Bet Plan Banke (1–5% po paru)")}
              </div>
              <p className="text-xs text-muted-foreground">
                {t(
                  "All qualifying Value Bets (edge ≥ +5%) sized with capped Quarter-Kelly staking.",
                  "Svi Value Betovi (prednost modela ≥ +5%) uz preporučeni ulog 1–5% banke umjesto rizičnih kombinacija.",
                )}
              </p>
            </div>
            <label className="inline-flex items-center gap-2 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-bold text-foreground">
              <Wallet size={14} className="text-primary" />
              <span>{t("Bankroll:", "Banka:")}</span>
              <input
                type="number"
                min={10}
                step={50}
                value={bankroll}
                onChange={(e) => updateBankroll(Number(e.target.value) || 100)}
                className="w-24 bg-transparent outline-none text-primary font-black"
              />
              <span>€</span>
            </label>
          </div>

          {valueMatches.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
              {t(
                "No matches hit the ≥ +5% Value threshold for this date.",
                "Nema utakmica s prednošću modela ≥ +5% na odabrani datum.",
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {valueMatches.map((m) => {
                const vb = m.bestValueBet!;
                const stakeEur = (bankroll * vb.recommendedStakePct) / 100;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setActiveMatch(m)}
                    className="text-left rounded-xl border border-emerald-500/35 bg-card/80 p-4 hover:border-emerald-400 transition space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-[10px] text-primary font-semibold">
                          {m.leagueName} · {formatTimeZagreb(m.kickoffIso)}
                        </div>
                        <div className="font-black text-foreground">
                          {m.homeTeamName} – {m.awayTeamName}
                        </div>
                      </div>
                      <span className="rounded-md bg-emerald-500/20 border border-emerald-500/40 px-2 py-0.5 text-xs font-black text-emerald-400">
                        +{vb.edgePct}%
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs rounded-lg bg-background/60 border border-border/60 px-3 py-2">
                      <div>
                        <strong className="text-foreground">
                          {lang === "hr" ? vb.labelHr : vb.labelEn}
                        </strong>{" "}
                        <span className="text-muted-foreground">
                          @{vb.bookOdd?.toFixed(2)} ({t("fair", "fer")} {vb.fairOdd.toFixed(2)})
                        </span>
                      </div>
                      <div className="font-black text-emerald-400">
                        {vb.recommendedStakePct}% = {stakeEur.toFixed(2)} €
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {/* Prediction Manager filters (shown on manager view) */}
          {subView === "manager" && (
            <div className="rounded-xl border border-border bg-card/70 p-3 flex flex-wrap items-center gap-2 text-xs">
              <select
                value={pmLeague}
                onChange={(e) => setPmLeague(e.target.value)}
                className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs text-foreground"
              >
                <option value="all">{t("All leagues", "Sve lige")}</option>
                {(data?.leagues ?? []).map((lg) => (
                  <option key={lg.slug} value={lg.slug}>
                    {lg.name} ({lg.count})
                  </option>
                ))}
              </select>
              <select
                value={pmScore}
                onChange={(e) => setPmScore(e.target.value)}
                className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs text-foreground"
              >
                <option value="all">{t("Any exact score", "Svi rezultati")}</option>
                {uniqueScores.map((sc) => (
                  <option key={sc} value={sc}>
                    {sc}
                  </option>
                ))}
              </select>
              <select
                value={String(pmMinProb)}
                onChange={(e) => setPmMinProb(Number(e.target.value))}
                className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs text-foreground"
              >
                <option value="0">{t("Any probability", "Sve vjerojatnosti")}</option>
                <option value="12">&gt; 12%</option>
                <option value="45">&gt; 45%</option>
                <option value="60">&gt; 60%</option>
              </select>
              <select
                value={pmSort}
                onChange={(e) => setPmSort(e.target.value as "value" | "prob" | "time")}
                className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs text-foreground"
              >
                <option value="value">{t("Sort: Best Value %", "Sort: Najveći Value %")}</option>
                <option value="prob">{t("Sort: Top Score %", "Sort: Najveća šansa %")}</option>
                <option value="time">{t("Sort: Kickoff time", "Sort: Vrijeme")}</option>
              </select>
              <button
                type="button"
                onClick={() => setPmOnlyValue((v) => !v)}
                className={`rounded-lg border px-2.5 py-1.5 font-bold transition ${
                  pmOnlyValue
                    ? "border-emerald-500/50 bg-emerald-500/20 text-emerald-400"
                    : "border-border bg-background text-muted-foreground hover:text-foreground"
                }`}
              >
                <TrendingUp size={12} className="inline mr-1" />
                {t("Value Bet only", "Samo Value Bet")}
              </button>
            </div>
          )}

          {/* Quick Goal Regime & Anomaly filter pills on Predictions view */}
          {subView === "predictions" && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {(
                [
                  {
                    id: "all",
                    hr: `Sve (${predictionCounts.all})`,
                    en: `All (${predictionCounts.all})`,
                  },
                  {
                    id: "goalfest",
                    hr: `Golijade (${predictionCounts.goalfest})`,
                    en: `Goal-fests (${predictionCounts.goalfest})`,
                  },
                  {
                    id: "low",
                    hr: `Tvrdo 0–2 (${predictionCounts.low})`,
                    en: `Low 0–2 (${predictionCounts.low})`,
                  },
                  {
                    id: "anomaly",
                    hr: `Anomalije (${predictionCounts.anomaly})`,
                    en: `Anomalies (${predictionCounts.anomaly})`,
                  },
                  {
                    id: "value",
                    hr: `Value Bet (${predictionCounts.value})`,
                    en: `Value Bet (${predictionCounts.value})`,
                  },
                ] as const
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setQuickFilter(pill.id)}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-bold transition ${
                    quickFilter === pill.id
                      ? pill.id === "goalfest"
                        ? "border-rose-500/50 bg-rose-500/20 text-rose-300"
                        : pill.id === "anomaly"
                          ? "border-amber-500/50 bg-amber-500/20 text-amber-300"
                          : pill.id === "low"
                            ? "border-sky-500/50 bg-sky-500/20 text-sky-300"
                            : "border-primary bg-primary/20 text-primary"
                      : "border-border bg-card/70 text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {lang === "hr" ? pill.hr : pill.en}
                </button>
              ))}
            </div>
          )}

          {/* Matches Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {(subView === "manager" ? managerMatches : filteredPredictions).map((m) => (
              <article
                key={m.id}
                onClick={() => setActiveMatch(m)}
                className="cursor-pointer rounded-xl border border-border bg-card/80 p-4 hover:border-primary/50 transition flex flex-col gap-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold text-primary">
                      <span className="truncate">
                        {m.leagueName} · {formatTimeZagreb(m.kickoffIso)}
                        {m.statusKind === "finished" && m.scoreHome !== null
                          ? ` · FT ${m.scoreHome}:${m.scoreAway}`
                          : m.statusKind === "live" && m.scoreHome !== null
                            ? ` · UŽIVO ${m.scoreHome}:${m.scoreAway}`
                            : ""}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[9px] font-black ${
                          m.goalRegime.kind === "goalfest"
                            ? "bg-rose-500/20 text-rose-300"
                            : m.goalRegime.kind === "open"
                              ? "bg-amber-500/20 text-amber-300"
                              : m.goalRegime.kind === "low"
                                ? "bg-sky-500/20 text-sky-300"
                                : "bg-muted text-muted-foreground"
                        }`}
                      >
                        {lang === "hr" ? m.goalRegime.labelHr : m.goalRegime.labelEn}
                      </span>
                    </div>
                    <h3 className="text-sm sm:text-base font-black text-foreground leading-snug mt-0.5">
                      {m.homeTeamName} <span className="font-normal text-muted-foreground">–</span>{" "}
                      {m.awayTeamName}
                    </h3>
                  </div>

                  {/* Exact Score Scenario badge */}
                  <div className="shrink-0 rounded-xl border border-border bg-background/60 px-2.5 py-1.5 text-center min-w-[74px]">
                    <div className="text-[9px] uppercase font-bold text-muted-foreground">
                      {t("Score", "Točan rez.")}
                    </div>
                    <div className="text-lg font-black text-primary leading-tight">
                      {m.matrix.topScore.score}
                    </div>
                    <div className="text-[9px] font-semibold text-muted-foreground">
                      {(m.matrix.topScore.prob * 100).toFixed(0)}%{" "}
                      {m.scoreAdvice.alternativeScore
                        ? `· ${m.scoreAdvice.alternativeScore.score}`
                        : ""}
                    </div>
                  </div>
                </div>

                {/* ONE UNMISTAKABLE RECOMMENDED PICK */}
                <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[9px] font-black uppercase tracking-wider text-emerald-400">
                        {t("MAIN PICK", "GLAVNI TIP")}
                      </span>
                      <span className="text-[9px] font-bold text-muted-foreground">
                        ·{" "}
                        {m.primaryPick.confidence === "high"
                          ? t("High", "Visoka sig.")
                          : m.primaryPick.confidence === "medium"
                            ? t("Medium", "Srednja sig.")
                            : t("Caution", "Oprez")}
                      </span>
                    </div>
                    <div className="text-sm font-black text-foreground truncate">
                      {lang === "hr" ? m.primaryPick.labelHr : m.primaryPick.labelEn}
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="text-base font-black text-emerald-400 leading-none">
                      {Math.round(m.primaryPick.prob * 100)}%
                    </div>
                    <div className="text-[9px] text-muted-foreground">
                      {t("fair", "fer")} {m.primaryPick.fairOdd.toFixed(2)}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-4 gap-1.5 text-center text-[11px]">
                  <div className="rounded-lg bg-background/50 border border-border/60 py-1.5">
                    <div className="text-[9px] text-muted-foreground">
                      xG ({m.matrix.expectedTotal.toFixed(1)})
                    </div>
                    <div className="font-bold text-foreground">
                      {m.matrix.lambdaHome.toFixed(1)}–{m.matrix.lambdaAway.toFixed(1)}
                    </div>
                  </div>
                  <div className="rounded-lg bg-background/50 border border-border/60 py-1.5">
                    <div className="text-[9px] text-muted-foreground">1 / X / 2</div>
                    <div className="font-bold text-foreground">
                      {Math.round(m.matrix.homeWin * 100)}/{Math.round(m.matrix.draw * 100)}/
                      {Math.round(m.matrix.awayWin * 100)}
                    </div>
                  </div>
                  <div className="rounded-lg bg-background/50 border border-border/60 py-1.5">
                    <div className="text-[9px] text-muted-foreground">
                      {m.odds.overLine === 3.5 ? "O3.5" : m.odds.overLine === 1.5 ? "O1.5" : "O2.5"}
                    </div>
                    <div className="font-bold text-foreground">
                      {Math.round(
                        (m.odds.overLine === 3.5
                          ? m.matrix.over35
                          : m.odds.overLine === 1.5
                            ? m.matrix.over15
                            : m.matrix.over25) * 100,
                      )}
                      %
                    </div>
                  </div>
                  <div className="rounded-lg bg-background/50 border border-border/60 py-1.5">
                    <div className="text-[9px] text-muted-foreground">BTTS</div>
                    <div className="font-bold text-foreground">
                      {Math.round(m.matrix.bttsYes * 100)}%
                    </div>
                  </div>
                </div>

                {/* Clear Anomalies & Exact-Score Risk Strip */}
                <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px] pt-1 border-t border-border/50">
                  <div className="flex flex-wrap items-center gap-1 min-w-0">
                    {m.anomalies.length > 0 ? (
                      m.anomalies.slice(0, 2).map((an, idx) => (
                        <span
                          key={`${an.kind}-${idx}`}
                          className={`rounded px-1.5 py-0.5 font-black inline-flex items-center gap-1 ${
                            an.severity === "high"
                              ? "bg-rose-500/20 text-rose-300"
                              : "bg-amber-500/18 text-amber-300"
                          }`}
                        >
                          <AlertTriangle size={10} />
                          {lang === "hr" ? an.badgeHr : an.badgeEn}
                        </span>
                      ))
                    ) : (
                      <span className="text-muted-foreground">
                        {lang === "hr" ? m.goalRegime.rangeHr : m.goalRegime.rangeEn} ·{" "}
                        {lang === "hr" ? m.scoreAdvice.labelHr : m.scoreAdvice.labelEn}
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] font-bold text-primary shrink-0">
                    {t("Details →", "Detalji →")}
                  </span>
                </div>
              </article>
            ))}
          </div>
        </div>
      )}

      {activeMatch && (
        <MatchDetailModal match={activeMatch} lang={lang} onClose={() => setActiveMatch(null)} />
      )}
    </section>
  );
}
