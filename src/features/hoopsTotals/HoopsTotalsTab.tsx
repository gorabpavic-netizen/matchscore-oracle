import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowDownRight,
  Calculator,
  Calendar,
  Check,
  Copy,
  FileSpreadsheet,
  RefreshCw,
  SlidersHorizontal,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { toast } from "sonner";
import {
  HOOPS_PRESETS,
  HOOPS_TOTALS_MIN_DATE,
  addDaysYmd,
  computeHoopsTotals,
  formatZagrebDate,
} from "./model/hoopsTotalsEngine";
import type {
  EspnBasketballDailyGame,
  HoopsTotalsDailyResponse,
  HoopsTotalsInput,
} from "./model/types";
import { fetchDailyHoopsTotals } from "./api";

function formatZagrebTime(iso: string): string {
  const dt = new Date(iso);
  if (!Number.isFinite(dt.getTime())) return "--:--";
  return new Intl.DateTimeFormat("hr-HR", {
    timeZone: "Europe/Zagreb",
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
  const prefix = val > 0 ? "+" : "";
  return `${prefix}${val.toFixed(digits)}${suffix}`;
}

function NumField({
  label,
  hint,
  value,
  step = "0.1",
  min = 0,
  max = 400,
  onChange,
}: {
  label: string;
  hint?: string;
  value: number | null;
  step?: string;
  min?: number;
  max?: number;
  onChange: (next: number) => void;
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
        value={value === null ? "" : value}
        onChange={(e) => {
          const parsed = Number(e.target.value);
          if (Number.isFinite(parsed)) onChange(parsed);
        }}
        className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-sm font-semibold tabular-nums text-foreground outline-none focus:border-primary"
      />
    </label>
  );
}

function NullableOddField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number | null;
  onChange: (next: number | null) => void;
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
          const parsed = Number(raw);
          if (Number.isFinite(parsed)) onChange(parsed);
        }}
        className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-sm font-semibold tabular-nums text-foreground outline-none focus:border-primary"
      />
    </label>
  );
}

