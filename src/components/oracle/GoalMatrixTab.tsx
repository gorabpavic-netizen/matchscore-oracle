import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Award,
  BarChart3,
  BookmarkCheck,
  BookmarkPlus,
  Calendar,
  CheckCircle2,
  Filter,
  Grid3X3,
  Info,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  TrendingUp,
} from "lucide-react";
import { toast } from "sonner";
import type { Fixture } from "@/lib/appData";
import {
  buildGoalMatrixTopPicks,
  computeGoalMatrixStats,
  computeGoalValue,
  evaluateGoalMatrix,
  gradeGoalMatrixTip,
  type GoalMarketEvaluation,
  type GoalMarketKey,
  type GoalMatrixEvaluation,
  type GoalMatrixTrackedTip,
} from "@/lib/goalMatrixEngine";
import {
  addDaysToKey,
  filterExactScoreFixtures,
  formatDayTabLabel,
  formatShortKickoff,
  getUniqueLeagues,
  localDayKey,
} from "@/lib/exactScoreSchedule";

type Props = {
  lang: "en" | "hr";
  fixtures: Fixture[];
  loadingFixtures: boolean;
  windowStartDate: string;
  partial?: boolean | undefined;
  hasError?: boolean | undefined;
  onShiftWindow: (deltaDays: number) => void;
  onResetToday: () => void;
  onRefreshFixtures: () => void;
  onOpenFixture: (f: Fixture) => void;
};

type MarketFilter = "all" | "bttsYes" | "bttsNo" | "over25" | "under25" | "over15";
type SubTab = "top" | "scanner" | "tracker";
type HeatmapMode = "btts" | "ou25";

const TRACKER_KEY = "goalmatrix-tracker-v1";

const fmtPct = (p: number) => `${(p * 100).toFixed(1)}%`;
const fmtOdd = (o: number | null | undefined) =>
  typeof o === "number" && Number.isFinite(o) ? o.toFixed(2) : "—";

function parseOddInput(raw: string): number | null {
  const cleaned = raw.trim().replace(",", ".");
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) && n > 1.01 && n <= 100 ? n : null;
}

function getMarketProb(e: GoalMatrixEvaluation, key: MarketFilter): number {
  if (key === "all") return e.primaryPick.probability;
  return e.markets.find((m) => m.key === key)?.probability ?? 0;
}

function formatWindowRange(startKey: string, hr: boolean): string {
  const endKey = addDaysToKey(startKey, 6);
  const fmt = (key: string) => {
    const parts = key.split("-").map(Number);
    if (!parts[0] || !parts[1] || !parts[2]) return key;
    return `${String(parts[2]).padStart(2, "0")}.${String(parts[1]).padStart(2, "0")}.`;
  };
  return hr ? `${fmt(startKey)} – ${fmt(endKey)}` : `${startKey} → ${endKey}`;
}

