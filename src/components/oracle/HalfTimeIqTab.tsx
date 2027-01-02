import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  BookmarkCheck,
  Check,
  Copy,
  Cpu,
  Flame,
  Layers,
  Loader2,
  Lock,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trophy,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import type { Entry, Fixture } from "@/lib/appData";
import { PROVIDER_NAMES, useAiSettings } from "@/lib/aiAssistant";
import type { CouncilRunResult } from "@/lib/council.functions";
import type { AgentVerdict, CouncilConsensus } from "@/lib/council";
import {
  DEFAULT_FUSION_CONFIG,
  FREE_AI_MODELS,
  buildDailyHtFtCombo,
  computeEvPct,
  computeHtFtIqHub,
  evaluateHalfTimeIq,
  gradeHtFtIqRecord,
  groupByDateAndLeague,
  type FusionConfig,
  type HalfTimeIqEvaluation,
  type HtFtComboRecord,
  type HtFtDecision,
  type HtFtIqRecord,
} from "@/lib/halftimeIq";
import { computeQuarterKelly } from "@/lib/unifiedEngine";

type SubView = "slate" | "combo" | "models" | "log";
type DecisionFilter = "all" | "actionable" | "early" | "cagey" | "skip";

const RECORDS_KEY = "scoreoracle-halftimeiq-records-v1";
const COMBOS_KEY = "scoreoracle-halftimeiq-combos-v1";
const RISKS_KEY = "scoreoracle-halftimeiq-risks-v1";
const CONFIG_KEY = "scoreoracle-halftimeiq-config-v1";

function loadJson<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function saveJson(key: string, value: unknown) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

const pct = (p: number) => `${Math.round(p * 100)}%`;

function decisionBadgeClass(d: HtFtDecision): string {
  if (d === "1/1" || d === "2/2") {
    return "border-emerald-500/45 bg-emerald-500/15 text-emerald-400";
  }
  if (d === "X/1" || d === "X/2") {
    return "border-amber-500/45 bg-amber-500/15 text-amber-300";
  }
  return "border-border bg-secondary/50 text-muted-foreground";
}