export function HoopsTotalsTab({ lang = "hr" }: { lang?: "hr" | "en" }) {
  const t = (en: string, hr: string) => (lang === "hr" ? hr : en);
  const todayZagreb = useMemo(() => formatZagrebDate(new Date()), []);

  const [selectedDate, setSelectedDate] = useState<string>(todayZagreb);
  const [leagueFilter, setLeagueFilter] = useState<string>("all");
  const [onlyWithOdds, setOnlyWithOdds] = useState<boolean>(false);
  const [onlyEvPlus, setOnlyEvPlus] = useState<boolean>(false);
  const [sortBy, setSortBy] = useState<"ev" | "gap" | "time">("ev");

  const [dailyData, setDailyData] = useState<HoopsTotalsDailyResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // Calculator state (defaults to FIBA 40m preset)
  const [calcInput, setCalcInput] = useState<HoopsTotalsInput>(() => ({
    homeTeamName: t("Home", "Domaćin"),
    awayTeamName: t("Away", "Gost"),
    leagueName: "FIBA / Europa (40 min)",
    ...HOOPS_PRESETS.fiba,
  }));
  const [loadedGameId, setLoadedGameId] = useState<string | null>(null);
  const [formulaSep, setFormulaSep] = useState<";" | ",">(";");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const loadDaily = useCallback(
    async (forceRefresh = false) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetchDailyHoopsTotals({
          dateZagreb: selectedDate,
          forceRefresh,
        });
        setDailyData(res);
      } catch (e) {
        setError(
          e instanceof Error
            ? e.message
            : lang === "hr"
              ? "Greška pri učitavanju ESPN košarke."
              : "Failed to load ESPN basketball slate.",
        );
      } finally {
        setLoading(false);
      }
    },
    [selectedDate, lang],
  );

  useEffect(() => {
    void loadDaily(false);
  }, [loadDaily]);

  const liveCalc = useMemo(() => computeHoopsTotals(calcInput), [calcInput]);

  const filteredGames = useMemo(() => {
    const games = dailyData?.games ?? [];
    const list = games.filter((g) => {
      if (leagueFilter !== "all" && g.leagueSlug !== leagueFilter) return false;
      if (onlyWithOdds && !g.hasBookLine) return false;
      if (onlyEvPlus && !(g.calc.recommendedEvPct !== null && g.calc.recommendedEvPct > 0)) {
        return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortBy === "time") return a.kickoffIso.localeCompare(b.kickoffIso);
      if (sortBy === "gap") {
        return Math.abs(b.calc.diffFromLine) - Math.abs(a.calc.diffFromLine);
      }
      const aEv = a.calc.recommendedEvPct ?? -999;
      const bEv = b.calc.recommendedEvPct ?? -999;
      if (aEv !== bEv) return bEv - aEv;
      return Math.abs(b.calc.diffFromLine) - Math.abs(a.calc.diffFromLine);
    });
  }, [dailyData, leagueFilter, onlyWithOdds, onlyEvPlus, sortBy]);

  const handleLoadIntoCalculator = (game: EspnBasketballDailyGame) => {
    setCalcInput({ ...game.input });
    setLoadedGameId(game.id);
    toast.success(
      t(
        `Loaded ${game.homeTeamName} – ${game.awayTeamName} into calculator.`,
        `Učitano u kalkulator: ${game.homeTeamName} – ${game.awayTeamName}`,
      ),
    );
    document.getElementById("hoops-ot-calculator")?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  };

  const applyPreset = (preset: "fiba" | "nba") => {
    const base = HOOPS_PRESETS[preset];
    setLoadedGameId(null);
    setCalcInput({
      homeTeamName: t("Home", "Domaćin"),
      awayTeamName: t("Away", "Gost"),
      leagueName: preset === "nba" ? "NBA (48 min)" : "FIBA / Europa (40 min)",
      ...base,
    });
  };

  const formulas = useMemo(() => {
    const s = formulaSep;
    const tr = (en: string, hr: string) => (lang === "hr" ? hr : en);
    return [
      {
        id: "pos",
        title: tr("1. Expected Possessions (POS)", "1. Očekivani broj posjeda (POS)"),
        cell: "B17",
        formula: "=(B2*B3)/B4",
      },
      {
        id: "pts_d",
        title: tr("2a. Home Points Reg (Poeni_D)", "2a. Očekivani poeni domaćina (Poeni_D)"),
        cell: "B18",
        formula: "=(B17/100)*((B5*B8)/B9)",
      },
      {
        id: "pts_g",
        title: tr("2b. Away Points Reg (Poeni_G)", "2b. Očekivani poeni gosta (Poeni_G)"),
        cell: "B19",
        formula: "=(B17/100)*((B7*B6)/B9)",
      },
      {
        id: "reg_zbroj",
        title: tr(
          "2c. Regular Time Total (Reg_Zbroj)",
          "2c. Zbroj u regularnom dijelu (Reg_Zbroj)",
        ),
        cell: "B20",
        formula: "=B18+B19",
      },
      {
        id: "ot_add",
        title: tr("3. Overtime Addition (OT_dodatak)", "3. Dodatak za produžetak (OT_dodatak)"),
        cell: "B21",
        formula: "=B20*(5/B10)*B11",
      },
      {
        id: "proj_ot",
        title: tr(
          "4. Total Projected incl. OT (Proj_OT)",
          "4. Ukupni projicirani zbroj s OT (Proj_OT)",
        ),
        cell: "B22",
        formula: "=B20+B21",
      },
      {
        id: "p_over",
        title: tr("5a. Probability Over (P_Over)", "5a. Vjerojatnost Više (P_Over)"),
        cell: "B23",
        formula: `=1-NORM.DIST(B13${s}B22${s}B12${s}TRUE)`,
      },
      {
        id: "p_under",
        title: tr("5b. Probability Under (P_Under)", "5b. Vjerojatnost Manje (P_Under)"),
        cell: "B24",
        formula: "=1-B23",
      },
      {
        id: "fair_over",
        title: tr(
          "6. Fair Market Prob Over (Fair_Over)",
          "6. Poštena tržišna vjerojatnost bez marže (Fair_Over)",
        ),
        cell: "B25",
        formula: "=(1/B14)/((1/B14)+(1/B15))",
      },
      {
        id: "ev_over",
        title: tr("7. Expected Value Over (EV_Over)", "7. Očekivana vrijednost Više (EV_Over)"),
        cell: "B26",
        formula: "=(B23*B14)-1",
      },
    ];
  }, [formulaSep, lang]);

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      toast.success(t("Formula copied.", "Formula kopirana u međuspremnik."));
      setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1800);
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
            <Calculator size={20} className="text-primary" />
            {t(
              "Basketball Totals (incl. OT) — Pace, Rating & Calculator",
              "Košarka Zbroj Koševa (uklj. OT) — Dnevni ESPN & Kalkulator",
            )}
          </h2>
          <p>
            {t(
              "4-step Pace × ORtg/DRtg model with explicit Overtime adjustment, NORM.DIST probability & DraftKings OT lines (Europe/Zagreb · 2026+).",
              "Model tempa i efikasnosti (POS, ORtg/DRtg) s dodatkom za produžetak, NORM.DIST vjerojatnošću, fer kvotom i EV izračunom (Europe/Zagreb · 2026+).",
            )}
          </p>
        </div>

        <button
          type="button"
          onClick={() =>
            document.getElementById("hoops-ot-calculator")?.scrollIntoView({
              behavior: "smooth",
              block: "start",
            })
          }
          className="rounded-lg border border-primary/40 bg-primary/15 px-3 py-1.5 text-xs font-bold text-primary hover:bg-primary/25 inline-flex items-center gap-1.5"
        >
          <ArrowDownRight size={14} />
          {t("Open OT Calculator", "Otvori OT kalkulator")}
        </button>
      </div>

      {/* SECTION A: Daily ESPN Basketball Slate */}
      <div className="space-y-4">
        <div className="rounded-xl border border-border bg-card/70 p-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {[
              { label: t("Yesterday", "Jučer"), d: addDaysYmd(todayZagreb, -1) },
              { label: t("Today", "Danas"), d: todayZagreb },
              { label: t("Tomorrow", "Sutra"), d: addDaysYmd(todayZagreb, 1) },
            ].map((btn) => {
              const disabled = btn.d < HOOPS_TOTALS_MIN_DATE;
              const active = selectedDate === btn.d;
              return (
                <button
                  key={btn.label}
                  type="button"
                  disabled={disabled || loading}
                  onClick={() => setSelectedDate(btn.d)}
                  className={`rounded-lg border px-2.5 py-1.5 text-xs font-bold transition ${
                    active
                      ? "border-primary bg-primary/20 text-primary"
                      : "border-border bg-background/70 text-foreground hover:border-primary/50"
                  } disabled:opacity-40`}
                >
                  {btn.label}
                </button>
              );
            })}

            <label className="inline-flex items-center gap-2 rounded-lg border border-border bg-background/70 px-3 py-1.5 text-xs font-semibold text-foreground">
              <Calendar size={14} className="text-primary" />
              <input
                type="date"
                min={HOOPS_TOTALS_MIN_DATE}
                value={selectedDate}
                onChange={(e) => {
                  const v = e.target.value;
                  if (v && v >= HOOPS_TOTALS_MIN_DATE) setSelectedDate(v);
                }}
                className="bg-transparent outline-none text-foreground"
              />
            </label>
          </div>

          <button
            type="button"
            onClick={() => void loadDaily(true)}
            disabled={loading}
            className="rounded-lg border border-border bg-background/70 px-3 py-1.5 text-xs font-bold text-foreground hover:border-primary/50 inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
            {t("Refresh ESPN", "Osvježi ESPN")}
          </button>
        </div>

        {/* Filter & status line */}
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
          <p className="text-muted-foreground leading-relaxed">
            {dailyData
              ? `${dailyData.games.length} ${t("games", "utakmica")} · ${dailyData.withOddsCount} ${t("with bookmaker OT line", "s kladioničarskom OT linijom")} · ${dailyData.evPositiveCount} EV+`
              : t("Fetching ESPN basketball fixtures...", "Dohvaćam ESPN košarkaške utakmice...")}
          </p>

          <div className="flex flex-wrap items-center gap-2">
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

            <button
              type="button"
              onClick={() => setOnlyWithOdds((v) => !v)}
              className={`rounded-lg border px-2.5 py-1.5 text-xs font-bold transition ${
                onlyWithOdds
                  ? "border-primary bg-primary/15 text-primary"
                  : "border-border bg-background text-muted-foreground hover:text-foreground"
              }`}
            >
              {t("Has OT line", "Ima OT liniju")}
            </button>

            <button
              type="button"
              onClick={() => setOnlyEvPlus((v) => !v)}
              className={`rounded-lg border px-2.5 py-1.5 text-xs font-bold transition ${
                onlyEvPlus
                  ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-400"
                  : "border-border bg-background text-muted-foreground hover:text-foreground"
              }`}
            >
              {t("EV+ only", "Samo EV+")}
            </button>

            <select
              aria-label={t("Sort games", "Sortiraj utakmice")}
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as "ev" | "gap" | "time")}
              className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-semibold text-foreground outline-none focus:border-primary"
            >
              <option value="ev">{t("Sort: Highest EV+", "Sort: Najveći EV+")}</option>
              <option value="gap">
                {t("Sort: Largest gap vs line", "Sort: Najveći odmak od linije")}
              </option>
              <option value="time">{t("Sort: Tipoff time", "Sort: Vrijeme početka")}</option>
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
              "Loading ESPN basketball Tempo, ORtg, DRtg & OT lines...",
              "Dohvaćam ESPN podatke za Tempo, ORtg, DRtg i OT linije...",
            )}
          </div>
        ) : filteredGames.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
            {dailyData
              ? lang === "hr"
                ? dailyData.dataNoteHr
                : dailyData.dataNoteEn
              : t("No games match the current filter.", "Nema utakmica za odabrani filter.")}
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
            {filteredGames.map((game) => {
              const isLoaded = loadedGameId === game.id;
              const rec = game.calc.recommendedSide;
              const isOver = rec === "OVER";
              const isUnder = rec === "UNDER";
              const recColor = isOver
                ? "text-emerald-400 border-emerald-500/35 bg-emerald-500/12"
                : isUnder
                  ? "text-sky-400 border-sky-500/35 bg-sky-500/12"
                  : "text-muted-foreground border-border bg-background/60";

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
                          {formatZagrebTime(game.kickoffIso)} CET
                        </span>
                        <span>·</span>
                        <span>P_OT {(game.input.pOt * 100).toFixed(1)}%</span>
                        <span>·</span>
                        <span>{game.input.minReg} min</span>
                        {game.statusKind === "live" && (
                          <span className="font-bold text-rose-400">· {t("LIVE", "UŽIVO")}</span>
                        )}
                        {game.statusKind === "finished" &&
                          game.homeScore !== null &&
                          game.awayScore !== null && (
                            <span className="font-semibold text-foreground/80">
                              · {game.homeScore}:{game.awayScore} ({game.homeScore + game.awayScore}
                              )
                            </span>
                          )}
                      </div>
                      <h3 className="mt-1 text-sm sm:text-base font-bold text-foreground leading-snug">
                        {game.homeTeamName}{" "}
                        {game.homeRecord ? (
                          <span className="text-xs font-normal text-muted-foreground">
                            ({game.homeRecord})
                          </span>
                        ) : null}{" "}
                        <span className="text-muted-foreground font-normal">–</span>{" "}
                        {game.awayTeamName}{" "}
                        {game.awayRecord ? (
                          <span className="text-xs font-normal text-muted-foreground">
                            ({game.awayRecord})
                          </span>
                        ) : null}
                      </h3>
                    </div>

                    <div
                      className={`shrink-0 rounded-lg border px-2.5 py-1 text-xs font-extrabold ${recColor}`}
                    >
                      {isOver
                        ? `${t("OVER", "VIŠE")} ${game.input.line}`
                        : isUnder
                          ? `${t("UNDER", "MANJE")} ${game.input.line}`
                          : t("PASS", "PRESKOČI")}
                    </div>
                  </div>

                  {/* Key 5-step figures */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                    <div className="rounded-lg bg-background/60 border border-border/60 px-2.5 py-1.5">
                      <div className="text-[10px] text-muted-foreground">POS (Tempo)</div>
                      <div className="font-bold tabular-nums text-foreground">
                        {game.calc.pos.toFixed(1)}
                      </div>
                    </div>
                    <div className="rounded-lg bg-background/60 border border-border/60 px-2.5 py-1.5">
                      <div className="text-[10px] text-muted-foreground">Reg_Zbroj</div>
                      <div className="font-bold tabular-nums text-foreground">
                        {game.calc.regTotal.toFixed(1)}
                        <span className="text-[10px] font-normal text-muted-foreground ml-1">
                          ({game.calc.ptsHomeReg.toFixed(0)}:{game.calc.ptsAwayReg.toFixed(0)})
                        </span>
                      </div>
                    </div>
                    <div className="rounded-lg bg-background/60 border border-border/60 px-2.5 py-1.5">
                      <div className="text-[10px] text-muted-foreground">+OT → Proj_OT</div>
                      <div className="font-bold tabular-nums text-primary">
                        {game.calc.projOt.toFixed(1)}
                        <span className="text-[10px] font-normal text-amber-400 ml-1">
                          (+{game.calc.otAddition.toFixed(2)})
                        </span>
                      </div>
                    </div>
                    <div className="rounded-lg bg-background/60 border border-border/60 px-2.5 py-1.5">
                      <div className="text-[10px] text-muted-foreground">
                        {game.hasBookLine
                          ? (game.oddsProvider ?? t("Book line", "Linija"))
                          : t("Fair line", "Fer linija")}
                      </div>
                      <div className="font-bold tabular-nums text-foreground">
                        {game.input.line.toFixed(1)}
                        {game.hasBookOdds
                          ? ` (${game.input.oddOver?.toFixed(2)}/${game.input.oddUnder?.toFixed(2)})`
                          : ""}
                      </div>
                    </div>
                  </div>

                  {/* Probabilities & Action */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-border/50 text-xs">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
                      <span className="text-muted-foreground">
                        P_Over <strong className="text-foreground">{pct(game.calc.pOver)}</strong>
                      </span>
                      <span className="text-muted-foreground">
                        P_Under <strong className="text-foreground">{pct(game.calc.pUnder)}</strong>
                      </span>
                      {game.calc.recommendedEvPct !== null && (
                        <span
                          className={`font-bold ${
                            game.calc.recommendedEvPct > 0
                              ? "text-emerald-400"
                              : "text-muted-foreground"
                          }`}
                        >
                          EV {signed(game.calc.recommendedEvPct, 1, "%")}
                        </span>
                      )}
                      {game.calc.recommendedStakePct > 0 && (
                        <span className="text-amber-400 font-semibold">
                          Kelly {game.calc.recommendedStakePct}%
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => handleLoadIntoCalculator(game)}
                      className="rounded-lg border border-primary/40 bg-primary/12 px-2.5 py-1 text-xs font-bold text-primary hover:bg-primary/25 transition"
                    >
                      {t("Load into calculator →", "Učitaj u kalkulator →")}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* SECTION B: Interactive 4-Step Calculator (+ OT) */}
      <div
        id="hoops-ot-calculator"
        className="rounded-2xl border border-primary/30 bg-card/85 p-4 sm:p-5 space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 pb-3.5">
          <div>
            <h3 className="text-base sm:text-lg font-extrabold text-foreground flex items-center gap-2">
              <SlidersHorizontal size={18} className="text-primary" />
              {t(
                "4-Step Basketball Totals Calculator (incl. Overtime)",
                "Kalkulator za zbroj koševa u 4 koraka (uključujući produžetak)",
              )}
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              {loadedGameId
                ? `${t("Active match:", "Aktivna utakmica:")} ${calcInput.homeTeamName} – ${calcInput.awayTeamName} (${calcInput.leagueName})`
                : t(
                    "Adjust Pace, ORtg, DRtg, Overtime probability (P_OT) & SD or load any ESPN match above.",
                    "Unesite Tempo, ORtg, DRtg, vjerojatnost produžetka (P_OT) i SD ili učitajte bilo koju ESPN utakmicu iznad.",
                  )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => applyPreset("fiba")}
              className={`rounded-lg border px-2.5 py-1.5 text-xs font-bold transition ${
                calcInput.minReg === 40 && calcInput.pOt > 0 && !loadedGameId
                  ? "border-primary bg-primary/20 text-primary"
                  : "border-border bg-background text-foreground hover:border-primary/50"
              }`}
            >
              FIBA / Europa (40 min)
            </button>
            <button
              type="button"
              onClick={() => applyPreset("nba")}
              className={`rounded-lg border px-2.5 py-1.5 text-xs font-bold transition ${
                calcInput.minReg === 48 && calcInput.pOt > 0 && !loadedGameId
                  ? "border-primary bg-primary/20 text-primary"
                  : "border-border bg-background text-foreground hover:border-primary/50"
              }`}
            >
              NBA (48 min)
            </button>
            <button
              type="button"
              onClick={() => setCalcInput((p) => ({ ...p, pOt: 0 }))}
              className={`rounded-lg border px-2.5 py-1.5 text-xs font-bold transition ${
                calcInput.pOt === 0
                  ? "border-amber-500/40 bg-amber-500/15 text-amber-400"
                  : "border-border bg-background text-muted-foreground hover:text-foreground"
              }`}
            >
              {t("Reg. time only (P_OT=0)", "Samo regularno (P_OT=0)")}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-[1.1fr_0.9fr] gap-5">
          {/* LEFT: Inputs */}
          <div className="space-y-4">
            {/* Group 1: Tempo */}
            <div className="rounded-xl border border-border/80 bg-background/40 p-3.5 space-y-2.5">
              <div className="text-xs font-extrabold uppercase tracking-wide text-primary">
                {t("1. Tempo (Pace — possessions)", "1. Tempo (Pace — posjedi na 40/48 min)")}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <NumField
                  label="Pace_D (Domaćin)"
                  value={calcInput.paceHome}
                  min={45}
                  max={130}
                  onChange={(v) => setCalcInput((p) => ({ ...p, paceHome: v }))}
                />
                <NumField
                  label="Pace_G (Gost)"
                  value={calcInput.paceAway}
                  min={45}
                  max={130}
                  onChange={(v) => setCalcInput((p) => ({ ...p, paceAway: v }))}
                />
                <NumField
                  label="Pace_L (Prosjek lige)"
                  value={calcInput.paceLeague}
                  min={45}
                  max={130}
                  onChange={(v) => setCalcInput((p) => ({ ...p, paceLeague: v }))}
                />
              </div>
            </div>

            {/* Group 2: Efficiency */}
            <div className="rounded-xl border border-border/80 bg-background/40 p-3.5 space-y-2.5">
              <div className="text-xs font-extrabold uppercase tracking-wide text-primary">
                {t(
                  "2. Offensive & Defensive Ratings (per 100 poss)",
                  "2. Napadački i Obrambeni rejting (na 100 posjeda)",
                )}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <NumField
                  label="ORtg_D (Napad D)"
                  value={calcInput.ortgHome}
                  min={60}
                  max={150}
                  onChange={(v) => setCalcInput((p) => ({ ...p, ortgHome: v }))}
                />
                <NumField
                  label="DRtg_D (Obrana D)"
                  value={calcInput.drtgHome}
                  min={60}
                  max={150}
                  onChange={(v) => setCalcInput((p) => ({ ...p, drtgHome: v }))}
                />
                <NumField
                  label="ORtg_G (Napad G)"
                  value={calcInput.ortgAway}
                  min={60}
                  max={150}
                  onChange={(v) => setCalcInput((p) => ({ ...p, ortgAway: v }))}
                />
                <NumField
                  label="DRtg_G (Obrana G)"
                  value={calcInput.drtgAway}
                  min={60}
                  max={150}
                  onChange={(v) => setCalcInput((p) => ({ ...p, drtgAway: v }))}
                />
                <NumField
                  label="ORtg_L (= DRtg_L)"
                  hint={t("League avg", "Liga prosjek")}
                  value={calcInput.ortgLeague}
                  min={60}
                  max={150}
                  onChange={(v) => setCalcInput((p) => ({ ...p, ortgLeague: v }))}
                />
              </div>
            </div>

            {/* Group 3: Format, OT & Bookmaker */}
            <div className="rounded-xl border border-border/80 bg-background/40 p-3.5 space-y-3">
              <div className="text-xs font-extrabold uppercase tracking-wide text-primary">
                {t(
                  "3. Format, OT Probability & Bookmaker Line",
                  "3. Trajanje, OT vjerojatnost i Kladionica",
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-semibold text-foreground mr-1">Min_Reg:</span>
                <button
                  type="button"
                  onClick={() =>
                    setCalcInput((p) => ({ ...p, minReg: 40, sd: p.sd > 16.5 ? 15 : p.sd }))
                  }
                  className={`rounded-lg border px-2.5 py-1 font-bold ${
                    calcInput.minReg === 40
                      ? "border-primary bg-primary/20 text-primary"
                      : "border-border bg-card text-muted-foreground"
                  }`}
                >
                  40 min (FIBA / NCAA)
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setCalcInput((p) => ({ ...p, minReg: 48, sd: p.sd < 16.5 ? 18 : p.sd }))
                  }
                  className={`rounded-lg border px-2.5 py-1 font-bold ${
                    calcInput.minReg === 48
                      ? "border-primary bg-primary/20 text-primary"
                      : "border-border bg-card text-muted-foreground"
                  }`}
                >
                  48 min (NBA)
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="font-semibold text-muted-foreground mr-1">P_OT brzi izbor:</span>
                {[
                  { label: "Izjednačeno (0.08)", val: 0.08 },
                  { label: "Prosjek (0.055)", val: 0.055 },
                  { label: "Favorit (0.035)", val: 0.035 },
                  { label: "Veliki fav. (0.02)", val: 0.02 },
                  { label: "Bez OT (0)", val: 0 },
                ].map((opt) => (
                  <button
                    key={opt.val}
                    type="button"
                    onClick={() => setCalcInput((p) => ({ ...p, pOt: opt.val }))}
                    className={`rounded-md border px-2 py-0.5 font-semibold transition ${
                      Math.abs(calcInput.pOt - opt.val) < 0.001
                        ? "border-primary bg-primary/20 text-primary"
                        : "border-border bg-card text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <NumField
                  label="P_OT (0–0.25)"
                  step="0.005"
                  min={0}
                  max={0.25}
                  value={calcInput.pOt}
                  onChange={(v) => setCalcInput((p) => ({ ...p, pOt: v }))}
                />
                <NumField
                  label="SD (Devijacija)"
                  hint={calcInput.minReg === 40 ? "14–16" : "17–19"}
                  step="0.5"
                  min={5}
                  max={35}
                  value={calcInput.sd}
                  onChange={(v) => setCalcInput((p) => ({ ...p, sd: v }))}
                />
                <NumField
                  label="Linija (Granica)"
                  step="0.5"
                  min={80}
                  max={320}
                  value={calcInput.line}
                  onChange={(v) => setCalcInput((p) => ({ ...p, line: v }))}
                />
                <NullableOddField
                  label="Kvota_Over (uklj. OT)"
                  value={calcInput.oddOver}
                  onChange={(v) => setCalcInput((p) => ({ ...p, oddOver: v }))}
                />
                <NullableOddField
                  label="Kvota_Under (uklj. OT)"
                  value={calcInput.oddUnder}
                  onChange={(v) => setCalcInput((p) => ({ ...p, oddUnder: v }))}
                />
              </div>
            </div>
          </div>

          {/* RIGHT: Live 5-Step Outputs */}
          <div className="space-y-4">
            {/* Hero Result Card */}
            <div className="rounded-xl border border-primary/35 bg-primary/8 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[11px] uppercase tracking-wider text-muted-foreground">
                    {t("Projected Total (incl. OT)", "Projicirani zbroj s produžetkom (Proj_OT)")}
                  </div>
                  <div className="mt-0.5 flex items-baseline gap-2.5">
                    <span className="text-3xl font-black tabular-nums text-foreground">
                      {liveCalc.projOt.toFixed(2)}
                    </span>
                    <span
                      className={`text-sm font-bold tabular-nums ${
                        liveCalc.diffFromLine >= 0 ? "text-emerald-400" : "text-sky-400"
                      }`}
                    >
                      {signed(liveCalc.diffFromLine, 2, " vs " + calcInput.line.toFixed(1))}
                    </span>
                  </div>
                </div>

                <div
                  className={`rounded-xl border px-3 py-2 text-right ${
                    liveCalc.recommendedSide === "OVER"
                      ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-400"
                      : liveCalc.recommendedSide === "UNDER"
                        ? "border-sky-500/40 bg-sky-500/15 text-sky-400"
                        : "border-border bg-background/70 text-muted-foreground"
                  }`}
                >
                  <div className="text-[10px] uppercase font-bold">{t("Signal", "Preporuka")}</div>
                  <div className="text-sm font-black flex items-center gap-1 justify-end">
                    {liveCalc.recommendedSide === "OVER" && <TrendingUp size={15} />}
                    {liveCalc.recommendedSide === "UNDER" && <TrendingDown size={15} />}
                    {liveCalc.recommendedSide === "OVER"
                      ? `${t("OVER", "VIŠE")} ${calcInput.line}`
                      : liveCalc.recommendedSide === "UNDER"
                        ? `${t("UNDER", "MANJE")} ${calcInput.line}`
                        : t("PASS", "PRESKOČI")}
                  </div>
                  {liveCalc.recommendedEvPct !== null && (
                    <div className="text-[11px] font-bold">
                      EV {signed(liveCalc.recommendedEvPct, 1, "%")} · Kelly{" "}
                      {liveCalc.recommendedStakePct}%
                    </div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-primary/20 text-xs">
                <div className="rounded-lg bg-background/70 p-2.5">
                  <div className="text-[11px] text-muted-foreground">
                    P_Over (Više {calcInput.line})
                  </div>
                  <div className="text-lg font-black tabular-nums text-emerald-400">
                    {pct(liveCalc.pOver)}
                  </div>
                  <div className="text-[11px] text-muted-foreground tabular-nums">
                    {t("Fair model odd:", "Fer kvota modela:")}{" "}
                    {liveCalc.modelFairOddOver.toFixed(2)}
                  </div>
                </div>
                <div className="rounded-lg bg-background/70 p-2.5">
                  <div className="text-[11px] text-muted-foreground">
                    P_Under (Manje {calcInput.line})
                  </div>
                  <div className="text-lg font-black tabular-nums text-sky-400">
                    {pct(liveCalc.pUnder)}
                  </div>
                  <div className="text-[11px] text-muted-foreground tabular-nums">
                    {t("Fair model odd:", "Fer kvota modela:")}{" "}
                    {liveCalc.modelFairOddUnder.toFixed(2)}
                  </div>
                </div>
              </div>
            </div>

            {/* Step-by-step live values */}
            <div className="rounded-xl border border-border bg-background/40 p-3.5 space-y-2 text-xs">
              <div className="font-extrabold text-foreground mb-1">
                {t("Step-by-step breakdown", "Prikaz izračuna po koracima")}
              </div>
              <div className="flex justify-between py-1 border-b border-border/50">
                <span className="text-muted-foreground">1. POS = (Pace_D × Pace_G) / Pace_L</span>
                <strong className="tabular-nums text-foreground">{liveCalc.pos.toFixed(2)}</strong>
              </div>
              <div className="flex justify-between py-1 border-b border-border/50">
                <span className="text-muted-foreground">2a. Poeni_D (Domaćin reg.)</span>
                <strong className="tabular-nums text-foreground">
                  {liveCalc.ptsHomeReg.toFixed(2)}
                </strong>
              </div>
              <div className="flex justify-between py-1 border-b border-border/50">
                <span className="text-muted-foreground">2b. Poeni_G (Gost reg.)</span>
                <strong className="tabular-nums text-foreground">
                  {liveCalc.ptsAwayReg.toFixed(2)}
                </strong>
              </div>
              <div className="flex justify-between py-1 border-b border-border/50">
                <span className="text-muted-foreground">2c. Reg_Zbroj = Poeni_D + Poeni_G</span>
                <strong className="tabular-nums text-foreground">
                  {liveCalc.regTotal.toFixed(2)}
                </strong>
              </div>
              <div className="flex justify-between py-1 border-b border-border/50">
                <span className="text-muted-foreground">
                  3. OT_dodatak = Reg_Zbroj × (5/{calcInput.minReg}) × P_OT
                </span>
                <strong className="tabular-nums text-amber-400">
                  +{liveCalc.otAddition.toFixed(2)}
                </strong>
              </div>
              <div className="flex justify-between py-1 border-b border-border/50">
                <span className="text-muted-foreground">4. Proj_OT = Reg_Zbroj + OT_dodatak</span>
                <strong className="tabular-nums text-primary">{liveCalc.projOt.toFixed(2)}</strong>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-muted-foreground">5. Z-score = (Linija − Proj_OT) / SD</span>
                <strong className="tabular-nums text-foreground">
                  {liveCalc.zScore.toFixed(3)}
                </strong>
              </div>
            </div>

            {/* Bookmaker Odds & EV Comparison */}
            <div className="rounded-xl border border-border bg-background/40 p-3.5 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-extrabold text-foreground">
                  {t("Bookmaker Margin & EV Analysis", "Tržišna marža (bez viga) i EV")}
                </span>
                <span className="text-[11px] text-muted-foreground tabular-nums">
                  {t("Margin:", "Marža:")}{" "}
                  {liveCalc.marginPct !== null ? `${liveCalc.marginPct.toFixed(2)}%` : "—"}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 pt-1 tabular-nums">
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
          </div>
        </div>

        {/* Excel / Google Sheets Copyable Formulas */}
        <div className="rounded-xl border border-border bg-background/50 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FileSpreadsheet size={16} className="text-emerald-400" />
              <span className="text-sm font-bold text-foreground">
                {t(
                  "Ready-to-Copy Excel / Google Sheets Formulas",
                  "Gotove formule za Excel i Google Sheets",
                )}
              </span>
            </div>

            <div className="flex items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => setFormulaSep(";")}
                className={`rounded-md border px-2 py-1 font-bold ${
                  formulaSep === ";"
                    ? "border-primary bg-primary/20 text-primary"
                    : "border-border bg-card text-muted-foreground"
                }`}
              >
                {t("Croatian Excel (;)", "Hrvatski Excel (;)")}
              </button>
              <button
                type="button"
                onClick={() => setFormulaSep(",")}
                className={`rounded-md border px-2 py-1 font-bold ${
                  formulaSep === ","
                    ? "border-primary bg-primary/20 text-primary"
                    : "border-border bg-card text-muted-foreground"
                }`}
              >
                {t("English / Sheets (,)", "Engleski / Sheets (,)")}
              </button>
            </div>
          </div>

          <div className="text-[11px] text-muted-foreground leading-relaxed">
            <strong>{t("Cell map (column B):", "Raspored ćelija (stupac B):")}</strong> B2=Pace_D ·
            B3=Pace_G · B4=Pace_L · B5=ORtg_D · B6=DRtg_D · B7=ORtg_G · B8=DRtg_G · B9=ORtg_L ·
            B10=Min_Reg · B11=P_OT · B12=SD · B13=Linija · B14=Kvota_Over · B15=Kvota_Under
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {formulas.map((f) => (
              <div
                key={f.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-card/70 px-3 py-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="text-[11px] text-muted-foreground truncate">{f.title}</div>
                  <code className="font-mono font-bold text-primary text-xs">
                    {f.cell}: {f.formula}
                  </code>
                </div>
                <button
                  type="button"
                  onClick={() => void copyText(f.id, f.formula)}
                  className="shrink-0 rounded-md border border-border bg-background px-2 py-1 text-[11px] font-semibold text-foreground hover:border-primary/50 inline-flex items-center gap-1"
                  aria-label={`Copy ${f.id}`}
                >
                  {copiedKey === f.id ? (
                    <Check size={12} className="text-emerald-400" />
                  ) : (
                    <Copy size={12} />
                  )}
                  {copiedKey === f.id ? t("Copied", "Kopirano") : t("Copy", "Kopiraj")}
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
