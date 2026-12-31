import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  ArrowDownRight,
  BarChart3,
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  FileSpreadsheet,
  Flag,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Trash2,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { toast } from "sonner";
import {
  CORNERS_MIN_DATE,
  CORNERS_PRESETS,
  addDaysYmd,
  computeCorners,
  evaluateCornersSettlement,
  formatZagrebDate,
  summarizeAccuracyLog,
} from "./model/cornersEngine";
import type {
  CornersAccuracyEntry,
  CornersDailyResponse,
  CornersInput,
  EspnCornerGameSummary,
  GameStateContext,
  PlayStyleContext,
  WeatherContext,
} from "./model/types";
import { fetchDailyCorners, fetchDeepCornerHydration } from "./api";

const BRIER_STORAGE_KEY = "scoreoracle-corners-brier-log";

function readBrierLog(): CornersAccuracyEntry[] {
  try {
    const raw = localStorage.getItem(BRIER_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as CornersAccuracyEntry[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeBrierLog(entries: CornersAccuracyEntry[]): void {
  try {
    localStorage.setItem(BRIER_STORAGE_KEY, JSON.stringify(entries.slice(0, 300)));
  } catch {
    // Ignore blocked storage
  }
}

function formatZagrebDayTime(iso: string): string {
  const dt = new Date(iso);
  if (!Number.isFinite(dt.getTime())) return "--:--";
  return new Intl.DateTimeFormat("hr-HR", {
    timeZone: "Europe/Zagreb",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(dt);
}

function pct(val: number | null, digits = 1): string {
  if (val === null || !Number.isFinite(val)) return "—";
  return `${(val * 100).toFixed(digits)}%`;
}

function signed(val: number | null, digits = 1, suffix = ""): string {
  if (val === null || !Number.isFinite(val)) return "—";
  return `${val > 0 ? "+" : ""}${val.toFixed(digits)}${suffix}`;
}

function NumInput({
  label,
  hint,
  value,
  step = "0.1",
  min = 0,
  max = 30,
  onChange,
}: {
  label: string;
  hint?: string;
  value: number;
  step?: string;
  min?: number;
  max?: number;
  onChange: (v: number) => void;
}) {
  return (
    <label className="flex flex-col gap-1 text-xs">
      <span className="font-semibold text-foreground flex items-center justify-between gap-1">
        <span>{label}</span>
        {hint ? (
          <span className="text-[11px] font-normal text-muted-foreground">{hint}</span>
        ) : null}
      </span>
      <input
        type="number"
        inputMode="decimal"
        step={step}
        min={min}
        max={max}
        value={value}
        onChange={(e) => {
          const parsed = Number(e.target.value);
          if (Number.isFinite(parsed)) onChange(parsed);
        }}
        className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-sm font-semibold tabular-nums text-foreground outline-none focus:border-primary"
      />
    </label>
  );
}

function OddField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number | null;
  onChange: (v: number | null) => void;
}) {
  return (
    <label className="flex flex-col gap-1 text-xs">
      <span className="font-semibold text-foreground">{label}</span>
      <input
        type="number"
        inputMode="decimal"
        step="0.01"
        min={1.01}
        max={50}
        placeholder="1.90"
        value={value === null ? "" : value}
        onChange={(e) => {
          const raw = e.target.value.trim();
          if (!raw) {
            onChange(null);
            return;
          }
          const n = Number(raw);
          if (Number.isFinite(n)) onChange(n);
        }}
        className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-sm font-semibold tabular-nums text-foreground outline-none focus:border-primary"
      />
    </label>
  );
}

export function CornersTab({ lang = "hr" }: { lang?: "hr" | "en" }) {
  const t = (en: string, hr: string) => (lang === "hr" ? hr : en);
  const todayZagreb = useMemo(() => formatZagrebDate(new Date()), []);

  const [startDate, setStartDate] = useState<string>(todayZagreb);
  const [leagueFilter, setLeagueFilter] = useState<string>("all");
  const [sideFilter, setSideFilter] = useState<"all" | "OVER" | "UNDER">("all");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [sortBy, setSortBy] = useState<"prob" | "high" | "low" | "time">("prob");

  const [dailyData, setDailyData] = useState<CornersDailyResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [hydratingId, setHydratingId] = useState<string | null>(null);

  // Calculator state
  const [calcInput, setCalcInput] = useState<CornersInput>(() => ({
    homeTeamName: lang === "hr" ? "Domaćin" : "Home",
    awayTeamName: lang === "hr" ? "Gost" : "Away",
    leagueName: "Premier League",
    ...CORNERS_PRESETS.balanced,
  }));
  const [loadedGameId, setLoadedGameId] = useState<string | null>(null);
  const [formulaSep, setFormulaSep] = useState<";" | ",">(";");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Brier accuracy log state
  const [brierLog, setBrierLog] = useState<CornersAccuracyEntry[]>([]);
  const [actualCornersInput, setActualCornersInput] = useState<string>("10");
  const [closingOddInput, setClosingOddInput] = useState<string>("");

  useEffect(() => {
    setBrierLog(readBrierLog());
  }, []);

  const loadSlate = useCallback(
    async (forceRefresh = false) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetchDailyCorners({
          startDateZagreb: startDate,
          forceRefresh,
        });
        setDailyData(res);
      } catch (e) {
        setError(
          e instanceof Error
            ? e.message
            : lang === "hr"
              ? "Greška pri učitavanju kornera s ESPN-a."
              : "Failed to load ESPN corners slate.",
        );
      } finally {
        setLoading(false);
      }
    },
    [startDate, lang],
  );

  useEffect(() => {
    void loadSlate(false);
  }, [loadSlate]);

  const liveCalc = useMemo(() => computeCorners(calcInput), [calcInput]);
  const brierSummary = useMemo(() => summarizeAccuracyLog(brierLog), [brierLog]);

  const filteredGames = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = (dailyData?.games ?? []).filter((g) => {
      if (leagueFilter !== "all" && g.leagueSlug !== leagueFilter) return false;
      if (sideFilter !== "all" && g.calc.optimalSide !== sideFilter) return false;
      if (q) {
        const hay = `${g.homeTeamName} ${g.awayTeamName} ${g.leagueName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortBy === "time") return a.kickoffIso.localeCompare(b.kickoffIso);
      if (sortBy === "high") return b.calc.lambdaTotal - a.calc.lambdaTotal;
      if (sortBy === "low") return a.calc.lambdaTotal - b.calc.lambdaTotal;
      if (b.calc.optimalProb !== a.calc.optimalProb) {
        return b.calc.optimalProb - a.calc.optimalProb;
      }
      return a.kickoffIso.localeCompare(b.kickoffIso);
    });
  }, [dailyData, leagueFilter, sideFilter, searchQuery, sortBy]);

  const loadIntoCalculator = (game: EspnCornerGameSummary) => {
    setCalcInput({ ...game.input, customFactorHome: null, customFactorAway: null });
    setLoadedGameId(game.id);
    if (game.actualCornersTotal !== null) {
      setActualCornersInput(String(game.actualCornersTotal));
    }
    toast.success(
      t(
        `Loaded ${game.homeTeamName} – ${game.awayTeamName} into calculator.`,
        `Učitano u kalkulator: ${game.homeTeamName} – ${game.awayTeamName}`,
      ),
    );
    document.getElementById("corners-calculator")?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  };

  const handleDeepHydrate = async (game: EspnCornerGameSummary) => {
    setHydratingId(game.id);
    try {
      const deep = await fetchDeepCornerHydration({
        leagueSlug: game.leagueSlug,
        homeTeamId: game.homeTeamId,
        awayTeamId: game.awayTeamId,
        homeTeamName: game.homeTeamName,
        awayTeamName: game.awayTeamName,
        leagueName: game.leagueName,
        beforeDateZagreb: game.dateZagreb,
        homeWinProbEst: game.homeWinProbEst,
      });
      setCalcInput({ ...deep.input, customFactorHome: null, customFactorAway: null });
      setLoadedGameId(game.id);
      toast.success(
        t(
          `Deep 65/35% hydrated (${deep.homeSamplesUsed}/${deep.awaySamplesUsed} matches).`,
          `Dubinski uzorak 65%/35% učitan (${deep.homeSamplesUsed} dom. / ${deep.awaySamplesUsed} gost. ut.).`,
        ),
      );
      document.getElementById("corners-calculator")?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    } catch (e) {
      toast.error(
        e instanceof Error
          ? e.message
          : t("Deep hydration failed.", "Dubinsko učitavanje nije uspjelo."),
      );
    } finally {
      setHydratingId(null);
    }
  };

  const applyPreset = (key: "balanced" | "high_wing" | "low_closed") => {
    setLoadedGameId(null);
    setCalcInput({
      homeTeamName: t("Home", "Domaćin"),
      awayTeamName: t("Away", "Gost"),
      leagueName: "Premier League",
      ...CORNERS_PRESETS[key],
      customFactorHome: null,
      customFactorAway: null,
    });
  };

  const handleSaveBrierEntry = () => {
    const actualNum = Number(actualCornersInput);
    if (!Number.isFinite(actualNum) || actualNum < 0 || actualNum > 35) {
      toast.error(
        t(
          "Enter a valid total corners count (0–35).",
          "Unesite valjani stvarni broj kornera (0–35).",
        ),
      );
      return;
    }

    const closingOdd = Number(closingOddInput);
    const predictedSide = liveCalc.lineTipSide;
    const pPredicted = predictedSide === "OVER" ? liveCalc.pOver : liveCalc.pUnder;
    const modelFairOdd =
      predictedSide === "OVER" ? liveCalc.modelFairOddOver : liveCalc.modelFairOddUnder;

    const settled = evaluateCornersSettlement({
      line: calcInput.line,
      predictedSide,
      pPredictedSide: pPredicted,
      actualTotalCorners: Math.round(actualNum),
    });

    const entry: CornersAccuracyEntry = {
      id: `${Date.now()}`,
      dateZagreb: todayZagreb,
      matchLabel: `${calcInput.homeTeamName || "Domaćin"} – ${calcInput.awayTeamName || "Gost"}`,
      leagueName: calcInput.leagueName || "Nogomet",
      line: calcInput.line,
      predictedSide,
      pPredictedSide: pPredicted,
      modelFairOdd,
      closingOdd: Number.isFinite(closingOdd) && closingOdd > 1.01 ? closingOdd : null,
      actualTotalCorners: Math.round(actualNum),
      outcome: settled.outcome,
      brierScore: settled.brierScore,
    };

    const next = [entry, ...brierLog].slice(0, 300);
    setBrierLog(next);
    writeBrierLog(next);
    toast.success(t("Added to Brier accuracy log.", "Zabilježeno u Brier evidenciju točnosti."));
  };

  const formulas = useMemo(() => {
    const s = formulaSep;
    const tr = (en: string, hr: string) => (lang === "hr" ? hr : en);
    return [
      {
        id: "lam_d",
        title: tr(
          "1a. Home Expected Corners (Lambda_D)",
          "1a. Očekivani korneri domaćina (Lambda_D)",
        ),
        cell: "B14",
        formula: "=((B2*B5)/B7)*B8",
      },
      {
        id: "lam_g",
        title: tr("1b. Away Expected Corners (Lambda_G)", "1b. Očekivani korneri gosta (Lambda_G)"),
        cell: "B15",
        formula: "=((B4*B3)/B6)*B9",
      },
      {
        id: "lam_tot",
        title: tr(
          "2. Total Expected Corners (Lambda_Ukupno)",
          "2. Ukupno očekivani korneri (Lambda_Ukupno)",
        ),
        cell: "B16",
        formula: "=B14+B15",
      },
      {
        id: "half_under",
        title: tr(
          "3a. Half-line P_Under (e.g. 9.5 -> k=9)",
          "3a. Pola linije P_Under (npr. 9,5 -> INT(Linija))",
        ),
        cell: "B17",
        formula: `=POISSON.DIST(INT(B10)${s}B16${s}TRUE)`,
      },
      {
        id: "half_over",
        title: tr("3b. Half-line P_Over", "3b. Pola linije P_Over"),
        cell: "B18",
        formula: "=1-B17",
      },
      {
        id: "whole_push",
        title: tr("4a. Whole Asian P_Push (e.g. 9.0)", "4a. Cijela granica P_Push (npr. 9,0)"),
        cell: "B19",
        formula: `=POISSON.DIST(B10${s}B16${s}FALSE)`,
      },
      {
        id: "whole_under",
        title: tr("4b. Whole Asian P_Under (< k)", "4b. Cijela granica P_Under (< k)"),
        cell: "B20",
        formula: `=POISSON.DIST(B10-1${s}B16${s}TRUE)`,
      },
      {
        id: "whole_over",
        title: tr("4c. Whole Asian P_Over (> k)", "4c. Cijela granica P_Over (> k)"),
        cell: "B21",
        formula: `=1-POISSON.DIST(B10${s}B16${s}TRUE)`,
      },
      {
        id: "fair_over",
        title: tr(
          "5. No-Vig Fair Market Prob (Fair_Over)",
          "5. Čista tržišna vjerojatnost (Fair_Over)",
        ),
        cell: "B22",
        formula: "=(1/B11)/((1/B11)+(1/B12))",
      },
      {
        id: "ev_half",
        title: tr(
          "6a. EV Over (Half-line, e.g. 9.5)",
          "6a. Očekivana vrijednost EV_Over (pola granice)",
        ),
        cell: "B23",
        formula: "=(B18*B11)-1",
      },
      {
        id: "ev_whole",
        title: tr(
          "6b. EV Over (Whole Asian w/ Push)",
          "6b. Očekivana vrijednost EV_Over (cijela granica s Pushom)",
        ),
        cell: "B24",
        formula: "=(B21*(B11-1))-B20",
      },
      {
        id: "brier",
        title: tr(
          "7. Brier Score (Actual_1_or_0 in B13)",
          "7. Brier Score (Stvarni_1_ili_0 u B13)",
        ),
        cell: "B25",
        formula: "=(B18-B13)^2",
      },
    ];
  }, [formulaSep, lang]);

  const copyFormula = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      toast.success(t("Formula copied.", "Formula kopirana."));
      setTimeout(() => setCopiedKey((c) => (c === key ? null : c)), 1800);
    } catch {
      toast.error(t("Clipboard unavailable.", "Međuspremnik nije dostupan."));
    }
  };

  return (
    <section className="panel tab-panel space-y-6">
      {/* Header */}
      <div className="panel-heading flex-wrap gap-3">
        <div>
          <h2 className="flex items-center gap-2">
            <Flag size={20} className="text-primary" />
            {t(
              "Corners (Over / Under) — 7-Day ESPN & Negative Binomial Model",
              "Korneri (Više / Manje) — 7-Dnevni ESPN & Negativna Binomna",
            )}
          </h2>
          <p>
            {t(
              "Opponent-adjusted expected corners (65% season / 35% recent), context multipliers, Negative Binomial (r) & Poisson probabilities, Asian lines, EV & Brier score (Europe/Zagreb · 2026+).",
              "Prilagodba snazi protivnika (65% sezona / 35% nedavna forma), kontekst utakmice, negativna binomna raspodjela (r) vs Poisson, azijske granice, EV i Brier provjera (Europe/Zagreb · 2026+).",
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              document.getElementById("corners-calculator")?.scrollIntoView({
                behavior: "smooth",
                block: "start",
              })
            }
            className="rounded-lg border border-primary/40 bg-primary/15 px-3 py-1.5 text-xs font-bold text-primary hover:bg-primary/25 inline-flex items-center gap-1.5"
          >
            <ArrowDownRight size={14} />
            {t("Calculator", "Kalkulator")}
          </button>
          <button
            type="button"
            onClick={() =>
              document.getElementById("corners-brier")?.scrollIntoView({
                behavior: "smooth",
                block: "start",
              })
            }
            className="rounded-lg border border-border bg-background/70 px-3 py-1.5 text-xs font-bold text-foreground hover:border-primary/50 inline-flex items-center gap-1.5"
          >
            <BarChart3 size={14} className="text-emerald-400" />
            Brier ({brierSummary.total})
          </button>
        </div>
      </div>

      {/* SECTION A: 7-Day ESPN Football Slate */}
      <div className="space-y-4">
        <div className="rounded-xl border border-border bg-card/70 p-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={startDate <= CORNERS_MIN_DATE || loading}
              onClick={() =>
                setStartDate((d) => {
                  const prev = addDaysYmd(d, -7);
                  return prev < CORNERS_MIN_DATE ? CORNERS_MIN_DATE : prev;
                })
              }
              className="rounded-lg border border-border bg-background/70 p-2 text-foreground hover:border-primary/50 disabled:opacity-40"
              aria-label={t("Previous 7 days", "Prethodnih 7 dana")}
            >
              <ChevronLeft size={15} />
            </button>

            <label className="inline-flex items-center gap-2 rounded-lg border border-border bg-background/70 px-3 py-1.5 text-xs font-semibold text-foreground">
              <Calendar size={14} className="text-primary" />
              <input
                type="date"
                min={CORNERS_MIN_DATE}
                value={startDate}
                onChange={(e) => {
                  const v = e.target.value;
                  if (v && v >= CORNERS_MIN_DATE) setStartDate(v);
                }}
                className="bg-transparent outline-none text-foreground"
              />
            </label>

            <button
              type="button"
              disabled={loading}
              onClick={() => setStartDate((d) => addDaysYmd(d, 7))}
              className="rounded-lg border border-border bg-background/70 p-2 text-foreground hover:border-primary/50 disabled:opacity-40"
              aria-label={t("Next 7 days", "Sljedećih 7 dana")}
            >
              <ChevronRight size={15} />
            </button>

            <button
              type="button"
              disabled={loading}
              onClick={() => setStartDate(todayZagreb)}
              className="rounded-lg border border-border bg-background/70 px-2.5 py-1.5 text-xs font-bold text-foreground hover:border-primary/50"
            >
              {t("Today (7 days)", "Danas (7 dana)")}
            </button>
          </div>

          <button
            type="button"
            onClick={() => void loadSlate(true)}
            disabled={loading}
            className="rounded-lg border border-border bg-background/70 px-3 py-1.5 text-xs font-bold text-foreground hover:border-primary/50 inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
            {t("Refresh ESPN", "Osvježi ESPN")}
          </button>
        </div>

        {/* Summary & Filters */}
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
          <p className="text-muted-foreground leading-relaxed">
            {dailyData
              ? `${dailyData.games.length} ${t("matches", "utakmica")} (${dailyData.startDateZagreb} → ${dailyData.endDateZagreb}) · ${dailyData.boxscoreCount} ESPN boxscore · ${dailyData.overCount} ${t("OVER", "VIŠE")} / ${dailyData.underCount} ${t("UNDER", "MANJE")}`
              : t(
                  "Fetching 7-day ESPN soccer slate & boxscore corners...",
                  "Dohvaćam 7-dnevni raspored i stvarne kornere s ESPN-a...",
                )}
          </p>

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 py-1">
              <Search size={13} className="text-muted-foreground" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t("Team or league...", "Tim ili liga...")}
                className="w-28 sm:w-36 bg-transparent text-xs text-foreground outline-none"
              />
            </label>

            <select
              aria-label={t("Filter by league", "Filtriraj po ligi")}
              value={leagueFilter}
              onChange={(e) => setLeagueFilter(e.target.value)}
              className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-semibold text-foreground outline-none focus:border-primary"
            >
              <option value="all">{t("All leagues", "Sve lige")}</option>
              {(dailyData?.leagues ?? []).map((lg) => (
                <option key={lg.slug} value={lg.slug}>
                  {lg.name} ({lg.count})
                </option>
              ))}
            </select>

            {(["all", "OVER", "UNDER"] as const).map((side) => (
              <button
                key={side}
                type="button"
                onClick={() => setSideFilter(side)}
                className={`rounded-lg border px-2.5 py-1.5 text-xs font-bold transition ${
                  sideFilter === side
                    ? "border-primary bg-primary/15 text-primary"
                    : "border-border bg-background text-muted-foreground hover:text-foreground"
                }`}
              >
                {side === "all"
                  ? t("All picks", "Svi tipovi")
                  : side === "OVER"
                    ? t("OVER only", "Samo VIŠE")
                    : t("UNDER only", "Samo MANJE")}
              </button>
            ))}

            <select
              aria-label={t("Sort matches", "Sortiraj utakmice")}
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as "prob" | "high" | "low" | "time")}
              className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-semibold text-foreground outline-none focus:border-primary"
            >
              <option value="prob">
                {t("Sort: Best % confidence", "Sort: Najbolja vjerojatnost")}
              </option>
              <option value="high">
                {t("Sort: Highest λ corners", "Sort: Najviše λ kornera")}
              </option>
              <option value="low">{t("Sort: Lowest λ corners", "Sort: Najmanje λ kornera")}</option>
              <option value="time">{t("Sort: Kickoff time", "Sort: Datum i vrijeme")}</option>
            </select>
          </div>
        </div>

        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-sm text-rose-300">
            {error}
          </div>
        )}

        {loading && !dailyData ? (
          <div className="rounded-xl border border-border bg-card/60 p-10 text-center text-sm text-muted-foreground">
            <RefreshCw size={22} className="mx-auto mb-2 animate-spin text-primary" />
            {t(
              "Hydrating ESPN corner & cross boxscores across 7 days (Zagreb TZ)...",
              "Učitavam ESPN statistiku kornera i centaršuteva za idućih 7 dana (Zagreb)...",
            )}
          </div>
        ) : filteredGames.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
            {dailyData
              ? lang === "hr"
                ? dailyData.noteHr
                : dailyData.noteEn
              : t("No fixtures match filter.", "Nema utakmica za odabrani filter.")}
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
            {filteredGames.map((game) => {
              const isLoaded = loadedGameId === game.id;
              const isOver = game.calc.optimalSide === "OVER";
              const isHydrating = hydratingId === game.id;
              const tipColors = isOver
                ? "border-emerald-500/35 bg-emerald-500/12 text-emerald-400"
                : "border-sky-500/35 bg-sky-500/12 text-sky-400";

              return (
                <article
                  key={game.id}
                  className={`rounded-xl border p-4 flex flex-col gap-3 transition ${
                    isLoaded
                      ? "border-primary bg-primary/5"
                      : "border-border/80 bg-card/80 hover:border-primary/40"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] text-muted-foreground flex flex-wrap items-center gap-1.5">
                        <span className="font-bold text-primary">{game.leagueName}</span>
                        <span>·</span>
                        <span className="tabular-nums">
                          {formatZagrebDayTime(game.kickoffIso)} CET
                        </span>
                        <span>·</span>
                        <span>
                          {t("Samples", "Uzorak")} {game.homeSampleCount}/{game.awaySampleCount}
                        </span>
                        {game.input.style === "wing_cross_heavy" && (
                          <>
                            <span>·</span>
                            <span className="text-amber-400 font-semibold">
                              {t("Wing/Cross", "Krilni centaršutevi")}
                            </span>
                          </>
                        )}
                        {game.actualCornersTotal !== null && (
                          <span className="font-bold text-foreground">
                            · {t("Actual", "Stvarno")}: {game.actualCornersTotal} (
                            {game.actualCornersHome}:{game.actualCornersAway})
                          </span>
                        )}
                      </div>
                      <h3 className="mt-1 text-sm sm:text-base font-bold text-foreground leading-snug">
                        {game.homeTeamName}{" "}
                        <span className="text-muted-foreground font-normal">–</span>{" "}
                        {game.awayTeamName}
                      </h3>
                    </div>

                    <div
                      className={`shrink-0 rounded-lg border px-2.5 py-1 text-xs font-extrabold ${tipColors}`}
                    >
                      {isOver
                        ? `${t("OVER", "VIŠE")} ${game.calc.optimalLine}`
                        : `${t("UNDER", "MANJE")} ${game.calc.optimalLine}`}
                    </div>
                  </div>

                  {/* 4 Key Model Numbers */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                    <div className="rounded-lg bg-background/60 border border-border/60 px-2.5 py-1.5">
                      <div className="text-[10px] text-muted-foreground">Lambda_D</div>
                      <div className="font-bold tabular-nums text-foreground">
                        {game.calc.lambdaHome.toFixed(2)}
                      </div>
                    </div>
                    <div className="rounded-lg bg-background/60 border border-border/60 px-2.5 py-1.5">
                      <div className="text-[10px] text-muted-foreground">Lambda_G</div>
                      <div className="font-bold tabular-nums text-foreground">
                        {game.calc.lambdaAway.toFixed(2)}
                      </div>
                    </div>
                    <div className="rounded-lg bg-background/60 border border-border/60 px-2.5 py-1.5">
                      <div className="text-[10px] text-muted-foreground">Lambda_Ukupno</div>
                      <div className="font-bold tabular-nums text-primary">
                        {game.calc.lambdaTotal.toFixed(2)}
                      </div>
                    </div>
                    <div className="rounded-lg bg-background/60 border border-border/60 px-2.5 py-1.5">
                      <div className="text-[10px] text-muted-foreground">
                        NegBin (r={game.input.dispersionR})
                      </div>
                      <div className="font-bold tabular-nums text-foreground">
                        {pct(game.calc.optimalProb)}{" "}
                        <span className="text-[10px] font-normal text-muted-foreground">
                          @{game.calc.optimalFairOdd.toFixed(2)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-border/50 text-xs">
                    <span className="text-muted-foreground tabular-nums">
                      CF/CA: {game.calc.cfHomeBlended.toFixed(1)}/
                      {game.calc.caHomeBlended.toFixed(1)} vs {game.calc.cfAwayBlended.toFixed(1)}/
                      {game.calc.caAwayBlended.toFixed(1)}
                    </span>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={isHydrating}
                        onClick={() => void handleDeepHydrate(game)}
                        className="rounded-lg border border-border bg-background/80 px-2.5 py-1 text-xs font-semibold text-foreground hover:border-primary/50 disabled:opacity-50"
                      >
                        {isHydrating
                          ? t("Loading 65/35%...", "Učitavam 65/35%...")
                          : t("Deep 65/35% →", "Dubinski 65/35% →")}
                      </button>
                      <button
                        type="button"
                        onClick={() => loadIntoCalculator(game)}
                        className="rounded-lg border border-primary/40 bg-primary/12 px-2.5 py-1 text-xs font-bold text-primary hover:bg-primary/25 transition"
                      >
                        {t("Into calculator →", "U kalkulator →")}
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* SECTION B: Interactive Corners Calculator */}
      <div
        id="corners-calculator"
        className="rounded-2xl border border-primary/30 bg-card/85 p-4 sm:p-5 space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 pb-3.5">
          <div>
            <h3 className="text-base sm:text-lg font-extrabold text-foreground flex items-center gap-2">
              <SlidersHorizontal size={18} className="text-primary" />
              {t(
                "Corners Over/Under Calculator (Opponent-Adjusted + Negative Binomial)",
                "Kalkulator za zbroj kornera (Prilagodba protivniku + Negativna binomna)",
              )}
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              {loadedGameId
                ? `${t("Active match:", "Aktivna utakmica:")} ${calcInput.homeTeamName} – ${calcInput.awayTeamName} (${calcInput.leagueName})`
                : t(
                    "Enter CF, CA, 65%/35% form weights, game context, and distribution (Negative Binomial r=12..20) or load any ESPN match above.",
                    "Unesite CF, CA, ponder forme (65%/35%), kontekst igre i odaberite negativnu binomnu ili Poissonovu raspodjelu.",
                  )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => applyPreset("balanced")}
              className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-bold text-foreground hover:border-primary/50"
            >
              {t("Balanced", "Uravnotežena")}
            </button>
            <button
              type="button"
              onClick={() => applyPreset("high_wing")}
              className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-bold text-foreground hover:border-primary/50"
            >
              {t("Fav vs Low Block", "Favorit vs Niski blok")}
            </button>
            <button
              type="button"
              onClick={() => applyPreset("low_closed")}
              className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-bold text-foreground hover:border-primary/50"
            >
              {t("Tight / Central", "Zatvorena (Sredina)")}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-[1.15fr_0.85fr] gap-5">
          {/* LEFT: Inputs */}
          <div className="space-y-4">
            {/* 1. CF, CA, League & Form Blend */}
            <div className="rounded-xl border border-border/80 bg-background/40 p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-extrabold uppercase tracking-wide text-primary">
                  {t(
                    "1. Team Corners For (CF) & Allowed (CA) + Recency Blend",
                    "1. Izvedeni (CF) i Dopušteni (CA) korneri + Ponder forme",
                  )}
                </span>
                <span className="text-[11px] font-semibold text-muted-foreground tabular-nums">
                  {Math.round(calcInput.seasonWeight * 100)}% sezona /{" "}
                  {Math.round((1 - calcInput.seasonWeight) * 100)}% zadnjih 6–8
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <NumInput
                  label="CF_D sezona"
                  hint={`-> ${liveCalc.cfHomeBlended}`}
                  value={calcInput.cfHomeSeason}
                  min={1}
                  max={14}
                  onChange={(v) => setCalcInput((p) => ({ ...p, cfHomeSeason: v }))}
                />
                <NumInput
                  label="CF_D zad. 6-8"
                  value={calcInput.cfHomeRecent}
                  min={1}
                  max={14}
                  onChange={(v) => setCalcInput((p) => ({ ...p, cfHomeRecent: v }))}
                />
                <NumInput
                  label="CA_D sezona"
                  hint={`-> ${liveCalc.caHomeBlended}`}
                  value={calcInput.caHomeSeason}
                  min={1}
                  max={14}
                  onChange={(v) => setCalcInput((p) => ({ ...p, caHomeSeason: v }))}
                />
                <NumInput
                  label="CA_D zad. 6-8"
                  value={calcInput.caHomeRecent}
                  min={1}
                  max={14}
                  onChange={(v) => setCalcInput((p) => ({ ...p, caHomeRecent: v }))}
                />

                <NumInput
                  label="CF_G sezona"
                  hint={`-> ${liveCalc.cfAwayBlended}`}
                  value={calcInput.cfAwaySeason}
                  min={1}
                  max={14}
                  onChange={(v) => setCalcInput((p) => ({ ...p, cfAwaySeason: v }))}
                />
                <NumInput
                  label="CF_G zad. 6-8"
                  value={calcInput.cfAwayRecent}
                  min={1}
                  max={14}
                  onChange={(v) => setCalcInput((p) => ({ ...p, cfAwayRecent: v }))}
                />
                <NumInput
                  label="CA_G sezona"
                  hint={`-> ${liveCalc.caAwayBlended}`}
                  value={calcInput.caAwaySeason}
                  min={1}
                  max={14}
                  onChange={(v) => setCalcInput((p) => ({ ...p, caAwaySeason: v }))}
                />
                <NumInput
                  label="CA_G zad. 6-8"
                  value={calcInput.caAwayRecent}
                  min={1}
                  max={14}
                  onChange={(v) => setCalcInput((p) => ({ ...p, caAwayRecent: v }))}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1 border-t border-border/50">
                <NumInput
                  label="L_dom (Prosjek domaćina)"
                  value={calcInput.leagueAvgHome}
                  min={2.5}
                  max={9}
                  onChange={(v) => setCalcInput((p) => ({ ...p, leagueAvgHome: v }))}
                />
                <NumInput
                  label="L_gost (Prosjek gostiju)"
                  value={calcInput.leagueAvgAway}
                  min={2.5}
                  max={9}
                  onChange={(v) => setCalcInput((p) => ({ ...p, leagueAvgAway: v }))}
                />
                <NumInput
                  label="Ponder sezone (0.65)"
                  step="0.05"
                  min={0}
                  max={1}
                  value={calcInput.seasonWeight}
                  onChange={(v) => setCalcInput((p) => ({ ...p, seasonWeight: v }))}
                />
              </div>
            </div>

            {/* 2. Match Context (Game state, Style, Weather) */}
            <div className="rounded-xl border border-border/80 bg-background/40 p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-extrabold uppercase tracking-wide text-primary">
                  {t(
                    "2. Game State, Wing/Cross Style & Weather Adjustments",
                    "2. Kontekst utakmice (Stanje igre, Stil i Vrijeme)",
                  )}
                </span>
                <span className="text-[11px] font-semibold text-amber-400 tabular-nums">
                  {t("Multipliers:", "Korekcija:")} D ×{liveCalc.factorHome} / G ×
                  {liveCalc.factorAway}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                <label className="flex flex-col gap-1">
                  <span className="font-semibold text-foreground">
                    {t("Expected Game State", "Stanje igre / Favorit")}
                  </span>
                  <select
                    value={calcInput.gameState}
                    onChange={(e) =>
                      setCalcInput((p) => ({
                        ...p,
                        gameState: e.target.value as GameStateContext,
                        customFactorHome: null,
                        customFactorAway: null,
                      }))
                    }
                    className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-semibold text-foreground outline-none focus:border-primary"
                  >
                    <option value="neutral">{t("Neutral (1.00)", "Neutralno (1.00)")}</option>
                    <option value="home_fav_low_block">
                      {t("Home fav vs low block (D×1.07)", "Domaći favorit vs niski blok (×1.07)")}
                    </option>
                    <option value="away_fav_low_block">
                      {t("Away fav vs low block (G×1.07)", "Gost favorit vs niski blok (×1.07)")}
                    </option>
                    <option value="tight_battle">
                      {t("Tight / tactical (×0.96)", "Zatvoreno / taktički (×0.96)")}
                    </option>
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="font-semibold text-foreground">
                    {t("Play Style", "Stil igre")}
                  </span>
                  <select
                    value={calcInput.style}
                    onChange={(e) =>
                      setCalcInput((p) => ({
                        ...p,
                        style: e.target.value as PlayStyleContext,
                        customFactorHome: null,
                        customFactorAway: null,
                      }))
                    }
                    className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-semibold text-foreground outline-none focus:border-primary"
                  >
                    <option value="balanced">{t("Balanced", "Uravnoteženo")}</option>
                    <option value="wing_cross_heavy">
                      {t("Wing play / many crosses (+5%)", "Krilna igra / centaršutevi (+5%)")}
                    </option>
                    <option value="central_slow">
                      {t(
                        "Through middle / few crosses (-6%)",
                        "Kroz sredinu / malo centaršuteva (-6%)",
                      )}
                    </option>
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="font-semibold text-foreground">
                    {t("Weather", "Vremenski uvjeti")}
                  </span>
                  <select
                    value={calcInput.weather}
                    onChange={(e) =>
                      setCalcInput((p) => ({
                        ...p,
                        weather: e.target.value as WeatherContext,
                        customFactorHome: null,
                        customFactorAway: null,
                      }))
                    }
                    className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-semibold text-foreground outline-none focus:border-primary"
                  >
                    <option value="normal">{t("Normal", "Normalni uvjeti")}</option>
                    <option value="wind_rain">
                      {t("Strong wind / heavy rain (-3%)", "Jak vjetar / teška kiša (-3%)")}
                    </option>
                  </select>
                </label>
              </div>
            </div>

            {/* 3. Distribution, Line & Odds */}
            <div className="rounded-xl border border-border/80 bg-background/40 p-3.5 space-y-3">
              <div className="text-xs font-extrabold uppercase tracking-wide text-primary">
                {t(
                  "3. Probability Distribution, Line (Half / Asian Whole) & 90m Odds",
                  "3. Raspodjela, Granica (pola / cijela azijska) i Kvote (90 min)",
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setCalcInput((p) => ({ ...p, distribution: "negbin" }))}
                  className={`rounded-lg border px-2.5 py-1.5 font-bold transition ${
                    calcInput.distribution === "negbin"
                      ? "border-primary bg-primary/20 text-primary"
                      : "border-border bg-card text-muted-foreground"
                  }`}
                >
                  {t("Negative Binomial (Recommended)", "Negativna binomna (Preporučeno)")}
                </button>
                <button
                  type="button"
                  onClick={() => setCalcInput((p) => ({ ...p, distribution: "poisson" }))}
                  className={`rounded-lg border px-2.5 py-1.5 font-bold transition ${
                    calcInput.distribution === "poisson"
                      ? "border-primary bg-primary/20 text-primary"
                      : "border-border bg-card text-muted-foreground"
                  }`}
                >
                  {t("Poisson (Excel base)", "Poissonova raspodjela")}
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="font-semibold text-muted-foreground mr-1">
                  {t("Quick lines:", "Brza linija:")}
                </span>
                {[8.5, 9.0, 9.5, 10.0, 10.5, 11.5].map((ln) => (
                  <button
                    key={ln}
                    type="button"
                    onClick={() => setCalcInput((p) => ({ ...p, line: ln }))}
                    className={`rounded-md border px-2 py-0.5 font-bold tabular-nums transition ${
                      Math.abs(calcInput.line - ln) < 1e-6
                        ? "border-primary bg-primary/20 text-primary"
                        : "border-border bg-card text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {ln.toFixed(1)}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <NumInput
                  label="Linija (Granica)"
                  hint={liveCalc.isWholeLine ? "Cijela (Push)" : "Pola gola"}
                  step="0.5"
                  min={4.5}
                  max={18.5}
                  value={calcInput.line}
                  onChange={(v) => setCalcInput((p) => ({ ...p, line: v }))}
                />
                <NumInput
                  label="Parametar r (NegBin)"
                  hint="12–20"
                  step="1"
                  min={4}
                  max={40}
                  value={calcInput.dispersionR}
                  onChange={(v) => setCalcInput((p) => ({ ...p, dispersionR: v }))}
                />
                <OddField
                  label="Kvota_Over (90m)"
                  value={calcInput.oddOver}
                  onChange={(v) => setCalcInput((p) => ({ ...p, oddOver: v }))}
                />
                <OddField
                  label="Kvota_Under (90m)"
                  value={calcInput.oddUnder}
                  onChange={(v) => setCalcInput((p) => ({ ...p, oddUnder: v }))}
                />
              </div>
            </div>
          </div>

          {/* RIGHT: Live Outputs */}
          <div className="space-y-4">
            {/* Hero Result Card */}
            <div className="rounded-xl border border-primary/35 bg-primary/8 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[11px] uppercase tracking-wider text-muted-foreground">
                    Lambda_Ukupno ({liveCalc.lambdaHome.toFixed(2)} D +{" "}
                    {liveCalc.lambdaAway.toFixed(2)} G)
                  </div>
                  <div className="mt-0.5 text-3xl font-black tabular-nums text-foreground">
                    {liveCalc.lambdaTotal.toFixed(2)}
                    <span className="ml-2 text-xs font-normal text-muted-foreground">
                      {t("expected corners", "očekivanih kornera")}
                    </span>
                  </div>
                </div>

                <div
                  className={`rounded-xl border px-3 py-2 text-right ${
                    liveCalc.lineTipSide === "OVER"
                      ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-400"
                      : "border-sky-500/40 bg-sky-500/15 text-sky-400"
                  }`}
                >
                  <div className="text-[10px] uppercase font-bold">
                    {t("Automatic Pick", "Automatski tip")}
                  </div>
                  <div className="text-sm font-black flex items-center gap-1 justify-end">
                    {liveCalc.lineTipSide === "OVER" ? (
                      <TrendingUp size={15} />
                    ) : (
                      <TrendingDown size={15} />
                    )}
                    {liveCalc.lineTipSide === "OVER"
                      ? `${t("OVER", "VIŠE")} ${calcInput.line.toFixed(1)}`
                      : `${t("UNDER", "MANJE")} ${calcInput.line.toFixed(1)}`}
                  </div>
                  <div className="text-[11px] font-bold tabular-nums">
                    {pct(liveCalc.lineTipProb)}
                    {liveCalc.lineTipEvPct !== null
                      ? ` · EV ${signed(liveCalc.lineTipEvPct, 1, "%")}`
                      : ""}
                  </div>
                </div>
              </div>

              <div
                className={`grid gap-2 pt-2 border-t border-primary/20 text-xs ${
                  liveCalc.isWholeLine ? "grid-cols-3" : "grid-cols-2"
                }`}
              >
                <div className="rounded-lg bg-background/70 p-2.5">
                  <div className="text-[11px] text-muted-foreground">
                    P_Over ({calcInput.line.toFixed(1)})
                  </div>
                  <div className="text-lg font-black tabular-nums text-emerald-400">
                    {pct(liveCalc.pOver)}
                  </div>
                  <div className="text-[10px] text-muted-foreground tabular-nums">
                    {t("Fair:", "Fer:")} {liveCalc.modelFairOddOver.toFixed(2)} · Pois{" "}
                    {pct(liveCalc.pOverPoisson)}
                  </div>
                </div>

                {liveCalc.isWholeLine && (
                  <div className="rounded-lg bg-background/70 p-2.5">
                    <div className="text-[11px] text-muted-foreground">
                      P_Push (= {calcInput.line})
                    </div>
                    <div className="text-lg font-black tabular-nums text-amber-400">
                      {pct(liveCalc.pPush)}
                    </div>
                    <div className="text-[10px] text-muted-foreground tabular-nums">
                      {t("Stake refund", "Povrat uloga")}
                    </div>
                  </div>
                )}

                <div className="rounded-lg bg-background/70 p-2.5">
                  <div className="text-[11px] text-muted-foreground">
                    P_Under ({calcInput.line.toFixed(1)})
                  </div>
                  <div className="text-lg font-black tabular-nums text-sky-400">
                    {pct(liveCalc.pUnder)}
                  </div>
                  <div className="text-[10px] text-muted-foreground tabular-nums">
                    {t("Fair:", "Fer:")} {liveCalc.modelFairOddUnder.toFixed(2)} · Pois{" "}
                    {pct(liveCalc.pUnderPoisson)}
                  </div>
                </div>
              </div>

              <div className="text-[11px] text-muted-foreground flex flex-wrap items-center justify-between gap-2">
                <span>
                  {t("Optimal ticket line:", "Optimalni prijedlog modela:")}{" "}
                  <strong className="text-foreground">
                    {liveCalc.optimalSide === "OVER" ? "VIŠE" : "MANJE"}{" "}
                    {liveCalc.optimalLine.toFixed(1)}
                  </strong>{" "}
                  ({pct(liveCalc.optimalProb)} @ {liveCalc.optimalFairOdd.toFixed(2)})
                </span>
                <span className="tabular-nums">
                  Base λ: {liveCalc.lambdaHomeBase.toFixed(2)} +{" "}
                  {liveCalc.lambdaAwayBase.toFixed(2)}
                </span>
              </div>
            </div>

            {/* Market Margin & EV */}
            <div className="rounded-xl border border-border bg-background/40 p-3.5 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-extrabold text-foreground">
                  {t(
                    "Bookmaker Margin (De-Vig) & EV",
                    "Marža kladionice i Očekivana vrijednost (EV)",
                  )}
                </span>
                <span className="text-[11px] text-muted-foreground tabular-nums">
                  {t("Margin:", "Marža:")}{" "}
                  {liveCalc.marginPct !== null ? `${liveCalc.marginPct.toFixed(2)}%` : "—"}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 tabular-nums">
                <div className="rounded-lg border border-border/60 bg-card/60 p-2">
                  <div className="text-[10px] text-muted-foreground">Imp_Over / Fair_Over</div>
                  <div className="font-bold text-foreground">
                    {pct(liveCalc.impOver)} / {pct(liveCalc.fairOverBook)}
                  </div>
                  <div
                    className={`mt-0.5 font-extrabold ${
                      (liveCalc.evOver ?? 0) > 0 ? "text-emerald-400" : "text-muted-foreground"
                    }`}
                  >
                    EV_Over:{" "}
                    {signed(liveCalc.evOver !== null ? liveCalc.evOver * 100 : null, 1, "%")}
                  </div>
                </div>

                <div className="rounded-lg border border-border/60 bg-card/60 p-2">
                  <div className="text-[10px] text-muted-foreground">Imp_Under / Fair_Under</div>
                  <div className="font-bold text-foreground">
                    {pct(liveCalc.impUnder)} / {pct(liveCalc.fairUnderBook)}
                  </div>
                  <div
                    className={`mt-0.5 font-extrabold ${
                      (liveCalc.evUnder ?? 0) > 0 ? "text-emerald-400" : "text-muted-foreground"
                    }`}
                  >
                    EV_Under:{" "}
                    {signed(liveCalc.evUnder !== null ? liveCalc.evUnder * 100 : null, 1, "%")}
                  </div>
                </div>
              </div>
            </div>

            {/* Line Matrix (NegBin vs Poisson) */}
            <div className="rounded-xl border border-border bg-background/40 p-3.5 space-y-2 text-xs">
              <div className="font-extrabold text-foreground">
                {t(
                  "Lines Matrix: Negative Binomial vs Poisson",
                  "Usporedba granica: Negativna binomna vs Poisson",
                )}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left tabular-nums text-[11px]">
                  <thead>
                    <tr className="border-b border-border/60 text-muted-foreground">
                      <th className="py-1 pr-2">{t("Line", "Granica")}</th>
                      <th className="py-1 px-2">NegBin Više/Manje</th>
                      <th className="py-1 px-2">Poisson Više/Manje</th>
                      <th className="py-1 pl-2 text-right">{t("Push", "Push")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {liveCalc.lineTable.map((row) => {
                      const active = Math.abs(row.line - calcInput.line) < 1e-6;
                      return (
                        <tr
                          key={row.line}
                          onClick={() => setCalcInput((p) => ({ ...p, line: row.line }))}
                          className={`border-b border-border/30 cursor-pointer hover:bg-primary/5 ${
                            active ? "bg-primary/10 font-bold text-primary" : ""
                          }`}
                        >
                          <td className="py-1.5 pr-2 font-bold">{row.line.toFixed(1)}</td>
                          <td className="py-1.5 px-2">
                            {pct(row.pOverNegBin)} / {pct(row.pUnderNegBin)}
                          </td>
                          <td className="py-1.5 px-2 text-muted-foreground">
                            {pct(row.pOverPoisson)} / {pct(row.pUnderPoisson)}
                          </td>
                          <td className="py-1.5 pl-2 text-right text-amber-400">
                            {row.isWhole ? pct(row.pPushNegBin) : "—"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* SECTION C: Brier Score Accuracy Log & Excel Formulas */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        {/* Brier Accuracy Log */}
        <div
          id="corners-brier"
          className="rounded-xl border border-border bg-card/80 p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-extrabold text-foreground flex items-center gap-2">
                <Activity size={16} className="text-emerald-400" />
                {t(
                  "Model Calibration & Brier Score Log (100–200 match benchmark)",
                  "Evidencija točnosti i Brier Score (cilj 100–200 utakmica)",
                )}
              </h3>
              <p className="text-[11px] text-muted-foreground mt-0.5">
                {t(
                  "Brier = (P_Tip − Actual)^2. Lower is better (0.00 = perfect, 0.25 = coin flip).",
                  "Brier = (P_Tip − Stvarni_Ishod)^2. Što je bliže 0, model je kalibriraniji.",
                )}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 text-xs">
            <div className="rounded-lg bg-background/60 border border-border/60 p-2.5">
              <div className="text-[10px] text-muted-foreground">{t("Logged", "Zapisano")}</div>
              <div className="text-lg font-black text-foreground tabular-nums">
                {brierSummary.total}
              </div>
            </div>
            <div className="rounded-lg bg-background/60 border border-border/60 p-2.5">
              <div className="text-[10px] text-muted-foreground">{t("Hit Rate", "Prolaznost")}</div>
              <div className="text-lg font-black text-emerald-400 tabular-nums">
                {brierSummary.hitRatePct !== null ? `${brierSummary.hitRatePct}%` : "—"}
              </div>
            </div>
            <div className="rounded-lg bg-background/60 border border-border/60 p-2.5">
              <div className="text-[10px] text-muted-foreground">Avg Brier</div>
              <div className="text-lg font-black text-primary tabular-nums">
                {brierSummary.avgBrier !== null ? brierSummary.avgBrier.toFixed(4) : "—"}
              </div>
            </div>
          </div>

          {/* Add Entry from Current Calculator */}
          <div className="rounded-lg border border-border/70 bg-background/50 p-3 flex flex-wrap items-end gap-2 text-xs">
            <label className="flex flex-col gap-1 flex-1 min-w-[110px]">
              <span className="font-semibold text-foreground">
                {t("Actual corners", "Stvarni korneri")}
              </span>
              <input
                type="number"
                min={0}
                max={35}
                value={actualCornersInput}
                onChange={(e) => setActualCornersInput(e.target.value)}
                className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-semibold text-foreground outline-none focus:border-primary"
              />
            </label>
            <label className="flex flex-col gap-1 flex-1 min-w-[110px]">
              <span className="font-semibold text-foreground">
                {t("Closing odd (opt.)", "Zatvarajuća kvota (opc.)")}
              </span>
              <input
                type="number"
                step="0.01"
                min={1.01}
                placeholder="1.85"
                value={closingOddInput}
                onChange={(e) => setClosingOddInput(e.target.value)}
                className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-semibold text-foreground outline-none focus:border-primary"
              />
            </label>
            <button
              type="button"
              onClick={handleSaveBrierEntry}
              className="rounded-lg border border-primary/40 bg-primary/15 px-3 py-1.5 text-xs font-bold text-primary hover:bg-primary/25 inline-flex items-center gap-1"
            >
              <Plus size={14} />
              {t("Log Result", "Spremi ishod")}
            </button>
          </div>

          {brierLog.length > 0 && (
            <div className="max-h-48 overflow-y-auto space-y-1.5 text-xs">
              {brierLog.slice(0, 12).map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-border/50 bg-background/50 px-2.5 py-1.5"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-foreground truncate">
                      {item.matchLabel} · {item.predictedSide === "OVER" ? "VIŠE" : "MANJE"}{" "}
                      {item.line.toFixed(1)} ({pct(item.pPredictedSide)})
                    </div>
                    <div className="text-[11px] text-muted-foreground tabular-nums">
                      {t("Actual", "Stvarno")}: {item.actualTotalCorners} · Fer{" "}
                      {item.modelFairOdd.toFixed(2)}
                      {item.closingOdd ? ` vs Close ${item.closingOdd.toFixed(2)}` : ""}
                      {item.brierScore !== null ? ` · Brier ${item.brierScore.toFixed(3)}` : ""}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`font-extrabold ${
                        item.outcome === "WIN"
                          ? "text-emerald-400"
                          : item.outcome === "PUSH"
                            ? "text-amber-400"
                            : "text-rose-400"
                      }`}
                    >
                      {item.outcome}
                    </span>
                    <button
                      type="button"
                      aria-label="Delete log"
                      onClick={() => {
                        const next = brierLog.filter((x) => x.id !== item.id);
                        setBrierLog(next);
                        writeBrierLog(next);
                      }}
                      className="text-muted-foreground hover:text-rose-400"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Excel / Google Sheets Copyable Formulas */}
        <div className="rounded-xl border border-border bg-card/80 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FileSpreadsheet size={16} className="text-emerald-400" />
              <span className="text-sm font-bold text-foreground">
                {t(
                  "Excel / Google Sheets Formulas (Poisson + EV + Brier)",
                  "Formule za Excel i Google Sheets (Poisson + EV + Brier)",
                )}
              </span>
            </div>

            <div className="flex items-center gap-1.5 text-xs">
              <button
                type="button"
                onClick={() => setFormulaSep(";")}
                className={`rounded-md border px-2 py-1 font-bold ${
                  formulaSep === ";"
                    ? "border-primary bg-primary/20 text-primary"
                    : "border-border bg-background text-muted-foreground"
                }`}
              >
                {t("Croatian (;)", "HR Excel (;)")}
              </button>
              <button
                type="button"
                onClick={() => setFormulaSep(",")}
                className={`rounded-md border px-2 py-1 font-bold ${
                  formulaSep === ","
                    ? "border-primary bg-primary/20 text-primary"
                    : "border-border bg-background text-muted-foreground"
                }`}
              >
                {t("English (,)", "EN / Sheets (,)")}
              </button>
            </div>
          </div>

          <div className="text-[11px] text-muted-foreground leading-relaxed">
            <strong>{t("Cells:", "Ćelije:")}</strong> B2=CF_D · B3=CA_D · B4=CF_G · B5=CA_G ·
            B6=L_dom · B7=L_gost · B8=Faktor_D · B9=Faktor_G · B10=Linija · B11=Kvota_Over ·
            B12=Kvota_Under · B13=Stvarni(1/0)
          </div>

          <div className="space-y-1.5 max-h-80 overflow-y-auto pr-1">
            {formulas.map((f) => (
              <div
                key={f.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-background/60 px-3 py-1.5 text-xs"
              >
                <div className="min-w-0">
                  <div className="text-[10px] text-muted-foreground truncate">{f.title}</div>
                  <code className="font-mono font-bold text-primary text-[11px]">
                    {f.cell}: {f.formula}
                  </code>
                </div>
                <button
                  type="button"
                  onClick={() => void copyFormula(f.id, f.formula)}
                  className="shrink-0 rounded-md border border-border bg-card px-2 py-1 text-[11px] font-semibold text-foreground hover:border-primary/50 inline-flex items-center gap-1"
                >
                  {copiedKey === f.id ? (
                    <Check size={12} className="text-emerald-400" />
                  ) : (
                    <Copy size={12} />
                  )}
                  {copiedKey === f.id ? t("Copied", "OK") : t("Copy", "Kopiraj")}
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
