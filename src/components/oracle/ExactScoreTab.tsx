import { useState, useMemo, useEffect } from "react";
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
  Edit3,
  Check,
  X,
  Award,
  History,
  Sparkles,
  Calendar,
  Download,
  Search,
  List,
  Loader2,
} from "lucide-react";
import { toast } from "sonner";
import type { Fixture, Entry } from "@/lib/appData";
import {
  evaluateExactScoreMatch,
  gradeExactScorePrediction,
  computeExactScoreHitRates,
  type ExactScoreMatchEvaluation,
  type PublishedExactScorePrediction,
  type MainTipRecommendation,
  type MainTipType,
} from "@/lib/exactScoreEngine";
import {
  filterExactScoreFixtures,
  formatDayTabLabel,
  formatShortKickoff,
  getUniqueLeagues,
  groupFixturesByDay,
  localDayKey,
} from "@/lib/exactScoreSchedule";

type Props = {
  lang: "en" | "hr";
  fixtures: Fixture[];
  entries: Entry[];
  loadingFixtures: boolean;
  onRefreshFixtures: () => void;
  onOpenFixture: (f: Fixture) => void;
  partial?: boolean | undefined;
  hasError?: boolean | undefined;
};

const STORAGE_KEY = "scoreoracle_published_exact_predictions";

const pct = (n: number) => `${(n * 100).toFixed(1)}%`;

