import {
  BarChart3,
  CheckCircle2,
  Clock,
  Database,
  Lock,
  Play,
  RefreshCw,
  XCircle,
} from "lucide-react";
import type {
  BacktestResult,
  LockedHtFtPick,
  SyncStatusInfo,
} from "../model/types";

interface Props {
  syncStatus: SyncStatusInfo;
  backtest: BacktestResult | null;
  lockedPicks: LockedHtFtPick[];
  syncingHistory: boolean;
  runningBacktest: boolean;
  onSyncHistory: () => void;
  onRunBacktest: () => void;
}

export function HtFtBacktestPanel({
  syncStatus,
  backtest,
  lockedPicks,
  syncingHistory,
  runningBacktest,
  onSyncHistory,
  onRunBacktest,
}: Props) {
  const graded = lockedPicks.filter(
    (p) => p.outcome === "hit" || p.outcome === "miss",
  );
  const hits = graded.filter((p) => p.outcome === "hit").length;
  const lockedAcc =
    graded.length > 0 ? ((hits / graded.length) * 100).toFixed(1) : null;

  return (
    <section className="space-y-4">
      {/* 2026+ Incremental Sync & Chronological Backtest */}
      <div className="rounded-2xl border border-border bg-card p-4 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-foreground inline-flex items-center gap-2">
              <Database size={16} className="text-primary" />
              Baza 2026+ i kronološki backtest
            </h3>
            <p className="text-xs text-muted-foreground mt-1">
              Povijest od {syncStatus.historyStartDate} nadalje dohvaća se
              postupno. Backtest koristi isključivo utakmice završene prije
              početka svake testirane utakmice.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={syncingHistory}
              onClick={onSyncHistory}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-border bg-background text-foreground text-xs font-semibold hover:bg-accent/50 transition-colors inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <RefreshCw
                size={14}
                className={syncingHistory ? "animate-spin" : ""}
              />
              {syncingHistory
                ? "Dohvaćam 2026..."
                : "Dohvati još 2026+ podataka"}
            </button>
            <button
              type="button"
              disabled={runningBacktest || syncStatus.finishedWithHtCount < 10}
              onClick={onRunBacktest}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-primary text-primary-foreground text-xs font-semibold hover:opacity-90 transition-opacity inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <Play size={14} />
              {runningBacktest ? "Testiram..." : "Pokreni kronološki backtest"}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs tabular-nums">
          <div className="rounded-xl bg-background/60 border border-border/60 p-3">
            <div className="text-muted-foreground">Utakmica u bazi</div>
            <div className="text-lg font-bold text-foreground mt-0.5">
              {syncStatus.totalStoredMatches}
            </div>
          </div>
          <div className="rounded-xl bg-background/60 border border-border/60 p-3">
            <div className="text-muted-foreground">
              S poznatim PP (90&apos;)
            </div>
            <div className="text-lg font-bold text-foreground mt-0.5">
              {syncStatus.finishedWithHtCount}
            </div>
          </div>
          <div className="rounded-xl bg-background/60 border border-border/60 p-3">
            <div className="text-muted-foreground">Povijest 2026+ do</div>
            <div className="text-lg font-bold text-foreground mt-0.5">
              {syncStatus.historyCompleteThroughDate ||
                syncStatus.historyCursorDate}
            </div>
          </div>
          <div className="rounded-xl bg-background/60 border border-border/60 p-3">
            <div className="text-muted-foreground">Aktivni prag tipa</div>
            <div className="text-lg font-bold text-primary mt-0.5">
              {(syncStatus.activeThreshold * 100).toFixed(0)}%
            </div>
          </div>
        </div>

        {backtest ? (
          <div className="pt-2 border-t border-border/60 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                <BarChart3 size={14} className="text-primary" />
                Izmjereni rezultati ({backtest.fromDate} → {backtest.toDate})
              </span>
              <span className="tabular-nums">
                Kalibrirani prag (Split A):{" "}
                {(backtest.calibratedThreshold * 100).toFixed(0)}%
              </span>
            </div>
            <div className="grid gap-2 sm:grid-cols-3 text-xs tabular-nums">
              {[backtest.splitA, backtest.splitB, backtest.overall].map((s) => (
                <div
                  key={s.label}
                  className="rounded-xl border border-border/70 bg-background/50 p-3 space-y-1"
                >
                  <div className="font-semibold text-foreground">{s.label}</div>
                  <div className="text-xl font-bold text-primary">
                    {s.pickedCount > 0 ? `${s.accuracyPct.toFixed(1)}%` : "—"}
                  </div>
                  <div className="text-muted-foreground">
                    Pogođeno: {s.hitsCount} / {s.pickedCount} tipova
                  </div>
                  <div className="text-muted-foreground">
                    Preskočeno: {s.skippedCount} (od {s.totalEvaluated})
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            Backtest još nije pokrenut. Prvo učitajte dio 2026+ povijesti, a
            zatim pokrenite kronološki test kako biste dobili stvarno izmjerenu
            točnost na Split A i Split B skupovima.
          </p>
        )}
      </div>

      {/* Locked & Auto-graded Picks */}
      <div className="rounded-2xl border border-border bg-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-semibold text-foreground inline-flex items-center gap-2">
            <Lock size={16} className="text-primary" />
            Zaključani tipovi i ocjena ({lockedPicks.length})
          </h3>
          {lockedAcc !== null && (
            <span className="text-xs font-semibold text-primary tabular-nums">
              Točnost: {lockedAcc}% ({hits}/{graded.length})
            </span>
          )}
        </div>

        {lockedPicks.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            Još nema zaključanih tipova. Na kartici nadolazeće utakmice kliknite
            &quot;Zaključaj tip&quot; prije početka susreta kako bi se ishod
            automatski ocijenio nakon 90 minuta.
          </p>
        ) : (
          <div className="divide-y divide-border/60">
            {lockedPicks.map((p) => (
              <div
                key={p.eventId}
                className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums"
              >
                <div className="min-w-0">
                  <div className="font-medium text-foreground truncate">
                    {p.homeTeamName} — {p.awayTeamName}
                  </div>
                  <div className="text-muted-foreground">
                    {p.dateZagreb} · {p.leagueName} · Tip {p.pickedCode} (
                    {(p.pickedProb * 100).toFixed(1)}%)
                  </div>
                </div>
                <div className="shrink-0 font-semibold">
                  {p.outcome === "hit" && (
                    <span className="text-emerald-600 dark:text-emerald-400 inline-flex items-center gap-1">
                      <CheckCircle2 size={14} /> {p.actualCode} (
                      {p.actualScoreFt90} / PP {p.actualScoreHt})
                    </span>
                  )}
                  {p.outcome === "miss" && (
                    <span className="text-rose-600 dark:text-rose-400 inline-flex items-center gap-1">
                      <XCircle size={14} /> {p.actualCode} ({p.actualScoreFt90}{" "}
                      / PP {p.actualScoreHt})
                    </span>
                  )}
                  {p.outcome === "void" && (
                    <span className="text-muted-foreground">
                      Odgođeno/Otkazano
                    </span>
                  )}
                  {p.outcome === "pending" && (
                    <span className="text-muted-foreground inline-flex items-center gap-1">
                      <Clock size={13} /> U tijeku / čeka
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