export function GoalMatrixTab({
  lang,
  fixtures,
  loadingFixtures,
  windowStartDate,
  partial = false,
  hasError = false,
  onShiftWindow,
  onResetToday,
  onRefreshFixtures,
  onOpenFixture,
}: Props) {
  const hr = lang === "hr";
  const t = (en: string, h: string) => (hr ? h : en);

  const [subTab, setSubTab] = useState<SubTab>("top");
  const [selectedDay, setSelectedDay] = useState<string>("all");
  const [selectedLeague, setSelectedLeague] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [marketFilter, setMarketFilter] = useState<MarketFilter>("all");
  const [minProbPct, setMinProbPct] = useState<number>(55);
  const [onlyValue, setOnlyValue] = useState(false);
  const [onlyRealOdds, setOnlyRealOdds] = useState(false);
  const [hideHighVol, setHideHighVol] = useState(false);
  const [heatmapMode, setHeatmapMode] = useState<HeatmapMode>("btts");
  const [selectedId, setSelectedId] = useState<string>("");
  const [customOdds, setCustomOdds] = useState<Record<string, string>>({});
  const [confirmClear, setConfirmClear] = useState(false);
  const [manualScoreId, setManualScoreId] = useState<string | null>(null);
  const [manualScoreVal, setManualScoreVal] = useState("");
  const detailRef = useRef<HTMLDivElement | null>(null);

  const [timeZone, setTimeZone] = useState<string | undefined>(undefined);
  useEffect(() => {
    setTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
  }, []);

  const todayKey = useMemo(() => localDayKey(new Date(), timeZone), [timeZone]);

  // Reset day filter when rolling 7-day window shifts so matches are never hidden
  useEffect(() => {
    setSelectedDay("all");
  }, [windowStartDate]);

  // Tracked tips persisted in localStorage
  const [trackedTips, setTrackedTips] = useState<GoalMatrixTrackedTip[]>(() => {
    try {
      const raw = localStorage.getItem(TRACKER_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed as GoalMatrixTrackedTip[];
      }
    } catch {
      // Ignore storage errors
    }
    return [];
  });

  useEffect(() => {
    try {
      localStorage.setItem(TRACKER_KEY, JSON.stringify(trackedTips));
    } catch {
      // Ignore quota errors
    }
  }, [trackedTips]);

  // Auto-grade pending tips whenever live ESPN fixtures carry an actual final score
  useEffect(() => {
    if (!fixtures.length) return;
    const actualById = new Map<string, string>();
    for (const f of fixtures) {
      if (f.actual) actualById.set(String(f.id), f.actual);
    }
    if (!actualById.size) return;
    setTrackedTips((prev) => {
      let changed = false;
      const next = prev.map((tip) => {
        if (tip.status !== "pending") return tip;
        const actual = actualById.get(tip.fixtureId);
        if (!actual) return tip;
        const graded = gradeGoalMatrixTip(tip, actual);
        if (graded.status !== tip.status || graded.actualScore !== tip.actualScore) {
          changed = true;
          return graded;
        }
        return tip;
      });
      return changed ? next : prev;
    });
  }, [fixtures]);

  // Map fixtures by string ID for quick open-in-calculator lookup
  const fixtureById = useMemo(() => {
    const m = new Map<string, Fixture>();
    for (const f of fixtures) m.set(String(f.id), f);
    return m;
  }, [fixtures]);

  // Evaluate all fixtures in the 7-day window once per fixtures update
  const allEvals = useMemo(() => fixtures.map((f) => evaluateGoalMatrix(f)), [fixtures]);

  const evalById = useMemo(() => {
    const m = new Map<string, GoalMatrixEvaluation>();
    for (const e of allEvals) m.set(e.fixtureId, e);
    return m;
  }, [allEvals]);

  const uniqueLeagues = useMemo(() => getUniqueLeagues(fixtures), [fixtures]);

  const dayTabs = useMemo(() => {
    const set = new Set<string>();
    for (const f of fixtures) {
      const k = localDayKey(f.kickoff, timeZone);
      if (k) set.add(k);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [fixtures, timeZone]);

  const filteredFixtures = useMemo(
    () =>
      filterExactScoreFixtures(fixtures, {
        selectedDay,
        league: selectedLeague,
        search: searchQuery,
        ...(timeZone ? { timeZone } : {}),
      }),
    [fixtures, selectedDay, selectedLeague, searchQuery, timeZone],
  );

  const filteredEvals = useMemo(() => {
    const minProb = minProbPct / 100;
    const out: GoalMatrixEvaluation[] = [];
    for (const f of filteredFixtures) {
      const e = evalById.get(String(f.id));
      if (!e) continue;
      if (onlyRealOdds && !e.hasRealBookOdds) continue;
      if (hideHighVol && e.volatility === "high") continue;
      if (getMarketProb(e, marketFilter) < minProb) continue;
      if (onlyValue) {
        const hasVal =
          marketFilter === "all"
            ? e.markets.some((m) => m.isValue)
            : Boolean(e.markets.find((m) => m.key === marketFilter)?.isValue);
        if (!hasVal) continue;
      }
      out.push(e);
    }
    return out;
  }, [filteredFixtures, evalById, minProbPct, marketFilter, onlyValue, onlyRealOdds, hideHighVol]);

  const topPicks = useMemo(() => buildGoalMatrixTopPicks(allEvals, 14), [allEvals]);

  const summary = useMemo(() => {
    const withReal = allEvals.filter((e) => e.hasRealBookOdds).length;
    const vipCount = allEvals.filter((e) => e.isVipCandidate).length;
    const valueCount = allEvals.filter((e) => e.markets.some((m) => m.isValue)).length;
    const avgExpected = allEvals.length
      ? allEvals.reduce((a, b) => a + b.expectedTotal, 0) / allEvals.length
      : 0;
    return { withReal, vipCount, valueCount, avgExpected };
  }, [allEvals]);

  const trackStats = useMemo(() => computeGoalMatrixStats(trackedTips), [trackedTips]);

  // Keep a valid selected evaluation
  const activeEval = useMemo(() => {
    if (selectedId && evalById.has(selectedId)) return evalById.get(selectedId)!;
    if (subTab === "top" && topPicks[0]) return topPicks[0];
    if (filteredEvals[0]) return filteredEvals[0];
    return allEvals[0] ?? null;
  }, [selectedId, evalById, subTab, topPicks, filteredEvals, allEvals]);

  const handleSelectEval = (id: string, scrollOnMobile = false) => {
    setSelectedId(id);
    if (scrollOnMobile && typeof window !== "undefined" && window.innerWidth < 1024) {
      window.setTimeout(() => {
        detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 60);
    }
  };

  const isTipTracked = (fixtureId: string, market: GoalMarketKey) =>
    trackedTips.some((tip) => tip.fixtureId === fixtureId && tip.market === market);

  const handleSaveTip = (ev: GoalMatrixEvaluation, market: GoalMarketEvaluation) => {
    const id = `${ev.fixtureId}-${market.key}`;
    if (trackedTips.some((x) => x.id === id)) {
      toast.info(t("Already saved in your tracker.", "Ovaj tip je već spremljen u praćenju."));
      return;
    }
    const customOdd = parseOddInput(customOdds[`${ev.fixtureId}:${market.key}`] ?? "");
    const usedOdd = customOdd ?? market.bookOdd;
    const val = computeGoalValue(market.probability, usedOdd);
    const tip: GoalMatrixTrackedTip = {
      id,
      fixtureId: ev.fixtureId,
      home: ev.home,
      away: ev.away,
      league: ev.league,
      kickoff: ev.kickoff,
      market: market.key,
      labelHr: market.labelHr,
      labelEn: market.labelEn,
      probability: market.probability,
      fairOdd: market.fairOdd,
      bookOdd: usedOdd,
      evPct: val.evPct,
      confidence: ev.confidence,
      status: "pending",
      savedAt: new Date().toISOString(),
      ...(ev.actual ? { actualScore: ev.actual } : {}),
    };
    const finalTip = ev.actual ? gradeGoalMatrixTip(tip, ev.actual) : tip;
    setTrackedTips((prev) => [finalTip, ...prev]);
    toast.success(
      t(
        `Saved ${ev.home} vs ${ev.away} (${market.labelEn})`,
        `Spremljen tip: ${ev.home} – ${ev.away} (${market.labelHr})`,
      ),
    );
  };

  const handleDeleteTip = (id: string) => {
    setTrackedTips((prev) => prev.filter((x) => x.id !== id));
  };

  const handleApplyManualScore = (id: string) => {
    const trimmed = manualScoreVal.trim();
    const parts = trimmed.split(/[-:]/).map((s) => parseInt(s.trim(), 10));
    if (parts.length !== 2 || Number.isNaN(parts[0]) || Number.isNaN(parts[1])) {
      toast.error(t("Enter score like 2-1 or 1:1.", "Unesite rezultat u obliku 2-1 ili 1:1."));
      return;
    }
    setTrackedTips((prev) =>
      prev.map((tip) => (tip.id === id ? gradeGoalMatrixTip(tip, trimmed) : tip)),
    );
    setManualScoreId(null);
    setManualScoreVal("");
    toast.success(t("Result graded.", "Rezultat je obračunat."));
  };

  const resetFilters = () => {
    setSelectedDay("all");
    setSelectedLeague("all");
    setSearchQuery("");
    setMarketFilter("all");
    setMinProbPct(55);
    setOnlyValue(false);
    setOnlyRealOdds(false);
    setHideHighVol(false);
  };

  const maxCellProb = useMemo(() => {
    if (!activeEval) return 0.15;
    return Math.max(0.08, ...activeEval.matrix6x6.map((c) => c.probability));
  }, [activeEval]);

  const under25Sum = useMemo(() => {
    if (!activeEval) return 0;
    return activeEval.under25Breakdown.reduce((a, b) => a + b.probability, 0);
  }, [activeEval]);

  const volBadge = (v: GoalMatrixEvaluation["volatility"]) => {
    if (v === "low") {
      return (
        <span className="inline-flex items-center gap-1 rounded-md border border-primary/30 bg-primary/15 px-2 py-0.5 text-[11px] font-semibold text-primary">
          <ShieldCheck size={12} />
          {t("Low vol", "Niska osc.")}
        </span>
      );
    }
    if (v === "medium") {
      return (
        <span className="inline-flex items-center gap-1 rounded-md border border-gold/30 bg-gold/15 px-2 py-0.5 text-[11px] font-semibold text-gold">
          <Activity size={12} />
          {t("Med vol", "Srednja osc.")}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-destructive/30 bg-destructive/15 px-2 py-0.5 text-[11px] font-semibold text-destructive">
        <AlertTriangle size={12} />
        {t("High vol", "Visoka osc.")}
      </span>
    );
  };

  const qualityBadge = (e: GoalMatrixEvaluation) => {
    if (e.dataQuality === "full") {
      return (
        <span className="rounded-md border border-primary/30 bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
          {hr ? e.dataQualityHr : e.dataQualityEn}
        </span>
      );
    }
    if (e.dataQuality === "odds") {
      return (
        <span className="rounded-md border border-gold/30 bg-gold/10 px-2 py-0.5 text-[11px] font-medium text-gold">
          {hr ? e.dataQualityHr : e.dataQualityEn}
        </span>
      );
    }
    return (
      <span className="rounded-md border border-border bg-secondary px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
        {hr ? e.dataQualityHr : e.dataQualityEn}
      </span>
    );
  };

  const activeList = subTab === "top" ? topPicks : filteredEvals;

  return (
    <section className="panel tab-panel space-y-5">
      {/* Header & Rolling 7-day Window Bar */}
      <div className="flex flex-col gap-4 border-b border-border pb-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="flex items-center gap-2 text-xl font-bold tracking-tight text-foreground sm:text-2xl">
              <BarChart3 size={22} className="text-primary" />
              GoalMatrix
            </h2>
            <span className="rounded-md border border-primary/30 bg-primary/15 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider text-primary">
              {t("100% Free · No Ads", "100% Besplatno · Bez reklama")}
            </span>
          </div>
          <p className="max-w-3xl text-xs leading-relaxed text-muted-foreground sm:text-sm">
            {t(
              "Goals market engine combining FootyStats-style filters, Dixon–Coles exact score matrix (BTTS & Over/Under 1.5/2.5/3.5), 4-model consensus, and real-odds EV% / 0.25× Kelly checks on a rolling 7-day ESPN schedule.",
              "PRO skener tržišta golova (BTTS & Over/Under 1.5/2.5/3.5): spaja filtere stila FootyStats, matematičku Poisson/Dixon–Coles matricu točnih rezultata, konsenzus 4 modela i provjeru vrijednosti kvota (EV% i 0,25× Kelly) za narednih 7 dana.",
            )}
          </p>
        </div>

        {/* Rolling 7-day controls */}
        <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap lg:shrink-0">
          <div className="flex shrink-0 items-center rounded-lg border border-border bg-secondary/70 p-0.5">
            <button
              type="button"
              onClick={() => onShiftWindow(-7)}
              aria-label={t("Previous 7 days", "Prethodnih 7 dana")}
              className="flex items-center gap-1 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-card"
            >
              <ArrowLeft size={13} />
              <span className="hidden sm:inline">{t("−7d", "−7 dana")}</span>
            </button>
            <button
              type="button"
              onClick={onResetToday}
              className="flex items-center gap-1.5 whitespace-nowrap rounded-md border-x border-border/60 px-3 py-1.5 text-xs font-semibold text-primary hover:bg-card"
            >
              <Calendar size={13} />
              <span className="tabular-nums">{formatWindowRange(windowStartDate, hr)}</span>
            </button>
            <button
              type="button"
              onClick={() => onShiftWindow(7)}
              aria-label={t("Next 7 days", "Sljedećih 7 dana")}
              className="flex items-center gap-1 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-card"
            >
              <span className="hidden sm:inline">{t("+7d", "+7 dana")}</span>
              <ArrowRight size={13} />
            </button>
          </div>

          <button
            type="button"
            onClick={onRefreshFixtures}
            disabled={loadingFixtures}
            className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-primary/40 bg-primary/15 px-3 py-2 text-xs font-semibold text-primary hover:bg-primary/25 disabled:opacity-60"
          >
            <RefreshCw size={13} className={loadingFixtures ? "animate-spin" : ""} />
            {t("Refresh ESPN", "Osvježi ESPN")}
          </button>
        </div>
      </div>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <div className="rounded-xl border border-border bg-secondary/40 px-3.5 py-2.5">
          <div className="text-[11px] font-medium text-muted-foreground">
            {t("7-day matches", "Utakmice (7 dana)")}
          </div>
          <div className="mt-0.5 text-lg font-bold tabular-nums text-foreground">
            {allEvals.length}
            <span className="ml-1.5 text-xs font-normal text-muted-foreground">
              ({uniqueLeagues.length} {t("leagues", "liga")})
            </span>
          </div>
        </div>
        <div className="rounded-xl border border-border bg-secondary/40 px-3.5 py-2.5">
          <div className="text-[11px] font-medium text-muted-foreground">
            {t("Real bookmaker odds", "Prave tržišne kvote")}
          </div>
          <div className="mt-0.5 text-lg font-bold tabular-nums text-primary">
            {summary.withReal}
            <span className="ml-1.5 text-xs font-normal text-muted-foreground">
              / {allEvals.length}
            </span>
          </div>
        </div>
        <div className="rounded-xl border border-border bg-secondary/40 px-3.5 py-2.5">
          <div className="text-[11px] font-medium text-muted-foreground">
            {t("Free VIP / Value", "VIP lista / Value")}
          </div>
          <div className="mt-0.5 text-lg font-bold tabular-nums text-gold">
            {summary.vipCount}
            <span className="ml-1.5 text-xs font-normal text-muted-foreground">
              · {summary.valueCount} EV+
            </span>
          </div>
        </div>
        <div className="rounded-xl border border-border bg-secondary/40 px-3.5 py-2.5">
          <div className="text-[11px] font-medium text-muted-foreground">
            {t("Avg expected goals", "Prosjek xG / utakmici")}
          </div>
          <div className="mt-0.5 text-lg font-bold tabular-nums text-foreground">
            {allEvals.length ? summary.avgExpected.toFixed(2) : "—"}
          </div>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="GoalMatrix views">
          {[
            {
              id: "top" as const,
              icon: <Sparkles size={14} />,
              label: t("Top Picks (Free VIP)", "Top lista (VIP besplatno)"),
              count: topPicks.length,
            },
            {
              id: "scanner" as const,
              icon: <Filter size={14} />,
              label: t("7-Day Scanner", "Skener (7 dana)"),
              count: filteredEvals.length,
            },
            {
              id: "tracker" as const,
              icon: <Award size={14} />,
              label: t("Performance", "Uspješnost"),
              count: trackedTips.length,
            },
          ].map((item) => {
            const active = subTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSubTab(item.id)}
                className={`flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-semibold transition ${
                  active
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-secondary/50 text-foreground hover:bg-secondary"
                }`}
              >
                {item.icon}
                {item.label}
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] tabular-nums ${
                    active
                      ? "bg-black/20 text-primary-foreground"
                      : "bg-background/60 text-muted-foreground"
                  }`}
                >
                  {item.count}
                </span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onResetToday}
          className="text-xs font-medium text-muted-foreground underline-offset-4 hover:text-primary hover:underline"
        >
          {t("Jump to this week", "Vrati na ovaj tjedan")}
        </button>
      </div>

      {/* Loading / Partial / Error banners */}
      {loadingFixtures && (
        <div className="flex items-center gap-2 rounded-xl border border-primary/30 bg-primary/10 px-4 py-3 text-xs font-medium text-primary">
          <Loader2 size={15} className="animate-spin" />
          {t(
            "Loading 7-day schedule and team metrics from ESPN…",
            "Učitavam raspored za 7 dana i statistike momčadi s ESPN API-ja…",
          )}
        </div>
      )}
      {hasError && !loadingFixtures && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-xs text-destructive">
          <span className="flex items-center gap-2">
            <AlertTriangle size={15} />
            {t(
              "Could not reach ESPN right now. Please try refreshing.",
              "ESPN API trenutno nije dostupan. Pokušajte osvježiti za koji trenutak.",
            )}
          </span>
          <button
            type="button"
            onClick={onRefreshFixtures}
            className="rounded-md border border-destructive/40 px-2.5 py-1 font-semibold hover:bg-destructive/15"
          >
            {t("Retry", "Pokušaj ponovno")}
          </button>
        </div>
      )}
      {partial && !loadingFixtures && !hasError && (
        <div className="flex items-center gap-2 rounded-xl border border-gold/30 bg-gold/10 px-4 py-2.5 text-xs text-gold">
          <Info size={14} />
          {t(
            "Partial ESPN load — some leagues in this 7-day window could not be fetched.",
            "Djelomično učitavanje s ESPN-a — neke lige u ovom rasponu od 7 dana nisu odgovorile.",
          )}
        </div>
      )}

      {/* VIEW: TRACKER */}
      {subTab === "tracker" ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <div className="rounded-xl border border-border bg-secondary/40 p-3">
              <div className="text-[11px] text-muted-foreground">
                {t("Overall hit rate", "Ukupna uspješnost")}
              </div>
              <div className="mt-1 text-xl font-bold tabular-nums text-primary">
                {trackStats.settled ? `${trackStats.hitRatePct.toFixed(1)}%` : "—"}
              </div>
              <div className="text-[11px] text-muted-foreground tabular-nums">
                {trackStats.won}W / {trackStats.lost}L ({trackStats.pending} {t("open", "otv.")})
              </div>
            </div>
            <div className="rounded-xl border border-border bg-secondary/40 p-3">
              <div className="text-[11px] text-muted-foreground">BTTS</div>
              <div className="mt-1 text-xl font-bold tabular-nums text-foreground">
                {trackStats.bttsSettled ? `${trackStats.bttsHitRatePct.toFixed(1)}%` : "—"}
              </div>
              <div className="text-[11px] text-muted-foreground tabular-nums">
                {trackStats.bttsSettled} {t("settled", "obračun.")}
              </div>
            </div>
            <div className="rounded-xl border border-border bg-secondary/40 p-3">
              <div className="text-[11px] text-muted-foreground">Over/Under 2.5</div>
              <div className="mt-1 text-xl font-bold tabular-nums text-foreground">
                {trackStats.ou25Settled ? `${trackStats.ou25HitRatePct.toFixed(1)}%` : "—"}
              </div>
              <div className="text-[11px] text-muted-foreground tabular-nums">
                {trackStats.ou25Settled} {t("settled", "obračun.")}
              </div>
            </div>
            <div className="rounded-xl border border-border bg-secondary/40 p-3">
              <div className="text-[11px] text-muted-foreground">
                {t("Brier score", "Brier indeks")}
              </div>
              <div className="mt-1 text-xl font-bold tabular-nums text-foreground">
                {trackStats.settled ? trackStats.avgBrier.toFixed(3) : "—"}
              </div>
              <div className="text-[11px] text-muted-foreground">
                {t("Lower is better", "Niže je bolje")}
              </div>
            </div>
            <div className="flex flex-col justify-between rounded-xl border border-border bg-secondary/40 p-3">
              <div className="text-[11px] text-muted-foreground">{t("History", "Povijest")}</div>
              {confirmClear ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setTrackedTips([]);
                      setConfirmClear(false);
                      toast.success(t("Tracker cleared.", "Povijest praćenja je obrisana."));
                    }}
                    className="rounded bg-destructive px-2 py-1 text-[11px] font-bold text-white"
                  >
                    {t("Confirm", "Potvrdi")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClear(false)}
                    className="rounded border border-border px-2 py-1 text-[11px]"
                  >
                    {t("Cancel", "Odustani")}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={!trackedTips.length}
                  onClick={() => setConfirmClear(true)}
                  className="flex items-center justify-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-xs font-medium text-muted-foreground hover:border-destructive/40 hover:text-destructive disabled:opacity-40"
                >
                  <Trash2 size={13} />
                  {t("Clear all", "Obriši sve")}
                </button>
              )}
            </div>
          </div>

          {trackStats.byLeague.length > 0 && (
            <div className="rounded-xl border border-border bg-card p-4">
              <h3 className="mb-3 text-sm font-bold text-foreground">
                {t("Hit rate by league", "Uspješnost po ligama")}
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-border text-muted-foreground">
                      <th className="pb-2 pr-3 font-medium">{t("League", "Liga")}</th>
                      <th className="pb-2 pr-3 font-medium">{t("Settled", "Obračunato")}</th>
                      <th className="pb-2 pr-3 font-medium">{t("Won", "Pogođeno")}</th>
                      <th className="pb-2 font-medium">{t("Hit rate", "Postotak")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {trackStats.byLeague.map((row) => (
                      <tr key={row.league} className="border-b border-border/50 last:border-0">
                        <td className="py-2 pr-3 font-medium text-foreground">{row.league}</td>
                        <td className="py-2 pr-3 tabular-nums text-muted-foreground">
                          {row.settled}
                        </td>
                        <td className="py-2 pr-3 tabular-nums text-muted-foreground">{row.won}</td>
                        <td className="py-2 tabular-nums font-bold text-primary">
                          {row.hitRatePct.toFixed(1)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {trackedTips.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-secondary/20 px-6 py-10 text-center">
              <BookmarkPlus size={28} className="mx-auto mb-2 text-muted-foreground" />
              <p className="text-sm font-semibold text-foreground">
                {t("No saved GoalMatrix tips yet", "Još nema spremljenih GoalMatrix tipova")}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {t(
                  "Click 'Track tip' on any match in Top Picks or Scanner. Results auto-grade from live ESPN final scores.",
                  "Kliknite 'Prati tip' na bilo kojoj utakmici u Top listi ili Skeneru. Konačni rezultati se automatski obračunavaju s ESPN-a.",
                )}
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {trackedTips.map((tip) => (
                <div
                  key={tip.id}
                  className="flex flex-col gap-2 rounded-xl border border-border bg-card p-3.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-foreground">
                        {tip.home} – {tip.away}
                      </span>
                      <span className="rounded bg-secondary px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                        {tip.league}
                      </span>
                      {tip.status === "won" && (
                        <span className="rounded bg-primary/20 px-2 py-0.5 text-[10px] font-bold text-primary">
                          {t("WON", "POGOĐENO")} {tip.actualScore}
                        </span>
                      )}
                      {tip.status === "lost" && (
                        <span className="rounded bg-destructive/20 px-2 py-0.5 text-[10px] font-bold text-destructive">
                          {t("LOST", "PROMAŠENO")} {tip.actualScore}
                        </span>
                      )}
                      {tip.status === "pending" && (
                        <span className="rounded bg-gold/15 px-2 py-0.5 text-[10px] font-bold text-gold">
                          {t("PENDING", "ČEKA REZULTAT")}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground tabular-nums">
                      <span className="font-semibold text-foreground">
                        {hr ? tip.labelHr : tip.labelEn}
                      </span>
                      <span>{fmtPct(tip.probability)}</span>
                      <span>
                        {t("Fair", "Fer")} {tip.fairOdd.toFixed(2)}
                      </span>
                      {tip.bookOdd !== null && (
                        <span>
                          {t("Odd", "Kvota")} {tip.bookOdd.toFixed(2)}
                          {tip.evPct !== null
                            ? ` (EV ${tip.evPct > 0 ? "+" : ""}${tip.evPct}%)`
                            : ""}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {manualScoreId === tip.id ? (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={manualScoreVal}
                          onChange={(e) => setManualScoreVal(e.target.value)}
                          placeholder="2-1"
                          aria-label={t("Enter final score", "Unesi konačni rezultat")}
                          className="w-16 rounded-md border border-border bg-input-background px-2 py-1 text-xs tabular-nums text-foreground"
                        />
                        <button
                          type="button"
                          onClick={() => handleApplyManualScore(tip.id)}
                          className="rounded-md bg-primary px-2.5 py-1 text-xs font-bold text-primary-foreground"
                        >
                          OK
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setManualScoreId(null);
                            setManualScoreVal("");
                          }}
                          className="rounded-md border border-border px-2 py-1 text-xs"
                        >
                          ✕
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setManualScoreId(tip.id);
                          setManualScoreVal(tip.actualScore ?? "");
                        }}
                        className="rounded-md border border-border bg-secondary/60 px-2.5 py-1 text-xs font-medium text-foreground hover:bg-secondary"
                      >
                        {tip.status === "pending"
                          ? t("Enter score", "Unesi rezultat")
                          : t("Edit score", "Uredi rezultat")}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleDeleteTip(tip.id)}
                      aria-label={t(
                        `Delete tip ${tip.home} vs ${tip.away}`,
                        `Ukloni tip ${tip.home} – ${tip.away}`,
                      )}
                      className="rounded-md border border-border p-1.5 text-muted-foreground hover:border-destructive/40 hover:text-destructive"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        /* VIEWS: TOP PICKS & 7-DAY SCANNER */
        <div className="space-y-4">
          {/* Smart Filter Bar (shown in Scanner view) */}
          {subTab === "scanner" && (
            <div className="space-y-3 rounded-xl border border-border bg-secondary/30 p-3.5">
              {/* Day pills */}
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedDay("all")}
                  className={`rounded-md border px-2.5 py-1 text-xs font-semibold ${
                    selectedDay === "all"
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-card text-foreground hover:bg-secondary"
                  }`}
                >
                  {t("All 7 days", "Svih 7 dana")} ({fixtures.length})
                </button>
                {dayTabs.map((dk) => (
                  <button
                    key={dk}
                    type="button"
                    onClick={() => setSelectedDay(dk)}
                    className={`rounded-md border px-2.5 py-1 text-xs font-medium ${
                      selectedDay === dk
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-card text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {formatDayTabLabel(dk, todayKey, lang)}
                  </button>
                ))}
              </div>

              {/* Filter controls grid */}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                <label className="relative flex items-center">
                  <Search
                    size={14}
                    className="pointer-events-none absolute left-2.5 text-muted-foreground"
                  />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={t("Search team or league…", "Traži momčad ili ligu…")}
                    className="w-full rounded-lg border border-border bg-input-background py-1.5 pl-8 pr-3 text-xs text-foreground placeholder:text-muted-foreground"
                  />
                </label>

                <select
                  value={selectedLeague}
                  onChange={(e) => setSelectedLeague(e.target.value)}
                  aria-label={t("Filter by league", "Filtriraj po ligi")}
                  className="rounded-lg border border-border bg-input-background px-2.5 py-1.5 text-xs text-foreground"
                >
                  <option value="all">{t("All leagues", "Sve lige")}</option>
                  {uniqueLeagues.map((lg) => (
                    <option key={lg} value={lg}>
                      {lg}
                    </option>
                  ))}
                </select>

                <select
                  value={marketFilter}
                  onChange={(e) => setMarketFilter(e.target.value as MarketFilter)}
                  aria-label={t("Filter by goals market", "Filtriraj po tržištu golova")}
                  className="rounded-lg border border-border bg-input-background px-2.5 py-1.5 text-xs text-foreground"
                >
                  <option value="all">
                    {t("All markets (best pick)", "Sva tržišta (glavni tip)")}
                  </option>
                  <option value="bttsYes">{t("BTTS: Yes", "BTTS: DA (Oba daju)")}</option>
                  <option value="bttsNo">{t("BTTS: No", "BTTS: NE")}</option>
                  <option value="over25">Over 2.5 (3+)</option>
                  <option value="under25">Under 2.5 (0–2)</option>
                  <option value="over15">Over 1.5 (2+)</option>
                </select>

                <label className="flex items-center gap-2 rounded-lg border border-border bg-input-background px-2.5 py-1.5 text-xs">
                  <span className="whitespace-nowrap text-muted-foreground">
                    {t("Min %", "Min. %")}:{" "}
                    <strong className="tabular-nums text-foreground">{minProbPct}%</strong>
                  </span>
                  <input
                    type="range"
                    min={50}
                    max={80}
                    step={1}
                    value={minProbPct}
                    onChange={(e) => setMinProbPct(Number(e.target.value))}
                    className="w-full accent-[var(--primary)]"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-xs">
                <div className="flex flex-wrap items-center gap-4">
                  <label className="flex cursor-pointer items-center gap-1.5 text-foreground">
                    <input
                      type="checkbox"
                      checked={onlyValue}
                      onChange={(e) => setOnlyValue(e.target.checked)}
                      className="accent-[var(--primary)]"
                    />
                    {t("Value only (EV > 0%)", "Samo Value (EV > 0%)")}
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5 text-foreground">
                    <input
                      type="checkbox"
                      checked={onlyRealOdds}
                      onChange={(e) => setOnlyRealOdds(e.target.checked)}
                      className="accent-[var(--primary)]"
                    />
                    {t("Real odds only", "Samo prave kvote")}
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5 text-foreground">
                    <input
                      type="checkbox"
                      checked={hideHighVol}
                      onChange={(e) => setHideHighVol(e.target.checked)}
                      className="accent-[var(--primary)]"
                    />
                    {t("Hide high volatility", "Sakrij visoke oscilacije")}
                  </label>
                </div>
                <button
                  type="button"
                  onClick={resetFilters}
                  className="font-medium text-muted-foreground hover:text-primary"
                >
                  {t("Reset filters", "Poništi filtere")}
                </button>
              </div>
            </div>
          )}

          {/* Split Master-Detail Layout */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
            {/* LEFT: Match List */}
            <div className="space-y-2.5 lg:sticky lg:top-4 lg:self-start">
              <div className="flex items-center justify-between px-0.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  {subTab === "top"
                    ? t(
                        "Highest conviction upcoming goals picks",
                        "Najpouzdaniji nadolazeći tipovi za golove",
                      )
                    : t(
                        `Filtered matches (${filteredEvals.length})`,
                        `Filtrirane utakmice (${filteredEvals.length})`,
                      )}
                </h3>
              </div>

              {activeList.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border bg-secondary/20 px-5 py-10 text-center">
                  <BarChart3 size={26} className="mx-auto mb-2 text-muted-foreground" />
                  <p className="text-sm font-semibold text-foreground">
                    {fixtures.length === 0
                      ? t(
                          "No matches in this 7-day window",
                          "Nema utakmica u ovom rasponu od 7 dana",
                        )
                      : t(
                          "No matches match your filters",
                          "Nijedna utakmica ne odgovara filterima",
                        )}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {fixtures.length === 0
                      ? t(
                          "Try shifting +7/−7 days or click Refresh ESPN.",
                          "Pokušajte pomaknuti prozor ±7 dana ili kliknite Osvježi ESPN.",
                        )
                      : t(
                          "Lower the minimum probability slider or uncheck strict filters.",
                          "Smanjite minimalni postotak ili isključite stroge filtere.",
                        )}
                  </p>
                  {fixtures.length > 0 && subTab === "scanner" && (
                    <button
                      type="button"
                      onClick={resetFilters}
                      className="mt-3 rounded-lg border border-primary/40 bg-primary/15 px-3 py-1.5 text-xs font-semibold text-primary"
                    >
                      {t("Reset filters", "Poništi filtere")}
                    </button>
                  )}
                </div>
              ) : (
                <div className="max-h-[calc(100vh-140px)] min-h-[340px] space-y-2 overflow-y-auto pr-0.5">
                  {activeList.map((ev) => {
                    const selected = activeEval?.fixtureId === ev.fixtureId;
                    const focusedMarket =
                      subTab === "scanner" && marketFilter !== "all"
                        ? (ev.markets.find((m) => m.key === marketFilter) ?? ev.primaryPick)
                        : ev.primaryPick;
                    const agree = focusedMarket.key.startsWith("btts")
                      ? ev.bttsAgreementCount
                      : ev.ou25AgreementCount;
                    const activeCount = ev.subModels.filter((m) => m.active).length;

                    return (
                      <div
                        key={ev.fixtureId}
                        className={`rounded-xl border transition ${
                          selected
                            ? "border-primary bg-primary/10 shadow-sm"
                            : "border-border bg-card hover:border-primary/40 hover:bg-secondary/40"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => handleSelectEval(ev.fixtureId, true)}
                          className="w-full p-3.5 text-left"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                            <span className="truncate font-medium">
                              {ev.league} · {formatShortKickoff(ev.kickoff, hr)}
                            </span>
                            <div className="flex items-center gap-1.5">
                              {ev.isVipCandidate && (
                                <span className="rounded bg-gold/20 px-1.5 py-0.5 text-[10px] font-bold text-gold">
                                  TOP VIP
                                </span>
                              )}
                              {volBadge(ev.volatility)}
                            </div>
                          </div>

                          <div className="mt-1.5 flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <div className="truncate text-sm font-bold text-foreground">
                                {ev.home} – {ev.away}
                              </div>
                              <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-muted-foreground tabular-nums">
                                <span>
                                  λ{" "}
                                  <strong className="text-foreground">
                                    {ev.lambdaHome.toFixed(2)}:{ev.lambdaAway.toFixed(2)}
                                  </strong>
                                </span>
                                <span>
                                  {t("Agree", "Sloga")}{" "}
                                  <strong className="text-foreground">
                                    {agree}/{activeCount}
                                  </strong>
                                </span>
                                <span>
                                  {t("Conf", "Pouzd.")}{" "}
                                  <strong className="text-foreground">{ev.confidence}/100</strong>
                                </span>
                              </div>
                            </div>

                            <div className="shrink-0 text-right tabular-nums">
                              <div className="text-sm font-extrabold text-primary">
                                {fmtPct(focusedMarket.probability)}
                              </div>
                              <div className="text-[11px] font-medium text-foreground">
                                {hr ? focusedMarket.labelHr.split(" (")[0] : focusedMarket.labelEn}
                              </div>
                              <div className="text-[10px] text-muted-foreground">
                                {t("Fair", "Fer")} {focusedMarket.fairOdd.toFixed(2)}
                                {focusedMarket.bookOdd !== null
                                  ? ` · ${focusedMarket.bookOdd.toFixed(2)}`
                                  : ""}
                                {focusedMarket.isValue && focusedMarket.evPct !== null ? (
                                  <span className="ml-1 font-bold text-primary">
                                    +{focusedMarket.evPct}% EV
                                  </span>
                                ) : null}
                              </div>
                            </div>
                          </div>
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* RIGHT: Detailed Analysis Panel */}
            <div ref={detailRef} className="space-y-4">
              {!activeEval ? (
                <div className="rounded-xl border border-border bg-card p-8 text-center text-xs text-muted-foreground">
                  {t(
                    "Select a match on the left to inspect its Poisson/Dixon–Coles matrix, 4-model consensus, and value scanner.",
                    "Odaberite utakmicu s lijeve strane za prikaz Poisson/Dixon–Coles matrice, konsenzusa 4 modela i skenera vrijednosti.",
                  )}
                </div>
              ) : (
                <div className="space-y-4 rounded-xl border border-border bg-card p-4 sm:p-5">
                  {/* Match Header */}
                  <div className="flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-start sm:justify-between">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                        <span className="font-semibold text-foreground">{activeEval.league}</span>
                        <span>· {formatShortKickoff(activeEval.kickoff, hr)}</span>
                        {qualityBadge(activeEval)}
                        {volBadge(activeEval.volatility)}
                      </div>
                      <h3 className="text-lg font-extrabold text-foreground sm:text-xl">
                        {activeEval.home} <span className="text-muted-foreground">–</span>{" "}
                        {activeEval.away}
                      </h3>
                      {activeEval.actual && (
                        <div className="text-xs font-bold text-primary">
                          {t("Final score", "Konačni rezultat")}: {activeEval.actual}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleSaveTip(activeEval, activeEval.primaryPick)}
                        disabled={isTipTracked(activeEval.fixtureId, activeEval.primaryPick.key)}
                        className="flex items-center gap-1.5 rounded-lg border border-primary/40 bg-primary/15 px-3 py-1.5 text-xs font-semibold text-primary hover:bg-primary/25 disabled:opacity-60"
                      >
                        {isTipTracked(activeEval.fixtureId, activeEval.primaryPick.key) ? (
                          <>
                            <BookmarkCheck size={14} />
                            {t("Tracked", "Praćeno")}
                          </>
                        ) : (
                          <>
                            <BookmarkPlus size={14} />
                            {t("Track tip", "Prati tip")}
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const fx = fixtureById.get(activeEval.fixtureId);
                          if (fx) onOpenFixture(fx);
                        }}
                        className="flex items-center gap-1.5 rounded-lg border border-border bg-secondary px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-secondary/80"
                      >
                        {t("Open Calculator", "Otvori kalkulator")}
                        <ArrowRight size={13} />
                      </button>
                    </div>
                  </div>

                  {/* Core Recommendation Strip */}
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                    <div className="rounded-xl border border-primary/35 bg-primary/10 p-3">
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-primary">
                        {t("Primary goals pick", "Glavni tip")}
                      </div>
                      <div className="mt-1 text-base font-extrabold leading-tight text-foreground">
                        {hr
                          ? activeEval.primaryPick.labelHr.split(" (")[0]
                          : activeEval.primaryPick.labelEn}
                      </div>
                      <div className="mt-1 flex items-center gap-2 text-xs tabular-nums">
                        <span className="font-bold text-primary">
                          {fmtPct(activeEval.primaryPick.probability)}
                        </span>
                        <span className="text-muted-foreground">
                          {t("Fair", "Fer")} {activeEval.primaryPick.fairOdd.toFixed(2)}
                        </span>
                      </div>
                    </div>

                    <div className="rounded-xl border border-border bg-secondary/40 p-3">
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                        BTTS · O/U 2.5
                      </div>
                      <div className="mt-1 space-y-1 text-xs tabular-nums">
                        <div className="flex items-center justify-between gap-2 whitespace-nowrap">
                          <span className="text-muted-foreground">{t("BTTS Yes", "BTTS DA")}</span>
                          <span className="font-bold text-foreground">
                            {fmtPct(activeEval.bttsYes)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 whitespace-nowrap">
                          <span className="text-muted-foreground">Over 2.5</span>
                          <span className="font-bold text-foreground">
                            {fmtPct(activeEval.over25)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 whitespace-nowrap">
                          <span className="text-muted-foreground">Under 2.5</span>
                          <span className="font-bold text-foreground">
                            {fmtPct(activeEval.under25)}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="rounded-xl border border-border bg-secondary/40 p-3">
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                        {t("Confidence & Consensus", "Pouzdanost i konsenzus")}
                      </div>
                      <div className="mt-1 flex items-baseline gap-2 tabular-nums">
                        <span className="text-lg font-extrabold text-foreground">
                          {activeEval.confidence}
                        </span>
                        <span className="text-xs text-muted-foreground">/ 100</span>
                      </div>
                      <div className="text-[11px] text-muted-foreground tabular-nums">
                        BTTS: {activeEval.bttsAgreementCount}/
                        {activeEval.subModels.filter((m) => m.active).length} · O/U 2.5:{" "}
                        {activeEval.ou25AgreementCount}/
                        {activeEval.subModels.filter((m) => m.active).length}
                      </div>
                    </div>
                  </div>

                  {/* Step A: Expected Goals (λ) & FootyStats-style derived metrics */}
                  <div className="space-y-2 rounded-xl border border-border bg-secondary/25 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-foreground">
                        {t(
                          "Step A · Expected Goals (λ) & Team Strength",
                          "Korak A · Očekivani golovi (λ) i snaga momčadi",
                        )}
                      </h4>
                      <span className="text-xs font-bold tabular-nums text-primary">
                        λ {activeEval.lambdaHome.toFixed(2)} : {activeEval.lambdaAway.toFixed(2)} (Σ{" "}
                        {activeEval.expectedTotal.toFixed(2)})
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-4">
                      <div className="rounded-lg border border-border/70 bg-card px-2.5 py-2">
                        <div className="text-[10px] text-muted-foreground">
                          {activeEval.home} {t("Att / Def", "Nap / Obr")}
                        </div>
                        <div className="mt-0.5 font-bold tabular-nums text-foreground">
                          {activeEval.homeAttackIndex.toFixed(2)}× /{" "}
                          {activeEval.homeDefenseIndex.toFixed(2)}×
                        </div>
                      </div>
                      <div className="rounded-lg border border-border/70 bg-card px-2.5 py-2">
                        <div className="text-[10px] text-muted-foreground">
                          {activeEval.away} {t("Att / Def", "Nap / Obr")}
                        </div>
                        <div className="mt-0.5 font-bold tabular-nums text-foreground">
                          {activeEval.awayAttackIndex.toFixed(2)}× /{" "}
                          {activeEval.awayDefenseIndex.toFixed(2)}×
                        </div>
                      </div>
                      <div className="rounded-lg border border-border/70 bg-card px-2.5 py-2">
                        <div className="text-[10px] text-muted-foreground">
                          {t("Clean Sheet % (model)", "Čista mreža % (model)")}
                        </div>
                        <div className="mt-0.5 font-bold tabular-nums text-foreground">
                          {activeEval.homeCleanSheetPct.toFixed(1)}% /{" "}
                          {activeEval.awayCleanSheetPct.toFixed(1)}%
                        </div>
                      </div>
                      <div className="rounded-lg border border-border/70 bg-card px-2.5 py-2">
                        <div className="text-[10px] text-muted-foreground">
                          {t("Failed to Score % (model)", "Bez gola % (model)")}
                        </div>
                        <div className="mt-0.5 font-bold tabular-nums text-foreground">
                          {activeEval.homeFailedToScorePct.toFixed(1)}% /{" "}
                          {activeEval.awayFailedToScorePct.toFixed(1)}%
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Step B & C: 6x6 Exact Score Matrix Heatmap + Under 2.5 breakdown */}
                  <div className="space-y-3 rounded-xl border border-border bg-secondary/25 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-foreground">
                        <Grid3X3 size={14} className="text-primary" />
                        {t(
                          "Step B & C · Poisson / Dixon–Coles Matrix (6×6)",
                          "Korak B i C · Matrica točnih rezultata (6×6)",
                        )}
                      </h4>
                      <div className="flex rounded-lg border border-border bg-card p-0.5 text-[11px]">
                        <button
                          type="button"
                          onClick={() => setHeatmapMode("btts")}
                          className={`rounded-md px-2.5 py-1 font-semibold ${
                            heatmapMode === "btts"
                              ? "bg-primary text-primary-foreground"
                              : "text-muted-foreground"
                          }`}
                        >
                          {t("BTTS cells", "BTTS ćelije")}
                        </button>
                        <button
                          type="button"
                          onClick={() => setHeatmapMode("ou25")}
                          className={`rounded-md px-2.5 py-1 font-semibold ${
                            heatmapMode === "ou25"
                              ? "bg-primary text-primary-foreground"
                              : "text-muted-foreground"
                          }`}
                        >
                          {t("O/U 2.5 cells", "O/U 2.5 ćelije")}
                        </button>
                      </div>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[340px] border-separate border-spacing-1 text-center text-[11px] tabular-nums">
                        <thead>
                          <tr>
                            <th className="p-1 text-[10px] font-medium text-muted-foreground">
                              {t("H \\ A", "D \\ G")}
                            </th>
                            {[0, 1, 2, 3, 4, 5].map((a) => (
                              <th key={a} className="p-1 font-bold text-muted-foreground">
                                {a}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {[0, 1, 2, 3, 4, 5].map((h) => (
                            <tr key={h}>
                              <th className="p-1 font-bold text-muted-foreground">{h}</th>
                              {[0, 1, 2, 3, 4, 5].map((a) => {
                                const cell = activeEval.matrix6x6[h * 6 + a];
                                const prob = cell?.probability ?? 0;
                                const intensity = Math.min(1, prob / maxCellProb);
                                const isHighlighted =
                                  heatmapMode === "btts" ? h >= 1 && a >= 1 : h + a >= 3;
                                const bgClass = isHighlighted
                                  ? intensity > 0.65
                                    ? "bg-primary/40 border-primary text-foreground font-extrabold"
                                    : intensity > 0.35
                                      ? "bg-primary/25 border-primary/50 text-foreground font-semibold"
                                      : "bg-primary/10 border-primary/25 text-foreground"
                                  : intensity > 0.65
                                    ? "bg-gold/30 border-gold/60 text-foreground font-bold"
                                    : "bg-card border-border/60 text-muted-foreground";

                                return (
                                  <td
                                    key={a}
                                    className={`rounded-md border px-1 py-1.5 ${bgClass}`}
                                    title={`${h}:${a} — ${(prob * 100).toFixed(2)}%`}
                                  >
                                    <div>{(prob * 100).toFixed(1)}%</div>
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                      <span>
                        {heatmapMode === "btts"
                          ? t("Green = BTTS Yes (both ≥ 1 goal)", "Zeleno = BTTS DA (oba ≥ 1 gol)")
                          : t(
                              "Green = Over 2.5 (3+ goals) · Gold/Neutral = Under 2.5",
                              "Zeleno = Over 2.5 (3+ golova) · Neutralno/Zlatno = Under 2.5",
                            )}
                      </span>
                      <span className="font-semibold text-foreground tabular-nums">
                        {t("Top exact", "Najvjerojatniji")}: {activeEval.topExactScore.home}:
                        {activeEval.topExactScore.away} (
                        {fmtPct(activeEval.topExactScore.probability)})
                      </span>
                    </div>

                    {/* Explicit Under 2.5 cell-sum breakdown */}
                    <div className="rounded-lg border border-border/80 bg-card p-2.5">
                      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <span className="font-semibold text-foreground">
                          {t("Under 2.5 exact cell sum", "Zbroj ćelija za Under 2.5")}
                        </span>
                        <span className="font-bold tabular-nums text-primary">
                          Σ = {(under25Sum * 100).toFixed(1)}%
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1.5 text-[11px] tabular-nums">
                        {activeEval.under25Breakdown.map((b) => (
                          <span
                            key={b.score}
                            className="rounded border border-border bg-secondary/50 px-2 py-0.5 text-foreground"
                          >
                            <strong>{b.score}</strong>: {(b.probability * 100).toFixed(1)}%
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Step D: 4-Model Consensus Table */}
                  <div className="space-y-2 rounded-xl border border-border bg-secondary/25 p-3.5">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-foreground">
                      {t(
                        "Step D · 4-Model Consensus (Deterministic)",
                        "Korak D · Konsenzus 4 matematička modela",
                      )}
                    </h4>
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[400px] text-left text-xs tabular-nums">
                        <thead>
                          <tr className="border-b border-border text-muted-foreground">
                            <th className="pb-1.5 pr-2 font-medium">{t("Model", "Model")}</th>
                            <th className="pb-1.5 pr-2 font-medium">{t("Weight", "Težina")}</th>
                            <th className="pb-1.5 pr-2 font-medium">λH : λA</th>
                            <th className="pb-1.5 pr-2 font-medium">BTTS</th>
                            <th className="pb-1.5 font-medium">O/U 2.5</th>
                          </tr>
                        </thead>
                        <tbody>
                          {activeEval.subModels.map((m) => (
                            <tr
                              key={m.id}
                              className={`border-b border-border/50 last:border-0 ${!m.active ? "opacity-45" : ""}`}
                            >
                              <td className="py-2 pr-2 font-semibold text-foreground">
                                {hr ? m.nameHr : m.nameEn}
                                {!m.active && (
                                  <span className="ml-1.5 text-[10px] font-normal text-muted-foreground">
                                    ({t("no odds", "nema kvota")})
                                  </span>
                                )}
                              </td>
                              <td className="py-2 pr-2 text-muted-foreground">
                                {m.active ? `${Math.round(m.weight * 100)}%` : "—"}
                              </td>
                              <td className="py-2 pr-2 text-foreground">
                                {m.lambdaHome.toFixed(2)} : {m.lambdaAway.toFixed(2)}
                              </td>
                              <td className="py-2 pr-2">
                                <span className="font-bold text-foreground">
                                  {fmtPct(m.bttsYes)}
                                </span>{" "}
                                <span className="text-[10px] text-muted-foreground">
                                  ({hr ? m.bttsPick : m.bttsPick === "DA" ? "YES" : "NO"})
                                </span>
                              </td>
                              <td className="py-2">
                                <span className="font-bold text-foreground">
                                  {fmtPct(m.over25)}
                                </span>{" "}
                                <span className="text-[10px] text-muted-foreground">
                                  ({m.ou25Pick})
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Step E: Value Scanner & Custom Odd Checker (all 8 markets) */}
                  <div className="space-y-2 rounded-xl border border-border bg-secondary/25 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-foreground">
                        <TrendingUp size={14} className="text-primary" />
                        {t(
                          "Step E · Value Scanner & Custom Odd EV%",
                          "Korak E · Skener vrijednosti i provjera vlastite kvote",
                        )}
                      </h4>
                      <span className="text-[11px] text-muted-foreground">
                        {t("Fair odd = 100 / probability %", "Fer tečaj = 100 / postotak")}
                      </span>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[540px] text-left text-xs tabular-nums">
                        <thead>
                          <tr className="border-b border-border text-muted-foreground">
                            <th className="pb-1.5 pr-2 font-medium">{t("Market", "Tržište")}</th>
                            <th className="pb-1.5 pr-2 font-medium">%</th>
                            <th className="pb-1.5 pr-2 font-medium">{t("Fair", "Fer")}</th>
                            <th className="pb-1.5 pr-2 font-medium">{t("Book", "Tržište")}</th>
                            <th className="pb-1.5 pr-2 font-medium">
                              {t("Your odd", "Tvoja kvota")}
                            </th>
                            <th className="pb-1.5 pr-2 font-medium">EV% / Kelly</th>
                            <th className="pb-1.5 text-right font-medium">{t("Track", "Prati")}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {activeEval.markets.map((m) => {
                            const fieldKey = `${activeEval.fixtureId}:${m.key}`;
                            const customRaw = customOdds[fieldKey] ?? "";
                            const customNum = parseOddInput(customRaw);
                            const oddUsed = customNum ?? m.bookOdd;
                            const val = computeGoalValue(m.probability, oddUsed);
                            const tracked = isTipTracked(activeEval.fixtureId, m.key);
                            return (
                              <tr key={m.key} className="border-b border-border/50 last:border-0">
                                <td className="py-2 pr-2 font-medium text-foreground">
                                  {hr ? m.labelHr.split(" (")[0] : m.labelEn}
                                </td>
                                <td className="py-2 pr-2 font-bold text-foreground">
                                  {fmtPct(m.probability)}
                                </td>
                                <td className="py-2 pr-2 text-muted-foreground">
                                  {m.fairOdd.toFixed(2)}
                                </td>
                                <td className="py-2 pr-2 text-foreground">
                                  {m.bookOdd !== null ? (
                                    fmtOdd(m.bookOdd)
                                  ) : (
                                    <span className="text-[10px] text-muted-foreground">
                                      {t("No odd", "Nema kvote")}
                                    </span>
                                  )}
                                </td>
                                <td className="py-2 pr-2">
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    value={customRaw}
                                    onChange={(e) =>
                                      setCustomOdds((prev) => ({
                                        ...prev,
                                        [fieldKey]: e.target.value,
                                      }))
                                    }
                                    placeholder={m.fairOdd.toFixed(2)}
                                    aria-label={t(
                                      `Custom odd for ${m.labelEn}`,
                                      `Vlastita kvota za ${m.labelHr}`,
                                    )}
                                    className="w-16 rounded border border-border bg-input-background px-1.5 py-0.5 text-xs text-foreground"
                                  />
                                </td>
                                <td className="py-2 pr-2">
                                  {val.evPct === null ? (
                                    <span className="text-muted-foreground">—</span>
                                  ) : (
                                    <span
                                      className={
                                        val.isValue
                                          ? "font-bold text-primary"
                                          : "text-muted-foreground"
                                      }
                                    >
                                      {val.evPct > 0 ? "+" : ""}
                                      {val.evPct}%
                                      {val.quarterKellyPct > 0 ? ` · ${val.quarterKellyPct}%` : ""}
                                    </span>
                                  )}
                                </td>
                                <td className="py-2 text-right">
                                  <button
                                    type="button"
                                    disabled={tracked}
                                    onClick={() => handleSaveTip(activeEval, m)}
                                    aria-label={t(`Track ${m.labelEn}`, `Prati ${m.labelHr}`)}
                                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-semibold ${
                                      tracked
                                        ? "border-primary/30 bg-primary/10 text-primary opacity-70"
                                        : "border-border bg-card text-foreground hover:border-primary/50 hover:text-primary"
                                    }`}
                                  >
                                    {tracked ? (
                                      <CheckCircle2 size={12} />
                                    ) : (
                                      <BookmarkPlus size={12} />
                                    )}
                                    {tracked ? t("Saved", "Spremljeno") : t("Save", "Spremi")}
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Honest Statistical Note */}
                  <div className="flex items-start gap-2 rounded-lg border border-border/70 bg-background/40 px-3 py-2 text-[11px] text-muted-foreground">
                    <Info size={14} className="mt-0.5 shrink-0 text-primary" />
                    <span>
                      {t(
                        "Realistic ceiling: filtered goals models typically hit 57–72% long-term depending on league and market line. No model guarantees profit. Clean Sheet % and Failed to Score % shown above are Poisson-derived from expected goals (λ).",
                        "Realna očekivanja: filtrirani modeli za tržišta golova dugoročno postižu 57–72% ovisno o ligi i liniji — nijedan sustav ne garantira dobitak. Postoci 'Čista mreža' i 'Bez gola' izvedeni su matematički iz očekivanih golova (λ).",
                      )}
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
