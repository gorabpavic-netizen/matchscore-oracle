import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Bell,
  BellRing,
  Calendar,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Search,
  Sparkles,
} from "lucide-react";
import { toast } from "sonner";
import { fetchTotalixDaily } from "./api";
import { FullPredictionPanel } from "./components/FullPredictionPanel";
import { MatchHubPanel } from "./components/MatchHubPanel";
import { SophiaChatPanel } from "./components/SophiaChatPanel";
import {
  TOTALIX_MIN_DATE,
  TOTALIX_TZ,
  addDaysYmd,
  analyzeTotalixMatch,
  formatZagrebDate,
} from "./model/totalixEngine";
import type {
  ScorelineCell,
  TotalixDailyResponse,
  TotalixMatchItem,
  TotalixPhase,
  TotalixWhatIfInput,
} from "./model/types";

interface Props {
  lang: "en" | "hr";
}

const REMINDERS_KEY = "totalix-reminders-v1";

interface SavedReminder {
  matchId: string;
  label: string;
  kickoffIso: string;
}

function readReminders(): Record<string, SavedReminder> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(REMINDERS_KEY);
    return raw ? (JSON.parse(raw) as Record<string, SavedReminder>) : {};
  } catch {
    return {};
  }
}

function writeReminders(map: Record<string, SavedReminder>): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(REMINDERS_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors
  }
}