export function ExactScoreTab({
  lang,
  fixtures,
  loadingFixtures,
  onRefreshFixtures,
  onOpenFixture,
  partial = false,
  hasError = false,
}: Props) {
  const hr = lang === "hr";
  const t = (en: string, h: string) => (hr ? h : en);

  const [activeView, setActiveView] = useState<"analysis" | "slate" | "tracker">("analysis");
  const [selectedFixtureId, setSelectedFixtureId] = useState<string | number>(
    fixtures[0]?.id ?? "",
  );
  const [selectedDay, setSelectedDay] = useState<string>("all");
  const [selectedLeague, setSelectedLeague] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [predictionMode] = useState<"realistic" | "value">("realistic");
  const [scoreSelection, setScoreSelection] = useState<"pure" | "cluster">("cluster");
  const [expandHeatmap, setExpandHeatmap] = useState(false);
  const [expandPillars, setExpandPillars] = useState(true);
  const [confirmClear, setConfirmClear] = useState(false);

  // Visitor timezone resolved after mount to keep SSR and client markup aligned.
  const [timeZone, setTimeZone] = useState<string | undefined>(undefined);
  useEffect(() => {
    setTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
  }, []);

  const todayKey = useMemo(() => localDayKey(new Date(), timeZone), [timeZone]);

  // Review & Manual Edit Modal State
  const [isEditing, setIsEditing] = useState(false);
  const [editScoreHome, setEditScoreHome] = useState(2);
  const [editScoreAway, setEditScoreAway] = useState(1);
  const [editAlt1Home, setEditAlt1Home] = useState(2);
  const [editAlt1Away, setEditAlt1Away] = useState(0);
  const [editAlt2Home, setEditAlt2Home] = useState(1);
  const [editAlt2Away, setEditAlt2Away] = useState(0);
  const [editTipType, setEditTipType] = useState<MainTipType>("DOUBLE_CHANCE_1X");
  const [editAnalystNote, setEditAnalystNote] = useState("");

  // Manual Result Modal State
  const [manualResultId, setManualResultId] = useState<string | number | null>(null);
  const [manualResultScore, setManualResultScore] = useState("");

  // Published Predictions state loaded from LocalStorage
  const [publishedList, setPublishedList] = useState<PublishedExactScorePrediction[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        return JSON.parse(saved) as PublishedExactScorePrediction[];
      }
    } catch {
      // fallback
    }
    return [];
  });

  // Save published predictions to LocalStorage
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(publishedList));
    } catch {
      // storage unavailable
    }
  }, [publishedList]);

  // Group ALL loaded ESPN fixtures across the next 7 days (zero truncation)
  const dayGroups = useMemo(() => groupFixturesByDay(fixtures, timeZone), [fixtures, timeZone]);
  const leagueOptions = useMemo(() => getUniqueLeagues(fixtures), [fixtures]);

  // Filtered 7-day slate matching active day / league / search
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

  const filteredDayGroups = useMemo(
    () => groupFixturesByDay(filteredFixtures, timeZone),
    [filteredFixtures, timeZone],
  );

  // Reset invalid filters when a fresh fixture set removes a selected day/league
  useEffect(() => {
    if (selectedDay !== "all" && !dayGroups.some((g) => g.dayKey === selectedDay)) {
      setSelectedDay("all");
    }
  }, [dayGroups, selectedDay]);

  useEffect(() => {
    if (selectedLeague !== "all" && !leagueOptions.includes(selectedLeague)) {
      setSelectedLeague("all");
    }
  }, [leagueOptions, selectedLeague]);

  // Keep selectedFixtureId valid whenever fixtures finish loading or filters change
  useEffect(() => {
    const pool = filteredFixtures.length > 0 ? filteredFixtures : fixtures;
    if (pool.length === 0) return;
    if (!pool.some((x) => String(x.id) === String(selectedFixtureId))) {
      const first = pool[0];
      if (first) setSelectedFixtureId(first.id);
    }
  }, [fixtures, filteredFixtures, selectedFixtureId]);

  // Evaluate every match in the 7-day slate with upgraded continuous Shin-implied matrix
  const evaluationsById = useMemo(() => {
    const map = new Map<string, ExactScoreMatchEvaluation>();
    for (const f of fixtures) {
      map.set(String(f.id), evaluateExactScoreMatch(f, predictionMode, { scoreSelection }));
    }
    return map;
  }, [fixtures, predictionMode, scoreSelection]);

  // Current selected fixture evaluation
  const currentFixture = useMemo(() => {
    return (
      filteredFixtures.find((x) => String(x.id) === String(selectedFixtureId)) ??
      fixtures.find((x) => String(x.id) === String(selectedFixtureId)) ??
      filteredFixtures[0] ??
      fixtures[0]
    );
  }, [fixtures, filteredFixtures, selectedFixtureId]);

  const currentEval = useMemo<ExactScoreMatchEvaluation>(() => {
    if (!currentFixture) {
      return evaluateExactScoreMatch(
        {
          id: "empty",
          home: "—",
          away: "—",
          league: "—",
          kickoff: new Date().toISOString(),
          odds: null,
        },
        predictionMode,
      );
    }
    return (
      evaluationsById.get(String(currentFixture.id)) ??
      evaluateExactScoreMatch(currentFixture, predictionMode, { scoreSelection })
    );
  }, [currentFixture, evaluationsById, predictionMode, scoreSelection]);

  // Check if current fixture is published
  const existingPublished = useMemo(() => {
    return publishedList.find((p) => String(p.fixtureId) === String(currentEval.fixtureId));
  }, [publishedList, currentEval.fixtureId]);

  const publishedIds = useMemo(
    () => new Set(publishedList.map((p) => String(p.fixtureId))),
    [publishedList],
  );

  // Auto-sync completed actual results from live fixtures
  useEffect(() => {
    if (fixtures.length === 0) return;
    setPublishedList((prev) => {
      let changed = false;
      const updated = prev.map((item) => {
        const liveMatch = fixtures.find((f) => String(f.id) === String(item.fixtureId));
        if (liveMatch?.actual && liveMatch.actual !== item.actualScore) {
          changed = true;
          return gradeExactScorePrediction(item, liveMatch.actual);
        }
        return item;
      });
      return changed ? updated : prev;
    });
  }, [fixtures]);

  // Initialize edit form when opening modal
  const openEditor = () => {
    if (existingPublished) {
      setEditScoreHome(existingPublished.primaryScore.home);
      setEditScoreAway(existingPublished.primaryScore.away);
      setEditAlt1Home(existingPublished.altScore1.home);
      setEditAlt1Away(existingPublished.altScore1.away);
      setEditAlt2Home(existingPublished.altScore2.home);
      setEditAlt2Away(existingPublished.altScore2.away);
      setEditTipType(existingPublished.mainTip.type);
      setEditAnalystNote(existingPublished.analystNote ?? "");
    } else {
      setEditScoreHome(currentEval.selectedScore.home);
      setEditScoreAway(currentEval.selectedScore.away);
      setEditAlt1Home(currentEval.altScore1.home);
      setEditAlt1Away(currentEval.altScore1.away);
      setEditAlt2Home(currentEval.altScore2.home);
      setEditAlt2Away(currentEval.altScore2.away);
      setEditTipType(currentEval.mainTip.type);
      setEditAnalystNote("");
    }
    setIsEditing(true);
  };

  // Publish any evaluation directly (used from both Analysis and 7-day Slate views)
  const publishEvaluation = (
    evaluation: ExactScoreMatchEvaluation,
    fixture: Fixture | undefined,
    override = false,
  ) => {
    if (!evaluation.dataReady) return;

    const tipObj: MainTipRecommendation = override
      ? {
          type: editTipType,
          titleHr: getTipTitle(editTipType, "hr"),
          titleEn: getTipTitle(editTipType, "en"),
          selection: getTipSelection(editTipType, evaluation.home, evaluation.away),
          marketCategoryHr: getTipCategory(editTipType, "hr"),
          marketCategoryEn: getTipCategory(editTipType, "en"),
          probability: evaluation.mainTip.probability,
          fairOdd: evaluation.mainTip.fairOdd,
          rationaleHr: editAnalystNote || evaluation.mainTip.rationaleHr,
          rationaleEn: editAnalystNote || evaluation.mainTip.rationaleEn,
        }
      : evaluation.mainTip;

    const newPred: PublishedExactScorePrediction = {
      fixtureId: evaluation.fixtureId,
      matchKey: `${evaluation.home} vs ${evaluation.away}`,
      home: evaluation.home,
      away: evaluation.away,
      league: evaluation.league,
      kickoff: evaluation.kickoff,
      publishedAt: new Date().toISOString(),
      primaryScore: {
        home: override ? editScoreHome : evaluation.selectedScore.home,
        away: override ? editScoreAway : evaluation.selectedScore.away,
        probability: evaluation.selectedScore.probability,
        fairOdd: evaluation.selectedScore.fairOdd,
      },
      altScore1: {
        home: override ? editAlt1Home : evaluation.altScore1.home,
        away: override ? editAlt1Away : evaluation.altScore1.away,
        probability: evaluation.altScore1.probability,
        fairOdd: evaluation.altScore1.fairOdd,
      },
      altScore2: {
        home: override ? editAlt2Home : evaluation.altScore2.home,
        away: override ? editAlt2Away : evaluation.altScore2.away,
        probability: evaluation.altScore2.probability,
        fairOdd: evaluation.altScore2.fairOdd,
      },
      mainTip: tipObj,
      ...(override && editAnalystNote ? { analystNote: editAnalystNote } : {}),
      isCustomOverride: override,
      status: "pending",
    };

    const finalPred = fixture?.actual
      ? gradeExactScorePrediction(newPred, fixture.actual)
      : newPred;

    setPublishedList((prev) => {
      const filtered = prev.filter((p) => String(p.fixtureId) !== String(evaluation.fixtureId));
      return [finalPred, ...filtered];
    });

    if (override) setIsEditing(false);
    toast.success(
      t(
        override ? "Prediction edited and published!" : "Prediction published successfully!",
        override
          ? "Predikcija uspješno ispravljena i objavljena!"
          : "Predikcija uspješno objavljena!",
      ),
    );
  };

  // Publish / Save current prediction
  const handlePublish = (override = false) => {
    publishEvaluation(currentEval, currentFixture, override);
  };

  // Grade manual actual score entry
  const handleSaveManualResult = () => {
    if (!manualResultId || !manualResultScore.trim()) return;
    const parts = manualResultScore
      .trim()
      .split(/[-:]/)
      .map((n) => parseInt(n.trim(), 10));
    const h = parts[0];
    const a = parts[1];
    if (parts.length !== 2 || h === undefined || a === undefined || isNaN(h) || isNaN(a)) {
      toast.error(
        t("Invalid score format (use e.g. 2-1)", "Neispravan format rezultata (koristi npr. 2-1)"),
      );
      return;
    }

    const formatted = `${h}-${a}`;
    setPublishedList((prev) =>
      prev.map((item) => {
        if (String(item.fixtureId) === String(manualResultId)) {
          return gradeExactScorePrediction(item, formatted);
        }
        return item;
      }),
    );

    setManualResultId(null);
    setManualResultScore("");
    toast.success(
      t("Result saved and prediction graded!", "Rezultat spremljen i predikcija ocijenjena!"),
    );
  };

  // Calculate aggregate hit rates
  const hitRates = useMemo(() => computeExactScoreHitRates(publishedList), [publishedList]);

  const showFilterBar = fixtures.length > 0 && activeView !== "tracker";

  return (
    <section className="panel tab-panel space-y-6">
      {/* Top Banner & View Switcher */}
      <div className="panel-heading">
        <div>
          <h2>
            <Target size={22} className="text-primary" />
            {t(
              "EaglePredict Quantitative Correct Score Engine",
              "EaglePredict · Kvantitativni točan rezultat & Glavni tip",
            )}
          </h2>
          <p>
            {t(
              "5-pillar statistical model across all ESPN matches for the next 7 days. Pure Poisson + Dixon-Coles without hardcoded fallbacks.",
              "5 stupova analize za sve ESPN utakmice narednih 7 dana. Čisti Poisson + Dixon-Coles bez izmišljanja podataka.",
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* View switcher */}
          <div className="flex flex-wrap rounded-lg bg-secondary p-1 text-xs font-semibold">
            <button
              className={`rounded-md px-3 py-1.5 transition flex items-center gap-1.5 ${
                activeView === "analysis"
                  ? "bg-primary text-primary-foreground shadow"
                  : "text-muted-foreground"
              }`}
              onClick={() => setActiveView("analysis")}
            >
              <Target size={14} />
              {t("Analysis & Picks", "Analiza i predikcija")}
            </button>
            <button
              className={`rounded-md px-3 py-1.5 transition flex items-center gap-1.5 ${
                activeView === "slate"
                  ? "bg-primary text-primary-foreground shadow"
                  : "text-muted-foreground hover:text-foreground"
              }`}
              onClick={() => setActiveView("slate")}
            >
              <List size={14} />
              {t("All 7 Days", "Sve utakmice (7 dana)")}
              {fixtures.length > 0 && (
                <span
                  className={`ml-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-bold leading-none ${
                    activeView === "slate"
                      ? "bg-primary-foreground/20 text-primary-foreground"
                      : "bg-background/80 text-foreground"
                  }`}
                >
                  {fixtures.length}
                </span>
              )}
            </button>
            <button
              className={`rounded-md px-3 py-1.5 transition flex items-center gap-1.5 ${
                activeView === "tracker"
                  ? "bg-primary text-primary-foreground shadow"
                  : "text-muted-foreground hover:text-foreground"
              }`}
              onClick={() => setActiveView("tracker")}
            >
              <Award size={14} />
              {t("Hit Rates & Track Record", "Uspješnost i rezultati")}
              {publishedList.length > 0 && (
                <span
                  className={`ml-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-bold leading-none ${
                    activeView === "tracker"
                      ? "bg-primary-foreground/20 text-primary-foreground"
                      : "bg-background/80 text-foreground"
                  }`}
                >
                  {publishedList.length}
                </span>
              )}
            </button>
          </div>

          <button className="primary-button" disabled={loadingFixtures} onClick={onRefreshFixtures}>
            <RefreshCw size={15} className={loadingFixtures ? "animate-spin" : ""} />
            {t("Refresh 7-day ESPN", "Osvježi 7 dana ESPN")}
          </button>

          <a
            href="/matchscore-oracle-lovable-updated.zip"
            download="matchscore-oracle-lovable-updated.zip"
            className="rounded-lg px-3 py-1.5 text-xs font-bold bg-emerald-600 text-white hover:bg-emerald-500 transition flex items-center gap-1.5 shadow"
            onClick={async (e) => {
              e.preventDefault();
              try {
                const res = await fetch("/matchscore-oracle-lovable-updated.zip");
                const contentType = res.headers.get("content-type") ?? "";
                if (res.ok && !contentType.includes("text/html")) {
                  const blob = await res.blob();
                  const url = window.URL.createObjectURL(blob);
                  const a = document.createElement("a");
                  a.href = url;
                  a.download = "matchscore-oracle-lovable-updated.zip";
                  document.body.appendChild(a);
                  a.click();
                  a.remove();
                  window.URL.revokeObjectURL(url);
                  toast.success(t("ZIP download started!", "Preuzimanje ZIP arhive je započeto!"));
                } else {
                  toast.info(
                    t(
                      "ZIP export is served from the hosted app build.",
                      "ZIP datoteka dostupna je u glavnoj objavljenoj aplikaciji.",
                    ),
                  );
                }
              } catch {
                toast.error(
                  t("Could not download ZIP file.", "Nije moguće preuzeti ZIP datoteku."),
                );
              }
            }}
          >
            <Download size={14} />
            {t("Download ZIP", "Preuzmi ZIP")}
          </a>
        </div>
      </div>

      {/* Partial / Error Status Notices */}
      {partial && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-300 flex items-center gap-2">
          <AlertTriangle size={15} className="shrink-0" />
          <span>
            {t(
              "Some ESPN leagues did not respond. Showing all available matches for the next 7 days.",
              "Neke ESPN lige nisu odgovorile. Prikazane su sve dostupne utakmice narednih 7 dana.",
            )}
          </span>
        </div>
      )}

      {hasError && fixtures.length === 0 && !loadingFixtures && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300 flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <AlertTriangle size={15} className="shrink-0" />
            {t(
              "Could not reach ESPN right now. Please try refreshing.",
              "ESPN trenutno nije dostupan. Pokušajte ponovno osvježiti.",
            )}
          </span>
          <button className="secondary-button text-xs" onClick={onRefreshFixtures}>
            {t("Retry", "Pokušaj ponovno")}
          </button>
        </div>
      )}

      {/* 7-Day Filter Bar (Day Tabs + League + Search) */}
      {showFilterBar && (
        <div className="rounded-xl border border-border bg-card p-3 space-y-3">
          {/* Day pills covering ALL 7 days */}
          <div className="flex flex-col gap-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-semibold text-muted-foreground flex items-center gap-1 mr-1">
                <Calendar size={13} />
                {t("Next 7 days", "Narednih 7 dana")}:
              </span>
              <button
                className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                  selectedDay === "all"
                    ? "bg-primary text-primary-foreground shadow"
                    : "bg-secondary text-secondary-foreground hover:bg-secondary/80"
                }`}
                onClick={() => setSelectedDay("all")}
              >
                {t("All", "Svi dani")} ({fixtures.length})
              </button>
              {dayGroups.map((group) => {
                const active = selectedDay === group.dayKey;
                return (
                  <button
                    key={group.dayKey}
                    className={`rounded-lg px-2.5 py-1 text-xs font-semibold whitespace-nowrap transition ${
                      active
                        ? "bg-primary text-primary-foreground shadow"
                        : "bg-secondary text-secondary-foreground hover:bg-secondary/80"
                    }`}
                    onClick={() => setSelectedDay(group.dayKey)}
                  >
                    {formatDayTabLabel(group.dayKey, todayKey, lang)} ({group.fixtures.length})
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label={t("Filter by league", "Filtriraj po ligi")}
                value={selectedLeague}
                onChange={(e) => setSelectedLeague(e.target.value)}
                className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-medium text-foreground"
              >
                <option value="all">
                  {t("All leagues", "Sve lige")} ({leagueOptions.length})
                </option>
                {leagueOptions.map((lg) => (
                  <option key={lg} value={lg}>
                    {lg}
                  </option>
                ))}
              </select>

              <div className="relative flex-1 min-w-[180px] max-w-xs">
                <Search
                  size={13}
                  className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
                />
                <input
                  type="text"
                  aria-label={t("Search team", "Pretraži momčad")}
                  placeholder={t("Search team...", "Pretraži momčad...")}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full rounded-lg border border-border bg-background pl-7 pr-2.5 py-1.5 text-xs text-foreground"
                />
              </div>
            </div>
          </div>

          {/* Match Picker Bar (Analysis view) — NO 14-match limit! */}
          {activeView === "analysis" && (
            <div className="border-t border-border/60 pt-2.5 space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                <span>
                  {t("Showing", "Prikazano")}{" "}
                  <strong className="text-foreground">{filteredFixtures.length}</strong>{" "}
                  {t("of", "od")} {fixtures.length}{" "}
                  {t("matches (next 7 days)", "utakmica (narednih 7 dana)")}
                </span>
                <button
                  className="text-primary hover:underline font-semibold"
                  onClick={() => setActiveView("slate")}
                >
                  {t("View all predictions as list", "Prikaži sve predikcije na popisu")} →
                </button>
              </div>
              {filteredFixtures.length === 0 ? (
                <p className="text-xs text-muted-foreground py-2">
                  {t(
                    "No matches match the selected filters.",
                    "Nema utakmica za odabrane filtere.",
                  )}
                </p>
              ) : (
                <div className="flex max-w-full overflow-x-auto gap-1.5 py-1">
                  {filteredFixtures.map((f) => {
                    const active = String(f.id) === String(selectedFixtureId);
                    const isPub = publishedIds.has(String(f.id));
                    const ev = evaluationsById.get(String(f.id));
                    const dayKey = localDayKey(f.kickoff, timeZone);
                    const dayTag = formatDayTabLabel(dayKey, todayKey, lang);
                    return (
                      <button
                        key={f.id}
                        className={`rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition flex items-center gap-2 shrink-0 ${
                          active
                            ? "bg-primary text-primary-foreground shadow"
                            : "bg-secondary text-secondary-foreground hover:bg-secondary/80"
                        }`}
                        onClick={() => setSelectedFixtureId(f.id)}
                      >
                        <span
                          className={`text-[10px] font-medium ${
                            active ? "text-primary-foreground/80" : "text-muted-foreground"
                          }`}
                        >
                          {dayTag}
                        </span>
                        <span>
                          {f.home} vs {f.away}
                        </span>
                        {ev?.dataReady && (
                          <span
                            className={`font-mono text-[10px] px-1 py-0.2 rounded ${
                              active
                                ? "bg-primary-foreground/20 text-primary-foreground"
                                : "bg-background/70 text-primary"
                            }`}
                          >
                            {ev.selectedScore.home}:{ev.selectedScore.away}
                          </span>
                        )}
                        {isPub && (
                          <span
                            className="h-1.5 w-1.5 rounded-full bg-emerald-400"
                            title={t("Published", "Objavljeno")}
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {activeView === "analysis" ? (
        <div className="space-y-6">
          {loadingFixtures && fixtures.length === 0 ? (
            <div className="rounded-xl border border-border bg-card p-12 text-center space-y-3">
              <Loader2 size={34} className="mx-auto text-primary animate-spin" />
              <h3 className="text-lg font-bold text-foreground">
                {t(
                  "Loading next 7 days from ESPN...",
                  "Učitavanje utakmica za narednih 7 dana s ESPN-a...",
                )}
              </h3>
              <p className="text-sm text-muted-foreground max-w-md mx-auto">
                {t(
                  "Fetching schedules, standings, odds, and team form across all supported leagues.",
                  "Dohvaćam raspored, tablice, kvote i formu momčadi za sve podržane lige.",
                )}
              </p>
            </div>
          ) : !currentEval.dataReady ? (
            <div className="rounded-xl border border-border bg-card p-12 text-center space-y-3">
              <AlertTriangle size={36} className="mx-auto text-amber-500" />
              <h3 className="text-lg font-bold text-foreground">
                {t("Data missing for calculation", "Nedostaju podaci za izračun")}
              </h3>
              <p className="text-sm text-muted-foreground max-w-md mx-auto">
                {t(
                  currentEval.missingDataReason ??
                    "Team statistics or schedules are not loaded. Fetch live ESPN football slate to proceed.",
                  currentEval.missingDataReason ??
                    "Nogometni podaci nisu učitani. Učitajte 7 dana ESPN rasporeda.",
                )}
              </p>
              <button className="primary-button mt-2" onClick={onRefreshFixtures}>
                {t("Load 7-day ESPN Matches", "Učitaj 7 dana ESPN utakmica")}
              </button>
            </div>
          ) : (
            <div className="space-y-6">
              {/* Fixture Banner */}
              <div className="rounded-xl border border-border bg-card p-5 space-y-4 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <span className="font-semibold text-foreground/90">{currentEval.league}</span>
                      <span>·</span>
                      <span>{formatShortKickoff(currentEval.kickoff, hr)}</span>
                      <span>·</span>
                      <span className="text-emerald-500 font-medium">
                        {hr ? currentEval.lineupStatusHr : currentEval.lineupStatusEn}
                      </span>
                      {existingPublished && (
                        <span className="ml-2 px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 flex items-center gap-1">
                          <Check size={11} /> {t("Published", "Objavljeno")}
                          {existingPublished.isCustomOverride && " (Korigirano)"}
                        </span>
                      )}
                    </div>
                    <h3 className="text-2xl font-black text-foreground mt-1">
                      {currentEval.home} <span className="text-primary font-normal">vs</span>{" "}
                      {currentEval.away}
                    </h3>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      className="secondary-button text-xs font-semibold flex items-center gap-1.5"
                      onClick={openEditor}
                    >
                      <Edit3 size={14} />
                      {existingPublished
                        ? t("Edit / Correct Prediction", "Pregledaj / Ispravi predikciju")
                        : t("Review & Publish", "Pregledaj i objavi")}
                    </button>
                    {!existingPublished && (
                      <button
                        className="primary-button text-xs font-semibold flex items-center gap-1.5"
                        onClick={() => handlePublish(false)}
                      >
                        <CheckCircle2 size={14} />
                        {t("Instant Publish", "Brza objava")}
                      </button>
                    )}
                  </div>
                </div>

                {/* 5-PILLAR EAGLEPREDICT SCORECARD */}
                <div className="rounded-lg border border-border/80 bg-background/60 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold uppercase tracking-wider text-primary flex items-center gap-1.5">
                      <Sparkles size={14} />
                      {t(
                        "EaglePredict 5-Pillar Statistical Breakdown",
                        "EaglePredict 5 stupova analitičke obrade",
                      )}
                    </span>
                    <button
                      className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1"
                      aria-label={t("Toggle 5-pillar breakdown", "Prikaži ili sakrij 5 stupova")}
                      onClick={() => setExpandPillars(!expandPillars)}
                    >
                      {expandPillars ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                    </button>
                  </div>

                  {expandPillars && (
                    <div className="grid gap-3 sm:grid-cols-5 text-xs pt-1">
                      {/* Pillar 1: Form */}
                      <div className="rounded-lg bg-card p-3 border border-border/50 space-y-1.5">
                        <span className="text-[10px] uppercase font-bold text-muted-foreground block">
                          1. {t("Form (Last 10)", "Forma (Zadnjih 10)")}
                        </span>
                        <div>
                          <div className="font-semibold text-foreground truncate">
                            {currentEval.home}:
                          </div>
                          <span className="font-mono text-emerald-400 font-bold tracking-wider">
                            {currentEval.pillars.formHome.sequence}
                          </span>
                        </div>
                        <div>
                          <div className="font-semibold text-foreground truncate">
                            {currentEval.away}:
                          </div>
                          <span className="font-mono text-amber-400 font-bold tracking-wider">
                            {currentEval.pillars.formAway.sequence}
                          </span>
                        </div>
                      </div>

                      {/* Pillar 2: H2H */}
                      <div className="rounded-lg bg-card p-3 border border-border/50 space-y-1.5">
                        <span className="text-[10px] uppercase font-bold text-muted-foreground block">
                          2. {t("H2H Encounters", "Međusobni susreti")}
                        </span>
                        <div className="text-[11px] text-foreground font-medium leading-snug">
                          {currentEval.pillars.h2hSummary}
                        </div>
                        <span className="text-[10px] text-muted-foreground block">
                          {t("Weight factor", "Udio u modelu")}: {currentEval.pillars.h2hWeightPct}%
                          ({t("Low weight", "Mala težina")})
                        </span>
                      </div>

                      {/* Pillar 3: Home/Away Splits */}
                      <div className="rounded-lg bg-card p-3 border border-border/50 space-y-1.5">
                        <span className="text-[10px] uppercase font-bold text-muted-foreground block">
                          3. {t("Home / Away Splits", "Golovi Doma / Vani")}
                        </span>
                        <div>
                          <span className="text-muted-foreground">Dom. na terenu: </span>
                          <strong className="text-foreground">
                            {currentEval.pillars.homeAtHomeAvgFor} :{" "}
                            {currentEval.pillars.homeAtHomeAvgAgainst}
                          </strong>
                        </div>
                        <div>
                          <span className="text-muted-foreground">Gost u gostima: </span>
                          <strong className="text-foreground">
                            {currentEval.pillars.awayAtAwayAvgFor} :{" "}
                            {currentEval.pillars.awayAtAwayAvgAgainst}
                          </strong>
                        </div>
                      </div>

                      {/* Pillar 4: xG Attack & Defense */}
                      <div className="rounded-lg bg-card p-3 border border-border/50 space-y-1.5">
                        <span className="text-[10px] uppercase font-bold text-muted-foreground block">
                          4. {t("xG Ratings & Pace", "xG Napad i Obrana")}
                        </span>
                        <div>
                          <span className="text-muted-foreground">λH : λA = </span>
                          <strong className="text-primary font-bold">
                            {currentEval.lambdaHome.toFixed(2)} :{" "}
                            {currentEval.lambdaAway.toFixed(2)}
                          </strong>
                        </div>
                        <span className="text-[10px] text-muted-foreground block">
                          Ukupno očekivano: {currentEval.expectedTotal.toFixed(2)} gola
                        </span>
                      </div>

                      {/* Pillar 5: Injuries & Motivation */}
                      <div className="rounded-lg bg-card p-3 border border-border/50 space-y-1.5">
                        <span className="text-[10px] uppercase font-bold text-muted-foreground block">
                          5. {t("Squad & Motivation", "Izostanci i Važnost")}
                        </span>
                        <div>
                          <span className="text-muted-foreground">Izostanci: </span>
                          <strong className="text-foreground">
                            {currentEval.pillars.injuriesHome} dom. /{" "}
                            {currentEval.pillars.injuriesAway} gost.
                          </strong>
                        </div>
                        <span className="text-[10px] text-emerald-400 block font-medium truncate">
                          {hr
                            ? currentEval.pillars.motivationTagHr
                            : currentEval.pillars.motivationTagEn}
                        </span>
                      </div>
                    </div>
                  )}
                </div>

                {/* MAIN PREDICTION BOX */}
                <div className="rounded-xl border border-primary/50 bg-gradient-to-br from-primary/10 via-card to-card p-6 space-y-5 shadow-sm">
                  {/* Data Quality & Score Selection Toggle */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border/60">
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold border ${
                        currentEval.dataQuality === "full"
                          ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
                          : currentEval.dataQuality === "odds"
                            ? "bg-sky-500/15 text-sky-400 border-sky-500/30"
                            : "bg-amber-500/15 text-amber-400 border-amber-500/30"
                      }`}
                    >
                      {hr ? currentEval.lineupStatusHr : currentEval.lineupStatusEn}
                    </span>

                    <div className="inline-flex rounded-lg border border-border bg-background/60 p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setScoreSelection("pure")}
                        className={`rounded-md px-2.5 py-1 font-semibold transition-colors ${
                          scoreSelection === "pure"
                            ? "bg-primary text-primary-foreground"
                            : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {t("Top-3 probability", "Najvjerojatniji (Top 3)")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setScoreSelection("cluster")}
                        className={`rounded-md px-2.5 py-1 font-semibold transition-colors ${
                          scoreSelection === "cluster"
                            ? "bg-primary text-primary-foreground"
                            : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {t("1X2-aligned cluster", "Usklađen s 1X2")}
                      </button>
                    </div>
                  </div>

                  {/* Results & Alternatives Display */}
                  <div className="grid gap-4 md:grid-cols-2 items-center">
                    {/* Primary Score Highlight */}
                    <div className="space-y-1.5">
                      <span className="text-xs font-bold uppercase tracking-wider text-primary flex items-center gap-1.5">
                        <Target size={15} />
                        {t("Most Likely Correct Score", "Najvjerojatniji točan rezultat")}
                      </span>
                      <div className="flex items-baseline gap-4">
                        <div className="text-5xl font-black text-foreground tabular-nums tracking-tight">
                          {currentEval.selectedScore.home} : {currentEval.selectedScore.away}
                        </div>
                        <div>
                          <div className="text-lg font-extrabold text-primary tabular-nums">
                            {pct(currentEval.selectedScore.probability)}
                          </div>
                          <span className="text-xs text-muted-foreground">
                            {t("Fair odd", "Fer tečaj")}:{" "}
                            {currentEval.selectedScore.fairOdd.toFixed(2)}
                          </span>
                        </div>
                      </div>
                      {currentEval.top3Coverage !== undefined && (
                        <div className="text-[11px] text-muted-foreground">
                          {t("Top-3 combined coverage", "Zbrojna Top-3 pokrivenost")}:{" "}
                          <strong className="text-foreground tabular-nums">
                            {pct(currentEval.top3Coverage)}
                          </strong>
                        </div>
                      )}
                    </div>

                    {/* 2 Alternatives */}
                    <div className="rounded-lg bg-background/70 border border-border/80 p-3.5 space-y-2">
                      <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground block">
                        {t("2 Key Alternatives", "Još 2 alternative")}:
                      </span>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="rounded-md bg-card p-2.5 text-center border border-border/60">
                          <span className="text-[10px] uppercase text-muted-foreground block">
                            {t("Alt 1", "Alternativa 1")}
                          </span>
                          <strong className="text-base font-black text-foreground tabular-nums block">
                            {currentEval.altScore1.home} : {currentEval.altScore1.away}
                          </strong>
                          <span className="text-xs font-bold text-primary">
                            {pct(currentEval.altScore1.probability)}
                          </span>
                        </div>

                        <div className="rounded-md bg-card p-2.5 text-center border border-border/60">
                          <span className="text-[10px] uppercase text-muted-foreground block">
                            {t("Alt 2", "Alternativa 2")}
                          </span>
                          <strong className="text-base font-black text-foreground tabular-nums block">
                            {currentEval.altScore2.home} : {currentEval.altScore2.away}
                          </strong>
                          <span className="text-xs font-bold text-primary">
                            {pct(currentEval.altScore2.probability)}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* GLAVNI TIP (EaglePredict Main Tip / Banker) */}
                  <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4 flex flex-wrap items-center justify-between gap-4">
                    <div className="space-y-1">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-400 flex items-center gap-1">
                        <Zap size={14} />
                        {t("Main Tip (EaglePredict Banker)", "Glavni tip · Preporučena oklada")}
                      </span>
                      <div className="text-xl font-black text-foreground">
                        {hr ? currentEval.mainTip.titleHr : currentEval.mainTip.titleEn}
                      </div>
                      <p className="text-xs text-muted-foreground max-w-xl">
                        {hr ? currentEval.mainTip.rationaleHr : currentEval.mainTip.rationaleEn}
                      </p>
                    </div>

                    <div className="text-right">
                      <div className="text-2xl font-black text-emerald-400 tabular-nums">
                        {pct(currentEval.mainTip.probability)}
                      </div>
                      <span className="text-xs text-muted-foreground">
                        {t("Fair odd", "Fer tečaj")}: {currentEval.mainTip.fairOdd.toFixed(2)}
                      </span>
                    </div>
                  </div>

                  {/* Short Explanation */}
                  <div className="rounded-lg bg-background/80 p-3.5 border border-border text-xs text-foreground/90 leading-relaxed">
                    <strong className="text-primary block mb-0.5">
                      {t("EaglePredict Concise Verdict", "Kratko objašnjenje")}:
                    </strong>
                    {hr ? currentEval.shortExplanationHr : currentEval.shortExplanationEn}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                    <span className="text-muted-foreground">
                      {currentEval.mainTip.marketOdd ? (
                        <>
                          {t("Market odd", "Tržišna kvota")}:{" "}
                          <strong className="text-foreground tabular-nums">
                            {currentEval.mainTip.marketOdd.toFixed(2)}
                          </strong>{" "}
                          · {t("0.25× Kelly stake", "0,25× Kelly ulog")}:{" "}
                          <strong className="text-foreground tabular-nums">
                            {currentEval.mainTip.quarterKellyPct &&
                            currentEval.mainTip.quarterKellyPct > 0
                              ? `${currentEval.mainTip.quarterKellyPct}%`
                              : t("No edge", "Bez ruba")}
                          </strong>
                        </>
                      ) : (
                        t(
                          "No direct bookmaker odd for this tip (fair odd shown above).",
                          "Nema izravne tržišne kvote za ovaj tip (prikazan je fer tečaj).",
                        )
                      )}
                    </span>
                    <button
                      className="subtle-button text-xs"
                      onClick={() => {
                        if (currentFixture) onOpenFixture(currentFixture);
                      }}
                    >
                      {t("Open full calculator", "Otvori cijeli kalkulator")}
                      <ArrowRight size={13} />
                    </button>
                  </div>
                </div>
              </div>

              {/* Collapsible Secondary 0..5 Heatmap */}
              <div className="rounded-xl border border-border bg-card p-5 space-y-4">
                <button
                  className="flex w-full items-center justify-between text-sm font-bold text-foreground"
                  onClick={() => setExpandHeatmap(!expandHeatmap)}
                >
                  <span className="flex items-center gap-2">
                    <BarChart3 size={18} className="text-primary" />
                    {t(
                      "Secondary Score Matrix (0..5 Heatmap)",
                      "Pomoćna matrica rezultata (0..5 Toplinska karta)",
                    )}
                  </span>
                  {expandHeatmap ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                </button>
                {expandHeatmap && (
                  <div className="pt-3 border-t border-border overflow-x-auto">
                    <div className="inline-block min-w-full">
                      <div className="flex items-center gap-1 mb-1 text-[11px] font-semibold text-muted-foreground">
                        <span className="w-16 text-right pr-2">Dom \ Gost</span>
                        {Array.from({ length: 6 }, (_, i) => (
                          <span key={i} className="w-12 text-center">
                            {i}
                          </span>
                        ))}
                      </div>
                      {Array.from({ length: 6 }, (_, h) => (
                        <div key={h} className="flex items-center gap-1 mb-1 text-xs">
                          <span className="w-16 text-right pr-2 font-semibold text-muted-foreground">
                            {h} (Dom)
                          </span>
                          {Array.from({ length: 6 }, (_, a) => {
                            const p = currentEval.matrix11x11[h * 11 + a] ?? 0;
                            const intensity = Math.min(1, p * 12);
                            const isSelected =
                              h === currentEval.selectedScore.home &&
                              a === currentEval.selectedScore.away;
                            const isAlt1 =
                              h === currentEval.altScore1.home && a === currentEval.altScore1.away;
                            const isAlt2 =
                              h === currentEval.altScore2.home && a === currentEval.altScore2.away;
                            return (
                              <div
                                key={a}
                                title={`${h}-${a}: ${pct(p)}`}
                                className={`w-12 h-10 rounded flex flex-col items-center justify-center text-[10px] font-bold transition cursor-default ${
                                  isSelected
                                    ? "ring-2 ring-primary ring-offset-1 bg-primary text-primary-foreground"
                                    : isAlt1 || isAlt2
                                      ? "ring-1 ring-emerald-400 bg-emerald-500/20 text-foreground"
                                      : ""
                                }`}
                                style={
                                  isSelected || isAlt1 || isAlt2
                                    ? {}
                                    : {
                                        backgroundColor: `rgba(14, 165, 233, ${Math.max(0.06, intensity)})`,
                                        color: intensity > 0.45 ? "#ffffff" : "var(--foreground)",
                                      }
                                }
                              >
                                <span>
                                  {h}–{a}
                                </span>
                                <span className="text-[9px] opacity-90">
                                  {Math.round(p * 100)}%
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Coherent Market Probabilities Footer */}
              <div className="rounded-xl border border-border bg-card p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-muted-foreground">
                  <span>
                    {t(
                      "Coherent Markets (Derived from Same Matrix)",
                      "Usklađena tržišta (izvedena iz iste matrice)",
                    )}
                  </span>
                  <span className="text-emerald-500 font-bold flex items-center gap-1">
                    <CheckCircle2 size={13} /> {currentEval.coherenceChecks.join(" · ")}
                  </span>
                </div>
                <div className="grid gap-2 sm:grid-cols-4 text-xs">
                  <div className="rounded-lg bg-secondary/60 p-2.5 text-center">
                    <span className="text-muted-foreground block">1X2 Ishod</span>
                    <strong className="text-foreground text-sm">
                      1: {pct(currentEval.homeWin)} · X: {pct(currentEval.draw)} · 2:{" "}
                      {pct(currentEval.awayWin)}
                    </strong>
                  </div>
                  <div className="rounded-lg bg-secondary/60 p-2.5 text-center">
                    <span className="text-muted-foreground block">Dvostruka šansa</span>
                    <strong className="text-foreground text-sm">
                      1X: {pct(currentEval.doubleChance1X)} · X2: {pct(currentEval.doubleChanceX2)}
                    </strong>
                  </div>
                  <div className="rounded-lg bg-secondary/60 p-2.5 text-center">
                    <span className="text-muted-foreground block">Zbroj golova 2.5</span>
                    <strong className="text-foreground text-sm">
                      Over: {pct(currentEval.over25)} · Under: {pct(currentEval.under25)}
                    </strong>
                  </div>
                  <div className="rounded-lg bg-secondary/60 p-2.5 text-center">
                    <span className="text-muted-foreground block">Oba daju gol</span>
                    <strong className="text-foreground text-sm">
                      Da: {pct(currentEval.bttsYes)} · Ne: {pct(currentEval.bttsNo)}
                    </strong>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      ) : activeView === "slate" ? (
        /* ALL 7 DAYS PREDICTIONS OVERVIEW */
        <div className="space-y-5">
          {loadingFixtures && fixtures.length === 0 ? (
            <div className="rounded-xl border border-border bg-card p-12 text-center space-y-3">
              <Loader2 size={34} className="mx-auto text-primary animate-spin" />
              <h3 className="text-lg font-bold text-foreground">
                {t(
                  "Loading next 7 days from ESPN...",
                  "Učitavanje utakmica za narednih 7 dana s ESPN-a...",
                )}
              </h3>
            </div>
          ) : filteredDayGroups.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-card p-10 text-center space-y-3">
              <Calendar size={32} className="mx-auto text-muted-foreground" />
              <p className="text-sm text-muted-foreground">
                {fixtures.length === 0
                  ? t(
                      "No ESPN matches loaded yet for the next 7 days.",
                      "Još nema učitanih ESPN utakmica za narednih 7 dana.",
                    )
                  : t("No matches match your current filter.", "Nema utakmica za odabrani filter.")}
              </p>
              {fixtures.length === 0 && (
                <button className="primary-button" onClick={onRefreshFixtures}>
                  {t("Load 7-day ESPN Matches", "Učitaj 7 dana ESPN utakmica")}
                </button>
              )}
            </div>
          ) : (
            filteredDayGroups.map((group) => (
              <div key={group.dayKey} className="space-y-2.5">
                <div className="flex items-center justify-between px-1">
                  <h3 className="text-sm font-black text-foreground flex items-center gap-2">
                    <Calendar size={15} className="text-primary" />
                    <span>{formatDayTabLabel(group.dayKey, todayKey, lang)}</span>
                    <span className="text-xs font-normal text-muted-foreground">
                      ({group.dayKey})
                    </span>
                  </h3>
                  <span className="text-xs font-semibold text-muted-foreground">
                    {group.fixtures.length} {t("matches", "utakmica")}
                  </span>
                </div>

                <div className="grid gap-2.5">
                  {group.fixtures.map((f) => {
                    const ev = evaluationsById.get(String(f.id));
                    const isPub = publishedIds.has(String(f.id));
                    const kickoffTime = new Date(f.kickoff).toLocaleTimeString(
                      hr ? "hr-HR" : "en-GB",
                      { hour: "2-digit", minute: "2-digit" },
                    );
                    return (
                      <div
                        key={f.id}
                        className="rounded-xl border border-border bg-card p-3.5 flex flex-wrap items-center justify-between gap-3 hover:border-primary/50 transition"
                      >
                        <div className="min-w-[200px] flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                            <span className="font-mono font-semibold text-foreground/90">
                              {kickoffTime}
                            </span>
                            <span>·</span>
                            <span className="font-semibold text-foreground/80">{f.league}</span>
                            {f.status === "FT" && f.actual && (
                              <span className="px-1.5 py-0.2 rounded bg-secondary text-foreground font-bold">
                                FT {f.actual}
                              </span>
                            )}
                            {f.status === "LIVE" && (
                              <span className="px-1.5 py-0.2 rounded bg-rose-500/20 text-rose-400 font-bold">
                                LIVE
                              </span>
                            )}
                            {isPub && (
                              <span className="px-1.5 py-0.2 rounded bg-emerald-500/20 text-emerald-400 font-bold flex items-center gap-1">
                                <Check size={10} /> {t("Published", "Objavljeno")}
                              </span>
                            )}
                          </div>
                          <div className="text-sm font-bold text-foreground">
                            {f.home} <span className="text-primary font-normal">vs</span> {f.away}
                          </div>
                        </div>

                        {ev?.dataReady ? (
                          <div className="flex flex-wrap items-center gap-3 text-xs">
                            <div className="text-center min-w-[68px] rounded-lg bg-primary/10 border border-primary/40 px-2.5 py-1.5">
                              <span className="block text-[9px] uppercase font-bold text-primary">
                                {t("Exact", "Točan")}
                              </span>
                              <strong className="font-mono text-base font-black text-foreground tabular-nums">
                                {ev.selectedScore.home}:{ev.selectedScore.away}
                              </strong>
                              <span className="block text-[10px] font-bold text-primary tabular-nums">
                                {pct(ev.selectedScore.probability)}
                              </span>
                            </div>

                            <div className="hidden sm:block text-center min-w-[82px]">
                              <span className="block text-[9px] uppercase font-bold text-muted-foreground">
                                {t("Alt 1 / Alt 2", "Alt 1 / Alt 2")}
                              </span>
                              <span className="font-mono font-semibold text-foreground tabular-nums">
                                {ev.altScore1.home}:{ev.altScore1.away} · {ev.altScore2.home}:
                                {ev.altScore2.away}
                              </span>
                            </div>

                            <div className="text-left min-w-[140px] sm:w-[195px] rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-2.5 py-1.5">
                              <span className="block text-[9px] uppercase font-bold text-emerald-400">
                                {t("Main Tip", "Glavni tip")}
                              </span>
                              <strong className="text-[11px] font-bold text-foreground block truncate">
                                {hr ? ev.mainTip.titleHr : ev.mainTip.titleEn}
                              </strong>
                              <span className="text-[10px] font-bold text-emerald-400 tabular-nums">
                                {pct(ev.mainTip.probability)}
                              </span>
                            </div>
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground">
                            {t("Insufficient data", "Nedovoljno podataka")}
                          </span>
                        )}

                        <div className="flex items-center justify-end gap-1.5 sm:w-[162px] shrink-0">
                          <button
                            className="secondary-button text-xs font-semibold px-2.5 py-1.5"
                            onClick={() => {
                              setSelectedFixtureId(f.id);
                              setActiveView("analysis");
                            }}
                          >
                            {t("Analyze", "Analiziraj")}
                          </button>
                          {ev?.dataReady && !isPub && (
                            <button
                              className="primary-button text-xs font-semibold px-2.5 py-1.5"
                              onClick={() => publishEvaluation(ev, f, false)}
                            >
                              {t("Publish", "Objavi")}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>
      ) : (
        /* TRACK RECORD & HIT RATE SECTION */
        <div className="space-y-6">
          {/* Top Aggregate Hit Rates Cards */}
          <div className="grid gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-border bg-card p-4 text-center space-y-1">
              <span className="text-xs uppercase font-bold text-muted-foreground block">
                {t("Exact Score Hit Rate", "Točan rezultat (Postotak)")}
              </span>
              <div className="text-3xl font-black text-primary tabular-nums">
                {hitRates.exactHitRatePct}%
              </div>
              <span className="text-[11px] text-muted-foreground block">
                {hitRates.exactHits} / {hitRates.totalFinished} {t("hits", "pogodaka")}
              </span>
              <div className="text-[10px] text-emerald-400 font-medium">
                Benchmark: ~{hitRates.benchmarkBookmakerPct}%
              </div>
            </div>

            <div className="rounded-xl border border-border bg-card p-4 text-center space-y-1">
              <span className="text-xs uppercase font-bold text-muted-foreground block">
                {t("Top-3 Scores Coverage", "Top-3 Pokrivenost")}
              </span>
              <div className="text-3xl font-black text-foreground tabular-nums">
                {hitRates.top3HitRatePct}%
              </div>
              <span className="text-[11px] text-muted-foreground block">
                {hitRates.top3Hits} / {hitRates.totalFinished} {t("hits", "pogodaka")}
              </span>
              <div className="text-[10px] text-muted-foreground">
                {t("Primary + 2 Alternatives", "Glavni + 2 alternative")}
              </div>
            </div>

            <div className="rounded-xl border border-border bg-card p-4 text-center space-y-1">
              <span className="text-xs uppercase font-bold text-emerald-400 block">
                {t("Main Tip Hit Rate", "Glavni tip (Uspješnost)")}
              </span>
              <div className="text-3xl font-black text-emerald-400 tabular-nums">
                {hitRates.mainTipHitRatePct}%
              </div>
              <span className="text-[11px] text-muted-foreground block">
                {hitRates.mainTipHits} / {hitRates.totalFinished} {t("hits", "pogodaka")}
              </span>
              <div className="text-[10px] text-emerald-400 font-medium">EaglePredict Banker</div>
            </div>

            <div className="rounded-xl border border-border bg-card p-4 text-center space-y-1">
              <span className="text-xs uppercase font-bold text-muted-foreground block">
                {t("Tracked Matches", "Praćene utakmice")}
              </span>
              <div className="text-3xl font-black text-foreground tabular-nums">
                {hitRates.totalFinished}
              </div>
              <span className="text-[11px] text-muted-foreground block">
                {hitRates.totalPublished} {t("published total", "ukupno objavljeno")}
              </span>
              <div className="text-[10px] text-muted-foreground">
                {hitRates.totalPublished - hitRates.totalFinished} {t("pending", "u tijeku")}
              </div>
            </div>
          </div>

          {/* Published Predictions List */}
          <div className="rounded-xl border border-border bg-card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-bold text-foreground flex items-center gap-2">
                <History size={18} className="text-primary" />
                {t(
                  "Published Match Predictions & Results",
                  "Objavljeni točni rezultati i stvarni ishodi",
                )}
              </h3>
              {publishedList.length > 0 &&
                (confirmClear ? (
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-rose-400">
                      {t("Delete all saved picks?", "Obrisati sve spremljene predikcije?")}
                    </span>
                    <button
                      className="rounded px-2.5 py-1 text-xs font-bold bg-rose-600 text-white hover:bg-rose-500"
                      onClick={() => {
                        setPublishedList([]);
                        setConfirmClear(false);
                      }}
                    >
                      {t("Yes, clear", "Da, obriši")}
                    </button>
                    <button
                      className="secondary-button text-xs"
                      onClick={() => setConfirmClear(false)}
                    >
                      {t("Cancel", "Odustani")}
                    </button>
                  </div>
                ) : (
                  <button
                    className="subtle-button text-xs text-rose-400 hover:text-rose-300"
                    onClick={() => setConfirmClear(true)}
                  >
                    {t("Clear history", "Očisti povijest")}
                  </button>
                ))}
            </div>

            {publishedList.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border p-8 text-center text-muted-foreground text-sm">
                {t(
                  "No published predictions yet. Pick a match from 'Analysis & Picks' or 'All 7 Days' to begin tracking hit rates.",
                  "Još nema objavljenih predikcija. Odaberite utakmicu u kartici 'Analiza i predikcija' ili 'Sve utakmice (7 dana)' kako biste započeli praćenje uspješnosti.",
                )}
              </div>
            ) : (
              <div className="space-y-3">
                {publishedList.map((item) => {
                  const isWonExact = item.status === "won_exact";
                  const isWonAlt = item.status === "won_alt";

                  return (
                    <div
                      key={item.fixtureId}
                      className="rounded-lg border border-border/80 bg-background/50 p-4 flex flex-wrap items-center justify-between gap-3 transition hover:border-border"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 text-xs text-muted-foreground">
                          <span className="font-semibold text-foreground">{item.league}</span>
                          <span>·</span>
                          <span>
                            {new Date(item.kickoff).toLocaleDateString(hr ? "hr-HR" : "en-GB")}
                          </span>
                          {item.isCustomOverride && (
                            <span className="text-[10px] px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-400">
                              {t("Custom Edit", "Korigirano")}
                            </span>
                          )}
                        </div>
                        <h4 className="text-base font-extrabold text-foreground">
                          {item.home} vs {item.away}
                        </h4>
                        <div className="flex flex-wrap items-center gap-3 text-xs pt-0.5">
                          <span>
                            {t("Pred. Score", "Glavni")}:{" "}
                            <strong className="text-primary font-mono text-sm">
                              {item.primaryScore.home}:{item.primaryScore.away}
                            </strong>
                          </span>
                          <span>
                            {t("Alts", "Alternative")}:{" "}
                            <span className="font-mono text-muted-foreground">
                              {item.altScore1.home}:{item.altScore1.away}, {item.altScore2.home}:
                              {item.altScore2.away}
                            </span>
                          </span>
                          <span>
                            {t("Main Tip", "Glavni tip")}:{" "}
                            <strong className="text-emerald-400">
                              {hr ? item.mainTip.titleHr : item.mainTip.titleEn}
                            </strong>
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-3">
                        {item.actualScore ? (
                          <div className="text-right">
                            <span className="text-[10px] uppercase text-muted-foreground block">
                              {t("Actual Score", "Stvarni rezultat")}
                            </span>
                            <div className="text-lg font-black text-foreground tabular-nums">
                              {item.actualScore}
                            </div>
                            <div className="mt-0.5">
                              {isWonExact ? (
                                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/40">
                                  ✓ {t("EXACT HIT", "TOČAN POGODAK")}
                                </span>
                              ) : isWonAlt ? (
                                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-teal-500/20 text-teal-300 border border-teal-500/40">
                                  ✓ {t("ALT HIT", "POGODAK ALTERNATIVE")}
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-500/20 text-rose-400 border border-rose-500/40">
                                  ✗ {t("MISS", "PROMAŠAJ")}
                                </span>
                              )}
                            </div>
                          </div>
                        ) : (
                          <button
                            className="secondary-button text-xs font-semibold"
                            onClick={() => {
                              setManualResultId(item.fixtureId);
                              setManualResultScore("");
                            }}
                          >
                            {t("Enter Final Score", "Unesi stvarni rezultat")}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* MANUAL REVIEW & CORRECTION MODAL */}
      {isEditing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg rounded-2xl border border-border bg-card p-6 shadow-2xl space-y-5 animate-in fade-in zoom-in-95">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h3 className="text-lg font-bold text-foreground flex items-center gap-2">
                <Edit3 size={18} className="text-primary" />
                {t(
                  "Review & Correct Prediction Before Publishing",
                  "Pregledaj i ispravi predikciju prije objave",
                )}
              </h3>
              <button
                className="text-muted-foreground hover:text-foreground"
                aria-label={t("Close", "Zatvori")}
                onClick={() => setIsEditing(false)}
              >
                <X size={18} />
              </button>
            </div>

            <div className="space-y-4 text-xs">
              <div>
                <span className="text-muted-foreground block mb-1">
                  {t("Match", "Utakmica")}:{" "}
                  <strong>
                    {currentEval.home} vs {currentEval.away}
                  </strong>
                </span>
              </div>

              {/* Primary Score Inputs */}
              <div className="rounded-lg bg-background p-3 border border-border space-y-2">
                <span className="text-xs font-bold text-primary uppercase block">
                  {t("1. Primary Correct Score", "1. Glavni točan rezultat")}:
                </span>
                <div className="flex items-center gap-3">
                  <div className="flex items-center gap-1.5">
                    <span className="text-muted-foreground">{currentEval.home}:</span>
                    <input
                      type="number"
                      min={0}
                      max={9}
                      value={editScoreHome}
                      onChange={(e) => setEditScoreHome(parseInt(e.target.value, 10) || 0)}
                      className="w-14 rounded border border-border bg-card px-2 py-1 text-center font-bold text-base"
                    />
                  </div>
                  <span className="font-bold text-muted-foreground">:</span>
                  <div className="flex items-center gap-1.5">
                    <span className="text-muted-foreground">{currentEval.away}:</span>
                    <input
                      type="number"
                      min={0}
                      max={9}
                      value={editScoreAway}
                      onChange={(e) => setEditScoreAway(parseInt(e.target.value, 10) || 0)}
                      className="w-14 rounded border border-border bg-card px-2 py-1 text-center font-bold text-base"
                    />
                  </div>
                </div>
              </div>

              {/* 2 Alternatives Inputs */}
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-lg bg-background p-3 border border-border space-y-1.5">
                  <span className="text-[11px] font-semibold text-muted-foreground block">
                    {t("Alternative 1", "Alternativa 1")}:
                  </span>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={0}
                      max={9}
                      value={editAlt1Home}
                      onChange={(e) => setEditAlt1Home(parseInt(e.target.value, 10) || 0)}
                      className="w-12 rounded border border-border bg-card px-1.5 py-1 text-center font-bold"
                    />
                    <span>:</span>
                    <input
                      type="number"
                      min={0}
                      max={9}
                      value={editAlt1Away}
                      onChange={(e) => setEditAlt1Away(parseInt(e.target.value, 10) || 0)}
                      className="w-12 rounded border border-border bg-card px-1.5 py-1 text-center font-bold"
                    />
                  </div>
                </div>

                <div className="rounded-lg bg-background p-3 border border-border space-y-1.5">
                  <span className="text-[11px] font-semibold text-muted-foreground block">
                    {t("Alternative 2", "Alternativa 2")}:
                  </span>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={0}
                      max={9}
                      value={editAlt2Home}
                      onChange={(e) => setEditAlt2Home(parseInt(e.target.value, 10) || 0)}
                      className="w-12 rounded border border-border bg-card px-1.5 py-1 text-center font-bold"
                    />
                    <span>:</span>
                    <input
                      type="number"
                      min={0}
                      max={9}
                      value={editAlt2Away}
                      onChange={(e) => setEditAlt2Away(parseInt(e.target.value, 10) || 0)}
                      className="w-12 rounded border border-border bg-card px-1.5 py-1 text-center font-bold"
                    />
                  </div>
                </div>
              </div>

              {/* Main Tip Selector */}
              <div className="rounded-lg bg-background p-3 border border-border space-y-2">
                <span className="text-xs font-bold text-emerald-400 uppercase block">
                  {t("Main Tip (EaglePredict Banker)", "Glavni tip · Preporučena oklada")}:
                </span>
                <select
                  value={editTipType}
                  onChange={(e) => setEditTipType(e.target.value as MainTipType)}
                  className="w-full rounded border border-border bg-card p-2 text-xs font-semibold text-foreground"
                >
                  <option value="HOME_WIN">1 - Pobjeda domaćina ({currentEval.home})</option>
                  <option value="DOUBLE_CHANCE_1X">1X - Dvostruka šansa (Domaćin ili remi)</option>
                  <option value="DRAW">X - Neriješeno (Remi)</option>
                  <option value="DOUBLE_CHANCE_X2">X2 - Dvostruka šansa (Remi ili gost)</option>
                  <option value="AWAY_WIN">2 - Pobjeda gosta ({currentEval.away})</option>
                  <option value="DOUBLE_CHANCE_12">12 - Bilo tko pobeđuje (Nema remija)</option>
                  <option value="OVER_25">Više od 2.5 gola (Over 2.5)</option>
                  <option value="UNDER_25">Manje od 2.5 gola (Under 2.5)</option>
                  <option value="BTTS_YES">Oba daju gol - Da (BTTS Yes)</option>
                  <option value="BTTS_NO">Oba daju gol - Ne (BTTS No)</option>
                </select>
              </div>

              {/* Analyst Commentary */}
              <div className="space-y-1">
                <span className="text-muted-foreground block font-semibold">
                  {t("Analyst Commentary (Optional)", "Komentar analitičara (opcionalno)")}:
                </span>
                <textarea
                  rows={2}
                  value={editAnalystNote}
                  placeholder={t(
                    "Add custom notes regarding lineups, team motivation, or weather...",
                    "Unesite zapažanja o sastavima, važnosti utakmice ili uvjetima...",
                  )}
                  onChange={(e) => setEditAnalystNote(e.target.value)}
                  className="w-full rounded border border-border bg-background p-2.5 text-xs text-foreground"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-border pt-4">
              <button className="secondary-button text-xs" onClick={() => setIsEditing(false)}>
                {t("Cancel", "Odustani")}
              </button>
              <button
                className="primary-button text-xs font-semibold"
                onClick={() => handlePublish(true)}
              >
                <Check size={14} />
                {t("Save & Publish", "Spremi i objavi")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MANUAL ACTUAL RESULT MODAL */}
      {manualResultId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-6 shadow-2xl space-y-4 animate-in fade-in zoom-in-95">
            <div className="flex items-center justify-between border-b border-border pb-2">
              <h3 className="text-sm font-bold text-foreground">
                {t("Enter Final Score", "Unos stvarnog rezultata")}
              </h3>
              <button
                className="text-muted-foreground hover:text-foreground"
                aria-label={t("Close", "Zatvori")}
                onClick={() => setManualResultId(null)}
              >
                <X size={16} />
              </button>
            </div>

            <div className="space-y-2">
              <label className="text-xs text-muted-foreground block">
                {t(
                  "Actual finished score (e.g. 2-1 or 0:0):",
                  "Stvarni konačni rezultat (npr. 2-1 ili 0:0):",
                )}
              </label>
              <input
                type="text"
                autoFocus
                placeholder="2-1"
                value={manualResultScore}
                onChange={(e) => setManualResultScore(e.target.value)}
                className="w-full rounded border border-border bg-background p-2 text-center text-lg font-bold"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button className="secondary-button text-xs" onClick={() => setManualResultId(null)}>
                {t("Cancel", "Odustani")}
              </button>
              <button
                className="primary-button text-xs font-semibold"
                onClick={handleSaveManualResult}
              >
                {t("Grade Result", "Ocijeni rezultat")}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

// Helpers for Tip labels
function getTipTitle(type: MainTipType, lang: "en" | "hr"): string {
  const map: Record<MainTipType, { hr: string; en: string }> = {
    HOME_WIN: { hr: "Pobjeda domaćina (1)", en: "Home Win (1)" },
    AWAY_WIN: { hr: "Pobjeda gosta (2)", en: "Away Win (2)" },
    DRAW: { hr: "Neriješeno (X)", en: "Draw (X)" },
    DOUBLE_CHANCE_1X: { hr: "Dvostruka šansa (1X)", en: "Double Chance (1X)" },
    DOUBLE_CHANCE_X2: { hr: "Dvostruka šansa (X2)", en: "Double Chance (X2)" },
    DOUBLE_CHANCE_12: { hr: "Dvostruka šansa (12)", en: "Double Chance (12)" },
    OVER_25: { hr: "Više od 2.5 gola (Over 2.5)", en: "Over 2.5 Goals" },
    UNDER_25: { hr: "Manje od 2.5 gola (Under 2.5)", en: "Under 2.5 Goals" },
    BTTS_YES: { hr: "Oba daju gol (BTTS Da)", en: "Both Teams To Score (Yes)" },
    BTTS_NO: { hr: "Oba daju gol - Ne (BTTS Ne)", en: "Both Teams To Score (No)" },
  };
  return map[type]?.[lang] ?? type;
}

function getTipSelection(type: MainTipType, home: string, away: string): string {
  switch (type) {
    case "HOME_WIN":
      return `${home} pobeđuje`;
    case "AWAY_WIN":
      return `${away} pobeđuje`;
    case "DRAW":
      return "Neriješeno (X)";
    case "DOUBLE_CHANCE_1X":
      return "1X (Domaćin ili remi)";
    case "DOUBLE_CHANCE_X2":
      return "X2 (Remi ili gost)";
    case "DOUBLE_CHANCE_12":
      return "12 (Domaćin ili gost)";
    case "OVER_25":
      return "Više od 2.5 gola";
    case "UNDER_25":
      return "Manje od 2.5 gola";
    case "BTTS_YES":
      return "Oba daju gol - Da";
    case "BTTS_NO":
      return "Oba daju gol - Ne";
  }
}

function getTipCategory(type: MainTipType, lang: "en" | "hr"): string {
  if (type === "HOME_WIN" || type === "AWAY_WIN" || type === "DRAW") {
    return lang === "hr" ? "1X2 Konačni ishod" : "1X2 Full Time";
  }
  if (type.startsWith("DOUBLE_CHANCE")) {
    return lang === "hr" ? "Dvostruka šansa" : "Double Chance";
  }
  if (type.startsWith("OVER") || type.startsWith("UNDER")) {
    return lang === "hr" ? "Zbroj golova" : "Total Goals";
  }
  return lang === "hr" ? "Oba daju gol" : "Both Teams To Score";
}
