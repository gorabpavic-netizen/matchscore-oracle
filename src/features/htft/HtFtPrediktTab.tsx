import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  Calendar,
  Filter,
  Layers,
  Loader2,
  RefreshCw,
} from "lucide-react";
import { toast } from "sonner";
import {
  fetchHtFtDashboard,
  hydrateHtFtDay,
  hydrateHtFtMatch,
  lockHtFtPick,
  requestHtFtAiCouncil,
  runHtFtBacktest,
  syncHtFtHistoryBatch,
} from "./api";
import { HtFtMatchCard } from "./components/HtFtMatchCard";
import { HtFtBacktestPanel } from "./components/HtFtBacktestPanel";
import type { HtFtDashboardResponse } from "./model/types";

function formatDayLabel(ymd: string, todayYmd: string): string {
  if (ymd === todayYmd) return "Danas";
  try {
    const dt = new Date(`${ymd}T12:00:00Z`);
    const weekday = new Intl.DateTimeFormat("hr-HR", {
      weekday: "short",
    }).format(dt);
    return `${weekday} ${ymd.slice(8, 10)}.${ymd.slice(5, 7)}.`;
  } catch {
    return ymd;
  }
}

export function HtFtPrediktTab() {
  const [data, setData] = useState<HtFtDashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedDay, setSelectedDay] = useState<string>("");
  const [selectedLeague, setSelectedLeague] = useState<string>("all");
  const [viewFilter, setViewFilter] = useState<
    "all" | "picks" | "transitions" | "skip"
  >("all");
  const [subView, setSubView] = useState<"matches" | "backtest">("matches");
  const [lockingId, setLockingId] = useState<string | null>(null);
  const [hydratingMatchId, setHydratingMatchId] = useState<string | null>(null);
  const [hydratingDay, setHydratingDay] = useState(false);
  const [councilBusyId, setCouncilBusyId] = useState<string | null>(null);
  const [syncingHistory, setSyncingHistory] = useState(false);
  const [runningBacktest, setRunningBacktest] = useState(false);

  const loadDashboard = useCallback(async (forceRefresh = false) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchHtFtDashboard(forceRefresh);
      setData(res);
      setSelectedDay((prev) =>
        prev && res.days.includes(prev)
          ? prev
          : (res.days[0] ?? res.todayZagreb),
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Neuspješno učitavanje rasporeda.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboard(false);
  }, [loadDashboard]);

  const filteredItems = useMemo(() => {
    if (!data) return [];
    return data.items.filter((it) => {
      if (selectedDay && it.match.dateZagreb !== selectedDay) return false;
      if (selectedLeague !== "all" && it.match.leagueSlug !== selectedLeague)
        return false;
      if (viewFilter === "picks" && it.prediction.skip) return false;
      if (
        viewFilter === "transitions" &&
        !it.prediction.transitionAdvice.needed
      )
        return false;
      if (viewFilter === "skip" && !it.prediction.skip) return false;
      return true;
    });
  }, [data, selectedDay, selectedLeague, viewFilter]);

  const dayCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const it of data?.items ?? []) {
      map.set(it.match.dateZagreb, (map.get(it.match.dateZagreb) ?? 0) + 1);
    }
    return map;
  }, [data]);

  async function handleLockPick(eventId: string) {
    setLockingId(eventId);
    try {
      const target = data?.items.find((it) => it.match.eventId === eventId);
      const pick = await lockHtFtPick(
        eventId,
        target?.match,
        target?.prediction,
      );
      setData((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          items: prev.items.map((it) =>
            it.match.eventId === eventId ? { ...it, lockedPick: pick } : it,
          ),
          lockedPicks: [
            pick,
            ...prev.lockedPicks.filter((p) => p.eventId !== eventId),
          ],
        };
      });
      toast.success(`Tip ${pick.pickedCode} zaključan prije početka utakmice.`);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Zaključavanje nije uspjelo.",
      );
    } finally {
      setLockingId(null);
    }
  }

  async function handleRunCouncil(eventId: string, force = false) {
    setCouncilBusyId(eventId);
    try {
      const target = data?.items.find((it) => it.match.eventId === eventId);
      const report = await requestHtFtAiCouncil(
        eventId,
        force,
        target?.match,
        target?.prediction,
      );
      setData((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          items: prev.items.map((it) =>
            it.match.eventId === eventId ? { ...it, council: report } : it,
          ),
        };
      });
      if (report.status === "ok") {
        toast.success(`AI vijeće: ${report.tip} (${report.pouzdanost}%)`);
      } else {
        toast.info(
          `AI vijeće nije dostupno (${report.errorNote ?? "bez AI vijeća"})`,
        );
      }
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Greška pri pozivu AI vijeća.",
      );
    } finally {
      setCouncilBusyId(null);
    }
  }

  async function handleSyncHistory() {
    setSyncingHistory(true);
    try {
      const res = await syncHtFtHistoryBatch(6);
      toast.success(
        `Učitano ${res.matchesSaved} utakmica i ${res.summariesFetched} poluvremena iz 2026.`,
      );
      await loadDashboard(false);
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Greška pri sinkronizaciji 2026+ povijesti.",
      );
    } finally {
      setSyncingHistory(false);
    }
  }

  async function handleHydrateMatch(eventId: string) {
    setHydratingMatchId(eventId);
    try {
      const res = await hydrateHtFtMatch(eventId);
      toast.success(
        `Učitano ${res.matchesEnriched} poluvremena iz 2026+ rasporeda za oba tima.`,
      );
      await loadDashboard(false);
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Dohvaćanje uzoraka timova nije uspjelo.",
      );
    } finally {
      setHydratingMatchId(null);
    }
  }

  async function handleHydrateDay() {
    if (!selectedDay) return;
    setHydratingDay(true);
    try {
      const res = await hydrateHtFtDay(selectedDay);
      toast.success(
        `Obrađeno ${res.teamsHydrated} timova i učitano ${res.matchesEnriched} poluvremena.`,
      );
      await loadDashboard(false);
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Dohvaćanje uzoraka dana nije uspjelo.",
      );
    } finally {
      setHydratingDay(false);
    }
  }

  async function handleRunBacktest() {
    setRunningBacktest(true);
    try {
      const res = await runHtFtBacktest();
      setData((prev) => (prev ? { ...prev, backtest: res } : prev));
      await loadDashboard(false);
      toast.success(
        `Backtest završen: Split B točnost ${res.splitB.accuracyPct.toFixed(1)}% (${res.splitB.hitsCount}/${res.splitB.pickedCount}).`,
      );
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Greška pri pokretanju backtesta.",
      );
    } finally {
      setRunningBacktest(false);
    }
  }

  return (
    <section className="panel space-y-5">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-foreground inline-flex items-center gap-2">
            <Layers size={20} className="text-primary" />
            HT FT Predikt
          </h2>
          <p className="text-xs text-muted-foreground mt-1">
            Poluvrijeme / Kraj (9 ishoda) · 1P/2P Poisson model s korekcijom
            poluvremena · Vrijeme Europe/Zagreb · Baza od 2026. nadalje
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="inline-flex rounded-lg border border-border bg-background p-1 text-xs">
            <button
              type="button"
              onClick={() => setSubView("matches")}
              className={`min-h-[38px] px-3 py-1.5 rounded-md font-semibold whitespace-nowrap transition-colors ${
                subView === "matches"
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Utakmice (7 dana)
            </button>
            <button
              type="button"
              onClick={() => setSubView("backtest")}
              className={`min-h-[38px] px-3 py-1.5 rounded-md font-semibold whitespace-nowrap transition-colors ${
                subView === "backtest"
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Backtest i zaključano
            </button>
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={() => void loadDashboard(true)}
            className="min-h-[44px] px-3.5 py-2 rounded-lg border border-border bg-background text-foreground text-xs font-semibold hover:bg-accent/50 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
          >
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
            Osvježi
          </button>
        </div>
      </div>

      {/* Loading & Error states */}
      {loading && !data && (
        <div className="rounded-2xl border border-border bg-card p-8 flex flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
          <Loader2 size={24} className="animate-spin text-primary" />
          <span>
            Dohvaćanje rasporeda i provjera poluvremena iz ESPN baze...
          </span>
        </div>
      )}

      {error && (
        <div className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-rose-700 dark:text-rose-300">
          <span className="inline-flex items-center gap-2">
            <AlertCircle size={16} />
            {error}
          </span>
          <button
            type="button"
            onClick={() => void loadDashboard(true)}
            className="min-h-[40px] px-3 py-1.5 rounded-lg border border-rose-500/40 font-semibold hover:bg-rose-500/10"
          >
            Pokušaj ponovno
          </button>
        </div>
      )}

      {data && subView === "backtest" && (
        <HtFtBacktestPanel
          syncStatus={data.syncStatus}
          backtest={data.backtest}
          lockedPicks={data.lockedPicks}
          syncingHistory={syncingHistory}
          runningBacktest={runningBacktest}
          onSyncHistory={() => void handleSyncHistory()}
          onRunBacktest={() => void handleRunBacktest()}
        />
      )}

      {data && subView === "matches" && (
        <div className="space-y-4">
          {/* Day history hydrate action */}
          <div className="rounded-xl border border-border bg-card p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="text-muted-foreground">
              U bazi 2026+:{" "}
              <strong className="text-foreground">
                {data.syncStatus.finishedWithHtCount} utakmica s poznatim
                poluvremenom
              </strong>{" "}
              · Spremni tipovi:{" "}
              <strong className="text-foreground">
                {filteredItems.filter((x) => !x.prediction.skip).length} /{" "}
                {filteredItems.length}
              </strong>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={hydratingDay}
                onClick={() => void handleHydrateDay()}
                className="min-h-[42px] px-3.5 py-2 rounded-lg bg-primary text-primary-foreground font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <RefreshCw
                  size={14}
                  className={hydratingDay ? "animate-spin" : ""}
                />
                {hydratingDay
                  ? "Izračunavam dan..."
                  : "Izračunaj utakmice dana"}
              </button>
              <button
                type="button"
                disabled={syncingHistory}
                onClick={() => void handleSyncHistory()}
                className="min-h-[42px] px-3.5 py-2 rounded-lg border border-border bg-background text-foreground font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <RefreshCw
                  size={14}
                  className={syncingHistory ? "animate-spin" : ""}
                />
                {syncingHistory
                  ? "Učitavanje 2026..."
                  : "Učitaj 2026+ povijest"}
              </button>
            </div>
          </div>

          {/* Day-by-day 7-day selector (Europe/Zagreb) */}
          <div
            className="flex items-center gap-2 overflow-x-auto pb-1"
            role="tablist"
            aria-label="Odabir dana (Europe/Zagreb)"
          >
            <Calendar size={16} className="text-muted-foreground shrink-0" />
            {data.days.map((day) => {
              const active = selectedDay === day;
              const count = dayCounts.get(day) ?? 0;
              return (
                <button
                  key={day}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSelectedDay(day)}
                  className={`min-h-[44px] px-3.5 py-2 rounded-xl border text-xs font-semibold whitespace-nowrap shrink-0 tabular-nums transition-colors ${
                    active
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-card text-foreground hover:bg-accent/50"
                  }`}
                >
                  {formatDayLabel(day, data.todayZagreb)} ({count})
                </button>
              );
            })}
          </div>

          {/* League & Pick Filters */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-2 text-xs text-muted-foreground">
              <Filter size={14} />
              <span>Liga:</span>
              <select
                aria-label="Filtar lige"
                value={selectedLeague}
                onChange={(e) => setSelectedLeague(e.target.value)}
                className="min-h-[44px] rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground outline-none focus:border-primary"
              >
                <option value="all">Sve lige ({data.items.length})</option>
                {data.leagues.map((lg) => (
                  <option key={lg.slug} value={lg.slug}>
                    {lg.name} ({lg.count})
                  </option>
                ))}
              </select>
            </label>

            <div className="inline-flex flex-wrap rounded-xl border border-border bg-background p-1 text-xs">
              {(
                [
                  { id: "all", label: "Sve" },
                  { id: "picks", label: "Spremni tipovi" },
                  { id: "transitions", label: "Prijelazi / Preokreti" },
                  { id: "skip", label: "Preskoči" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setViewFilter(opt.id)}
                  className={`min-h-[38px] px-3 py-1.5 rounded-lg font-medium transition-colors whitespace-nowrap ${
                    viewFilter === opt.id
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Match cards grid */}
          {filteredItems.length === 0 ? (
            <div className="rounded-2xl border border-border bg-card p-6 text-center text-xs text-muted-foreground space-y-2">
              <p>Nema utakmica za odabrani dan i filtre.</p>
              <button
                type="button"
                onClick={() => {
                  setSelectedLeague("all");
                  setViewFilter("all");
                }}
                className="min-h-[40px] px-4 py-2 rounded-xl border border-border text-foreground font-semibold hover:bg-accent/50"
              >
                Poništi filtre
              </button>
            </div>
          ) : (
            <div className="grid gap-3 lg:grid-cols-2">
              {filteredItems.map((item) => (
                <HtFtMatchCard
                  key={item.match.eventId}
                  item={item}
                  locking={lockingId === item.match.eventId}
                  hydrating={hydratingMatchId === item.match.eventId}
                  councilLoading={councilBusyId === item.match.eventId}
                  onLockPick={(id) => void handleLockPick(id)}
                  onHydrateMatch={(id) => void handleHydrateMatch(id)}
                  onRunCouncil={(id, force) => void handleRunCouncil(id, force)}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
