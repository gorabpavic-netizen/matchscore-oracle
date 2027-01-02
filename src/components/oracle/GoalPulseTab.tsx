import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowRight,
  BarChart3,
  Bell,
  BellOff,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  Clock,
  Info,
  Loader2,
  Radio,
  RefreshCw,
  Search,
  ShieldCheck,
  Target,
  Trophy,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import type { Entry, Fixture } from "@/lib/appData";
import {
  FACTOR_LABELS,
  GOALPULSE_WEIGHTS,
  MARKET_LABELS,
  buildGoalPulseLeagueAnalytics,
  computeGoalPulseHub,
  evaluateGoalPulse,
  gradeGoalPulseRecord,
  layoutFormationPlayers,
  nextDailyRefreshUtc,
  parseLiveEventDiffs,
  type GoalPulseConfidence,
  type GoalPulseFactorId,
  type GoalPulseMarketId,
  type GoalPulseRecord,
  type LiveMatchDetail,
  type LiveMatchSummary,
  type LiveTeamLineup,
  type LiveTeamStats,
} from "@/lib/goalpulse";

const STORAGE_KEY = "scoreoracle-goalpulse-v1";
const pct = (n: number) => `${Math.round(n * 100)}%`;

type SubView = "schedule" | "live" | "leagues" | "hub" | "formula";

function loadRecords(): GoalPulseRecord[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as GoalPulseRecord[]) : [];
  } catch {
    return [];
  }
}

function saveRecords(records: GoalPulseRecord[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(records.slice(0, 150)));
  } catch {
    // Ignore storage quota errors cleanly.
  }
}

