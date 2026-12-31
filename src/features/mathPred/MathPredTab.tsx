import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowDownRight,
  ArrowUpRight,
  Calendar,
  CheckCircle2,
  Filter,
  Info,
  Minus,
  RefreshCw,
  TrendingUp,
  X,
  XCircle,
} from "lucide-react";
import { fetchMathPredDaily } from "./api";
import { MATH_PRED_MIN_DATE, addDaysYmd, formatZagrebDate } from "./model/mathEngine";
import {
  ALL_HTFT_CODES,
  type MarketPick,
  type MatchStatusKind,
  type MathMarket,
  type MathPredDailyResponse,
  type MathPredMatchRow,
} from "./model/types";

const MARKET_TABS: Array<{ id: MathMarket; hr: string; en: string }> = [
  { id: "htft", hr: "HT / FT", en: "HT / FT" },
  { id: "1x2", hr: "1X2", en: "1X2" },
  { id: "ou25", hr: "Zbroj golova (O/U)", en: "Over / Under 2.5" },
  { id: "btts", hr: "Oba daju (BTTS)", en: "BTTS" },
  { id: "ah", hr: "Azijski hendikep", en: "Asian Handicap" },
  { id: "exact", hr: "Točan rezultat", en: "Exact Score" },
  { id: "corners", hr: "Korneri", en: "Corners" },
  { id: "cards", hr: "Kartoni", en: "Cards" },
];

const OUTCOME_FILTERS: Partial<Record<MathMarket, readonly string[]>> = {
  htft: ALL_HTFT_CODES,
  "1x2": ["1", "X", "2"],
  ou25: ["O2.5", "U2.5"],
  btts: ["BTTS+", "BTTS-"],
  ah: ["-1.5", "-0.5", "+0.5", "+1.5"],
  corners: ["O9.5", "U9.5"],
  cards: ["O3.5", "U3.5"],
};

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