function formatKickoff(iso: string, lang: "en" | "hr"): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "TBD";
  return new Intl.DateTimeFormat(lang === "hr" ? "hr-HR" : "en-GB", {
    timeZone: "Europe/Zagreb",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
}

function formatDateHeading(dateKey: string, lang: "en" | "hr"): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return dateKey;
  const d = new Date(`${dateKey}T12:00:00Z`);
  if (!Number.isFinite(d.getTime())) return dateKey;
  return new Intl.DateTimeFormat(lang === "hr" ? "hr-HR" : "en-GB", {
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(d);
}

type Props = {
  lang: "en" | "hr";
  fixtures: Fixture[];
  entries: Entry[];
  loadingFixtures: boolean;
  onRefreshFixtures: () => void;
  onOpenFixture: (f: Fixture) => void;
  onOpenSettings: () => void;
  onRunCouncil: (input: {
    data: {
      fixture: Fixture;
      lang: "en" | "hr";
      web: boolean;
      keys?: {
        provider: "gemini" | "openrouter" | "groq";
        key: string;
        model?: string | undefined;
        groqKey?: string | undefined;
        searchKey?: string | undefined;
      };
    };
  }) => Promise<CouncilRunResult>;
};

export function HalfTimeIqTab({
  lang,
  fixtures,
  entries,
  loadingFixtures,
  onRefreshFixtures,
  onOpenFixture,
  onOpenSettings,
  onRunCouncil,
}: Props) {
  const hr = lang === "hr";
  const t = (en: string, h: string) => (hr ? h : en);
  const ai = useAiSettings();

  const [view, setView] = useState<SubView>("slate");
  const [search, setSearch] = useState("");
  const [leagueFilter, setLeagueFilter] = useState("ALL");
  const [decisionFilter, setDecisionFilter] = useState<DecisionFilter>("all");
  const [config, setConfig] = useState<FusionConfig>(() =>
    loadJson<FusionConfig>(CONFIG_KEY, DEFAULT_FUSION_CONFIG),
  );
  const [riskFlags, setRiskFlags] = useState<Record<string, boolean>>(() =>
    loadJson<Record<string, boolean>>(RISKS_KEY, {}),
  );
  const [records, setRecords] = useState<HtFtIqRecord[]>(() =>
    loadJson<HtFtIqRecord[]>(RECORDS_KEY, []),
  );
  const [combos, setCombos] = useState<HtFtComboRecord[]>(() =>
    loadJson<HtFtComboRecord[]>(COMBOS_KEY, []),
  );
  const [liveResults, setLiveResults] = useState<
    Record<string, { verdicts: AgentVerdict[]; consensus: CouncilConsensus }>
  >({});
  const [runningId, setRunningId] = useState<string | null>(null);
  const [evInputs, setEvInputs] = useState<Record<string, string>>({});
  const [gradeDrafts, setGradeDrafts] = useState<Record<string, { ft: string; ht: string }>>({});

  useEffect(() => saveJson(CONFIG_KEY, config), [config]);
  useEffect(() => saveJson(RISKS_KEY, riskFlags), [riskFlags]);
  useEffect(() => saveJson(RECORDS_KEY, records), [records]);
  useEffect(() => saveJson(COMBOS_KEY, combos), [combos]);

  // Sync any finished FT scores from main app history automatically
  useEffect(() => {
    const byMatch = new Map<string, string>();
    for (const e of entries) {
      if (e.matchId && e.actual) byMatch.set(e.matchId, e.actual);
    }
    if (!byMatch.size) return;
    setRecords((prev) => {
      let changed = false;
      const next = prev.map((r) => {
        const ft = byMatch.get(r.fixtureId);
        if (ft && !r.actualFT) {
          changed = true;
          return { ...r, actualFT: ft };
        }
        return r;
      });
      return changed ? next : prev;
    });
  }, [entries]);

  const fixtureById = useMemo(() => new Map(fixtures.map((f) => [f.id, f])), [fixtures]);

  const evaluations = useMemo(() => {
    return fixtures.map((f) => {
      const liveCouncil = liveResults[f.id];
      return evaluateHalfTimeIq(f, {
        config,
        ...(liveCouncil ? { liveCouncil } : {}),
        highTensionRisk: Boolean(riskFlags[f.id]),
      });
    });
  }, [fixtures, config, liveResults, riskFlags]);

  const leagues = useMemo(
    () => [...new Set(evaluations.map((e) => e.league))].sort((a, b) => a.localeCompare(b)),
    [evaluations],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return evaluations.filter((e) => {
      if (leagueFilter !== "ALL" && e.league !== leagueFilter) return false;
      if (decisionFilter === "actionable" && e.decision === "SKIP") return false;
      if (decisionFilter === "early" && e.category !== "early-goal") return false;
      if (decisionFilter === "cagey" && e.category !== "cagey-1h") return false;
      if (decisionFilter === "skip" && e.decision !== "SKIP") return false;
      if (
        q &&
        !e.home.toLowerCase().includes(q) &&
        !e.away.toLowerCase().includes(q) &&
        !e.league.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [evaluations, search, leagueFilter, decisionFilter]);

  const grouped = useMemo(() => groupByDateAndLeague(filtered), [filtered]);
  const combo = useMemo(() => buildDailyHtFtCombo(evaluations, 3), [evaluations]);
  const topEarly = useMemo(
    () =>
      evaluations
        .filter((e) => e.category === "early-goal")
        .sort((a, b) => b.edgeScore - a.edgeScore || b.decisionProb - a.decisionProb)
        .slice(0, 5),
    [evaluations],
  );
  const topCagey = useMemo(
    () =>
      evaluations
        .filter((e) => e.category === "cagey-1h")
        .sort((a, b) => b.edgeScore - a.edgeScore || b.decisionProb - a.decisionProb)
        .slice(0, 5),
    [evaluations],
  );

  const hubRows = useMemo(() => computeHtFtIqHub(records), [records]);
  const trackedSet = useMemo(() => new Set(records.map((r) => r.fixtureId)), [records]);
  const counts = useMemo(
    () => ({
      total: evaluations.length,
      early: evaluations.filter((e) => e.category === "early-goal").length,
      cagey: evaluations.filter((e) => e.category === "cagey-1h").length,
      skip: evaluations.filter((e) => e.decision === "SKIP").length,
    }),
    [evaluations],
  );

  const hasFreeKey = Boolean(ai.settings.key || ai.settings.groqKey);

  const runLiveFusion = async (ev: HalfTimeIqEvaluation) => {
    const f = fixtureById.get(ev.fixtureId);
    if (!f) return;
    setRunningId(ev.fixtureId);
    try {
      const hasPrimary = Boolean(ai.settings.key);
      const hasGroqBackup = Boolean(ai.settings.groqKey);
      const res = await onRunCouncil({
        data: {
          fixture: f,
          lang,
          web: ai.settings.web,
          ...(hasPrimary || hasGroqBackup
            ? {
                keys: {
                  provider: hasPrimary ? ai.settings.provider : "groq",
                  key: hasPrimary ? ai.settings.key : ai.settings.groqKey,
                  ...(hasPrimary && ai.settings.model ? { model: ai.settings.model } : {}),
                  ...(hasPrimary && ai.settings.groqKey ? { groqKey: ai.settings.groqKey } : {}),
                  ...(ai.settings.searchKey ? { searchKey: ai.settings.searchKey } : {}),
                },
              }
            : {}),
        },
      });
      setLiveResults((prev) => ({
        ...prev,
        [ev.fixtureId]: { verdicts: res.verdicts, consensus: res.consensus },
      }));
      toast.success(
        res.usedLiveAi > 0
          ? t(
              `Free AI fusion updated: ${res.usedLiveAi}/5 live models answered.`,
              `Besplatna AI fuzija ažurirana: odgovorilo ${res.usedLiveAi}/5 modela uživo.`,
            )
          : t(
              "5-model offline fusion updated. Add a free OpenRouter/Groq/Gemini key in Settings for live LLM voting.",
              "Ažurirana offline fuzija 5 modela. Dodaj besplatni ključ u Postavkama za glasanje AI modela uživo.",
            ),
      );
    } catch {
      toast.error(
        t(
          "Could not reach live AI council right now. Offline 5-model fusion stays active.",
          "AI vijeće uživo trenutačno nije dostupno. Offline fuzija 5 modela ostaje aktivna.",
        ),
      );
    } finally {
      setRunningId(null);
    }
  };

  const trackPick = (ev: HalfTimeIqEvaluation) => {
    if (ev.decision === "SKIP") return;
    if (trackedSet.has(ev.fixtureId)) {
      toast.info(
        t("This HT/FT pick is already logged.", "Ovaj HT/FT tip je već trajno zabilježen."),
      );
      return;
    }
    const rec: HtFtIqRecord = {
      id:
        typeof crypto !== "undefined" && crypto.randomUUID
          ? crypto.randomUUID()
          : `iq-${Date.now()}`,
      fixtureId: ev.fixtureId,
      home: ev.home,
      away: ev.away,
      league: ev.league,
      kickoff: ev.kickoff,
      trackedAt: new Date().toISOString(),
      decision: ev.decision,
      prob: ev.decisionProb,
      fairOdd: ev.decisionFairOdd,
      councilAgreement: ev.councilAgreement,
      htOver05Prob: ev.htOver05Prob,
      mode: ev.councilMode,
    };
    setRecords((prev) => [rec, ...prev]);
    toast.success(
      t(
        `Locked ${ev.home} – ${ev.away} (${ev.decision}) to Results Log.`,
        `Zaključano: ${ev.home} – ${ev.away} (${ev.decision}) u evidenciji.`,
      ),
    );
  };

  const lockDailyCombo = () => {
    if (!combo || combo.legs.length === 0) return;
    const actionLegs = combo.legs.filter(
      (l): l is HalfTimeIqEvaluation & { decision: Exclude<HtFtDecision, "SKIP"> } =>
        l.decision !== "SKIP",
    );
    if (!actionLegs.length) return;
    const newCombo: HtFtComboRecord = {
      id:
        typeof crypto !== "undefined" && crypto.randomUUID
          ? crypto.randomUUID()
          : `cb-${Date.now()}`,
      createdAt: new Date().toISOString(),
      legs: actionLegs.map((l) => ({
        fixtureId: l.fixtureId,
        home: l.home,
        away: l.away,
        decision: l.decision,
        prob: l.decisionProb,
        fairOdd: l.decisionFairOdd,
      })),
      combinedProb: combo.combinedProbability,
      combinedFairOdd: combo.combinedFairOdd,
    };
    setCombos((prev) => [newCombo, ...prev]);
    toast.success(
      t(
        "Daily HT/FT combo locked permanently to Results Log.",
        "Dnevni HT/FT kombo trajno je zaključan u evidenciju.",
      ),
    );
  };

  const copyCombo = async () => {
    if (!combo) return;
    const text = [
      `HalfTimeIQ — ${t("Daily HT/FT Fusion Combo", "Dnevni HT/FT fuzijski kombo")}`,
      ...combo.legs.map(
        (l, idx) =>
          `${idx + 1}. ${l.home} – ${l.away} (${l.league}) → ${l.decision} | ${pct(l.decisionProb)} | ${t("Fair", "Fer")} ${l.decisionFairOdd.toFixed(2)} | 1H O0.5 ${pct(l.htOver05Prob)}`,
      ),
      `${t("Combined model prob", "Kombinirana vjerojatnost")}: ${pct(combo.combinedProbability)} · ${t("Fair odd", "Fer kvota")}: ${combo.combinedFairOdd.toFixed(2)}`,
      t(
        "High-variance informational analysis only — never guaranteed.",
        "Informativna analiza visoke varijance — nikad nije jamstvo.",
      ),
    ].join("\n");
    try {
      await navigator.clipboard.writeText(text);
      toast.success(t("Combo copied to clipboard.", "Kombo kopiran."));
    } catch {
      toast.error(t("Clipboard unavailable.", "Međuspremnik nije dostupan."));
    }
  };

  const saveGrade = (id: string) => {
    const draft = gradeDrafts[id];
    const ft = draft?.ft?.trim() ?? "";
    const ht = draft?.ht?.trim() ?? "";
    if (!/^\d+\s*[-–:]\s*\d+$/.test(ft) || !/^\d+\s*[-–:]\s*\d+$/.test(ht)) {
      toast.error(
        t(
          "Enter both FT and HT scores as e.g. 2-1 and 1-0.",
          "Unesi oba rezultata (FT i HT), npr. 2-1 i 1-0.",
        ),
      );
      return;
    }
    setRecords((prev) => prev.map((r) => (r.id === id ? { ...r, actualFT: ft, actualHT: ht } : r)));
    toast.success(t("HT/FT result graded permanently.", "HT/FT rezultat trajno ocijenjen."));
  };

  return (
    <section className="panel tab-panel space-y-5 p-4 sm:p-6" data-testid="halftimeiq-panel">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="flex items-center gap-2 text-lg font-bold tracking-tight">
              <Layers className="text-primary" size={20} />
              HalfTimeIQ
            </h2>
            <span className="rounded border border-primary/40 bg-primary/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-primary">
              {t("PRO · VIP · 100% FREE · NO ADS", "PRO · VIP · 100% BESPLATNO · BEZ REKLAMA")}
            </span>
          </div>
          <p className="max-w-3xl text-xs leading-relaxed text-muted-foreground">
            {t(
              "HT/FT-exclusive fusion engine combining Step 1 blind multi-model winner consensus (AI Council) + Step 2 first-half tempo (GoalPulse 1H Over 0.5) → Step 3 clear decision: 1/1 & 2/2 (early goal), X/1 & X/2 (cagey 1H), or SKIP.",
              "Sustav usmjeren isključivo na HT/FT koji spaja Korak 1 konsenzus više modela (AI vijeće) + Korak 2 tempo 1. poluvremena (GoalPulse 1H O0.5) → Korak 3 jasna odluka: 1/1 i 2/2 (rani gol), X/1 i X/2 (zatvoreno 1. pol.) ili PRESKOČI.",
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="subtle-button" onClick={onOpenSettings}>
            <Cpu size={14} />
            {hasFreeKey
              ? t("Free AI Active", "Besplatni AI aktivan")
              : t("Add Free AI Key", "Dodaj besplatni AI ključ")}
          </button>
          <button
            type="button"
            className="subtle-button"
            disabled={loadingFixtures}
            onClick={onRefreshFixtures}
          >
            <RefreshCw size={14} className={loadingFixtures ? "animate-spin" : ""} />
            {loadingFixtures ? t("Loading…", "Učitavam…") : t("Refresh slate", "Osvježi")}
          </button>
        </div>
      </div>

      {/* Honest Reality Check Banner (re: unrealistic 88.5% claims) */}
      <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-amber-100/90">
        <AlertTriangle size={15} className="mt-0.5 shrink-0 text-amber-400" />
        <p>
          <strong className="font-semibold text-amber-300">
            {t("Reality check on HT/FT claims: ", "Oprez oko HT/FT obećanja: ")}
          </strong>
          {t(
            "Some store apps advertise 88.5% accuracy on HT/FT. With 9 possible outcomes (1/1, 1/X, 1/2, X/1, X/X, X/2, 2/1, 2/X, 2/2), such long-term hit rates are mathematically unrealistic. HalfTimeIQ logs every hit and miss openly, skips split matches, and includes zero ads or real-money betting links.",
            "Neke trgovinske aplikacije reklamiraju 88,5% pogođenosti na HT/FT. Na tržištu s 9 ishoda (1/1, 1/X, 1/2, X/1, X/X, X/2, 2/1, 2/X, 2/2) takav dugoročni postotak nije realan. HalfTimeIQ javno bilježi pogotke i promašaje, preskače nejasne parove i nema reklama ni kladioničarskih poveznica.",
          )}
        </p>
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-1.5 rounded-xl border border-border bg-background/60 p-1.5">
        {(
          [
            {
              id: "slate",
              icon: <Layers size={14} />,
              label: t(`Daily HT/FT Slate (${counts.total})`, `Dnevni HT/FT (${counts.total})`),
            },
            {
              id: "combo",
              icon: <Flame size={14} />,
              label: t("Top Picks & 3-Leg Combo", "Top tipovi i 3-par kombo"),
            },
            {
              id: "models",
              icon: <Cpu size={14} />,
              label: t("Free Latest AI Models", "Besplatni najnoviji AI"),
            },
            {
              id: "log",
              icon: <Trophy size={14} />,
              label: t(`Results Log (${records.length})`, `Evidencija (${records.length})`),
            },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setView(item.id)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition ${
              view === item.id
                ? "bg-primary/15 text-primary ring-1 ring-primary/35"
                : "text-muted-foreground hover:bg-secondary/60 hover:text-foreground"
            }`}
          >
            {item.icon}
            {item.label}
          </button>
        ))}
      </div>

      {/* VIEW 1: DAILY HT/FT SLATE */}
      {view === "slate" && (
        <div className="space-y-4">
          {/* KPI strip */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-xl border border-border bg-background/50 p-3">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                {t("Matches scanned", "Pregledano parova")}
              </div>
              <div className="mt-1 text-xl font-bold tabular-nums">{counts.total}</div>
            </div>
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3">
              <div className="text-[10px] uppercase tracking-wider text-emerald-400">
                1/1 · 2/2 ({t("Early goal", "Rani gol")})
              </div>
              <div className="mt-1 text-xl font-bold tabular-nums text-emerald-400">
                {counts.early}
              </div>
            </div>
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3">
              <div className="text-[10px] uppercase tracking-wider text-amber-300">
                X/1 · X/2 ({t("Cagey 1H", "Zatvoreno 1H")})
              </div>
              <div className="mt-1 text-xl font-bold tabular-nums text-amber-300">
                {counts.cagey}
              </div>
            </div>
            <div className="rounded-xl border border-border bg-background/50 p-3">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                {t("Skipped (variance)", "Preskočeno")}
              </div>
              <div className="mt-1 text-xl font-bold tabular-nums text-muted-foreground">
                {counts.skip}
              </div>
            </div>
          </div>

          {/* Filter & Fusion Threshold Controls */}
          <div className="grid gap-3 rounded-xl border border-border bg-background/40 p-3.5 lg:grid-cols-[minmax(0,1fr)_180px_auto]">
            <div className="relative">
              <Search
                size={14}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
              />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t("Filter team or league…", "Pretraži tim ili ligu…")}
                className="w-full rounded-lg border border-border bg-background py-2 pl-9 pr-3 text-xs outline-none focus:border-primary"
              />
            </div>
            <select
              aria-label={t("Filter by league", "Filter po ligi")}
              value={leagueFilter}
              onChange={(e) => setLeagueFilter(e.target.value)}
              className="rounded-lg border border-border bg-background px-2.5 py-2 text-xs outline-none focus:border-primary"
            >
              <option value="ALL">{t("All leagues", "Sve lige")}</option>
              {leagues.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
            <div className="flex flex-wrap items-center gap-3 text-[11px]">
              <label className="flex items-center gap-1.5 text-muted-foreground">
                <SlidersHorizontal size={12} />
                <span>{t("Min agree:", "Min. slaganje:")}</span>
                <select
                  aria-label={t("Minimum council agreement", "Minimalno slaganje")}
                  value={config.minAgreement}
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    setConfig((c) => ({
                      ...c,
                      minAgreement: n === 3 || n === 5 ? n : 4,
                    }));
                  }}
                  className="rounded border border-border bg-background px-1.5 py-1 text-foreground"
                >
                  <option value={3}>3/5</option>
                  <option value={4}>4/5</option>
                  <option value={5}>5/5</option>
                </select>
              </label>
              <label className="flex items-center gap-1.5 text-muted-foreground">
                <span>1H O0.5 ≥</span>
                <input
                  type="range"
                  min={55}
                  max={80}
                  step={1}
                  value={Math.round(config.earlyGoalThreshold * 100)}
                  onChange={(e) =>
                    setConfig((c) => ({
                      ...c,
                      earlyGoalThreshold: Number(e.target.value) / 100,
                    }))
                  }
                  className="w-20 accent-emerald-500"
                />
                <strong className="w-8 tabular-nums text-foreground">
                  {Math.round(config.earlyGoalThreshold * 100)}%
                </strong>
              </label>
            </div>
          </div>

          {/* Decision filter pills */}
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { id: "all", label: t("All", "Svi") },
                { id: "actionable", label: t("Actionable only", "Samo aktivni tipovi") },
                { id: "early", label: "1/1 & 2/2" },
                { id: "cagey", label: "X/1 & X/2" },
                { id: "skip", label: t("SKIP only", "Samo PRESKOČI") },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setDecisionFilter(f.id)}
                className={`rounded-full border px-3 py-1 text-[11px] font-medium transition ${
                  decisionFilter === f.id
                    ? "border-primary/50 bg-primary/15 text-primary"
                    : "border-border bg-background/40 text-muted-foreground hover:text-foreground"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {/* Grouped daily list */}
          {!grouped.length ? (
            <div className="empty-history rounded-xl border border-dashed border-border p-8 text-center">
              <Layers size={30} />
              <h3>
                {loadingFixtures
                  ? t("Loading upcoming ESPN matches…", "Učitavam nadolazeće utakmice…")
                  : t("No HT/FT matches match this filter.", "Nema utakmica za ovaj filter.")}
              </h3>
              <p>
                {t(
                  "Click Refresh slate to run the 3-step multi-model HT/FT fusion.",
                  "Klikni Osvježi za pokretanje 3-stupanjske HT/FT fuzije.",
                )}
              </p>
              <button
                type="button"
                className="primary-button"
                disabled={loadingFixtures}
                onClick={onRefreshFixtures}
              >
                <RefreshCw size={14} className={loadingFixtures ? "animate-spin" : ""} />
                {t("Load free matches", "Učitaj besplatne utakmice")}
              </button>
            </div>
          ) : (
            <div className="space-y-5">
              {grouped.map((day) => (
                <div key={day.dateKey} className="space-y-3">
                  <div className="flex items-center gap-2 border-b border-border pb-1.5 text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    <span>{formatDateHeading(day.dateKey, lang)}</span>
                  </div>
                  {day.leagues.map((lg) => (
                    <div key={`${day.dateKey}-${lg.league}`} className="space-y-2.5">
                      <div className="text-[11px] font-semibold text-foreground/85">
                        {lg.league}
                      </div>
                      <div className="grid gap-3">
                        {lg.items.map((ev) => {
                          const f = fixtureById.get(ev.fixtureId);
                          const isTracked = trackedSet.has(ev.fixtureId);
                          const isRunning = runningId === ev.fixtureId;
                          const rawOdd = evInputs[ev.fixtureId] ?? "";
                          const oddNum = Number(rawOdd);
                          const validOdd = Boolean(
                            rawOdd && Number.isFinite(oddNum) && oddNum > 1.01,
                          );
                          const evVal = validOdd ? computeEvPct(ev.decisionProb, oddNum) : null;
                          const kelly = validOdd
                            ? computeQuarterKelly(ev.decisionProb, oddNum, { isLongshot9Way: true })
                            : null;

                          return (
                            <article
                              key={ev.fixtureId}
                              className="rounded-xl border border-border bg-card/60 p-3.5 sm:p-4 space-y-3"
                            >
                              {/* Row 1: Teams + Monograms + Kickoff + Main HT/FT Decision Badge */}
                              <div className="flex flex-wrap items-center justify-between gap-3">
                                <div className="flex min-w-0 items-center gap-2.5">
                                  <div className="flex -space-x-2 shrink-0">
                                    <span
                                      className="grid h-8 w-8 place-items-center rounded-full border-2 border-card text-[10px] font-bold text-white"
                                      style={{ background: ev.homeColor }}
                                      aria-hidden="true"
                                    >
                                      {ev.homeMonogram}
                                    </span>
                                    <span
                                      className="grid h-8 w-8 place-items-center rounded-full border-2 border-card text-[10px] font-bold text-white"
                                      style={{ background: ev.awayColor }}
                                      aria-hidden="true"
                                    >
                                      {ev.awayMonogram}
                                    </span>
                                  </div>
                                  <div className="min-w-0">
                                    <h3 className="truncate text-sm font-bold text-foreground">
                                      {ev.home}{" "}
                                      <span className="text-muted-foreground font-normal">vs</span>{" "}
                                      {ev.away}
                                    </h3>
                                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                                      <span className="tabular-nums">
                                        {formatKickoff(ev.kickoff, lang)} CET
                                      </span>
                                      {ev.homeForm && <span>{ev.homeForm}</span>}
                                      {ev.h2h && <span className="truncate">H2H: {ev.h2h}</span>}
                                      {ev.councilMode !== "statistical" && (
                                        <span className="rounded border border-primary/40 bg-primary/10 px-1.5 py-0.2 text-[9px] font-bold uppercase text-primary">
                                          {ev.councilMode === "ai-live" ? "LIVE AI" : "HYBRID AI"}
                                        </span>
                                      )}
                                      {(ev.fatigueAlertEn || ev.fatigueAlertHr) && (
                                        <span className="rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.2 text-[9px] font-semibold text-amber-300">
                                          {hr ? ev.fatigueAlertHr : ev.fatigueAlertEn}
                                        </span>
                                      )}
                                      {ev.stoppageMinutes2H !== undefined && (
                                        <span className="rounded border border-border bg-background/60 px-1.5 py-0.2 font-mono text-[9px] text-muted-foreground">
                                          2H +{ev.stoppageMinutes2H.toFixed(1)}&apos; ·{" "}
                                          {t("Card shock", "Šok kart.")}{" "}
                                          {pct(ev.redCardShockProb ?? 0.12)}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                </div>

                                <div className="flex items-center gap-2.5">
                                  <div className="text-right">
                                    <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                                      {t("Edge", "Ocjena")}
                                    </div>
                                    <div className="text-sm font-bold tabular-nums text-foreground">
                                      {ev.edgeScore}/100
                                    </div>
                                  </div>
                                  <div
                                    className={`min-w-[76px] rounded-xl border px-3 py-1.5 text-center ${decisionBadgeClass(ev.decision)}`}
                                  >
                                    <div className="text-base font-extrabold leading-tight tabular-nums">
                                      {ev.decision}
                                    </div>
                                    <div className="text-[10px] font-medium opacity-90 tabular-nums">
                                      {ev.decision === "SKIP"
                                        ? t("Wait/Pass", "Preskoči")
                                        : `${pct(ev.decisionProb)} · ${ev.decisionFairOdd.toFixed(2)}`}
                                    </div>
                                  </div>
                                </div>
                              </div>

                              {/* Row 2: 3-Step Visual Fusion Strip */}
                              <div className="grid gap-2 sm:grid-cols-3 text-xs">
                                <div className="rounded-lg border border-border/80 bg-background/50 px-3 py-2">
                                  <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                                    1. {t("AI Council Winner", "AI Vijeće (1X2)")}
                                  </div>
                                  <div className="mt-1 flex items-center justify-between gap-2 font-semibold tabular-nums">
                                    <span>
                                      {ev.councilAgreement}/{ev.councilTotal} →{" "}
                                      {ev.councilOutcome === "1"
                                        ? t("Home (1)", "Domaćin (1)")
                                        : ev.councilOutcome === "2"
                                          ? t("Away (2)", "Gost (2)")
                                          : t("Draw (X)", "Remi (X)")}
                                    </span>
                                    <span className="text-primary">{ev.councilConfidence}%</span>
                                  </div>
                                </div>
                                <div className="rounded-lg border border-border/80 bg-background/50 px-3 py-2">
                                  <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                                    2. {t("GoalPulse 1H Tempo", "GoalPulse 1. pol.")}
                                  </div>
                                  <div className="mt-1 flex items-center justify-between gap-2 font-semibold tabular-nums">
                                    <span>1H O0.5: {pct(ev.htOver05Prob)}</span>
                                    <span className="text-muted-foreground text-[11px]">
                                      λ1H {ev.lambda1H.toFixed(2)}
                                    </span>
                                  </div>
                                </div>
                                <div className="rounded-lg border border-border/80 bg-background/50 px-3 py-2">
                                  <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                                    <span>3. {t("9-Combo Top 3", "Top 3 HT/FT")}</span>
                                    <div className="flex items-center gap-1">
                                      <span className="rounded bg-emerald-500/12 px-1.5 py-0.2 text-[9px] font-bold tabular-nums text-emerald-400">
                                        {pct(ev.top3Coverage)}
                                      </span>
                                      {ev.equalizerRisk !== "low" && (
                                        <span
                                          className={`rounded px-1.5 py-0.2 text-[9px] font-bold tabular-nums ${
                                            ev.equalizerRisk === "high"
                                              ? "bg-rose-500/15 text-rose-300"
                                              : "bg-amber-500/15 text-amber-300"
                                          }`}
                                        >
                                          {ev.equalizerCode} {pct(ev.equalizerProb)}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] font-semibold tabular-nums">
                                    {ev.top3Matrix.map((cell, idx) => (
                                      <span
                                        key={cell.code}
                                        className={
                                          idx === 0 ? "text-foreground" : "text-muted-foreground"
                                        }
                                      >
                                        {cell.code} {pct(cell.probability)}
                                        {idx < ev.top3Matrix.length - 1 ? " ·" : ""}
                                      </span>
                                    ))}
                                  </div>
                                </div>
                              </div>

                              {/* Row 3: Explanation (Actionable vs Skip) */}
                              <p
                                className={`rounded-lg px-3 py-2 text-xs leading-relaxed ${
                                  ev.decision === "SKIP"
                                    ? "border border-border bg-secondary/30 text-muted-foreground"
                                    : "border border-primary/20 bg-primary/5 text-foreground/90"
                                }`}
                              >
                                {ev.decision === "SKIP"
                                  ? hr
                                    ? ev.skipReasonHr
                                    : ev.skipReasonEn
                                  : hr
                                    ? ev.rationaleHr
                                    : ev.rationaleEn}
                              </p>

                              {/* Row 4: Controls */}
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={isRunning}
                                    onClick={() => void runLiveFusion(ev)}
                                    className="inline-flex items-center gap-1.5 rounded-lg border border-primary/40 bg-primary/10 px-2.5 py-1.5 text-[11px] font-semibold text-primary hover:bg-primary/20 disabled:opacity-60"
                                  >
                                    {isRunning ? (
                                      <Loader2 size={12} className="animate-spin" />
                                    ) : (
                                      <Sparkles size={12} />
                                    )}
                                    {t("Run Free AI Fusion", "Pokreni besplatnu AI fuziju")}
                                  </button>

                                  <button
                                    type="button"
                                    aria-pressed={ev.riskFlagged}
                                    onClick={() =>
                                      setRiskFlags((prev) => ({
                                        ...prev,
                                        [ev.fixtureId]: !prev[ev.fixtureId],
                                      }))
                                    }
                                    className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition ${
                                      ev.riskFlagged
                                        ? "border-destructive/50 bg-destructive/15 text-destructive"
                                        : "border-border bg-background/50 text-muted-foreground hover:text-foreground"
                                    }`}
                                  >
                                    <ShieldAlert size={12} />
                                    {ev.riskFlagged
                                      ? t("Risk Flagged → SKIP", "Rizik označen → PRESKOČI")
                                      : t("Derby / Card Risk", "Rizik derbija / kartona")}
                                  </button>

                                  {ev.decision !== "SKIP" && (
                                    <div className="flex items-center gap-1.5 rounded-lg border border-border bg-background/50 px-2 py-1 text-[11px]">
                                      <input
                                        type="number"
                                        step="0.05"
                                        min="1.05"
                                        max="100"
                                        placeholder={t("Odd", "Kvota")}
                                        value={rawOdd}
                                        onChange={(e) =>
                                          setEvInputs((prev) => ({
                                            ...prev,
                                            [ev.fixtureId]: e.target.value,
                                          }))
                                        }
                                        className="w-[72px] bg-transparent text-xs tabular-nums outline-none"
                                      />
                                      {evVal !== null ? (
                                        <span
                                          className={`font-bold tabular-nums ${
                                            evVal >= 0 ? "text-emerald-400" : "text-rose-400"
                                          }`}
                                        >
                                          EV {evVal >= 0 ? "+" : ""}
                                          {evVal.toFixed(1)}%
                                          {kelly?.worthPlaying
                                            ? ` · ¼K ${kelly.quarterKellyPct.toFixed(1)}%`
                                            : ""}
                                        </span>
                                      ) : (
                                        <span className="text-[10px] text-muted-foreground">
                                          EV
                                        </span>
                                      )}
                                    </div>
                                  )}
                                </div>

                                <div className="flex items-center gap-2">
                                  {ev.decision !== "SKIP" && (
                                    <button
                                      type="button"
                                      onClick={() => trackPick(ev)}
                                      disabled={isTracked}
                                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-400 disabled:opacity-60"
                                    >
                                      {isTracked ? <Check size={12} /> : <Lock size={12} />}
                                      {isTracked
                                        ? t("Logged", "Zabilježeno")
                                        : t("Track", "Zabilježi")}
                                    </button>
                                  )}
                                  {f && (
                                    <button
                                      type="button"
                                      onClick={() => onOpenFixture(f)}
                                      className="inline-flex items-center gap-1 rounded-lg border border-border bg-secondary/40 px-2.5 py-1.5 text-[11px] font-medium text-foreground hover:bg-secondary"
                                    >
                                      {t("Calculator", "Kalkulator")}
                                      <ArrowRight size={11} />
                                    </button>
                                  )}
                                </div>
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* VIEW 2: TOP PICKS & DAILY 3-LEG HT/FT COMBO */}
      {view === "combo" && (
        <div className="space-y-5">
          {/* Daily 3-Leg Combo Card */}
          <div className="rounded-xl border border-primary/40 bg-primary/5 p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="flex items-center gap-2 text-base font-bold">
                  <Flame className="text-primary" size={18} />
                  {t("Daily 3-Leg HT/FT Fusion Combo", "Dnevni HT/FT kombo (3 najjača izbora)")}
                </h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  {t(
                    "Built automatically from the 3 highest-rated non-SKIP HT/FT picks across today's loaded fixtures.",
                    "Automatski složeno od 3 najbolje ocijenjena aktivna HT/FT izbora bez rizičnih/podijeljenih parova.",
                  )}
                </p>
              </div>
              {combo && (
                <div className="text-right">
                  <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                    {t("Combined fair odd", "Kombinirana fer kvota")}
                  </div>
                  <div className="text-2xl font-extrabold tabular-nums text-primary">
                    {combo.combinedFairOdd.toFixed(2)}
                  </div>
                  <div className="text-[11px] text-muted-foreground tabular-nums">
                    {t("Model hit prob:", "Vjerojatnost prolaza:")}{" "}
                    {(combo.combinedProbability * 100).toFixed(2)}%
                  </div>
                </div>
              )}
            </div>

            {!combo ? (
              <p className="rounded-lg border border-dashed border-border p-4 text-xs text-muted-foreground">
                {t(
                  "No actionable HT/FT picks meet the current threshold. Lower Min Agreement or load more matches.",
                  "Trenutačno nema aktivnih HT/FT parova koji prolaze zadani prag. Smanji minimalno slaganje ili učitaj još utakmica.",
                )}
              </p>
            ) : (
              <>
                <div className="grid gap-3 md:grid-cols-3">
                  {combo.legs.map((leg, i) => (
                    <div
                      key={leg.fixtureId}
                      className="rounded-xl border border-border bg-card/85 p-3.5 space-y-2"
                    >
                      <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-muted-foreground">
                        <span>
                          {t("Leg", "Par")} #{i + 1} · {leg.league}
                        </span>
                        <span className="tabular-nums">{leg.edgeScore}/100</span>
                      </div>
                      <div className="text-sm font-bold leading-snug">
                        {leg.home} – {leg.away}
                      </div>
                      <div className="flex items-center justify-between">
                        <span
                          className={`rounded-lg border px-2.5 py-1 text-sm font-extrabold tabular-nums ${decisionBadgeClass(leg.decision)}`}
                        >
                          {leg.decision}
                        </span>
                        <div className="text-right text-[11px] tabular-nums">
                          <div className="font-bold text-foreground">{pct(leg.decisionProb)}</div>
                          <div className="text-muted-foreground">
                            {t("Fair", "Fer")} {leg.decisionFairOdd.toFixed(2)}
                          </div>
                        </div>
                      </div>
                      <div className="text-[11px] text-muted-foreground tabular-nums">
                        {t("Council", "Vijeće")}: {leg.councilAgreement}/{leg.councilTotal} · 1H
                        O0.5: {pct(leg.htOver05Prob)}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <p className="text-[11px] text-amber-300/90">
                    {t(
                      "⚠ Variance warning: 3 HT/FT legs span 9³ = 729 theoretical combinations. Treat strictly as high-risk informational entertainment.",
                      "⚠ Upozorenje: 3 HT/FT para nose 9³ = 729 teoretskih kombinacija. Koristiti isključivo kao informativni uvid visokog rizika.",
                    )}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      className="subtle-button"
                      onClick={() => void copyCombo()}
                    >
                      <Copy size={13} />
                      {t("Copy combo", "Kopiraj kombo")}
                    </button>
                    <button type="button" className="primary-button" onClick={lockDailyCombo}>
                      <BookmarkCheck size={14} />
                      {t("Lock combo to log", "Zaključaj u evidenciju")}
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Two side-by-side Top Picks lists: Early Goal vs Cagey 1H */}
          <div className="grid gap-4 md:grid-cols-2">
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4 space-y-3">
              <h4 className="text-sm font-bold text-emerald-400">
                1/1 & 2/2 — {t("Strong Favorite + Early Goal", "Jasan favorit + rani gol")}
              </h4>
              {!topEarly.length ? (
                <p className="text-xs text-muted-foreground">
                  {t(
                    "No early-goal HT/FT candidates on this slate.",
                    "Nema 1/1 ili 2/2 kandidata na ovom popisu.",
                  )}
                </p>
              ) : (
                <div className="space-y-2">
                  {topEarly.map((e) => (
                    <div
                      key={e.fixtureId}
                      className="flex items-center justify-between gap-2 rounded-lg border border-border bg-card/70 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-semibold">
                          {e.home} – {e.away}
                        </div>
                        <div className="text-[11px] text-muted-foreground tabular-nums">
                          {e.councilAgreement}/{e.councilTotal} · 1H O0.5 {pct(e.htOver05Prob)}
                        </div>
                      </div>
                      <span
                        className={`shrink-0 rounded border px-2 py-0.5 font-bold tabular-nums ${decisionBadgeClass(e.decision)}`}
                      >
                        {e.decision} · {pct(e.decisionProb)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 space-y-3">
              <h4 className="text-sm font-bold text-amber-300">
                X/1 & X/2 —{" "}
                {t("Strong Favorite + Cagey 1st Half", "Jasan favorit + zatvoreno 1. pol.")}
              </h4>
              {!topCagey.length ? (
                <p className="text-xs text-muted-foreground">
                  {t(
                    "No cagey-1H HT/FT candidates on this slate.",
                    "Nema X/1 ili X/2 kandidata na ovom popisu.",
                  )}
                </p>
              ) : (
                <div className="space-y-2">
                  {topCagey.map((e) => (
                    <div
                      key={e.fixtureId}
                      className="flex items-center justify-between gap-2 rounded-lg border border-border bg-card/70 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-semibold">
                          {e.home} – {e.away}
                        </div>
                        <div className="text-[11px] text-muted-foreground tabular-nums">
                          {e.councilAgreement}/{e.councilTotal} · 1H O0.5 {pct(e.htOver05Prob)}
                        </div>
                      </div>
                      <span
                        className={`shrink-0 rounded border px-2 py-0.5 font-bold tabular-nums ${decisionBadgeClass(e.decision)}`}
                      >
                        {e.decision} · {pct(e.decisionProb)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* VIEW 3: FREE LATEST AI MODELS & DECISION MATRIX */}
      {view === "models" && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/35 bg-primary/5 p-4">
            <div className="space-y-1">
              <h3 className="flex items-center gap-2 text-sm font-bold">
                <ShieldCheck size={16} className="text-primary" />
                {t(
                  "All Latest Free AI Models — Zero Credits, Zero Subscriptions",
                  "Svi najnoviji besplatni AI modeli — bez kredita i bez pretplate",
                )}
              </h3>
              <p className="text-xs text-muted-foreground">
                {hasFreeKey
                  ? t(
                      `Active provider: ${PROVIDER_NAMES[ai.settings.provider]}${ai.settings.groqKey ? " + Groq Free Backup" : ""}. Clicking "Run Free AI Fusion" on any match queries live models blindly.`,
                      `Aktivni pružatelj: ${PROVIDER_NAMES[ai.settings.provider]}${ai.settings.groqKey ? " + Groq besplatna rezerva" : ""}. Klik na "Pokreni besplatnu AI fuziju" pita modele uživo neovisno.`,
                    )
                  : t(
                      "No key entered yet — running instant 5-model offline fusion. Paste any free OpenRouter, Groq, or Google AI Studio key in Settings to unlock live multi-LLM HT/FT voting.",
                      "Ključ još nije unesen — aktivna je trenutna offline fuzija 5 modela. Dodaj besplatni OpenRouter, Groq ili Google AI Studio ključ u Postavkama za glasanje najnovijih AI modela uživo.",
                    )}
              </p>
            </div>
            <button type="button" className="primary-button" onClick={onOpenSettings}>
              {t("Configure Free AI Keys", "Postavi besplatne AI ključeve")}
              <ArrowRight size={14} />
            </button>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            {FREE_AI_MODELS.map((m) => (
              <article
                key={m.id}
                className="rounded-xl border border-border bg-card/60 p-4 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-[10px] font-bold uppercase tracking-wider text-primary">
                      {m.provider}
                    </div>
                    <h4 className="text-sm font-bold text-foreground">{m.name}</h4>
                  </div>
                  <span className="shrink-0 rounded border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-400">
                    {m.cost}
                  </span>
                </div>
                <p className="text-xs leading-relaxed text-foreground/90">
                  {hr ? m.roleHr : m.roleEn}
                </p>
                <p className="text-[11px] text-muted-foreground">{hr ? m.noteHr : m.noteEn}</p>
              </article>
            ))}
          </div>

          {/* 3-Step HT/FT Decision Matrix */}
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full min-w-[540px] text-left text-xs">
              <thead className="bg-background/70 text-[10px] uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="px-3.5 py-2.5">{t("HT/FT Signal", "HT/FT Odluka")}</th>
                  <th className="px-3.5 py-2.5">
                    {t("Step 1 · AI Council", "Korak 1 · AI Vijeće")}
                  </th>
                  <th className="px-3.5 py-2.5">
                    {t("Step 2 · GoalPulse 1H", "Korak 2 · GoalPulse 1H")}
                  </th>
                  <th className="px-3.5 py-2.5">{t("Interpretation", "Značenje")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                <tr>
                  <td className="px-3.5 py-3 font-bold text-emerald-400">
                    1/1 {t("or", "ili")} 2/2
                  </td>
                  <td className="px-3.5 py-3">
                    {t("4–5/5 agree on winner", "4–5/5 modela za istog pobjednika")}
                  </td>
                  <td className="px-3.5 py-3">
                    {t("High 1H O0.5 (≥ threshold)", "Visok 1H O0.5 (≥ praga)")}
                  </td>
                  <td className="px-3.5 py-3 text-muted-foreground">
                    {t(
                      "Strong favorite expected to strike before half-time.",
                      "Favorit s visokom šansom za rani gol u prvih 45 min.",
                    )}
                  </td>
                </tr>
                <tr>
                  <td className="px-3.5 py-3 font-bold text-amber-300">X/1 {t("or", "ili")} X/2</td>
                  <td className="px-3.5 py-3">
                    {t("4–5/5 agree on winner", "4–5/5 modela za istog pobjednika")}
                  </td>
                  <td className="px-3.5 py-3">
                    {t("Lower 1H O0.5 (< threshold)", "Niži 1H O0.5 (< praga)")}
                  </td>
                  <td className="px-3.5 py-3 text-muted-foreground">
                    {t(
                      "Clear winner, but cagey opening half likely ends level.",
                      "Jasan favorit, ali zatvorena igra do odmora.",
                    )}
                  </td>
                </tr>
                <tr>
                  <td className="px-3.5 py-3 font-bold text-muted-foreground">SKIP</td>
                  <td className="px-3.5 py-3">
                    {t("Split (< threshold) or Draw lean", "Podijeljeni modeli ili remi")}
                  </td>
                  <td className="px-3.5 py-3">
                    {t("Any tempo / high-tension derby", "Bilo koji tempo / derbi visokog naboja")}
                  </td>
                  <td className="px-3.5 py-3 text-muted-foreground">
                    {t(
                      "Early goal or red card breaks the script — protect bankroll.",
                      "Rani gol ili karton ruše plan — preskočiti.",
                    )}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* VIEW 4: IMMUTABLE RESULTS LOG (ZERO DELETES) */}
      {view === "log" && (
        <div className="space-y-5">
          <div>
            <h3 className="text-sm font-bold">
              {t(
                "Public HT/FT Results Log (Open Free · No Deletes)",
                "Javni zapis HT/FT rezultata (bez brisanja)",
              )}
            </h3>
            <p className="mt-1 text-xs text-muted-foreground">
              {t(
                "Both hits and misses stay permanently recorded. Realistic long-term HT/FT rates sit far below advertised 88.5% claims — random 1/9 baseline is ~11.1%.",
                "I pogoci i promašaji ostaju trajno zabilježeni. Realna dugoročna HT/FT uspješnost daleko je ispod reklama od 88,5% — nasumična baza (1/9) je ~11,1%.",
              )}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
            {hubRows.map((row) => (
              <div key={row.key} className="rounded-xl border border-border bg-background/50 p-3">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  {hr ? row.labelHr : row.labelEn}
                </div>
                <div className="mt-1 text-xl font-bold tabular-nums text-primary">
                  {row.graded > 0 ? `${row.hitRate}%` : "—"}
                </div>
                <div className="text-[10px] text-muted-foreground tabular-nums">
                  {row.hits}/{row.graded} · Brier {row.graded ? row.avgBrier.toFixed(3) : "—"}
                </div>
              </div>
            ))}
          </div>

          {!records.length ? (
            <div className="rounded-xl border border-dashed border-border p-8 text-center text-xs text-muted-foreground">
              {t(
                "No tracked HT/FT picks yet. Click Track on any actionable match in Daily HT/FT Slate.",
                "Još nema zabilježenih HT/FT tipova. Klikni Zabilježi na bilo kojem aktivnom paru u kartici Dnevni HT/FT.",
              )}
            </div>
          ) : (
            <div className="space-y-2.5">
              {records.map((r) => {
                const g = gradeHtFtIqRecord(r);
                const draft = gradeDrafts[r.id] ?? {
                  ft: r.actualFT ?? "",
                  ht: r.actualHT ?? "",
                };
                return (
                  <article
                    key={r.id}
                    className="flex flex-col gap-3 rounded-xl border border-border bg-card/60 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <strong className="text-sm">
                          {r.home} – {r.away}
                        </strong>
                        <span
                          className={`rounded border px-2 py-0.5 text-[11px] font-bold tabular-nums ${decisionBadgeClass(r.decision)}`}
                        >
                          {r.decision}
                        </span>
                        {g && (
                          <span
                            className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-bold uppercase ${
                              g.hit
                                ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-400"
                                : "border-rose-500/40 bg-rose-500/15 text-rose-400"
                            }`}
                          >
                            {g.hit ? <Check size={11} /> : <XCircle size={11} />}
                            {g.hit ? t("HIT", "POGOĐENO") : t("MISS", "PROMAŠAJ")} ({g.actualCode})
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-muted-foreground tabular-nums">
                        {r.league} · {t("Prob", "Vjer.")} {pct(r.prob)} · {t("Fair", "Fer")}{" "}
                        {r.fairOdd.toFixed(2)} · {t("Council", "Vijeće")} {r.councilAgreement}/5 ·
                        1H O0.5 {pct(r.htOver05Prob)}
                      </div>
                    </div>

                    {g ? (
                      <div className="text-right text-xs tabular-nums">
                        <div className="font-bold">FT {r.actualFT}</div>
                        <div className="text-muted-foreground">HT {r.actualHT}</div>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <input
                          type="text"
                          placeholder="FT 2-1"
                          value={draft.ft}
                          onChange={(e) =>
                            setGradeDrafts((prev) => ({
                              ...prev,
                              [r.id]: { ...draft, ft: e.target.value },
                            }))
                          }
                          className="w-20 rounded border border-border bg-background px-2 py-1 text-xs tabular-nums"
                        />
                        <input
                          type="text"
                          placeholder="HT 1-0"
                          value={draft.ht}
                          onChange={(e) =>
                            setGradeDrafts((prev) => ({
                              ...prev,
                              [r.id]: { ...draft, ht: e.target.value },
                            }))
                          }
                          className="w-20 rounded border border-border bg-background px-2 py-1 text-xs tabular-nums"
                        />
                        <button
                          type="button"
                          onClick={() => saveGrade(r.id)}
                          className="rounded border border-primary/40 bg-primary/15 px-2.5 py-1 text-xs font-semibold text-primary"
                        >
                          {t("Grade", "Ocijeni")}
                        </button>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}

          {combos.length > 0 && (
            <div className="space-y-2.5 pt-2 border-t border-border">
              <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                {t("Locked 3-Leg HT/FT Combos", "Zaključani dnevni HT/FT kombi")} ({combos.length})
              </h4>
              {combos.map((cb) => (
                <div
                  key={cb.id}
                  className="rounded-xl border border-border bg-background/40 p-3 space-y-1.5 text-xs"
                >
                  <div className="flex items-center justify-between text-[11px] text-muted-foreground tabular-nums">
                    <span>{new Date(cb.createdAt).toLocaleString(hr ? "hr-HR" : "en-GB")}</span>
                    <span>
                      {t("Fair odd", "Fer kvota")} {cb.combinedFairOdd.toFixed(2)} ·{" "}
                      {(cb.combinedProb * 100).toFixed(2)}%
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {cb.legs.map((l) => (
                      <span
                        key={`${cb.id}-${l.fixtureId}`}
                        className="rounded border border-border bg-card px-2 py-0.5 text-[11px]"
                      >
                        {l.home} – {l.away}: <strong>{l.decision}</strong>
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