function localDateOffset(offsetDays = 0): string {
  const d = new Date(Date.now() + offsetDays * 86400_000);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function fmtKickoff(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString(undefined, {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function PitchFormation({
  home,
  away,
  lang,
}: {
  home: LiveTeamLineup | null;
  away: LiveTeamLineup | null;
  lang: "en" | "hr";
}) {
  const t = (en: string, hr: string) => (lang === "hr" ? hr : en);
  const homeNodes = useMemo(() => (home ? layoutFormationPlayers(home, "home") : []), [home]);
  const awayNodes = useMemo(() => (away ? layoutFormationPlayers(away, "away") : []), [away]);

  if (!homeNodes.length && !awayNodes.length) {
    return (
      <div className="rounded-xl border border-dashed border-border p-5 text-center text-xs text-muted-foreground">
        {t(
          "Official starting lineups are not published yet for this match. ESPN releases formations ~60 min before kickoff and keeps them after FT.",
          "Službene početne postave još nisu objavljene za ovu utakmicu. ESPN ih objavljuje ~60 min prije početka i čuva nakon kraja.",
        )}
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold">
        <span className="text-emerald-400">
          {home?.team ?? t("Home", "Domaćin")} {home?.formation ? `(${home.formation})` : ""}
        </span>
        <span className="text-sky-400">
          {away?.team ?? t("Away", "Gost")} {away?.formation ? `(${away.formation})` : ""}
        </span>
      </div>
      <div className="relative aspect-[16/10] w-full overflow-hidden rounded-xl border border-emerald-500/35 bg-gradient-to-b from-emerald-950/80 via-emerald-900/55 to-emerald-950/80">
        {/* Crisp football pitch SVG markings */}
        <svg
          viewBox="0 0 100 62"
          className="absolute inset-0 h-full w-full opacity-40"
          preserveAspectRatio="none"
        >
          <rect
            x="2"
            y="2"
            width="96"
            height="58"
            fill="none"
            stroke="currentColor"
            strokeWidth="0.4"
            className="text-emerald-300"
          />
          <line
            x1="50"
            y1="2"
            x2="50"
            y2="60"
            stroke="currentColor"
            strokeWidth="0.4"
            className="text-emerald-300"
          />
          <circle
            cx="50"
            cy="31"
            r="8"
            fill="none"
            stroke="currentColor"
            strokeWidth="0.4"
            className="text-emerald-300"
          />
          <rect
            x="2"
            y="16"
            width="14"
            height="30"
            fill="none"
            stroke="currentColor"
            strokeWidth="0.4"
            className="text-emerald-300"
          />
          <rect
            x="84"
            y="16"
            width="14"
            height="30"
            fill="none"
            stroke="currentColor"
            strokeWidth="0.4"
            className="text-emerald-300"
          />
          <rect
            x="2"
            y="23"
            width="5"
            height="16"
            fill="none"
            stroke="currentColor"
            strokeWidth="0.4"
            className="text-emerald-300"
          />
          <rect
            x="93"
            y="23"
            width="5"
            height="16"
            fill="none"
            stroke="currentColor"
            strokeWidth="0.4"
            className="text-emerald-300"
          />
        </svg>

        {homeNodes.map((n, i) => (
          <div
            key={`h-${i}`}
            className="absolute -translate-x-1/2 -translate-y-1/2 text-center"
            style={{ left: `${n.x}%`, top: `${n.y}%` }}
            title={`${n.player.jersey ? `#${n.player.jersey} ` : ""}${n.player.name}`}
          >
            <div className="mx-auto flex h-6 w-6 items-center justify-center rounded-full border border-emerald-200/80 bg-emerald-500 text-[10px] font-bold text-slate-950 shadow">
              {n.player.jersey || "•"}
            </div>
            <div className="mt-0.5 max-w-[54px] truncate rounded bg-slate-950/75 px-1 text-[8px] font-medium text-emerald-100">
              {n.player.name.split(" ").pop()}
            </div>
          </div>
        ))}
        {awayNodes.map((n, i) => (
          <div
            key={`a-${i}`}
            className="absolute -translate-x-1/2 -translate-y-1/2 text-center"
            style={{ left: `${n.x}%`, top: `${n.y}%` }}
            title={`${n.player.jersey ? `#${n.player.jersey} ` : ""}${n.player.name}`}
          >
            <div className="mx-auto flex h-6 w-6 items-center justify-center rounded-full border border-sky-200/80 bg-sky-400 text-[10px] font-bold text-slate-950 shadow">
              {n.player.jersey || "•"}
            </div>
            <div className="mt-0.5 max-w-[54px] truncate rounded bg-slate-950/75 px-1 text-[8px] font-medium text-sky-100">
              {n.player.name.split(" ").pop()}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function StatCompareRow({
  label,
  homeVal,
  awayVal,
  suffix = "",
}: {
  label: string;
  homeVal: number | null;
  awayVal: number | null;
  suffix?: string;
}) {
  if (homeVal === null && awayVal === null) return null;
  const hv = homeVal ?? 0;
  const av = awayVal ?? 0;
  const total = hv + av;
  const homePct = total > 0 ? (hv / total) * 100 : 50;
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px] tabular-nums">
        <span className="font-semibold text-emerald-400">
          {homeVal !== null ? `${hv}${suffix}` : "—"}
        </span>
        <span className="text-muted-foreground">{label}</span>
        <span className="font-semibold text-sky-400">
          {awayVal !== null ? `${av}${suffix}` : "—"}
        </span>
      </div>
      <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted/50">
        <div className="bg-emerald-400 transition-all" style={{ width: `${homePct}%` }} />
        <div className="bg-sky-400 transition-all" style={{ width: `${100 - homePct}%` }} />
      </div>
    </div>
  );
}

type Props = {
  lang: "en" | "hr";
  fixtures: Fixture[];
  entries: Entry[];
  loadingFixtures: boolean;
  onRefreshFixtures: () => void;
  onOpenFixture: (f: Fixture) => void;
  onFetchLive: (input?: {
    data?: { date?: string | undefined; leagueId?: number | undefined };
  }) => Promise<{ matches: LiveMatchSummary[]; updatedAt: string }>;
  onFetchDetail: (input: {
    data: { leagueId: number; eventId: string };
  }) => Promise<LiveMatchDetail>;
};

export function GoalPulseTab({
  lang,
  fixtures,
  entries,
  loadingFixtures,
  onRefreshFixtures,
  onOpenFixture,
  onFetchLive,
  onFetchDetail,
}: Props) {
  const hr = lang === "hr";
  const t = (en: string, h: string) => (hr ? h : en);

  const [view, setView] = useState<SubView>("schedule");
  const [leagueFilter, setLeagueFilter] = useState("all");
  const [dayMode, setDayMode] = useState<"today" | "7d">("7d");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [activeMarket, setActiveMarket] = useState<GoalPulseMarketId>("over15");
  const [lastRecalc, setLastRecalc] = useState(() => new Date());
  const [records, setRecords] = useState<GoalPulseRecord[]>(() =>
    typeof window === "undefined" ? [] : loadRecords(),
  );
  const [manualFT, setManualFT] = useState<Record<string, string>>({});
  const [manualHT, setManualHT] = useState<Record<string, string>>({});

  // Live Match Center state
  const [liveDate, setLiveDate] = useState(() => localDateOffset(0));
  const [liveMatches, setLiveMatches] = useState<LiveMatchSummary[]>([]);
  const [liveUpdatedAt, setLiveUpdatedAt] = useState("");
  const [liveLoading, setLiveLoading] = useState(false);
  const [autoLive, setAutoLive] = useState(true);
  const [alertsOn, setAlertsOn] = useState(true);
  const [selectedLive, setSelectedLive] = useState<LiveMatchSummary | null>(null);
  const [liveDetail, setLiveDetail] = useState<LiveMatchDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const prevLiveRef = useRef<LiveMatchSummary[]>([]);

  // Sync verified final scores automatically from History entries.
  useEffect(() => {
    const actualByMatch = new Map<string, string>();
    for (const e of entries) {
      if (e.matchId && e.actual) actualByMatch.set(e.matchId, e.actual);
    }
    if (!actualByMatch.size) return;
    setRecords((prev) => {
      let changed = false;
      const next = prev.map((r) => {
        const found = actualByMatch.get(r.fixtureId);
        if (found && r.actualFT !== found) {
          changed = true;
          return { ...r, actualFT: found };
        }
        return r;
      });
      if (changed) saveRecords(next);
      return changed ? next : prev;
    });
  }, [entries]);

  const evaluations = useMemo(
    () => fixtures.map((f) => evaluateGoalPulse(f)),
    [fixtures, lastRecalc],
  );

  const leagues = useMemo(
    () => [...new Set(evaluations.map((e) => e.league))].sort(),
    [evaluations],
  );

  const todayIso = localDateOffset(0);
  const filteredEvals = useMemo(() => {
    const q = search.trim().toLowerCase();
    return evaluations
      .filter((ev) => {
        if (leagueFilter !== "all" && ev.league !== leagueFilter) return false;
        if (dayMode === "today" && ev.kickoff.slice(0, 10) !== todayIso) return false;
        if (q && !`${ev.home} ${ev.away} ${ev.league}`.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => b.bestMarket.probability - a.bestMarket.probability);
  }, [dayMode, evaluations, leagueFilter, search, todayIso]);

  const activeEval = useMemo(() => {
    return (
      filteredEvals.find((x) => x.fixtureId === selectedId) ??
      evaluations.find((x) => x.fixtureId === selectedId) ??
      filteredEvals[0] ??
      evaluations[0] ??
      null
    );
  }, [evaluations, filteredEvals, selectedId]);

  const activeFixture = useMemo(
    () => fixtures.find((f) => f.id === activeEval?.fixtureId) ?? null,
    [activeEval, fixtures],
  );

  const topPickToday = useMemo(() => {
    const pool = [...evaluations].sort((a, b) => {
      const aO15 = a.markets.find((m) => m.id === "over15")?.probability ?? 0;
      const bO15 = b.markets.find((m) => m.id === "over15")?.probability ?? 0;
      return bO15 - aO15;
    });
    return pool[0] ?? null;
  }, [evaluations]);

  const refreshInfo = useMemo(() => nextDailyRefreshUtc(), [lastRecalc]);
  const hubRows = useMemo(() => computeGoalPulseHub(records), [records]);
  const leagueAnalytics = useMemo(
    () => buildGoalPulseLeagueAnalytics(evaluations, records),
    [evaluations, records],
  );

  const trackMatch = (ev: typeof activeEval) => {
    if (!ev) return;
    const marketMap = Object.fromEntries(ev.markets.map((m) => [m.id, m.probability])) as Record<
      GoalPulseMarketId,
      number
    >;
    const rec: GoalPulseRecord = {
      id: `${ev.fixtureId}-${Date.now()}`,
      fixtureId: ev.fixtureId,
      home: ev.home,
      away: ev.away,
      league: ev.league,
      kickoff: ev.kickoff,
      trackedAt: new Date().toISOString(),
      markets: marketMap,
    };
    setRecords((prev) => {
      const next = [rec, ...prev.filter((r) => r.fixtureId !== ev.fixtureId)].slice(0, 150);
      saveRecords(next);
      return next;
    });
    toast.success(
      t(
        "Match locked into your immutable AI Hub tracker (all 4 markets).",
        "Utakmica zaključana u nepromjenjivi AI Hub (sva 4 tržišta).",
      ),
    );
  };

  const gradeManual = (fixtureId: string) => {
    const ft = (manualFT[fixtureId] ?? "").trim();
    const ht = (manualHT[fixtureId] ?? "").trim();
    if (!/^\d+\s*[-–:]\s*\d+$/.test(ft)) {
      toast.error(t("Enter FT score like 2-1.", "Unesite konačni rezultat npr. 2-1."));
      return;
    }
    if (ht && !/^\d+\s*[-–:]\s*\d+$/.test(ht)) {
      toast.error(
        t("Enter HT score like 1-0 (or leave blank).", "Unesite rezultat poluvremena npr. 1-0."),
      );
      return;
    }
    const normFT = ft.replace(/\s*[-:]\s*/, "–");
    const normHT = ht ? ht.replace(/\s*[-:]\s*/, "–") : undefined;
    setRecords((prev) => {
      const next = prev.map((r) =>
        r.fixtureId === fixtureId
          ? { ...r, actualFT: normFT, ...(normHT ? { actualHT: normHT } : {}) }
          : r,
      );
      saveRecords(next);
      return next;
    });
    setManualFT((m) => ({ ...m, [fixtureId]: "" }));
    setManualHT((m) => ({ ...m, [fixtureId]: "" }));
    toast.success(t("Graded permanently in AI Hub.", "Trajno ocijenjeno u AI Hubu."));
  };

  const loadLive = useCallback(
    async (silent = false) => {
      if (!silent) setLiveLoading(true);
      try {
        const res = await onFetchLive({ data: { date: liveDate } });
        if (alertsOn && prevLiveRef.current.length && liveDate === localDateOffset(0)) {
          const diffs = parseLiveEventDiffs(prevLiveRef.current, res.matches);
          for (const d of diffs.slice(0, 3)) {
            toast.info(d.title, { description: d.detail });
          }
        }
        prevLiveRef.current = res.matches;
        setLiveMatches(res.matches);
        setLiveUpdatedAt(res.updatedAt);
        setSelectedLive((cur) => {
          if (cur && res.matches.some((m) => m.id === cur.id)) {
            return res.matches.find((m) => m.id === cur.id) ?? cur;
          }
          return res.matches.find((m) => m.status === "in") ?? res.matches[0] ?? null;
        });
      } catch {
        if (!silent) {
          toast.error(
            hr
              ? "ESPN rezultati uživo trenutno nisu dostupni."
              : "Could not reach live ESPN scores right now.",
          );
        }
      } finally {
        if (!silent) setLiveLoading(false);
      }
    },
    [alertsOn, hr, liveDate, onFetchLive],
  );

  // Load live scoreboard when visiting Live Match Center.
  useEffect(() => {
    if (view !== "live") return;
    void loadLive(false);
  }, [view, liveDate, loadLive]);

  // 30-second auto-refresh when Live Match Center is active.
  useEffect(() => {
    if (view !== "live" || !autoLive || liveDate !== localDateOffset(0)) return;
    const id = window.setInterval(() => void loadLive(true), 30_000);
    return () => window.clearInterval(id);
  }, [view, autoLive, liveDate, loadLive]);

  // Load detailed ESPN live stats, pitch formation lineups & goal timeline.
  useEffect(() => {
    if (view !== "live" || !selectedLive) return;
    let cancelled = false;
    setDetailLoading(true);
    onFetchDetail({
      data: { leagueId: selectedLive.leagueId, eventId: selectedLive.eventId },
    })
      .then((d) => {
        if (!cancelled) setLiveDetail(d);
      })
      .catch(() => {
        if (!cancelled) setLiveDetail(null);
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [view, selectedLive?.id, onFetchDetail]);

  const tierStyle = (tier: GoalPulseConfidence) =>
    tier === "high"
      ? "border-emerald-500/45 bg-emerald-500/15 text-emerald-400"
      : tier === "medium"
        ? "border-amber-400/40 bg-amber-400/15 text-amber-300"
        : "border-border bg-muted/40 text-muted-foreground";

  const renderBadge = (label: string, hit: boolean | undefined) => {
    if (hit === undefined) {
      return (
        <span className="inline-flex items-center rounded border border-border bg-muted/30 px-1.5 py-0.5 text-[10px] text-muted-foreground">
          {label}: —
        </span>
      );
    }
    return (
      <span
        className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
          hit
            ? "border-emerald-500/45 bg-emerald-500/15 text-emerald-400"
            : "border-rose-500/45 bg-rose-500/15 text-rose-400"
        }`}
      >
        {hit ? <CheckCircle2 size={10} /> : <XCircle size={10} />}
        {label}: {hit ? t("HIT", "DA") : t("MISS", "NE")}
      </span>
    );
  };

  const selectedMarketResult =
    activeEval?.markets.find((m) => m.id === activeMarket) ?? activeEval?.markets[0] ?? null;

  const isTracked = (id: string) => records.some((r) => r.fixtureId === id);

  const openInLive = (ev: { home: string; away: string }) => {
    setView("live");
    const match = liveMatches.find(
      (m) =>
        m.home.toLowerCase().includes(ev.home.toLowerCase().slice(0, 5)) &&
        m.away.toLowerCase().includes(ev.away.toLowerCase().slice(0, 5)),
    );
    if (match) setSelectedLive(match);
  };

  return (
    <section className="panel tab-panel space-y-5 p-4 sm:p-6" data-testid="goalpulse-panel">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="flex items-center gap-2 text-lg font-bold tracking-tight">
              <span className="heading-icon">
                <Target size={18} />
              </span>
              GoalPulse
            </h2>
            <span className="rounded-md border border-emerald-500/40 bg-emerald-500/12 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-400">
              {t("Full Pro Unlocked · 100% Free", "Puni Pro otključan · 100% besplatno")}
            </span>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
            {t(
              "Transparent fixed-weight Poisson goals engine (zero black box, zero ads, zero bookmaker links). Covers Over 1.5, Over 2.5, BTTS & 1H Over 0.5 with live ESPN scores, stats, pitch lineups & immutable AI Hub grading.",
              "Transparentni Poissonov model golova fiksnih težina (bez crne kutije, bez reklama i bez poveznica na kladionice). Pokriva Više 1,5, Više 2,5, BTTS i 1. pol. Više 0,5 uz live ESPN rezultate, statistiku, grafičke postave i nepromjenjivi AI Hub.",
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start shrink-0">
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background/60 px-2.5 py-1.5 text-[11px] text-muted-foreground">
            <Clock size={12} className="text-primary" />
            {t("Next run:", "Slj. osvj.:")} {refreshInfo.labelUtc} ({refreshInfo.labelZagreb})
          </span>
          <button
            className="subtle-button"
            disabled={loadingFixtures}
            onClick={() => {
              setLastRecalc(new Date());
              onRefreshFixtures();
            }}
          >
            <RefreshCw size={14} className={loadingFixtures ? "animate-spin" : ""} />
            {loadingFixtures ? t("Updating…", "Osvježavam…") : t("Recalculate", "Preračunaj")}
          </button>
        </div>
      </div>

      {/* Transparency banner */}
      <div className="flex items-start gap-2.5 rounded-xl border border-border bg-background/50 p-3.5 text-xs text-muted-foreground">
        <ShieldCheck size={16} className="mt-0.5 shrink-0 text-emerald-400" />
        <p className="leading-relaxed">
          {t(
            "Model honesty: lineups, injuries, weather, and referee are displayed as context ONLY — they never alter the fixed mathematical weights. No app can guarantee football wins; every graded hit and miss stays permanently visible in AI Hub.",
            "Iskrenost modela: postave, ozljede, vrijeme i sudac prikazuju se ISKLJUČIVO kao kontekst — nikada ne mijenjaju fiksne matematičke težine. Nijedna aplikacija ne može jamčiti dobitak; svaki pogodak i promašaj ostaje trajno vidljiv u AI Hubu.",
          )}
        </p>
      </div>

      {/* 5 Sub-views */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 rounded-lg border border-border bg-background/70 p-1">
          {(
            [
              {
                id: "schedule",
                icon: CalendarDays,
                label: t(`Schedule (${evaluations.length})`, `Raspored (${evaluations.length})`),
              },
              {
                id: "live",
                icon: Radio,
                label: t("Live Match Center", "Uživo i postave"),
              },
              {
                id: "leagues",
                icon: BarChart3,
                label: t("League Analytics", "Statistika liga"),
              },
              {
                id: "hub",
                icon: Trophy,
                label: t(`AI Hub (${records.length})`, `AI Hub (${records.length})`),
              },
              {
                id: "formula",
                icon: BookOpen,
                label: t("Formula", "Formula"),
              },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                onClick={() => setView(item.id)}
                className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition ${
                  view === item.id
                    ? "bg-primary/15 text-primary"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <Icon size={13} />
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>

        {view === "schedule" && (
          <div className="flex flex-wrap items-center gap-1.5">
            {(["today", "7d"] as const).map((dm) => (
              <button
                key={dm}
                onClick={() => setDayMode(dm)}
                className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition ${
                  dayMode === dm
                    ? "border-primary/45 bg-primary/15 text-primary"
                    : "border-border text-muted-foreground hover:text-foreground"
                }`}
              >
                {dm === "today" ? t("Today", "Danas") : t("7-Day Slate", "7 dana")}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* VIEW 1: SCHEDULE & 4 TARGETED MARKETS */}
      {view === "schedule" &&
        (!evaluations.length ? (
          <div className="rounded-xl border border-dashed border-border p-8 text-center">
            <Target size={26} className="mx-auto mb-2 text-muted-foreground" />
            <h3 className="text-sm font-semibold">
              {loadingFixtures
                ? t("Loading 7-day ESPN schedule…", "Učitavam 7-dnevni ESPN raspored…")
                : t("No fixtures loaded yet.", "Još nema učitanih utakmica.")}
            </h3>
            <p className="mt-1 text-xs text-muted-foreground">
              {t(
                "Click Recalculate to load upcoming ESPN leagues with odds, records, form, and H2H.",
                "Klikni Preračunaj za učitavanje nadolazećih ESPN liga s kvotama, učinkom, formom i H2H.",
              )}
            </p>
            <button
              className="primary-button mt-4"
              onClick={onRefreshFixtures}
              disabled={loadingFixtures}
            >
              <RefreshCw size={14} className={loadingFixtures ? "animate-spin" : ""} />
              {t("Load 7-day matches", "Učitaj 7-dnevne utakmice")}
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Top daily pick highlight */}
            {topPickToday && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/35 bg-gradient-to-r from-emerald-500/12 via-background to-background p-3.5 text-xs">
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-400">
                    {t(
                      "Highest-Confidence Daily Pick (O1.5)",
                      "Najpouzdaniji dnevni tip (Više 1,5)",
                    )}
                  </span>
                  <div className="mt-0.5 text-sm font-bold text-foreground">
                    {topPickToday.home} – {topPickToday.away}{" "}
                    <span className="font-normal text-muted-foreground">
                      · {topPickToday.league} · {fmtKickoff(topPickToday.kickoff)}
                    </span>
                  </div>
                </div>
                <button
                  onClick={() => setSelectedId(topPickToday.fixtureId)}
                  className="inline-flex items-center gap-2 rounded-lg border border-emerald-500/45 bg-emerald-500/15 px-3 py-1.5 font-bold text-emerald-400 hover:bg-emerald-500/25"
                >
                  O1.5 ·{" "}
                  {pct(topPickToday.markets.find((m) => m.id === "over15")?.probability ?? 0)}
                  <ArrowRight size={13} />
                </button>
              </div>
            )}

            <div className="grid gap-5 lg:grid-cols-[330px_1fr]">
              {/* Left fixture list */}
              <div className="space-y-2.5">
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <Search
                      size={14}
                      className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
                    />
                    <input
                      type="search"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder={t("Search team…", "Traži klub…")}
                      className="w-full rounded-lg border border-border bg-background/70 py-1.5 pl-9 pr-3 text-xs outline-none focus:border-primary/50"
                    />
                  </div>
                  <select
                    value={leagueFilter}
                    onChange={(e) => setLeagueFilter(e.target.value)}
                    aria-label={t("Filter league", "Filtriraj ligu")}
                    className="max-w-[130px] rounded-lg border border-border bg-background/70 px-2 py-1.5 text-[11px] outline-none focus:border-primary/50"
                  >
                    <option value="all">{t("All leagues", "Sve lige")}</option>
                    {leagues.map((lg) => (
                      <option key={lg} value={lg}>
                        {lg}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="max-h-[650px] space-y-2 overflow-y-auto pr-1">
                  {filteredEvals.map((ev) => {
                    const active = activeEval?.fixtureId === ev.fixtureId;
                    return (
                      <button
                        key={ev.fixtureId}
                        onClick={() => setSelectedId(ev.fixtureId)}
                        className={`w-full rounded-xl border p-3 text-left transition ${
                          active
                            ? "border-primary/55 bg-primary/10"
                            : "border-border bg-background/40 hover:border-primary/35"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
                          <span className="truncate">
                            {ev.league} · {fmtKickoff(ev.kickoff)}
                          </span>
                          <span className="font-mono text-primary">
                            λ {ev.lambdaTotal.toFixed(2)}
                          </span>
                        </div>
                        <div className="mt-1 text-xs font-semibold text-foreground">
                          {ev.home} – {ev.away}
                        </div>
                        <div className="mt-2 grid grid-cols-4 gap-1 text-center text-[10px] tabular-nums">
                          {ev.markets.map((m) => (
                            <span
                              key={m.id}
                              className={`flex flex-col rounded border px-1 py-0.5 leading-tight ${
                                m.recommended
                                  ? "border-emerald-500/40 bg-emerald-500/12 text-emerald-400"
                                  : "border-border/70 bg-background/60 text-muted-foreground"
                              }`}
                            >
                              <span className="text-[8.5px] opacity-80">
                                {m.id === "htOver05" ? "1H 0.5" : m.short}
                              </span>
                              <span className="font-bold">{pct(m.probability)}</span>
                            </span>
                          ))}
                        </div>
                      </button>
                    );
                  })}
                  {!filteredEvals.length && (
                    <div className="rounded-lg border border-dashed border-border p-5 text-center text-xs text-muted-foreground">
                      {t("No matches match this filter.", "Nema utakmica za ovaj filtar.")}
                    </div>
                  )}
                </div>
              </div>

              {/* Right: 4 markets + transparent 7-factor weight breakdown */}
              {activeEval && (
                <div className="space-y-4">
                  <div className="rounded-xl border border-primary/30 bg-gradient-to-br from-primary/8 via-background to-background p-4 sm:p-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                          <span>{activeEval.league}</span>
                          <span>·</span>
                          <span>{fmtKickoff(activeEval.kickoff)}</span>
                          <span className="rounded border border-border bg-background/70 px-1.5 py-0.5 font-mono text-[10px] text-foreground">
                            xG λ {activeEval.lambdaHome.toFixed(2)} –{" "}
                            {activeEval.lambdaAway.toFixed(2)}
                          </span>
                          <span className="rounded border border-emerald-500/35 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] text-emerald-400">
                            {activeEval.noArbitrageOk ? "✓ " : ""}O3.5{" "}
                            {pct(activeEval.over35TailProb)} · Top-4{" "}
                            {pct(activeEval.top4ClusterProb)}
                          </span>
                        </div>
                        <h3 className="mt-1 text-lg font-bold tracking-tight">
                          {activeEval.home}{" "}
                          <span className="font-normal text-muted-foreground">vs</span>{" "}
                          {activeEval.away}
                        </h3>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          className="primary-button text-xs"
                          onClick={() => trackMatch(activeEval)}
                        >
                          <CheckCircle2 size={13} />
                          {isTracked(activeEval.fixtureId)
                            ? t("Tracked in AI Hub", "U AI Hubu")
                            : t("Track in AI Hub", "Prati u AI Hubu")}
                        </button>
                        {activeFixture && (
                          <button
                            className="subtle-button text-xs"
                            onClick={() => onOpenFixture(activeFixture)}
                          >
                            {t("Calculator", "Kalkulator")}
                            <ArrowRight size={12} />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* 4 targeted market selector cards */}
                    <div className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
                      {activeEval.markets.map((m) => (
                        <button
                          key={m.id}
                          onClick={() => setActiveMarket(m.id)}
                          className={`rounded-xl border p-3 text-left transition ${
                            activeMarket === m.id
                              ? "border-primary bg-primary/12"
                              : "border-border bg-background/55 hover:border-primary/40"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                            <span>{m.short}</span>
                            <span
                              className={`rounded border px-1 py-0.5 text-[9px] ${tierStyle(m.confidenceTier)}`}
                            >
                              {m.confidenceTier}
                            </span>
                          </div>
                          <div className="mt-1 text-2xl font-bold tabular-nums text-foreground">
                            {pct(m.probability)}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            {hr ? m.labelHr : m.labelEn}
                          </div>
                        </button>
                      ))}
                    </div>

                    {/* Transparent 7-factor fixed-weight breakdown */}
                    {selectedMarketResult && (
                      <div className="mt-4 rounded-xl border border-border bg-background/60 p-3.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-2">
                          <div>
                            <h4 className="text-xs font-bold">
                              {t("Exact Formula Breakdown:", "Točan raspis formule:")}{" "}
                              <span className="text-primary">
                                {hr ? selectedMarketResult.labelHr : selectedMarketResult.labelEn}
                              </span>
                            </h4>
                            <p className="text-[10px] text-muted-foreground">
                              {t(
                                `Base Poisson: ${pct(selectedMarketResult.poissonBase)} · Active fixed weight: ${Math.round(selectedMarketResult.activeWeightRatio * 100)}% (unavailable pre-match factors redistributed proportionally)`,
                                `Osnovni Poisson: ${pct(selectedMarketResult.poissonBase)} · Aktivna težina: ${Math.round(selectedMarketResult.activeWeightRatio * 100)}% (nedostupni faktori proporcionalno preraspodijeljeni)`,
                              )}
                            </p>
                          </div>
                          <span className="rounded-md border border-primary/40 bg-primary/15 px-2 py-0.5 font-mono text-xs font-bold text-primary">
                            = {pct(selectedMarketResult.probability)}
                          </span>
                        </div>

                        <div className="mt-3 space-y-2.5">
                          {selectedMarketResult.factors.map((f) => {
                            const lbl = FACTOR_LABELS[f.id];
                            return (
                              <div key={f.id} className="space-y-1">
                                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                  <div className="flex items-center gap-1.5">
                                    <span
                                      className={
                                        f.available
                                          ? "font-medium text-foreground"
                                          : "text-muted-foreground line-through"
                                      }
                                    >
                                      {hr ? lbl.hr : lbl.en}
                                    </span>
                                    <span className="rounded bg-muted/60 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                                      {f.rawValue}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-2 font-mono text-[10px] tabular-nums">
                                    <span className="text-muted-foreground">
                                      w={Math.round(f.fixedWeight * 100)}%
                                      {f.available && f.effectiveWeight !== f.fixedWeight
                                        ? `→${Math.round(f.effectiveWeight * 100)}%`
                                        : ""}
                                    </span>
                                    <span
                                      className={
                                        f.available ? "text-foreground" : "text-muted-foreground"
                                      }
                                    >
                                      {f.available ? pct(f.factorProb) : "—"}
                                    </span>
                                    <span className="w-11 text-right font-semibold text-primary">
                                      {f.available
                                        ? `+${(f.contribution * 100).toFixed(1)}%`
                                        : "0%"}
                                    </span>
                                  </div>
                                </div>
                                <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted/40">
                                  <div
                                    className={`h-full transition-all ${
                                      f.available ? "bg-primary/80" : "bg-muted"
                                    }`}
                                    style={{ width: `${f.available ? f.factorProb * 100 : 0}%` }}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Strictly separated Match Context */}
                    <div className="mt-4 rounded-xl border border-amber-400/25 bg-amber-400/5 p-3.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 font-semibold text-amber-300">
                          <Info size={13} />
                          {t(
                            "Match Context (Does NOT alter probabilities)",
                            "Kontekst utakmice (NE mijenja vjerojatnosti)",
                          )}
                        </span>
                        <button
                          onClick={() => openInLive(activeEval)}
                          className="text-[11px] font-medium text-primary hover:underline"
                        >
                          {t(
                            "Check live lineups & stats →",
                            "Provjeri postave i live statistiku →",
                          )}
                        </button>
                      </div>
                      <p className="mt-1 text-[11px] text-muted-foreground">
                        {hr ? activeEval.contextOnly.noteHr : activeEval.contextOnly.noteEn}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-2 text-[11px]">
                        {activeEval.contextOnly.homeForm && (
                          <span className="rounded border border-border bg-background/60 px-2 py-0.5">
                            {activeEval.home}: {activeEval.contextOnly.homeForm}
                          </span>
                        )}
                        {activeEval.contextOnly.awayForm && (
                          <span className="rounded border border-border bg-background/60 px-2 py-0.5">
                            {activeEval.away}: {activeEval.contextOnly.awayForm}
                          </span>
                        )}
                        {activeEval.contextOnly.h2h && (
                          <span className="rounded border border-border bg-background/60 px-2 py-0.5">
                            H2H: {activeEval.contextOnly.h2h}
                          </span>
                        )}
                        <span className="rounded border border-border bg-background/60 px-2 py-0.5 font-mono">
                          {t("Unified O3.5 Heavy-Tail", "Jedinstveni O3.5 rep")}:{" "}
                          {pct(activeEval.over35TailProb)}
                          {activeEval.heavyTailAlert
                            ? ` (${t("High shootout tail", "Pojačan rep 3.5+")})`
                            : ""}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        ))}

      {/* VIEW 2: LIVE MATCH CENTER (Stats, Pitch Formation, Goal Timing, Alerts) */}
      {view === "live" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-background/50 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="date"
                value={liveDate}
                onChange={(e) => setLiveDate(e.target.value)}
                aria-label={t("Live date", "Datum utakmica")}
                className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs outline-none focus:border-primary/50"
              />
              <button
                className="subtle-button px-2.5 py-1.5 text-xs"
                onClick={() => setLiveDate(localDateOffset(-1))}
              >
                {t("Yesterday (FT lineups)", "Jučer (postave)")}
              </button>
              <button
                className="subtle-button px-2.5 py-1.5 text-xs"
                onClick={() => setLiveDate(localDateOffset(0))}
              >
                {t("Today", "Danas")}
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => setAlertsOn((v) => !v)}
                className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium inline-flex items-center gap-1.5 ${
                  alertsOn
                    ? "border-emerald-500/45 bg-emerald-500/12 text-emerald-400"
                    : "border-border text-muted-foreground"
                }`}
              >
                {alertsOn ? <Bell size={13} /> : <BellOff size={13} />}
                {alertsOn
                  ? t("Goal alerts ON", "Obavijesti UKLJ.")
                  : t("Alerts OFF", "Obavijesti ISKLJ.")}
              </button>
              <button
                onClick={() => setAutoLive((v) => !v)}
                className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium inline-flex items-center gap-1.5 ${
                  autoLive
                    ? "border-primary/45 bg-primary/12 text-primary"
                    : "border-border text-muted-foreground"
                }`}
              >
                <Activity size={13} />
                {autoLive ? "Auto 30s" : t("Paused", "Pauza")}
              </button>
              <button
                className="subtle-button px-2.5 py-1.5 text-xs"
                onClick={() => void loadLive(false)}
                disabled={liveLoading}
              >
                <RefreshCw size={13} className={liveLoading ? "animate-spin" : ""} />
                {t("Refresh", "Osvježi")}
              </button>
            </div>
          </div>

          {liveLoading && !liveMatches.length ? (
            <div className="flex items-center justify-center gap-2 rounded-xl border border-border p-10 text-xs text-muted-foreground">
              <Loader2 size={16} className="animate-spin" />
              {t("Loading live ESPN scoreboard…", "Učitavam ESPN rezultate uživo…")}
            </div>
          ) : !liveMatches.length ? (
            <div className="rounded-xl border border-dashed border-border p-8 text-center text-xs text-muted-foreground">
              {t(
                "No matches on ESPN for this date across covered leagues. Try Yesterday to inspect completed pitch lineups & stats!",
                "Nema utakmica na ESPN-u za ovaj datum. Klikni Jučer za pregled završenih postava i statistika!",
              )}
            </div>
          ) : (
            <div className="grid gap-5 lg:grid-cols-[310px_1fr]">
              {/* Live matches list */}
              <div className="max-h-[680px] space-y-2 overflow-y-auto pr-1">
                {liveMatches.map((m) => {
                  const active = selectedLive?.id === m.id;
                  return (
                    <button
                      key={m.id}
                      onClick={() => setSelectedLive(m)}
                      className={`w-full rounded-xl border p-3 text-left transition ${
                        active
                          ? "border-primary/55 bg-primary/10"
                          : "border-border bg-background/40 hover:border-primary/35"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[10px]">
                        <span className="truncate text-muted-foreground">{m.league}</span>
                        <span
                          className={`rounded px-1.5 py-0.5 font-semibold ${
                            m.status === "in"
                              ? "bg-rose-500/20 text-rose-400"
                              : m.status === "post"
                                ? "bg-muted/60 text-muted-foreground"
                                : "bg-primary/12 text-primary"
                          }`}
                        >
                          {m.status === "in"
                            ? `● ${m.clock || "LIVE"}`
                            : m.status === "post"
                              ? "FT"
                              : fmtKickoff(m.kickoff)}
                        </span>
                      </div>
                      <div className="mt-1.5 space-y-0.5 text-xs font-semibold">
                        <div className="flex justify-between">
                          <span className="truncate pr-2">{m.home}</span>
                          <span className="font-mono">
                            {m.status === "pre" ? "—" : m.homeScore}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="truncate pr-2">{m.away}</span>
                          <span className="font-mono">
                            {m.status === "pre" ? "—" : m.awayScore}
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Live Match Detail */}
              {selectedLive && (
                <div className="space-y-4">
                  <div className="rounded-xl border border-border bg-background/60 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                      <span>
                        {selectedLive.league}
                        {liveDetail?.venue || selectedLive.venue
                          ? ` · ${liveDetail?.venue || selectedLive.venue}`
                          : ""}
                      </span>
                      <span className="font-mono">
                        {liveUpdatedAt ? fmtKickoff(liveUpdatedAt) : ""}
                      </span>
                    </div>
                    <div className="mt-3 grid grid-cols-[1fr_auto_1fr] items-center gap-3 text-center">
                      <div className="text-sm sm:text-base font-bold">{selectedLive.home}</div>
                      <div className="rounded-xl border border-border bg-background px-4 py-1.5 font-mono text-2xl font-bold tabular-nums">
                        {selectedLive.status === "pre"
                          ? "vs"
                          : `${selectedLive.homeScore} : ${selectedLive.awayScore}`}
                      </div>
                      <div className="text-sm sm:text-base font-bold">{selectedLive.away}</div>
                    </div>
                    <div className="mt-1.5 text-center text-[11px] font-medium text-primary">
                      {selectedLive.status === "in"
                        ? `${selectedLive.clock || "LIVE"} · ${selectedLive.statusText}`
                        : selectedLive.statusText}
                    </div>
                    {liveDetail?.officials && liveDetail.officials.length > 0 && (
                      <div className="mt-2 text-center text-[10px] text-muted-foreground">
                        {t("Referee:", "Sudac:")} {liveDetail.officials.join(", ")}
                      </div>
                    )}
                  </div>

                  {detailLoading ? (
                    <div className="flex items-center justify-center gap-2 rounded-xl border border-border p-8 text-xs text-muted-foreground">
                      <Loader2 size={15} className="animate-spin" />
                      {t("Loading lineups & match stats…", "Učitavam postave i statistiku…")}
                    </div>
                  ) : (
                    <>
                      {/* Graphical pitch formation */}
                      <div className="rounded-xl border border-border bg-background/50 p-4">
                        <h4 className="mb-3 text-xs font-bold uppercase tracking-wider text-muted-foreground">
                          {t(
                            "Pitch Lineups & Formations (Context Only)",
                            "Grafički prikaz postava (samo kontekst)",
                          )}
                        </h4>
                        <PitchFormation
                          home={liveDetail?.homeLineup ?? null}
                          away={liveDetail?.awayLineup ?? null}
                          lang={lang}
                        />
                      </div>

                      {/* Live stats comparison */}
                      <div className="rounded-xl border border-border bg-background/50 p-4 space-y-3">
                        <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                          {t("Match Statistics", "Statistika utakmice")}
                        </h4>
                        {liveDetail?.homeStats && liveDetail?.awayStats ? (
                          <div className="space-y-2.5">
                            {(
                              [
                                {
                                  label: t("Possession", "Posjed"),
                                  key: "possessionPct",
                                  suffix: "%",
                                },
                                { label: t("Total shots", "Ukupno udaraca"), key: "totalShots" },
                                {
                                  label: t("Shots on target", "Udarci u okvir"),
                                  key: "shotsOnTarget",
                                },
                                { label: t("Corners", "Korneri"), key: "wonCorners" },
                                { label: t("Fouls", "Prekršaji"), key: "foulsCommitted" },
                                { label: t("Yellow cards", "Žuti kartoni"), key: "yellowCards" },
                                { label: t("Red cards", "Crveni kartoni"), key: "redCards" },
                                { label: t("Saves", "Obrane"), key: "saves" },
                                {
                                  label: t("Accurate passes", "Točna dodavanja"),
                                  key: "accuratePasses",
                                },
                              ] as Array<{
                                label: string;
                                key: keyof LiveTeamStats;
                                suffix?: string;
                              }>
                            ).map((row) => (
                              <StatCompareRow
                                key={row.key}
                                label={row.label}
                                homeVal={
                                  typeof liveDetail.homeStats?.[row.key] === "number"
                                    ? (liveDetail.homeStats[row.key] as number)
                                    : null
                                }
                                awayVal={
                                  typeof liveDetail.awayStats?.[row.key] === "number"
                                    ? (liveDetail.awayStats[row.key] as number)
                                    : null
                                }
                                {...(row.suffix ? { suffix: row.suffix } : {})}
                              />
                            ))}
                          </div>
                        ) : (
                          <p className="text-xs text-muted-foreground">
                            {t(
                              "Live match stats appear once the game kicks off (or on Yesterday's completed matches).",
                              "Statistika uživo pojavljuje se čim utakmica počne (ili na jučerašnjim završenim utakmicama).",
                            )}
                          </p>
                        )}
                      </div>

                      {/* Goal Timing Distribution + Key Events */}
                      {liveDetail &&
                        (liveDetail.events.length > 0 ||
                          liveDetail.goalBuckets.some((b) => b.count > 0)) && (
                          <div className="grid gap-4 md:grid-cols-2">
                            <div className="rounded-xl border border-border bg-background/50 p-4">
                              <h4 className="mb-3 text-xs font-bold uppercase tracking-wider text-muted-foreground">
                                {t("Goal Timing Distribution", "Kada padaju golovi")}
                              </h4>
                              <div className="grid grid-cols-6 gap-2 items-end h-24">
                                {liveDetail.goalBuckets.map((b) => {
                                  const maxC = Math.max(
                                    1,
                                    ...liveDetail.goalBuckets.map((x) => x.count),
                                  );
                                  return (
                                    <div key={b.label} className="flex flex-col items-center gap-1">
                                      <span className="font-mono text-[10px] font-bold text-primary">
                                        {b.count}
                                      </span>
                                      <div className="w-full h-14 rounded bg-muted/40 flex items-end overflow-hidden">
                                        <div
                                          className="w-full bg-emerald-400 transition-all"
                                          style={{ height: `${(b.count / maxC) * 100}%` }}
                                        />
                                      </div>
                                      <span className="text-[9px] text-muted-foreground whitespace-nowrap">
                                        {b.label}
                                      </span>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>

                            <div className="rounded-xl border border-border bg-background/50 p-4">
                              <h4 className="mb-2 text-xs font-bold uppercase tracking-wider text-muted-foreground">
                                {t("Key Events", "Ključni događaji")}
                              </h4>
                              <div className="max-h-40 space-y-1.5 overflow-y-auto pr-1 text-[11px]">
                                {liveDetail.events
                                  .filter(
                                    (e) =>
                                      e.scoringPlay ||
                                      /card|half|kickoff|end|penalty/i.test(e.type),
                                  )
                                  .slice(0, 15)
                                  .map((e, i) => (
                                    <div
                                      key={`${e.minute}-${i}`}
                                      className={`rounded-md border px-2 py-1 ${
                                        e.scoringPlay
                                          ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                                          : "border-border/60 bg-background/60 text-muted-foreground"
                                      }`}
                                    >
                                      <span className="mr-1.5 font-mono font-bold">
                                        {e.minute || "—"}
                                      </span>
                                      <span>{e.text || e.type}</span>
                                    </div>
                                  ))}
                              </div>
                            </div>
                          </div>
                        )}
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* VIEW 3: LEAGUE ANALYTICS */}
      {view === "leagues" && (
        <div className="space-y-4">
          <div>
            <h3 className="text-sm font-semibold">
              {t("League Analytics (All Pro Stats Free)", "Statistika po ligama (sve besplatno)")}
            </h3>
            <p className="text-xs text-muted-foreground">
              {t(
                "Average expected goals (λ), projected market hit probabilities, and your graded AI Hub accuracy by competition.",
                "Prosječni očekivani golovi (λ), projicirane vjerojatnosti tržišta i ocijenjena uspješnost AI Huba po ligi.",
              )}
            </p>
          </div>
          {!leagueAnalytics.length ? (
            <div className="rounded-xl border border-dashed border-border p-8 text-center text-xs text-muted-foreground">
              {t(
                "Load fixtures in Schedule to populate league analytics.",
                "Učitaj utakmice u Rasporedu za statistiku po ligama.",
              )}
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border bg-background/70 text-[10px] uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="px-3.5 py-2.5">{t("League", "Liga")}</th>
                    <th className="px-3 py-2.5 text-right">{t("Matches", "Utak.")}</th>
                    <th className="px-3 py-2.5 text-right">Avg λ</th>
                    <th className="px-3 py-2.5 text-right">O1.5</th>
                    <th className="px-3 py-2.5 text-right">O2.5</th>
                    <th className="px-3 py-2.5 text-right">BTTS</th>
                    <th className="px-3 py-2.5 text-right">1H O0.5</th>
                    <th className="px-3.5 py-2.5 text-right">{t("AI Hub", "AI Hub")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {leagueAnalytics.map((row) => (
                    <tr key={row.league}>
                      <td className="px-3.5 py-2.5 font-medium">{row.league}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{row.matches}</td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-primary">
                        {row.avgLambda.toFixed(2)}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{row.avgOver15}%</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{row.avgOver25}%</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{row.avgBtts}%</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{row.avgHtOver05}%</td>
                      <td className="px-3.5 py-2.5 text-right tabular-nums">
                        {row.gradedCount
                          ? `${row.hitRate}% (${row.gradedHits}/${row.gradedCount})`
                          : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* VIEW 4: IMMUTABLE AI HUB */}
      {view === "hub" && (
        <div className="space-y-4">
          <div>
            <h3 className="text-sm font-semibold">
              {t(
                "AI Hub — Immutable Public Accuracy Log",
                "AI Hub — nepromjenjiva evidencija pogodaka",
              )}
            </h3>
            <p className="text-xs text-muted-foreground">
              {t(
                "Every tracked match records all 4 markets permanently (no delete button). Enter final FT score (+ optional HT score to grade 1H Over 0.5).",
                "Svaka praćena utakmica trajno sprema sva 4 tržišta (bez gumba za brisanje). Unesite FT rezultat (+ po želji HT rezultat za ocjenu 1. pol. Više 0,5).",
              )}
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {hubRows.map((row) => (
              <div key={row.id} className="rounded-xl border border-border bg-background/55 p-3.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  {row.short} · {hr ? row.labelHr : row.labelEn}
                </div>
                <div className="mt-1 text-2xl font-bold tabular-nums text-primary">
                  {row.graded ? `${row.hitRate}%` : "—"}
                </div>
                <div className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
                  {row.hits}/{row.graded} {t("graded", "ocijenjeno")}
                  {row.graded ? ` · Brier ${row.avgBrier.toFixed(3)}` : ""}
                </div>
              </div>
            ))}
          </div>

          {!records.length ? (
            <div className="rounded-xl border border-dashed border-border p-8 text-center text-xs text-muted-foreground">
              {t(
                "Track any match from Schedule & 4 Markets to build your permanent AI Hub accuracy record.",
                "Klikni Prati u AI Hubu na bilo kojoj utakmici za početak trajne provjere točnosti.",
              )}
            </div>
          ) : (
            <div className="space-y-2">
              {records.map((r) => {
                const g = gradeGoalPulseRecord(r);
                const fullyGraded = Boolean(r.actualFT && r.actualHT);
                return (
                  <div
                    key={r.fixtureId}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-background/45 px-3.5 py-3 text-xs"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="font-semibold">
                        {r.home} – {r.away}{" "}
                        <span className="font-normal text-muted-foreground">· {r.league}</span>
                      </div>
                      <div className="text-[11px] tabular-nums text-muted-foreground">
                        O1.5 {pct(r.markets.over15)} · O2.5 {pct(r.markets.over25)} · BTTS{" "}
                        {pct(r.markets.btts)} · 1H O0.5 {pct(r.markets.htOver05)}
                      </div>
                      {(r.actualFT || r.actualHT) && (
                        <div className="flex flex-wrap gap-1.5 pt-0.5">
                          {renderBadge("O1.5", g.over15)}
                          {renderBadge("O2.5", g.over25)}
                          {renderBadge("BTTS", g.btts)}
                          {renderBadge("1H O0.5", g.htOver05)}
                        </div>
                      )}
                    </div>

                    {fullyGraded ? (
                      <div className="text-right font-mono text-xs font-semibold">
                        <div>FT {r.actualFT}</div>
                        <div className="text-[10px] text-muted-foreground">HT {r.actualHT}</div>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <input
                          type="text"
                          placeholder="FT 2-1"
                          value={manualFT[r.fixtureId] ?? r.actualFT ?? ""}
                          onChange={(e) =>
                            setManualFT((m) => ({ ...m, [r.fixtureId]: e.target.value }))
                          }
                          className="w-16 rounded-md border border-border bg-background px-2 py-1 text-center font-mono text-[11px] outline-none focus:border-primary/50"
                        />
                        <input
                          type="text"
                          placeholder="HT 1-0"
                          value={manualHT[r.fixtureId] ?? r.actualHT ?? ""}
                          onChange={(e) =>
                            setManualHT((m) => ({ ...m, [r.fixtureId]: e.target.value }))
                          }
                          className="w-16 rounded-md border border-border bg-background px-2 py-1 text-center font-mono text-[11px] outline-none focus:border-primary/50"
                        />
                        <button
                          className="subtle-button px-2.5 py-1 text-[11px]"
                          onClick={() => gradeManual(r.fixtureId)}
                        >
                          {t("Grade", "Ocijeni")}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* VIEW 5: TRANSPARENT FORMULA & METHODOLOGY */}
      {view === "formula" && (
        <div className="space-y-4 text-xs">
          <div className="rounded-xl border border-border bg-background/55 p-4 space-y-2">
            <h3 className="text-sm font-bold">
              {t(
                "Public Fixed-Weight Poisson Formula (No Black Box)",
                "Javna Poissonova formula s fiksnim težinama",
              )}
            </h3>
            <p className="leading-relaxed text-muted-foreground">
              {t(
                "For every match, GoalPulse computes base goal expectations λ_home and λ_away, derives exact Poisson probabilities P(total ≥ 2), P(total ≥ 3), P(home ≥ 1 ∧ away ≥ 1), and P(1H ≥ 1 with 0.45×λ_total), then blends up to 7 fixed factors below.",
                "Za svaku utakmicu GoalPulse računa očekivane golove λ_domaćin i λ_gost, izvodi točne Poisson vjerojatnosti za Više 1,5, Više 2,5, BTTS i 1. pol. Više 0,5 (uz udio 0,45×λ_ukupno), a zatim spaja do 7 fiksnih faktora.",
              )}
            </p>
            <div className="rounded-lg bg-muted/40 p-2.5 font-mono text-[11px] text-primary">
              P_final(market) = Σ (w_i_effective × P_factor_i), where Σ w_i = 1.00
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border bg-background/70 text-[10px] uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="px-3.5 py-2.5">{t("Factor", "Faktor")}</th>
                  <th className="px-3 py-2.5 text-right">O1.5</th>
                  <th className="px-3 py-2.5 text-right">O2.5</th>
                  <th className="px-3 py-2.5 text-right">BTTS</th>
                  <th className="px-3.5 py-2.5 text-right">1H O0.5</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {(Object.keys(FACTOR_LABELS) as GoalPulseFactorId[]).map((fid) => (
                  <tr key={fid}>
                    <td className="px-3.5 py-2.5">
                      <div className="font-medium">
                        {hr ? FACTOR_LABELS[fid].hr : FACTOR_LABELS[fid].en}
                      </div>
                      <div className="text-[10px] text-muted-foreground">
                        {hr ? FACTOR_LABELS[fid].descHr : FACTOR_LABELS[fid].descEn}
                      </div>
                    </td>
                    {(["over15", "over25", "btts", "htOver05"] as GoalPulseMarketId[]).map(
                      (mid) => (
                        <td key={mid} className="px-3 py-2.5 text-right font-mono tabular-nums">
                          {Math.round(GOALPULSE_WEIGHTS[mid][fid] * 100)}%
                        </td>
                      ),
                    )}
                  </tr>
                ))}
                <tr className="bg-primary/8 font-bold">
                  <td className="px-3.5 py-2">{t("Total Weight", "Ukupna težina")}</td>
                  <td className="px-3 py-2 text-right font-mono">100%</td>
                  <td className="px-3 py-2 text-right font-mono">100%</td>
                  <td className="px-3 py-2 text-right font-mono">100%</td>
                  <td className="px-3.5 py-2 text-right font-mono">100%</td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <div className="rounded-xl border border-border bg-background/50 p-4 space-y-1.5">
              <div className="font-bold text-foreground">
                {t("Daily Refresh Cycle", "Dnevni ciklus osvježavanja")}
              </div>
              <p className="text-muted-foreground leading-relaxed">
                {t(
                  "Designed around two daily recalculation checkpoints: 06:00 UTC and 10:00 UTC (07:00 & 11:00 Zagreb winter CET). Next checkpoint:",
                  "Usklađeno s dva dnevna termina preračuna: 06:00 UTC i 10:00 UTC (07:00 i 11:00 po zimskom vremenu u Zagrebu). Sljedeći termin:",
                )}{" "}
                <strong className="text-primary">
                  {refreshInfo.labelUtc} ({refreshInfo.labelZagreb})
                </strong>
                .
              </p>
            </div>
            <div className="rounded-xl border border-border bg-background/50 p-4 space-y-1.5">
              <div className="font-bold text-foreground">
                {t("Real Free Coverage Note", "Napomena o besplatnoj pokrivenosti")}
              </div>
              <p className="text-muted-foreground leading-relaxed">
                {t(
                  "Uses live public ESPN soccer endpoints (Premier League, La Liga, Serie A, Bundesliga, Ligue 1, UCL, UEL, Eredivisie, Primeira Liga, Scottish Premiership, Süper Lig, Belgian Pro League). Lower leagues like HNL are not published on ESPN's free scoreboard. Zero ads, zero subscriptions, zero bookmaker links.",
                  "Koristi besplatne javne ESPN podatke (Lige petice, Liga prvaka, Europska liga, Eredivisie, Primeira Liga, Škotska, Turska, Belgija). HNL trenutno nije dostupan na ESPN-ovom besplatnom servisu. Bez reklama, bez pretplate i bez poveznica na kladionice.",
                )}
              </p>
            </div>
          </div>
          <div className="rounded-xl border border-border/70 bg-background/40 p-3 text-[11px] text-muted-foreground">
            {MARKET_LABELS.over15.en} / {MARKET_LABELS.over25.en} / {MARKET_LABELS.btts.en} /{" "}
            {MARKET_LABELS.htOver05.en} ·{" "}
            {t(
              "All probabilities are statistical estimates, never betting guarantees.",
              "Sve vjerojatnosti su statističke procjene, nikada jamstvo dobitka.",
            )}
          </div>
        </div>
      )}
    </section>
  );
}