function WinRateBadge({
  pick,
  lang,
  onClick,
}: {
  pick: MarketPick;
  lang: "hr" | "en";
  onClick: () => void;
}) {
  const wr = pick.winRate;
  if (wr.sampleSize === 0) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="inline-flex items-center gap-1 rounded-md border border-border/70 bg-background/50 px-2 py-0.5 text-[11px] font-medium text-muted-foreground hover:border-primary/40"
        title={lang === "hr" ? wr.usedPoolLabelHr : wr.usedPoolLabelEn}
      >
        <Minus size={11} />
        {lang === "hr" ? "Model" : "Model"}
      </button>
    );
  }
  const pct = Math.round(wr.winRate * 100);
  const cls =
    wr.direction === "up"
      ? "border-emerald-500/35 bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25"
      : wr.direction === "down"
        ? "border-rose-500/35 bg-rose-500/15 text-rose-400 hover:bg-rose-500/25"
        : "border-border bg-muted/60 text-foreground/80 hover:border-primary/40";
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex items-center gap-0.5 rounded-md border px-2 py-0.5 text-xs font-extrabold transition ${cls}`}
      title={`${wr.hits}/${wr.sampleSize} (${wr.deltaPct > 0 ? "+" : ""}${wr.deltaPct}%)`}
    >
      <span>{pct}%</span>
      {wr.direction === "up" ? (
        <ArrowUpRight size={13} />
      ) : wr.direction === "down" ? (
        <ArrowDownRight size={13} />
      ) : (
        <Minus size={12} />
      )}
    </button>
  );
}

function FormDots({ form }: { form: string }) {
  if (!form) return null;
  return (
    <span className="inline-flex items-center gap-0.5">
      {form
        .slice(-5)
        .split("")
        .map((c, idx) => {
          const ch = c.toUpperCase();
          const bg =
            ch === "W"
              ? "bg-emerald-500/80 text-white"
              : ch === "D"
                ? "bg-amber-500/80 text-white"
                : ch === "L"
                  ? "bg-rose-500/80 text-white"
                  : "bg-muted text-muted-foreground";
          return (
            <span
              key={idx}
              className={`inline-flex h-4 w-4 items-center justify-center rounded text-[9px] font-bold ${bg}`}
            >
              {ch}
            </span>
          );
        })}
    </span>
  );
}

function WinRateModal({
  row,
  market,
  lang,
  onClose,
}: {
  row: MathPredMatchRow;
  market: MathMarket;
  lang: "hr" | "en";
  onClose: () => void;
}) {
  const t = (en: string, hr: string) => (lang === "hr" ? hr : en);
  const pick = row.markets[market];
  const wr = pick.winRate;
  const impliedPct = Math.round(wr.impliedProb * 100);
  const wrPct = Math.round(wr.winRate * 100);
  const htftOptions = row.markets.htft.options;

  const content = (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 p-3 sm:p-5 backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border border-border bg-background p-4 sm:p-5 shadow-2xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-border/70 pb-3">
          <div className="min-w-0">
            <div className="text-[11px] font-semibold text-primary">
              {row.leagueName} · {formatDayShort(row.dateZagreb, lang)}{" "}
              {formatTimeZagreb(row.kickoffIso)}
            </div>
            <h3 className="text-base sm:text-lg font-black text-foreground mt-0.5">
              {row.homeTeamName} <span className="font-normal text-muted-foreground">vs</span>{" "}
              {row.awayTeamName}
            </h3>
            {row.statusKind !== "planned" && row.scoreHome !== null && row.scoreAway !== null && (
              <div className="text-xs text-muted-foreground mt-0.5">
                {t("Score", "Rezultat")}:{" "}
                <strong className="text-foreground">
                  {row.scoreHome}:{row.scoreAway}
                </strong>
                {row.htHome !== null && row.htAway !== null
                  ? ` (${t("HT", "Pol.")} ${row.htHome}:${row.htAway}${row.actualHtFt ? ` → ${row.actualHtFt}` : ""})`
                  : ""}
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

        {/* Ratingbet-style WinRate comparison banner */}
        <div className="rounded-xl border border-primary/25 bg-primary/8 p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-[11px] uppercase tracking-wide text-muted-foreground">
                {t("Selected Math Tip", "Odabrani matematički tip")}
              </div>
              <div className="text-xl font-black text-foreground">
                {lang === "hr" ? pick.labelHr : pick.labelEn}
              </div>
            </div>
            <div className="flex items-center gap-3">
              <div className="text-right">
                <div className="text-[10px] text-muted-foreground">Chance</div>
                <div className="text-lg font-black text-primary">
                  {Math.round(pick.probability * 100)}%
                </div>
              </div>
              <div className="text-right">
                <div className="text-[10px] text-muted-foreground">
                  {pick.oddIsMarket ? t("Book odd", "Tečaj") : t("Fair odd", "Fer tečaj")}
                </div>
                <div className="text-lg font-black text-foreground">{pick.odd.toFixed(2)}</div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 text-center pt-1 border-t border-border/50">
            <div className="rounded-lg bg-background/60 p-2">
              <div className="text-[10px] text-muted-foreground">
                {t("Odd implies", "Tečaj implicira")}
              </div>
              <div className="text-sm font-extrabold text-foreground">{impliedPct}%</div>
            </div>
            <div className="rounded-lg bg-background/60 p-2">
              <div className="text-[10px] text-muted-foreground">Tip WinRate</div>
              <div
                className={`text-sm font-extrabold inline-flex items-center gap-0.5 ${
                  wr.sampleSize === 0
                    ? "text-muted-foreground"
                    : wr.direction === "up"
                      ? "text-emerald-400"
                      : wr.direction === "down"
                        ? "text-rose-400"
                        : "text-foreground"
                }`}
              >
                {wr.sampleSize > 0 ? `${wrPct}%` : "—"}
                {wr.sampleSize > 0 && wr.direction === "up" && <ArrowUpRight size={14} />}
                {wr.sampleSize > 0 && wr.direction === "down" && <ArrowDownRight size={14} />}
              </div>
            </div>
            <div className="rounded-lg bg-background/60 p-2">
              <div className="text-[10px] text-muted-foreground">{t("Diff vs odd", "Razlika")}</div>
              <div
                className={`text-sm font-extrabold ${
                  wr.sampleSize === 0
                    ? "text-muted-foreground"
                    : wr.deltaPct > 0
                      ? "text-emerald-400"
                      : wr.deltaPct < 0
                        ? "text-rose-400"
                        : "text-foreground"
                }`}
              >
                {wr.sampleSize > 0 ? `${wr.deltaPct > 0 ? "+" : ""}${wr.deltaPct}%` : "—"}
              </div>
            </div>
          </div>

          <p className="text-xs text-muted-foreground leading-relaxed">
            {wr.sampleSize > 0
              ? t(
                  `Based on ${wr.hits}/${wr.sampleSize} similar real completed matches (odds ${wr.oddBucketMin}–${wr.oddBucketMax}). ${wr.direction === "up" ? "Historical success exceeds implied odd probability (positive value)." : wr.direction === "down" ? "Historical success lags behind implied odd probability (caution)." : "Roughly aligned with implied probability."}`,
                  `Na temelju ${wr.hits}/${wr.sampleSize} stvarnih odigranih utakmica sličnih tečajeva (${wr.oddBucketMin}–${wr.oddBucketMax}). ${wr.direction === "up" ? "Stvarna uspješnost je veća od implied vjerojatnosti tečaja (statistička vrijednost ↑)." : wr.direction === "down" ? "Stvarna uspješnost je manja od očekivanja tečaja (oprez ↓)." : "Rezultat je približno usklađen s tečajem."}`,
                )
              : lang === "hr"
                ? wr.usedPoolLabelHr
                : wr.usedPoolLabelEn}
          </p>
        </div>

        {/* 1H / 2H Expected Goals */}
        <div className="grid grid-cols-3 gap-2 text-center text-xs">
          <div className="rounded-lg border border-border/70 bg-background/40 p-2.5">
            <div className="text-[10px] text-muted-foreground">
              {t("1st Half xG", "1. pol. xG")}
            </div>
            <div className="font-bold text-foreground mt-0.5">
              {row.lambda1HHome.toFixed(2)} – {row.lambda1HAway.toFixed(2)}
            </div>
          </div>
          <div className="rounded-lg border border-border/70 bg-background/40 p-2.5">
            <div className="text-[10px] text-muted-foreground">
              {t("2nd Half xG", "2. pol. xG")}
            </div>
            <div className="font-bold text-foreground mt-0.5">
              {row.lambda2HHome.toFixed(2)} – {row.lambda2HAway.toFixed(2)}
            </div>
          </div>
          <div className="rounded-lg border border-border/70 bg-background/40 p-2.5">
            <div className="text-[10px] text-muted-foreground">{t("Total xG", "Ukupni xG")}</div>
            <div className="font-bold text-primary mt-0.5">
              {row.lambdaHome.toFixed(2)} – {row.lambdaAway.toFixed(2)}
            </div>
          </div>
        </div>

        {/* Full 9-way HT/FT grid */}
        <div className="space-y-1.5">
          <div className="text-xs font-bold text-foreground">
            {t("All 9 HT / FT probabilities", "Svih 9 HT / FT kombinacija")}
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {htftOptions.map((opt) => {
              const isBest = opt.code === row.markets.htft.code;
              return (
                <div
                  key={opt.code}
                  className={`rounded-lg border px-2.5 py-2 text-center text-xs ${
                    isBest
                      ? "border-primary/60 bg-primary/15 text-foreground font-extrabold"
                      : "border-border/70 bg-background/40 text-muted-foreground"
                  }`}
                >
                  <div className="font-bold text-foreground">{opt.code}</div>
                  <div className={isBest ? "text-primary font-black" : "text-foreground/80"}>
                    {Math.round(opt.prob * 100)}%
                  </div>
                  <div className="text-[10px] opacity-75">@{opt.odd.toFixed(2)}</div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Quick cross-market snapshot */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
          {(["1x2", "ou25", "btts", "exact"] as const).map((mk) => {
            const p = row.markets[mk];
            return (
              <div key={mk} className="rounded-lg border border-border/60 bg-background/40 p-2">
                <div className="text-[10px] uppercase text-muted-foreground">{mk}</div>
                <div className="font-bold text-foreground truncate">
                  {lang === "hr" ? p.labelHr : p.labelEn}
                </div>
                <div className="text-[11px] text-primary font-semibold">
                  {Math.round(p.probability * 100)}% · @{p.odd.toFixed(2)}
                </div>
              </div>
            );
          })}
        </div>

        {/* Real Historical Sample List */}
        {wr.recentMatches.length > 0 && (
          <div className="space-y-2">
            <div className="text-xs font-bold text-foreground">
              {t(
                `Real historical sample (${wr.hits}/${wr.sampleSize} hit)`,
                `Stvarne povijesne utakmice u WinRate uzorku (${wr.hits}/${wr.sampleSize} prošlo)`,
              )}
            </div>
            <div className="divide-y divide-border/60 rounded-xl border border-border/70 bg-background/40 max-h-56 overflow-y-auto">
              {wr.recentMatches.map((m) => (
                <div
                  key={m.eventId}
                  className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-semibold text-foreground">
                      {m.homeTeamName} – {m.awayTeamName}
                    </div>
                    <div className="text-[10px] text-muted-foreground truncate">
                      {formatDayShort(m.dateZagreb, lang)} · {m.leagueName} · {m.scoreLabel}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[11px] text-muted-foreground">@{m.odd.toFixed(2)}</span>
                    <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-bold text-foreground">
                      {m.actualCode}
                    </span>
                    {m.hit ? (
                      <CheckCircle2 size={15} className="text-emerald-400" />
                    ) : (
                      <XCircle size={15} className="text-rose-400" />
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );

  if (typeof document === "undefined") return null;
  return createPortal(content, document.body);
}

export function MathPredTab({ lang = "hr" }: { lang?: "hr" | "en" }) {
  const t = (en: string, hr: string) => (lang === "hr" ? hr : en);
  const todayZagreb = useMemo(() => formatZagrebDate(new Date()), []);
  const yesterdayZagreb = useMemo(() => addDaysYmd(todayZagreb, -1), [todayZagreb]);
  const tomorrowZagreb = useMemo(() => addDaysYmd(todayZagreb, 1), [todayZagreb]);

  const [selectedDate, setSelectedDate] = useState<string>(tomorrowZagreb);
  const [market, setMarket] = useState<MathMarket>("htft");
  const [outcomeFilter, setOutcomeFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | MatchStatusKind>("all");
  const [minProbFilter, setMinProbFilter] = useState<number>(0);
  const [leagueFilter, setLeagueFilter] = useState<string>("all");
  const [onlyValue, setOnlyValue] = useState<boolean>(false);

  const [data, setData] = useState<MathPredDailyResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [modalRow, setModalRow] = useState<MathPredMatchRow | null>(null);

  const loadDay = useCallback(
    async (dateYmd: string, forceRefresh = false) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetchMathPredDaily({ dateZagreb: dateYmd, forceRefresh });
        setData(res);
      } catch (e) {
        setError(
          e instanceof Error
            ? e.message
            : lang === "hr"
              ? "Greška pri dohvaćanju matematičkih predikcija."
              : "Failed to load math predictions.",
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

  useEffect(() => {
    setOutcomeFilter("all");
  }, [market]);

  const filteredMatches = useMemo(() => {
    const list = data?.matches ?? [];
    return list.filter((row) => {
      if (statusFilter !== "all" && row.statusKind !== statusFilter) return false;
      if (leagueFilter !== "all" && row.leagueSlug !== leagueFilter) return false;
      const pick = row.markets[market];
      if (outcomeFilter !== "all" && pick.code !== outcomeFilter) return false;
      if (minProbFilter > 0 && pick.probability * 100 < minProbFilter) return false;
      if (onlyValue && pick.winRate.direction !== "up") return false;
      return true;
    });
  }, [data, statusFilter, leagueFilter, market, outcomeFilter, minProbFilter, onlyValue]);

  const summaryStats = useMemo(() => {
    const total = filteredMatches.length;
    const valueCount = filteredMatches.filter(
      (r) => r.markets[market].winRate.direction === "up",
    ).length;
    const avgProb =
      total > 0
        ? Math.round(
            (filteredMatches.reduce((acc, r) => acc + r.markets[market].probability, 0) / total) *
              100,
          )
        : 0;
    const liveCount = filteredMatches.filter((r) => r.statusKind === "live").length;
    const finishedCount = filteredMatches.filter((r) => r.statusKind === "finished").length;
    return { total, valueCount, avgProb, liveCount, finishedCount };
  }, [filteredMatches, market]);

  const outcomeOptions = OUTCOME_FILTERS[market] ?? [];

  return (
    <section className="panel tab-panel space-y-4">
      {/* Header */}
      <div className="panel-heading flex-wrap gap-3">
        <div>
          <h2 className="flex items-center gap-2">
            <TrendingUp size={20} className="text-primary" />
            {t("Math Predictions & WinRate", "Math Predikcije & WinRate")}
          </h2>
          <p>
            {t(
              "100% free mathematical football predictions (HT/FT, 1X2, O/U, BTTS, AH, Exact, Corners, Cards) with empirical WinRate vs odds.",
              "100% besplatne matematičke nogometne predikcije (HT/FT, 1X2, O/U, BTTS, AH, Točan rezultat, Korneri, Kartoni) sa stvarnim WinRateom.",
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

      {/* Day picker (Jučer / Danas / Sutra) + League */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-border bg-card/70 p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { date: yesterdayZagreb, label: t("Yesterday", "Jučer") },
            { date: todayZagreb, label: t("Today", "Danas") },
            { date: tomorrowZagreb, label: t("Tomorrow", "Sutra") },
          ].map((btn) => (
            <button
              key={btn.date}
              type="button"
              onClick={() => setSelectedDate(btn.date)}
              className={`rounded-lg border px-3 py-1.5 text-xs font-bold transition ${
                selectedDate === btn.date
                  ? "border-primary bg-primary/20 text-primary"
                  : "border-border bg-background/60 text-muted-foreground hover:text-foreground"
              }`}
            >
              {btn.label}
              <span className="ml-1.5 opacity-70 hidden sm:inline">
                {formatDayShort(btn.date, lang)}
              </span>
            </button>
          ))}
          <label className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background/60 px-2.5 py-1.5 text-xs font-semibold text-foreground">
            <Calendar size={13} className="text-primary" />
            <input
              type="date"
              min={MATH_PRED_MIN_DATE}
              value={selectedDate}
              onChange={(e) => {
                if (e.target.value && e.target.value >= MATH_PRED_MIN_DATE) {
                  setSelectedDate(e.target.value);
                }
              }}
              className="bg-transparent outline-none text-foreground"
            />
          </label>
        </div>

        <select
          value={leagueFilter}
          onChange={(e) => setLeagueFilter(e.target.value)}
          className="rounded-lg border border-border bg-background/70 px-3 py-1.5 text-xs font-semibold text-foreground outline-none focus:border-primary max-w-full"
          aria-label={t("Filter by league", "Filtriraj po ligi")}
        >
          <option value="all">
            {t("All leagues", "Sve lige")} ({data?.matches.length ?? 0})
          </option>
          {(data?.leagues ?? []).map((lg) => (
            <option key={lg.slug} value={lg.slug}>
              {lg.name} ({lg.count})
            </option>
          ))}
        </select>
      </div>

      {/* Market Selector Bar (Ratingbet top menu) */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {MARKET_TABS.map((mt) => (
          <button
            key={mt.id}
            type="button"
            onClick={() => setMarket(mt.id)}
            className={`shrink-0 rounded-lg border px-3 py-1.5 text-xs font-bold transition ${
              market === mt.id
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-card/80 text-muted-foreground hover:text-foreground hover:border-primary/40"
            }`}
          >
            {lang === "hr" ? mt.hr : mt.en}
          </button>
        ))}
      </div>

      {/* Filters Panel: Outcome / Status / Probability / Value */}
      <div className="rounded-xl border border-border bg-card/60 p-3 space-y-2.5">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1 font-bold text-foreground/80">
            <Filter size={12} className="text-primary" />
            {t("Status:", "Status:")}
          </span>
          {(
            [
              { id: "all", label: t("All", "Sve") },
              { id: "planned", label: t("Planned only", "Najavljene") },
              { id: "live", label: t("Live only", "U tijeku") },
              { id: "finished", label: t("Finished only", "Završene") },
            ] as const
          ).map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setStatusFilter(s.id)}
              className={`rounded-md border px-2.5 py-1 text-[11px] font-bold transition ${
                statusFilter === s.id
                  ? "border-primary bg-primary/20 text-primary"
                  : "border-border bg-background/50 text-muted-foreground hover:text-foreground"
              }`}
            >
              {s.label}
            </button>
          ))}

          <span className="mx-1 text-border hidden sm:inline">|</span>

          <span className="font-bold text-foreground/80">{t("Chance:", "Vjerojatnost:")}</span>
          {[0, 40, 60, 75, 90].map((thr) => (
            <button
              key={thr}
              type="button"
              onClick={() => setMinProbFilter(thr)}
              className={`rounded-md border px-2 py-1 text-[11px] font-bold transition ${
                minProbFilter === thr
                  ? "border-primary bg-primary/20 text-primary"
                  : "border-border bg-background/50 text-muted-foreground hover:text-foreground"
              }`}
            >
              {thr === 0 ? t("All", "Sve") : `> ${thr}%`}
            </button>
          ))}

          <button
            type="button"
            onClick={() => setOnlyValue((v) => !v)}
            className={`ml-auto rounded-md border px-2.5 py-1 text-[11px] font-bold transition inline-flex items-center gap-1 ${
              onlyValue
                ? "border-emerald-500/50 bg-emerald-500/20 text-emerald-400"
                : "border-border bg-background/50 text-muted-foreground hover:text-foreground"
            }`}
          >
            <ArrowUpRight size={12} />
            {t("Value only (↑)", "Samo WinRate ↑")}
          </button>
        </div>

        {outcomeOptions.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-xs pt-2 border-t border-border/50">
            <span className="font-bold text-foreground/80 mr-1">
              {t("Outcome:", "Tip ishoda:")}
            </span>
            <button
              type="button"
              onClick={() => setOutcomeFilter("all")}
              className={`rounded-md border px-2 py-0.5 text-[11px] font-bold transition ${
                outcomeFilter === "all"
                  ? "border-primary bg-primary/20 text-primary"
                  : "border-border bg-background/50 text-muted-foreground hover:text-foreground"
              }`}
            >
              {t("All", "Sve")}
            </button>
            {outcomeOptions.map((code) => (
              <button
                key={code}
                type="button"
                onClick={() => setOutcomeFilter(code)}
                className={`rounded-md border px-2 py-0.5 text-[11px] font-bold transition ${
                  outcomeFilter === code
                    ? "border-primary bg-primary/20 text-primary"
                    : "border-border bg-background/50 text-muted-foreground hover:text-foreground"
                }`}
              >
                {code}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div className="rounded-xl border border-border bg-card/80 p-3">
          <div className="text-[11px] text-muted-foreground">
            {t("Matches shown", "Prikazano utakmica")}
          </div>
          <div className="text-xl font-black text-foreground mt-0.5">{summaryStats.total}</div>
        </div>
        <div className="rounded-xl border border-border bg-card/80 p-3">
          <div className="text-[11px] text-muted-foreground">
            {t("Value (WinRate ↑)", "Value signali (↑)")}
          </div>
          <div className="text-xl font-black text-emerald-400 mt-0.5">
            {summaryStats.valueCount}
          </div>
        </div>
        <div className="rounded-xl border border-border bg-card/80 p-3">
          <div className="text-[11px] text-muted-foreground">
            {t("Avg Chance", "Prosječna šansa")}
          </div>
          <div className="text-xl font-black text-primary mt-0.5">{summaryStats.avgProb}%</div>
        </div>
        <div className="rounded-xl border border-border bg-card/80 p-3">
          <div className="text-[11px] text-muted-foreground">
            {t("Live / Finished", "Uživo / Završeno")}
          </div>
          <div className="text-xl font-black text-foreground mt-0.5">
            {summaryStats.liveCount} / {summaryStats.finishedCount}
          </div>
        </div>
      </div>

      {/* Honest Data Source Notice */}
      {data && (
        <div className="rounded-xl border border-sky-500/25 bg-sky-500/8 px-3.5 py-2.5 text-xs text-sky-100/90 flex items-start gap-2">
          <Info size={14} className="text-sky-400 shrink-0 mt-0.5" />
          <span>{lang === "hr" ? data.dataNoteHr : data.dataNoteEn}</span>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-sm text-rose-300">
          {error}
        </div>
      )}

      {/* Main Ratingbet-Style Predictions Table */}
      {loading && !data ? (
        <div className="rounded-xl border border-border bg-card/60 p-10 text-center text-sm text-muted-foreground">
          <RefreshCw size={22} className="mx-auto mb-2 animate-spin text-primary" />
          {t(
            "Loading free ESPN soccer fixtures & calculating WinRate...",
            "Dohvaćam besplatne ESPN utakmice i računam HT/FT WinRate...",
          )}
        </div>
      ) : filteredMatches.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground space-y-2">
          <p>
            {t(
              "No matches match the current filters.",
              "Nema utakmica koje odgovaraju odabranim filterima.",
            )}
          </p>
          {(statusFilter !== "all" ||
            outcomeFilter !== "all" ||
            minProbFilter > 0 ||
            leagueFilter !== "all" ||
            onlyValue) && (
            <button
              type="button"
              onClick={() => {
                setStatusFilter("all");
                setOutcomeFilter("all");
                setMinProbFilter(0);
                setLeagueFilter("all");
                setOnlyValue(false);
              }}
              className="rounded-lg border border-primary/40 bg-primary/15 px-3 py-1.5 text-xs font-bold text-primary hover:bg-primary/25"
            >
              {t("Reset filters", "Poništi filtere")}
            </button>
          )}
        </div>
      ) : (
        <div className="rounded-xl border border-border bg-card/80 overflow-hidden">
          {/* Desktop table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-border bg-background/50 text-[11px] uppercase tracking-wider text-muted-foreground">
                  <th className="px-3.5 py-2.5">{t("Time / Status", "Vrijeme")}</th>
                  <th className="px-3.5 py-2.5">{t("Match & League", "Utakmica i liga")}</th>
                  <th className="px-3 py-2.5 text-center">{market.toUpperCase()}</th>
                  <th className="px-3 py-2.5 text-center">{t("Chance", "Šansa")}</th>
                  <th className="px-3 py-2.5 text-center">WinRate</th>
                  <th className="px-3.5 py-2.5 text-right">{t("Odd", "Tečaj")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {filteredMatches.map((row) => {
                  const pick = row.markets[market];
                  const probPct = Math.round(pick.probability * 100);
                  return (
                    <tr
                      key={row.id}
                      onClick={() => setModalRow(row)}
                      className="cursor-pointer transition hover:bg-primary/6"
                    >
                      <td className="px-3.5 py-3 whitespace-nowrap">
                        <div className="font-bold text-foreground">
                          {formatTimeZagreb(row.kickoffIso)}
                        </div>
                        <div className="text-[10px] text-muted-foreground">
                          {row.statusKind === "live" ? (
                            <span className="font-bold text-rose-400">
                              {t("LIVE", "UŽIVO")} {row.scoreHome}:{row.scoreAway}
                            </span>
                          ) : row.statusKind === "finished" ? (
                            <span className="font-semibold text-foreground/80">
                              FT {row.scoreHome}:{row.scoreAway}
                              {row.htHome !== null && row.htAway !== null
                                ? ` (${row.htHome}:${row.htAway})`
                                : ""}
                            </span>
                          ) : (
                            t("Planned", "Najavljeno")
                          )}
                        </div>
                      </td>

                      <td className="px-3.5 py-3">
                        <div className="text-[10px] font-semibold text-primary/90 truncate max-w-[300px]">
                          {row.leagueName}
                        </div>
                        <div className="font-bold text-foreground text-sm leading-snug">
                          {row.homeTeamName}{" "}
                          <span className="text-muted-foreground font-normal">–</span>{" "}
                          {row.awayTeamName}
                        </div>
                        {(row.homeForm || row.awayForm) && (
                          <div className="mt-1 flex items-center gap-3 text-[10px]">
                            {row.homeForm && <FormDots form={row.homeForm} />}
                            {row.awayForm && <FormDots form={row.awayForm} />}
                          </div>
                        )}
                      </td>

                      <td className="px-3 py-3 text-center whitespace-nowrap">
                        <span className="inline-flex items-center gap-1 rounded-lg border border-primary/35 bg-primary/15 px-2.5 py-1 text-xs font-black text-primary">
                          {pick.code}
                          {pick.isCorrect === true && (
                            <CheckCircle2 size={13} className="text-emerald-400" />
                          )}
                          {pick.isCorrect === false && (
                            <XCircle size={13} className="text-rose-400" />
                          )}
                        </span>
                      </td>

                      <td className="px-3 py-3 text-center whitespace-nowrap">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setModalRow(row);
                          }}
                          className="rounded-md border border-border bg-background/60 px-2.5 py-1 text-xs font-extrabold text-foreground hover:border-primary/50"
                          title={t("Click for WinRate details", "Klikni za detalje WinRatea")}
                        >
                          {probPct}%
                        </button>
                      </td>

                      <td
                        className="px-3 py-3 text-center whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <WinRateBadge pick={pick} lang={lang} onClick={() => setModalRow(row)} />
                      </td>

                      <td className="px-3.5 py-3 text-right whitespace-nowrap">
                        <div className="font-black text-foreground text-sm">
                          {pick.odd.toFixed(2)}
                        </div>
                        <div className="text-[10px] text-muted-foreground">
                          {pick.oddIsMarket
                            ? (pick.oddsProvider ?? t("Bookmaker", "Kladionica"))
                            : t("Model fair", "Fer model")}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <div className="divide-y divide-border/70 md:hidden">
            {filteredMatches.map((row) => {
              const pick = row.markets[market];
              const probPct = Math.round(pick.probability * 100);
              return (
                <div
                  key={row.id}
                  onClick={() => setModalRow(row)}
                  className="p-3.5 space-y-2.5 cursor-pointer hover:bg-primary/5"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                    <span className="truncate font-semibold text-primary/90">{row.leagueName}</span>
                    <span className="shrink-0 font-bold text-foreground">
                      {formatTimeZagreb(row.kickoffIso)}
                      {row.statusKind === "finished" && row.scoreHome !== null
                        ? ` · ${row.scoreHome}:${row.scoreAway}`
                        : row.statusKind === "live"
                          ? ` · UŽIVO ${row.scoreHome}:${row.scoreAway}`
                          : ""}
                    </span>
                  </div>
                  <div className="font-bold text-sm text-foreground leading-snug">
                    {row.homeTeamName} – {row.awayTeamName}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 rounded-lg border border-primary/35 bg-primary/15 px-2.5 py-1 text-xs font-black text-primary">
                      {pick.code}
                      {pick.isCorrect === true && (
                        <CheckCircle2 size={13} className="text-emerald-400" />
                      )}
                      {pick.isCorrect === false && <XCircle size={13} className="text-rose-400" />}
                    </span>
                    <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => setModalRow(row)}
                        className="rounded-md border border-border bg-background/60 px-2 py-0.5 text-xs font-extrabold text-foreground"
                      >
                        {probPct}%
                      </button>
                      <WinRateBadge pick={pick} lang={lang} onClick={() => setModalRow(row)} />
                      <span className="text-sm font-black text-foreground">
                        @{pick.odd.toFixed(2)}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* WinRate Explanation Modal */}
      {modalRow && (
        <WinRateModal
          row={modalRow}
          market={market}
          lang={lang}
          onClose={() => setModalRow(null)}
        />
      )}
    </section>
  );
}