function formatZagrebKickoff(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return new Intl.DateTimeFormat("hr-HR", {
    timeZone: TOTALIX_TZ,
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(dt);
}

export function TotalixTab({ lang }: Props) {
  const t = (en: string, hr: string) => (lang === "hr" ? hr : en);
  const todayZagreb = useMemo(() => formatZagrebDate(new Date()), []);
  const [startDate, setStartDate] = useState<string>(todayZagreb);
  const [dailyData, setDailyData] = useState<TotalixDailyResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  const [phaseFilter, setPhaseFilter] = useState<"all" | TotalixPhase>("all");
  const [leagueFilter, setLeagueFilter] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedMatchId, setSelectedMatchId] = useState<string>("");
  const [workspaceView, setWorkspaceView] = useState<"prediction" | "hub">("prediction");
  const [whatIfOverride, setWhatIfOverride] = useState<TotalixWhatIfInput | null>(null);
  const [sophiaExternalPrompt, setSophiaExternalPrompt] = useState<{
    id: number;
    text: string;
  } | null>(null);
  const [reminders, setReminders] = useState<Record<string, SavedReminder>>(readReminders);

  const loadSlate = useCallback(
    async (forceRefresh = false) => {
      setLoading(true);
      setErrorMsg("");
      try {
        const res = await fetchTotalixDaily({
          startDateZagreb: startDate,
          forceRefresh,
        });
        setDailyData(res);
        setSelectedMatchId((prev) => {
          if (prev && res.matches.some((m) => m.id === prev)) return prev;
          return res.matches[0]?.id ?? "";
        });
        setWhatIfOverride(null);
      } catch (err) {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : lang === "hr"
              ? "Nije moguće učitati ESPN raspored."
              : "Could not load ESPN schedule.",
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

  const filteredMatches = useMemo(() => {
    const list = dailyData?.matches ?? [];
    const q = searchQuery.trim().toLowerCase();
    return list.filter((m) => {
      if (phaseFilter !== "all" && m.phase !== phaseFilter) return false;
      if (leagueFilter !== "all" && m.leagueSlug !== leagueFilter) return false;
      if (q) {
        return (
          m.home.name.toLowerCase().includes(q) ||
          m.away.name.toLowerCase().includes(q) ||
          m.leagueName.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [dailyData, phaseFilter, leagueFilter, searchQuery]);

  const activeMatch: TotalixMatchItem | null = useMemo(() => {
    const matches = dailyData?.matches ?? [];
    return (
      matches.find((m) => m.id === selectedMatchId) ?? filteredMatches[0] ?? matches[0] ?? null
    );
  }, [dailyData, selectedMatchId, filteredMatches]);

  const activeWhatIf = useMemo<TotalixWhatIfInput | null>(() => {
    if (!activeMatch) return null;
    return whatIfOverride ?? activeMatch.whatIfBase;
  }, [activeMatch, whatIfOverride]);

  const livePrediction = useMemo(() => {
    if (!activeMatch || !activeWhatIf) return null;
    if (!whatIfOverride) return activeMatch.prediction;
    return analyzeTotalixMatch(activeWhatIf);
  }, [activeMatch, activeWhatIf, whatIfOverride]);

  const activeMatchWithWhatIf: TotalixMatchItem | null = useMemo(() => {
    if (!activeMatch || !livePrediction || !activeWhatIf) return activeMatch;
    return {
      ...activeMatch,
      whatIfBase: activeWhatIf,
      prediction: livePrediction,
    };
  }, [activeMatch, livePrediction, activeWhatIf]);

  const toggleReminder = async (m: TotalixMatchItem) => {
    const exists = Boolean(reminders[m.id]);
    const next = { ...reminders };
    if (exists) {
      delete next[m.id];
      setReminders(next);
      writeReminders(next);
      toast.info(t("Match reminder removed.", "Podsjetnik za utakmicu uklonjen."));
      return;
    }

    if (
      typeof window !== "undefined" &&
      "Notification" in window &&
      window.Notification.permission === "default"
    ) {
      try {
        await window.Notification.requestPermission();
      } catch {
        // Ignore browser notification permission rejection
      }
    }

    next[m.id] = {
      matchId: m.id,
      label: `${m.home.name} – ${m.away.name}`,
      kickoffIso: m.kickoffIso,
    };
    setReminders(next);
    writeReminders(next);
    toast.success(
      t(
        `Reminder set for ${m.home.shortName} vs ${m.away.shortName} (${formatZagrebKickoff(m.kickoffIso)}).`,
        `Podsjetnik uključen za ${m.home.shortName} – ${m.away.shortName} (${formatZagrebKickoff(m.kickoffIso)}).`,
      ),
    );
  };

  const handleAskSophiaAboutScore = (cell: ScorelineCell) => {
    const text =
      lang === "hr"
        ? `Objasni zašto simulacija daje rezultat ${cell.score} (${(cell.probBlended * 100).toFixed(1)}%, fer kvota ${cell.fairOdd.toFixed(2)}) i kako se uklapa u tempo golova i udaraca.`
        : `Explain why the simulation assigns ${(cell.probBlended * 100).toFixed(1)}% (fair odd ${cell.fairOdd.toFixed(2)}) to ${cell.score} given both teams' goal flow and shot stats.`;
    setSophiaExternalPrompt({ id: Date.now(), text });
  };

  const reminderCount = Object.keys(reminders).length;

  const phaseLabel = (phase: TotalixPhase) => {
    if (phase === "live") return t("Live", "Uživo");
    if (phase === "postmatch") return t("Post-match", "Završeno");
    return t("Pre-match", "Prije utakmice");
  };

  return (
    <section className="panel tab-panel p-5 sm:p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border/60 pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Sparkles size={18} className="text-emerald-400 shrink-0" />
            <h2 className="text-lg sm:text-xl font-extrabold text-foreground text-balance">
              Totalix AI —{" "}
              {t("Match Intelligence & Sophia Analyst", "Nogometna analiza & Sophia AI")}
            </h2>
          </div>
          <p className="text-xs text-muted-foreground leading-relaxed">
            {t(
              "Free Premium unlocked · Zero ads, zero purchases · Pre-match, Live & Post-match phases · 4-category Full Prediction, 6×6 Scoreline Grid, Match Hub & Sophia voice analyst.",
              "Sve Premium opcije potpuno besplatne · Bez reklama i kupnji · Faze Prije, Tijekom i Nakon utakmice · 4 kategorije predikcija, 6×6 mreža rezultata, Match Hub i Sophia AI glasovni analitičar.",
            )}
          </p>
        </div>

        <div className="flex items-center gap-3 text-xs text-muted-foreground shrink-0">
          <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-400">
            <BellRing size={14} />
            {t("Alerts", "Podsjetnici")}: {reminderCount}
          </span>
        </div>
      </div>

      {/* 7-Day ESPN Controls + Phase Filter */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={startDate <= TOTALIX_MIN_DATE || loading}
              onClick={() =>
                setStartDate((d) => {
                  const prev = addDaysYmd(d, -7);
                  return prev < TOTALIX_MIN_DATE ? TOTALIX_MIN_DATE : prev;
                })
              }
              aria-label={t("Previous 7 days", "Prethodnih 7 dana")}
              className="rounded-lg border border-border bg-background p-2 text-foreground hover:border-primary/50 disabled:opacity-40"
            >
              <ChevronLeft size={15} />
            </button>

            <label className="inline-flex items-center gap-2 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-semibold text-foreground">
              <Calendar size={14} className="text-primary" />
              <input
                type="date"
                aria-label={t("Start date", "Početni datum")}
                min={TOTALIX_MIN_DATE}
                value={startDate}
                onChange={(e) => {
                  const v = e.target.value;
                  if (v && v >= TOTALIX_MIN_DATE) setStartDate(v);
                }}
                className="bg-transparent outline-none text-foreground"
              />
            </label>

            <button
              type="button"
              disabled={loading}
              onClick={() => setStartDate((d) => addDaysYmd(d, 7))}
              aria-label={t("Next 7 days", "Sljedećih 7 dana")}
              className="rounded-lg border border-border bg-background p-2 text-foreground hover:border-primary/50 disabled:opacity-40"
            >
              <ChevronRight size={15} />
            </button>

            <button
              type="button"
              disabled={loading}
              onClick={() => setStartDate(todayZagreb)}
              className="rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-bold text-foreground hover:border-primary/50 whitespace-nowrap shrink-0"
            >
              {t("Today (7 days)", "Danas (7 dana)")}
            </button>
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={() => void loadSlate(true)}
            className="rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-bold text-foreground hover:border-primary/50 inline-flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
            {t("Refresh ESPN", "Osvježi ESPN")}
          </button>
        </div>

        {/* Phase Filter Tabs + Search + League */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                {
                  id: "all",
                  label: `${t("All phases", "Sve faze")} (${dailyData?.counts.total ?? 0})`,
                },
                {
                  id: "prematch",
                  label: `${t("Pre-match", "Prije")} (${dailyData?.counts.prematch ?? 0})`,
                },
                {
                  id: "live",
                  label: `${t("Live", "Uživo")} (${dailyData?.counts.live ?? 0})`,
                },
                {
                  id: "postmatch",
                  label: `${t("Post-match", "Završeno")} (${dailyData?.counts.postmatch ?? 0})`,
                },
              ] as const
            ).map((btn) => (
              <button
                key={btn.id}
                type="button"
                onClick={() => setPhaseFilter(btn.id)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition whitespace-nowrap shrink-0 ${
                  phaseFilter === btn.id
                    ? "border-primary bg-primary/15 text-primary"
                    : "border-border bg-background text-muted-foreground hover:text-foreground"
                }`}
              >
                {btn.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 py-1.5">
              <Search size={13} className="text-muted-foreground" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t("Team or league...", "Tim ili liga...")}
                className="w-32 sm:w-40 bg-transparent text-xs text-foreground outline-none"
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
          </div>
        </div>
      </div>

      {/* Error / Loading / Match Picker Grid */}
      {errorMsg && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-xs text-rose-300 flex flex-wrap items-center justify-between gap-2">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => void loadSlate(true)}
            className="rounded-lg border border-rose-400/50 px-3 py-1 font-bold text-rose-200"
          >
            {t("Retry", "Pokušaj ponovo")}
          </button>
        </div>
      )}

      {loading && !dailyData && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-24 rounded-xl border border-border/60 bg-card/50 animate-pulse"
            />
          ))}
        </div>
      )}

      {!loading && filteredMatches.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5 max-h-72 overflow-y-auto pr-1">
          {filteredMatches.map((m) => {
            const isSelected = activeMatch?.id === m.id;
            const hasReminder = Boolean(reminders[m.id]);
            return (
              <div
                key={m.id}
                className={`rounded-xl border p-3 transition flex flex-col justify-between gap-2 ${
                  isSelected
                    ? "border-primary bg-primary/10"
                    : "border-border bg-card/70 hover:border-primary/40"
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                  <span className="truncate font-semibold">
                    {m.leagueName} · {phaseLabel(m.phase)} · {formatZagrebKickoff(m.kickoffIso)}
                  </span>
                  <button
                    type="button"
                    onClick={() => void toggleReminder(m)}
                    aria-label={
                      hasReminder
                        ? t(
                            `Remove reminder for ${m.home.name}`,
                            `Ukloni podsjetnik za ${m.home.name}`,
                          )
                        : t(
                            `Set reminder for ${m.home.name}`,
                            `Postavi podsjetnik za ${m.home.name}`,
                          )
                    }
                    aria-pressed={hasReminder}
                    className={`p-1 rounded-md transition shrink-0 ${
                      hasReminder
                        ? "text-emerald-400 bg-emerald-500/15"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {hasReminder ? <BellRing size={14} /> : <Bell size={14} />}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setSelectedMatchId(m.id);
                    setWhatIfOverride(null);
                  }}
                  className="text-left space-y-1.5 w-full"
                >
                  <div className="flex items-center justify-between gap-2 text-xs font-bold text-foreground">
                    <span className="truncate">
                      {m.home.name} – {m.away.name}
                    </span>
                    {m.homeScore !== null && m.awayScore !== null && (
                      <span className="font-mono text-primary tabular-nums shrink-0">
                        {m.homeScore}:{m.awayScore} ({m.statusDetail})
                      </span>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground tabular-nums">
                    <span>
                      1X2: {Math.round(m.prediction.threeWay.homeWin * 100)}% /{" "}
                      {Math.round(m.prediction.threeWay.draw * 100)}% /{" "}
                      {Math.round(m.prediction.threeWay.awayWin * 100)}%
                    </span>
                    <span className="font-bold text-foreground">
                      {m.prediction.mostLikelyScore.score} ·{" "}
                      {m.prediction.lambdaTotalCorners.toFixed(1)} {t("crn.", "korn.")}
                    </span>
                  </div>
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Selected Match Workspace: Left = Full Prediction + Match Hub, Right = Sophia AI */}
      {activeMatchWithWhatIf && livePrediction && activeWhatIf ? (
        <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.55fr)_minmax(340px,1fr)] gap-6 items-start">
          {/* Left Workspace */}
          <div className="rounded-xl border border-border bg-card/85 p-4 sm:p-5 space-y-5">
            {/* Active Match Sub-Header + View Switcher */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 pb-3">
              <div>
                <div className="text-xs text-muted-foreground">
                  {activeMatchWithWhatIf.leagueName} · {phaseLabel(activeMatchWithWhatIf.phase)} ·{" "}
                  {formatZagrebKickoff(activeMatchWithWhatIf.kickoffIso)}
                </div>
                <h3 className="text-base sm:text-lg font-extrabold text-foreground mt-0.5">
                  {activeMatchWithWhatIf.home.name} vs {activeMatchWithWhatIf.away.name}
                  {activeMatchWithWhatIf.homeScore !== null &&
                  activeMatchWithWhatIf.awayScore !== null
                    ? ` (${activeMatchWithWhatIf.homeScore}:${activeMatchWithWhatIf.awayScore})`
                    : ""}
                </h3>
              </div>

              <div className="inline-flex rounded-lg border border-border bg-background/70 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setWorkspaceView("prediction")}
                  className={`rounded-md px-3 py-1.5 font-semibold transition whitespace-nowrap shrink-0 ${
                    workspaceView === "prediction"
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {t("Full Prediction", "Full Prediction")}
                </button>
                <button
                  type="button"
                  onClick={() => setWorkspaceView("hub")}
                  className={`rounded-md px-3 py-1.5 font-semibold transition whitespace-nowrap shrink-0 ${
                    workspaceView === "hub"
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {t("Match Hub", "Match Hub")}
                </button>
              </div>
            </div>

            {workspaceView === "prediction" ? (
              <FullPredictionPanel
                lang={lang}
                match={activeMatchWithWhatIf}
                whatIf={activeWhatIf}
                prediction={livePrediction}
                onChangeWhatIf={(next) => setWhatIfOverride(next)}
                onResetWhatIf={() => setWhatIfOverride(null)}
                onAskSophiaAboutScore={handleAskSophiaAboutScore}
              />
            ) : (
              <MatchHubPanel lang={lang} match={activeMatchWithWhatIf} />
            )}
          </div>

          {/* Right Workspace: Sophia AI */}
          <SophiaChatPanel
            lang={lang}
            match={activeMatchWithWhatIf}
            externalPrompt={sophiaExternalPrompt}
          />
        </div>
      ) : (
        !loading && (
          <div className="rounded-xl border border-border bg-card/70 p-8 text-center text-xs text-muted-foreground">
            {t(
              "No matches found for the selected filter. Try clearing the search or shifting the 7-day window.",
              "Nema utakmica za odabrani filter. Očistite pretragu ili pomaknite 7-dnevni raspon.",
            )}
          </div>
        )
      )}
    </section>
  );
}
