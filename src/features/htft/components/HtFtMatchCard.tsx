import { useState } from "react";
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Lock,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import {
  ALL_HTFT_CODES,
  type AiCouncilReport,
  type HtFtSlateItem,
} from "../model/types";

interface Props {
  item: HtFtSlateItem;
  locking: boolean;
  hydrating: boolean;
  councilLoading: boolean;
  onLockPick: (eventId: string) => void;
  onHydrateMatch: (eventId: string) => void;
  onRunCouncil: (eventId: string, force?: boolean) => void;
}

const pct = (p: number) => `${(p * 100).toFixed(1)}%`;

function formatKickoffZagreb(iso: string): string {
  try {
    return new Intl.DateTimeFormat("hr-HR", {
      timeZone: "Europe/Zagreb",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return "";
  }
}

function statusLabel(item: HtFtSlateItem): string {
  const {
    statusKind,
    statusDetail,
    htKnown,
    htHome,
    htAway,
    ftHome90,
    ftAway90,
  } = item.match;
  if (statusKind === "postponed") return "Odgođeno";
  if (statusKind === "canceled") return "Otkazano";
  if (statusKind === "live") return `Uživo (${statusDetail})`;
  if (statusKind === "finished") {
    if (
      htKnown &&
      htHome !== null &&
      htAway !== null &&
      ftHome90 !== null &&
      ftAway90 !== null
    ) {
      return `Završeno 90' · ${ftHome90}:${ftAway90} (PP ${htHome}:${htAway})`;
    }
    return "Završeno · PP nepoznato";
  }
  return `${formatKickoffZagreb(item.match.kickoffIso)} · Europe/Zagreb`;
}

function CouncilBlock({
  council,
  onRetry,
  loading,
}: {
  council: AiCouncilReport;
  onRetry: () => void;
  loading: boolean;
}) {
  return (
    <div className="mt-3 pt-3 border-t border-border/70 text-xs space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold text-foreground inline-flex items-center gap-1.5">
          <Bot size={14} className="text-primary" />
          {council.status === "ok"
            ? `AI vijeće · Tip: ${council.tip} (${council.pouzdanost}%)`
            : "Status: bez AI vijeća"}
        </span>
        <button
          type="button"
          onClick={onRetry}
          disabled={loading}
          className="min-h-[36px] px-2.5 py-1 rounded-md border border-border text-muted-foreground hover:text-foreground transition-colors text-[11px] font-medium"
        >
          {loading ? "Učitavanje..." : "Ponovi vijeće"}
        </button>
      </div>
      {council.status === "no_ai_council" && council.errorNote && (
        <p className="text-amber-600 dark:text-amber-400">
          {council.errorNote} — prikazuju se isključivo matematičke
          vjerojatnosti.
        </p>
      )}
      {council.status === "ok" && (
        <div className="grid gap-2 sm:grid-cols-2 text-muted-foreground">
          <div>
            <div className="font-medium text-foreground mb-1">
              Razlozi vijeća
            </div>
            <ul className="list-disc pl-4 space-y-0.5">
              {council.razlozi.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
          </div>
          <div>
            <div className="font-medium text-foreground mb-1">Rizici</div>
            <ul className="list-disc pl-4 space-y-0.5">
              {council.rizici.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
          </div>
        </div>
      )}
      {council.status === "ok" && (
        <div className="text-[11px] text-muted-foreground space-y-0.5 pt-1 border-t border-border/40">
          <div>
            <span className="font-medium text-foreground">
              Statističar ({council.modelsUsed.statistician}):
            </span>{" "}
            {council.roleSummaries.statistician}
          </div>
          <div>
            <span className="font-medium text-foreground">
              Skeptik ({council.modelsUsed.skeptic}):
            </span>{" "}
            {council.roleSummaries.skeptic}
          </div>
          <div>
            <span className="font-medium text-foreground">
              Sudac ({council.modelsUsed.judge}):
            </span>{" "}
            {council.roleSummaries.judge}
          </div>
        </div>
      )}
    </div>
  );
}

export function HtFtMatchCard({
  item,
  locking,
  hydrating,
  councilLoading,
  onLockPick,
  onHydrateMatch,
  onRunCouncil,
}: Props) {
  const [expanded, setExpanded] = useState(false);
  const { match, prediction, council, lockedPick } = item;
  const isUpcoming =
    match.statusKind === "scheduled" &&
    new Date(match.kickoffIso).getTime() > Date.now();
  const canLock =
    isUpcoming &&
    !prediction.skip &&
    prediction.bestPick !== null &&
    !lockedPick;

  return (
    <article className="rounded-2xl border border-border bg-card p-4 space-y-3">
      {/* Header metadata line: zero pills, clean dot separators */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="truncate max-w-[65%] font-medium text-foreground/80">
          {match.leagueName}
        </span>
        <span className="tabular-nums">{statusLabel(item)}</span>
      </div>

      {/* Match teams & Best pick headline */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-foreground leading-snug">
            {match.homeTeamName} — {match.awayTeamName}
          </h3>
          <p className="text-xs text-muted-foreground tabular-nums mt-0.5">
            Uzorak PP: {prediction.sampleInfo.homeMatchesUsed} doma ·{" "}
            {prediction.sampleInfo.awayMatchesUsed} gost · λ1P{" "}
            {prediction.lambda1HHome.toFixed(2)}–
            {prediction.lambda1HAway.toFixed(2)} · λ2P{" "}
            {prediction.lambda2HBaseHome.toFixed(2)}–
            {prediction.lambda2HBaseAway.toFixed(2)}
          </p>
        </div>

        <div className="text-right shrink-0">
          {prediction.skip || !prediction.bestPick ? (
            <div className="inline-flex items-center gap-1 text-sm font-semibold text-amber-600 dark:text-amber-400">
              <AlertTriangle size={15} />
              <span>PRESKOČI</span>
            </div>
          ) : (
            <div>
              <div className="text-xl font-bold tabular-nums text-primary leading-none">
                {prediction.bestPick}
              </div>
              <div className="text-xs text-muted-foreground tabular-nums mt-1">
                {pct(prediction.bestProb)} · pouz. {prediction.confidencePct}%
              </div>
            </div>
          )}
        </div>
      </div>

      {prediction.skip && prediction.skipReason && (
        <div className="text-xs text-amber-700 dark:text-amber-300 bg-amber-500/10 rounded-lg px-3 py-2 flex items-start gap-2">
          <ShieldAlert size={14} className="shrink-0 mt-0.5" />
          <span>{prediction.skipReason}</span>
        </div>
      )}

      {/* 9 HT/FT Probabilities grid (always sums to 100%) */}
      <div className="grid grid-cols-3 gap-1.5">
        {ALL_HTFT_CODES.map((code) => {
          const prob = prediction.probabilities[code];
          const isBest = !prediction.skip && prediction.bestPick === code;
          return (
            <div
              key={code}
              className={`rounded-lg px-2.5 py-2 flex items-center justify-between text-xs border tabular-nums ${
                isBest
                  ? "border-primary bg-primary/10 text-foreground font-semibold"
                  : "border-border/70 bg-background/50 text-muted-foreground"
              }`}
            >
              <span>{code}</span>
              <span
                className={
                  isBest ? "text-primary font-bold" : "text-foreground"
                }
              >
                {pct(prob)}
              </span>
            </div>
          );
        })}
      </div>

      {/* Intelligent Transitions & Comeback Assessment */}
      <div className="space-y-2 pt-1">
        {prediction.transitionAdvice.kind === "comeback" &&
        prediction.transitionAdvice.comebackCode ? (
          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs space-y-0.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-amber-600 dark:text-amber-300">
                {prediction.transitionAdvice.headline} (
                {pct(prediction.transitionAdvice.comebackProb)})
              </span>
              <span className="text-[11px] font-medium text-amber-700 dark:text-amber-400 tabular-nums">
                Snaga signala: {prediction.transitionAdvice.confidencePct}%
              </span>
            </div>
            <p className="text-[11px] text-foreground/85 leading-relaxed">
              {prediction.transitionAdvice.reason}
            </p>
          </div>
        ) : prediction.transitionAdvice.kind === "ht_shift" &&
          prediction.transitionAdvice.recommendedCode ? (
          <div className="rounded-lg border border-primary/35 bg-primary/10 px-3 py-2 text-xs space-y-0.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-primary">
                {prediction.transitionAdvice.headline} (
                {pct(
                  prediction.probabilities[
                    prediction.transitionAdvice.recommendedCode
                  ],
                )}
                )
              </span>
              <span className="text-[11px] text-muted-foreground">
                Čisti preokret (1/2, 2/1) nije realan
              </span>
            </div>
            <p className="text-[11px] text-muted-foreground leading-relaxed">
              {prediction.transitionAdvice.reason}
            </p>
          </div>
        ) : (
          <div className="rounded-lg border border-border/60 bg-background/40 px-3 py-2 text-xs">
            <div className="font-medium text-muted-foreground">
              {prediction.transitionAdvice.headline}
            </div>
            <p className="text-[11px] text-muted-foreground/90 mt-0.5 leading-relaxed">
              {prediction.transitionAdvice.reason}
            </p>
          </div>
        )}

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs tabular-nums">
          {[
            {
              code: "1/2" as const,
              label: "Preokret 1/2",
              prob: prediction.transitions.homeToAwayProb,
            },
            {
              code: "2/1" as const,
              label: "Preokret 2/1",
              prob: prediction.transitions.awayToHomeProb,
            },
            {
              code: "X/1" as const,
              label: "Prijelaz X/1",
              prob: prediction.transitions.drawThenHomeProb,
            },
            {
              code: "X/2" as const,
              label: "Prijelaz X/2",
              prob: prediction.transitions.drawThenAwayProb,
            },
          ].map((cell) => {
            const active =
              prediction.transitionAdvice.needed &&
              prediction.transitionAdvice.recommendedCode === cell.code;
            const isComeback =
              active && prediction.transitionAdvice.kind === "comeback";
            return (
              <div
                key={cell.code}
                className={`rounded-lg px-2.5 py-1.5 border ${
                  isComeback
                    ? "border-amber-500/50 bg-amber-500/10"
                    : active
                      ? "border-primary/50 bg-primary/10"
                      : "border-border/50 bg-background/50"
                }`}
              >
                <div className="text-[11px] text-muted-foreground">
                  {cell.label}
                </div>
                <div
                  className={`font-semibold ${
                    isComeback
                      ? "text-amber-600 dark:text-amber-300"
                      : active
                        ? "text-primary"
                        : "text-foreground"
                  }`}
                >
                  {pct(cell.prob)}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Locked status or Action buttons (>= 44px touch targets for mobile) */}
      {lockedPick && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-2 border-t border-border/60 tabular-nums">
          <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
            <Lock size={13} className="text-primary" />
            Zaključano: {lockedPick.pickedCode} ({pct(lockedPick.pickedProb)})
          </span>
          <span className="inline-flex items-center gap-1 font-semibold">
            {lockedPick.outcome === "hit" && (
              <span className="text-emerald-600 dark:text-emerald-400 inline-flex items-center gap-1">
                <CheckCircle2 size={14} /> Pogođeno ({lockedPick.actualCode})
              </span>
            )}
            {lockedPick.outcome === "miss" && (
              <span className="text-rose-600 dark:text-rose-400 inline-flex items-center gap-1">
                <XCircle size={14} /> Promašeno ({lockedPick.actualCode})
              </span>
            )}
            {lockedPick.outcome === "void" && (
              <span className="text-muted-foreground">
                Poništeno (odgođeno/otkazano)
              </span>
            )}
            {lockedPick.outcome === "pending" && (
              <span className="text-muted-foreground inline-flex items-center gap-1">
                <Clock size={13} /> Čeka završetak 90&apos;
              </span>
            )}
          </span>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 pt-1">
        {(prediction.sampleInfo.homeMatchesUsed <
          prediction.sampleInfo.minRequiredMatches ||
          prediction.sampleInfo.awayMatchesUsed <
            prediction.sampleInfo.minRequiredMatches) && (
          <button
            type="button"
            disabled={hydrating}
            onClick={() => onHydrateMatch(match.eventId)}
            className="min-h-[44px] px-4 py-2 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:opacity-90 transition-opacity inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            {hydrating
              ? "Dohvaćam 2026+ uzorke..."
              : "Dohvati uzorak timova (8+)"}
          </button>
        )}

        {canLock && (
          <button
            type="button"
            disabled={locking}
            onClick={() => onLockPick(match.eventId)}
            className="min-h-[44px] px-4 py-2 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:opacity-90 transition-opacity inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <Lock size={14} />
            {locking
              ? "Zaključavanje..."
              : `Zaključaj tip (${prediction.bestPick})`}
          </button>
        )}

        <button
          type="button"
          disabled={councilLoading}
          onClick={() => {
            if (!council) {
              onRunCouncil(match.eventId, false);
              setExpanded(true);
            } else {
              setExpanded((v) => !v);
            }
          }}
          className="min-h-[44px] px-4 py-2 rounded-xl border border-border bg-background text-foreground text-xs font-semibold hover:bg-accent/50 transition-colors inline-flex items-center gap-1.5 disabled:opacity-50"
        >
          <Bot size={14} className="text-primary" />
          {councilLoading
            ? "Vijeće analizira..."
            : council
              ? expanded
                ? "Sakrij AI vijeće"
                : "Prikaži AI vijeće"
              : "Pitaj AI vijeće"}
          {council &&
            (expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />)}
        </button>
      </div>

      {council && expanded && (
        <CouncilBlock
          council={council}
          loading={councilLoading}
          onRetry={() => onRunCouncil(match.eventId, true)}
        />
      )}
    </article>
  );
}
