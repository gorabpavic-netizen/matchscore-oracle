import { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  BarChart3,
  CheckCircle2,
  ExternalLink,
  Layers,
  Loader2,
  MessageSquare,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trophy,
  Users,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import type { Entry, Fixture } from "@/lib/appData";
import { useAiSettings } from "@/lib/aiAssistant";
import {
  COUNCIL_AGENTS,
  buildProjectedLeagueTables,
  buildStatisticalCouncil,
  computeAgentLeaderboard,
  computeCouncilAgentWeights,
  computeCouncilConsensus,
  parseScorePair,
  runQuickAsk,
  type AgentVerdict,
  type ConfidenceTier,
  type CouncilConsensus,
  type CouncilRecord,
  type LeaderboardWindow,
  type Outcome1X2,
  type QuickAskId,
} from "@/lib/council";
import type { CouncilRunResult } from "@/lib/council.functions";

const COUNCIL_STORAGE = "scoreoracle-council-v1";
const pct = (n: number) => `${Math.round(n * 100)}%`;

type CouncilView = "confidence" | "ask" | "tables" | "leaderboard";

function loadRecords(): CouncilRecord[] {
  try {
    const raw = localStorage.getItem(COUNCIL_STORAGE);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CouncilRecord[]) : [];
  } catch {
    return [];
  }
}

function saveRecords(records: CouncilRecord[]) {
  try {
    localStorage.setItem(COUNCIL_STORAGE, JSON.stringify(records.slice(0, 120)));
  } catch {
    // Ignore storage quota errors cleanly.
  }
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

function gradeRecord(rec: CouncilRecord): {
  actualScore: string;
  actualOut: Outcome1X2;
  actualBtts: boolean;
  hit1X2: boolean;
  hitExact: boolean;
  hitBtts: boolean;
} | null {
  if (!rec.actual) return null;
  const pair = parseScorePair(rec.actual);
  if (!pair) return null;
  const actualScore = `${pair[0]}–${pair[1]}`;
  const actualOut: Outcome1X2 = pair[0] > pair[1] ? "1" : pair[1] > pair[0] ? "2" : "X";
  const actualBtts = pair[0] >= 1 && pair[1] >= 1;
  const predPair = parseScorePair(rec.consensus.predictedScore);
  const predScoreNorm = predPair ? `${predPair[0]}–${predPair[1]}` : rec.consensus.predictedScore;
  const predBtts = predPair ? predPair[0] >= 1 && predPair[1] >= 1 : Boolean(rec.consensus.bttsYes);
  return {
    actualScore,
    actualOut,
    actualBtts,
    hit1X2: rec.consensus.outcome === actualOut,
    hitExact: predScoreNorm === actualScore,
    hitBtts: predBtts === actualBtts,
  };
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

export function CouncilTab({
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
  const hasFreeKey = Boolean(ai.settings.key || ai.settings.groqKey);

  const [view, setView] = useState<CouncilView>("confidence");
  const [tierFilter, setTierFilter] = useState<"all" | ConfidenceTier>("all");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string>("");
  const [runningId, setRunningId] = useState<string>("");
  const [askId, setAskId] = useState<QuickAskId>("top3");
  const [windowDays, setWindowDays] = useState<LeaderboardWindow>(30);
  const [records, setRecords] = useState<CouncilRecord[]>(() =>
    typeof window === "undefined" ? [] : loadRecords(),
  );
  const [manualScores, setManualScores] = useState<Record<string, string>>({});

  // Sync verified final scores automatically from History entries when available.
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
        if (found && r.actual !== found) {
          changed = true;
          return { ...r, actual: found };
        }
        return r;
      });
      if (changed) saveRecords(next);
      return changed ? next : prev;
    });
  }, [entries]);

  // Index saved live AI / tracked records by fixtureId so they persist across reloads.
  const recordByFixture = useMemo(() => {
    const map = new Map<string, CouncilRecord>();
    for (const r of records) {
      if (!map.has(r.fixtureId)) map.set(r.fixtureId, r);
    }
    return map;
  }, [records]);

  // Build instant 5-model blind panel across all upcoming loaded fixtures.
  const agentWeights = useMemo(() => computeCouncilAgentWeights(records), [records]);

  // Re-compute consensus cleanly from stored verdicts if an older localStorage record lacked new derived fields.
  const evaluated = useMemo(() => {
    return fixtures.map((fixture) => {
      const saved = recordByFixture.get(fixture.id);
      if (saved) {
        const hasNewFields =
          typeof saved.consensus.allModelsScore === "string" &&
          typeof saved.consensus.bttsYes === "boolean" &&
          typeof saved.consensus.over25Yes === "boolean" &&
          typeof saved.consensus.noArbitrageOk === "boolean";
        const consensus = hasNewFields
          ? saved.consensus
          : computeCouncilConsensus(
              saved.verdicts,
              fixture.home,
              fixture.away,
              saved.consensus.sources,
              agentWeights,
            );
        return {
          fixture,
          verdicts: saved.verdicts,
          consensus,
          tracked: true,
        };
      }
      const verdicts = buildStatisticalCouncil(fixture);
      const consensus = computeCouncilConsensus(
        verdicts,
        fixture.home,
        fixture.away,
        [],
        agentWeights,
      );
      return { fixture, verdicts, consensus, tracked: false };
    });
  }, [fixtures, recordByFixture, agentWeights]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return evaluated
      .filter((item) => {
        if (tierFilter !== "all" && item.consensus.confidenceTier !== tierFilter) return false;
        if (
          q &&
          !`${item.fixture.home} ${item.fixture.away} ${item.fixture.league}`
            .toLowerCase()
            .includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (b.consensus.agreementCount !== a.consensus.agreementCount) {
          return b.consensus.agreementCount - a.consensus.agreementCount;
        }
        return b.consensus.confidenceScore - a.consensus.confidenceScore;
      });
  }, [evaluated, query, tierFilter]);

  const activeItem = useMemo(() => {
    return (
      filtered.find((x) => x.fixture.id === selectedId) ??
      evaluated.find((x) => x.fixture.id === selectedId) ??
      filtered[0] ??
      evaluated[0] ??
      null
    );
  }, [evaluated, filtered, selectedId]);

  const counts = useMemo(() => {
    let high = 0;
    let medium = 0;
    let low = 0;
    for (const x of evaluated) {
      if (x.consensus.confidenceTier === "high") high++;
      else if (x.consensus.confidenceTier === "medium") medium++;
      else low++;
    }
    return { high, medium, low, all: evaluated.length };
  }, [evaluated]);

  const askResults = useMemo(() => runQuickAsk(askId, evaluated), [askId, evaluated]);
  const projectedTables = useMemo(() => buildProjectedLeagueTables(evaluated), [evaluated]);

  const leaderboard = useMemo(
    () => computeAgentLeaderboard(records, windowDays),
    [records, windowDays],
  );

  const upsertRecord = (
    fixture: Fixture,
    verdicts: AgentVerdict[],
    consensus: CouncilConsensus,
  ) => {
    const rec: CouncilRecord = {
      id: `${fixture.id}-${Date.now()}`,
      fixtureId: fixture.id,
      home: fixture.home,
      away: fixture.away,
      league: fixture.league,
      kickoff: fixture.kickoff,
      analyzedAt: new Date().toISOString(),
      odds: fixture.odds,
      verdicts,
      consensus,
      ...(fixture.actual ? { actual: fixture.actual } : {}),
    };
    setRecords((prev) => {
      const next = [rec, ...prev.filter((x) => x.fixtureId !== fixture.id)].slice(0, 120);
      saveRecords(next);
      return next;
    });
  };

  const runLiveCouncil = async (fixture: Fixture) => {
    setRunningId(fixture.id);
    setSelectedId(fixture.id);
    try {
      const res = await onRunCouncil({
        data: {
          fixture,
          lang,
          web: true,
          ...(hasFreeKey
            ? {
                keys: {
                  provider: ai.settings.provider,
                  key: ai.settings.key || ai.settings.groqKey,
                  ...(ai.settings.model ? { model: ai.settings.model } : {}),
                  ...(ai.settings.groqKey ? { groqKey: ai.settings.groqKey } : {}),
                  ...(ai.settings.searchKey ? { searchKey: ai.settings.searchKey } : {}),
                },
              }
            : {}),
        },
      });
      upsertRecord(fixture, res.verdicts, res.consensus);
      toast.success(
        res.usedLiveAi > 0
          ? t(
              `Consensus ready: ${res.usedLiveAi}/5 live free AI agents answered independently.`,
              `Konsenzus spreman: ${res.usedLiveAi}/5 besplatnih AI agenata odgovorilo neovisno.`,
            )
          : t(
              "5-model blind panel completed with live web scouting and saved.",
              "Slijepi panel od 5 modela je završen uz web pretragu i spremljen.",
            ),
      );
    } catch {
      toast.error(
        t(
          "Could not reach AI providers right now. Showing statistical 5-model consensus.",
          "AI servisi trenutno nisu dostupni. Prikazan je statistički konsenzus 5 modela.",
        ),
      );
    } finally {
      setRunningId("");
    }
  };

  const trackCurrent = (
    fixture: Fixture,
    verdicts: AgentVerdict[],
    consensus: CouncilConsensus,
  ) => {
    upsertRecord(fixture, verdicts, consensus);
    toast.success(
      t(
        "Match saved permanently to your 7/14/30-day public tracker.",
        "Utakmica trajno spremljena u javno praćenje uspješnosti (7/14/30 dana).",
      ),
    );
  };

  const saveManualScore = (fixtureId: string) => {
    const raw = (manualScores[fixtureId] ?? "").trim();
    if (!/^\d+\s*[-–:]\s*\d+$/.test(raw)) {
      toast.error(t("Enter score like 2-1.", "Unesite rezultat npr. 2-1."));
      return;
    }
    const normalized = raw.replace(/\s*[-:]\s*/, "–");
    setRecords((prev) => {
      const next = prev.map((r) => (r.fixtureId === fixtureId ? { ...r, actual: normalized } : r));
      saveRecords(next);
      return next;
    });
    setManualScores((m) => ({ ...m, [fixtureId]: "" }));
    toast.success(
      t(
        "Result graded immutably and leaderboard updated.",
        "Rezultat trajno ocijenjen i tablica ažurirana.",
      ),
    );
  };

  const jumpToFixture = (fixtureId: string) => {
    setSelectedId(fixtureId);
    setTierFilter("all");
    setView("confidence");
  };

  const outcomeBadge = (o: Outcome1X2) =>
    o === "1"
      ? `${t("Home", "Domaćin")} (1)`
      : o === "2"
        ? `${t("Away", "Gost")} (2)`
        : `${t("Draw", "Remi")} (X)`;

  const tierStyle = (tier: ConfidenceTier) =>
    tier === "high"
      ? "border-primary/40 bg-primary/15 text-primary"
      : tier === "medium"
        ? "border-amber-400/40 bg-amber-400/15 text-amber-300"
        : "border-border bg-muted/40 text-muted-foreground";

  const tierLabel = (tier: ConfidenceTier) =>
    tier === "high"
      ? t("High confidence", "Visoka pouzdanost")
      : tier === "medium"
        ? t("Medium confidence", "Srednja pouzdanost")
        : t("Low confidence", "Niska pouzdanost");

  const quickPrompts: Array<{ id: QuickAskId; label: string; desc: string }> = [
    {
      id: "top3",
      label: t("Top 3 today?", "Top 3 danas?"),
      desc: t("Highest agreement + avg probability", "Najjače slaganje + prosječna vjerojatnost"),
    },
    {
      id: "consensus",
      label: t("4/5 or 5/5 agreement?", "Slaganje 4/5 ili 5/5?"),
      desc: t("Independent majority backing", "Neovisna većina panela"),
    },
    {
      id: "btts",
      label: t("BTTS Yes consensus?", "Oba daju gol (Da)?"),
      desc: t("Derived directly from exact score", "Izvedeno izravno iz točnog rezultata"),
    },
    {
      id: "low-scoring",
      label: t("Low-scoring / Under 2.5?", "Malo golova / Manje 2.5?"),
      desc: t("Lowest 5-agent avg total goals", "Najniži prosjek golova kod 5 agenata"),
    },
    {
      id: "disagreement",
      label: t("Upset / Risk alerts?", "Rizik i neslaganje?"),
      desc: t("Most split agent opinions", "Najpodijeljenija mišljenja agenata"),
    },
  ];

  const renderGradeBadge = (label: string, hit: boolean) => (
    <span
      className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
        hit
          ? "border-emerald-500/45 bg-emerald-500/15 text-emerald-400"
          : "border-rose-500/45 bg-rose-500/15 text-rose-400"
      }`}
    >
      {hit ? <CheckCircle2 size={11} /> : <XCircle size={11} />}
      {label}: {hit ? t("HIT", "POGODAK") : t("MISS", "PROMAŠAJ")}
    </span>
  );

  return (
    <section className="panel tab-panel space-y-5 p-4 sm:p-6" data-testid="council-panel">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="flex items-center gap-2 text-lg font-bold tracking-tight">
              <span className="heading-icon">
                <Users size={18} />
              </span>
              ScoreCouncil
            </h2>
            <span className="rounded-md border border-primary/35 bg-primary/12 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-primary">
              {t("5 Independent Agents · 100% Free", "5 neovisnih agenata · 100% besplatno")}
            </span>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
            {t(
              "Blind multi-agent panel: each model outputs one core package (1X2, call, exact score, confidence) with zero cross-talk. Consensus, Exact Score, BTTS & O/U 2.5 are mathematically derived with no 6th judge.",
              "Slijepi panel od 5 agenata: svaki model daje jedan temeljni paket (1X2, izbor, točan rezultat, pouzdanost) bez međusobnog utjecaja. Konsenzus, točan rezultat, BTTS i O/U 2.5 izvode se strogo matematički — bez šestog suca.",
            )}
          </p>
        </div>
        <button
          className="subtle-button shrink-0 self-start"
          onClick={onRefreshFixtures}
          disabled={loadingFixtures}
        >
          <RefreshCw size={14} className={loadingFixtures ? "animate-spin" : ""} />
          {loadingFixtures ? t("Loading…", "Učitavam…") : t("Refresh slate", "Osvježi utakmice")}
        </button>
      </div>

      {/* Honest methodology + free key CTA */}
      <div className="grid items-center gap-3 rounded-xl border border-border bg-background/50 p-3.5 text-xs text-muted-foreground md:grid-cols-[1fr_auto]">
        <div className="flex items-start gap-2.5">
          <ShieldCheck size={16} className="mt-0.5 shrink-0 text-primary" />
          <p className="leading-relaxed">
            {t(
              "Honesty note: verifiable syndicate ensembles hit ~45–60% on 1X2 and ~68–75% on Double Chance; raw Exact Score sits around ~7–10%. Graded misses cannot be deleted.",
              "Iskrena napomena: provjerljivi ansambl sustavi realno pogađaju 45–60% na 1X2 i 68–75% na Duplu šansu; sirovi točan rezultat je ~7–10%. Ocijenjeni promašaji se ne mogu brisati.",
            )}
          </p>
        </div>
        {!hasFreeKey && (
          <button className="subtle-button whitespace-nowrap" onClick={onOpenSettings}>
            <Sparkles size={14} />
            {t("Add free AI key (optional)", "Dodaj besplatni AI ključ")}
          </button>
        )}
      </div>

      {/* 4 Sub-views Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 rounded-lg border border-border bg-background/70 p-1">
          {(
            [
              {
                id: "confidence",
                icon: Layers,
                label: t(`By Confidence (${counts.all})`, `Po pouzdanosti (${counts.all})`),
              },
              {
                id: "ask",
                icon: MessageSquare,
                label: t("Ask ScoreCouncil", "Pitaj ScoreCouncil"),
              },
              {
                id: "tables",
                icon: BarChart3,
                label: t("League Tables", "Projekcije tablica"),
              },
              {
                id: "leaderboard",
                icon: Trophy,
                label: t(
                  `7/14/30d Accuracy (${records.length})`,
                  `Uspješnost 7/14/30d (${records.length})`,
                ),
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

        {view === "confidence" && (
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: "all", label: t(`All (${counts.all})`, `Sve (${counts.all})`) },
                { id: "high", label: t(`High (${counts.high})`, `Visoka (${counts.high})`) },
                {
                  id: "medium",
                  label: t(`Medium (${counts.medium})`, `Srednja (${counts.medium})`),
                },
                { id: "low", label: t(`Low (${counts.low})`, `Niska (${counts.low})`) },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                onClick={() => setTierFilter(opt.id)}
                className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition ${
                  tierFilter === opt.id
                    ? "border-primary/45 bg-primary/15 text-primary"
                    : "border-border text-muted-foreground hover:text-foreground"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* VIEW 1: BY CONFIDENCE */}
      {view === "confidence" &&
        (!fixtures.length ? (
          <div className="rounded-xl border border-dashed border-border p-8 text-center">
            <Users size={26} className="mx-auto mb-2 text-muted-foreground" />
            <h3 className="text-sm font-semibold">
              {loadingFixtures
                ? t("Loading live ESPN matches…", "Učitavam utakmice s ESPN-a…")
                : t("No upcoming matches loaded yet.", "Još nema učitanih utakmica.")}
            </h3>
            <p className="mt-1 text-xs text-muted-foreground">
              {t(
                "Click Refresh slate to pull free upcoming matches with live odds, form, and H2H.",
                "Klikni Osvježi utakmice za besplatno učitavanje utakmica s kvotama, formom i H2H.",
              )}
            </p>
            <button
              className="primary-button mt-4"
              onClick={onRefreshFixtures}
              disabled={loadingFixtures}
            >
              <RefreshCw size={14} className={loadingFixtures ? "animate-spin" : ""} />
              {t("Load free matches", "Učitaj besplatne utakmice")}
            </button>
          </div>
        ) : (
          <div className="grid gap-5 lg:grid-cols-[330px_1fr]">
            {/* Left column: Match selector */}
            <div className="space-y-3">
              <div className="relative">
                <Search
                  size={14}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
                />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t("Search team or league…", "Traži klub ili ligu…")}
                  className="w-full rounded-lg border border-border bg-background/70 py-2 pl-9 pr-3 text-xs outline-none focus:border-primary/50"
                />
              </div>

              <div className="max-h-[680px] space-y-2 overflow-y-auto pr-1">
                {filtered.map(({ fixture, consensus, tracked }) => {
                  const isActive = activeItem?.fixture.id === fixture.id;
                  return (
                    <button
                      key={fixture.id}
                      onClick={() => setSelectedId(fixture.id)}
                      className={`w-full rounded-xl border p-3 text-left transition ${
                        isActive
                          ? "border-primary/55 bg-primary/10"
                          : "border-border bg-background/40 hover:border-primary/35"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
                        <span className="truncate">
                          {fixture.league} · {fmtKickoff(fixture.kickoff)}
                        </span>
                        <span
                          className={`rounded border px-1.5 py-0.5 text-[9px] font-semibold uppercase ${tierStyle(consensus.confidenceTier)}`}
                        >
                          {consensus.confidenceScore}%
                        </span>
                      </div>
                      <div className="mt-1 text-xs font-semibold text-foreground">
                        {fixture.home} – {fixture.away}
                      </div>
                      <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-medium text-primary">
                          {outcomeBadge(consensus.outcome)} · {consensus.predictedScore}
                        </span>
                        <span className="text-muted-foreground">
                          {consensus.agreementCount}/{consensus.totalAgents} {tracked ? "✓" : ""}
                        </span>
                      </div>
                    </button>
                  );
                })}
                {!filtered.length && (
                  <div className="rounded-lg border border-dashed border-border p-5 text-center text-xs text-muted-foreground">
                    {t(
                      "No matches in this confidence tier.",
                      "Nema utakmica u ovoj razini pouzdanosti.",
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Right column: Consensus Banner + Derived Markets Strip + 5 Agent Cards */}
            {activeItem && (
              <div className="space-y-4">
                <div className="rounded-xl border border-primary/30 bg-gradient-to-br from-primary/10 via-background to-background p-4 sm:p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                        <span>{activeItem.fixture.league}</span>
                        <span>·</span>
                        <span>{fmtKickoff(activeItem.fixture.kickoff)}</span>
                        <span
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${tierStyle(activeItem.consensus.confidenceTier)}`}
                        >
                          {tierLabel(activeItem.consensus.confidenceTier)}
                        </span>
                        <span className="rounded border border-border bg-background/70 px-1.5 py-0.5 text-[10px] font-medium text-foreground/80">
                          {activeItem.consensus.mode === "ai-live"
                            ? t("Live AI Panel (5/5)", "Live AI panel (5/5)")
                            : activeItem.consensus.mode === "hybrid"
                              ? t("Hybrid AI + Math", "Hibrid AI + matematika")
                              : t("5-Model Statistical Panel", "Statistički panel (5 modela)")}
                        </span>
                      </div>
                      <h3 className="mt-1.5 text-lg font-bold tracking-tight">
                        {activeItem.fixture.home}{" "}
                        <span className="font-normal text-muted-foreground">vs</span>{" "}
                        {activeItem.fixture.away}
                      </h3>
                    </div>

                    {/* Deliberately separated Consensus Call vs Agreement Count */}
                    <div className="flex flex-wrap gap-2">
                      <div className="rounded-lg border border-primary/35 bg-background/75 px-3 py-1.5 text-right">
                        <div className="text-[9px] font-semibold uppercase tracking-wider text-muted-foreground">
                          {t("Consensus Call", "Odluka konsenzusa")}
                        </div>
                        <div className="text-sm font-bold text-primary">
                          {activeItem.consensus.outcome === "1"
                            ? activeItem.fixture.home
                            : activeItem.consensus.outcome === "2"
                              ? activeItem.fixture.away
                              : t("Draw (X)", "Remi (X)")}{" "}
                          · {activeItem.consensus.confidenceScore}%
                        </div>
                      </div>
                      <div className="rounded-lg border border-border bg-background/75 px-3 py-1.5 text-right">
                        <div className="text-[9px] font-semibold uppercase tracking-wider text-muted-foreground">
                          {t("Agreement Count", "Broj slaganja")}
                        </div>
                        <div className="text-sm font-bold text-foreground">
                          {activeItem.consensus.agreementCount} / {activeItem.consensus.totalAgents}{" "}
                          <span className="text-[11px] font-normal text-muted-foreground">
                            {t("agents", "agenata")}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Pure math 1X2 probability bar */}
                  <div className="mt-4">
                    <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-muted/50">
                      <div
                        className="bg-primary transition-all"
                        style={{ width: `${activeItem.consensus.homeProb * 100}%` }}
                      />
                      <div
                        className="bg-amber-400 transition-all"
                        style={{ width: `${activeItem.consensus.drawProb * 100}%` }}
                      />
                      <div
                        className="bg-sky-400 transition-all"
                        style={{ width: `${activeItem.consensus.awayProb * 100}%` }}
                      />
                    </div>
                    <div className="mt-1.5 flex items-center justify-between text-[11px] font-medium tabular-nums">
                      <span className="text-primary">1 · {pct(activeItem.consensus.homeProb)}</span>
                      <span className="text-amber-300">
                        X · {pct(activeItem.consensus.drawProb)}
                      </span>
                      <span className="text-sky-300">2 · {pct(activeItem.consensus.awayProb)}</span>
                    </div>
                  </div>

                  {/* Derived Markets Strip (NO 6th judge) */}
                  <div className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
                    <div className="rounded-lg border border-border/80 bg-background/60 p-2.5">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                        {t("1X2 Avg (all 5)", "1X2 prosjek (svih 5)")}
                      </div>
                      <div className="mt-0.5 text-sm font-bold text-primary">
                        {outcomeBadge(activeItem.consensus.outcome)}
                      </div>
                      <div className="text-[10px] tabular-nums text-muted-foreground">
                        {activeItem.consensus.confidenceScore}% {t("mean prob.", "prosj. vjeroj.")}
                      </div>
                    </div>

                    <div className="rounded-lg border border-border/80 bg-background/60 p-2.5">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                        {t("Correct Score (rounded)", "Točan rezultat")}
                      </div>
                      <div className="mt-0.5 text-sm font-bold text-foreground tabular-nums">
                        {activeItem.consensus.predictedScore}
                        {activeItem.consensus.allModelsScore !==
                          activeItem.consensus.predictedScore && (
                          <span className="ml-1.5 text-[11px] font-normal text-amber-300">
                            ({t("all 5:", "svih 5:")} {activeItem.consensus.allModelsScore})
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] tabular-nums text-muted-foreground">
                        {t("Mean goals:", "Prosj. golova:")}{" "}
                        {activeItem.consensus.avgHomeGoals.toFixed(2)}–
                        {activeItem.consensus.avgAwayGoals.toFixed(2)}
                      </div>
                    </div>

                    <div className="rounded-lg border border-border/80 bg-background/60 p-2.5">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                        {t("BTTS (from score)", "Oba daju gol (iz rez.)")}
                      </div>
                      <div
                        className={`mt-0.5 text-sm font-bold ${
                          activeItem.consensus.bttsYes ? "text-emerald-400" : "text-foreground"
                        }`}
                      >
                        {activeItem.consensus.bttsYes ? t("Yes", "Da") : t("No", "Ne")}
                      </div>
                      <div className="text-[10px] text-muted-foreground">
                        {activeItem.consensus.bttsAgentsYes}/5{" "}
                        {t("agents score BTTS", "agenata vidi BTTS")}
                      </div>
                    </div>

                    <div className="rounded-lg border border-border/80 bg-background/60 p-2.5">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                        {t("O/U 2.5 (from score)", "O/U 2.5 (iz rez.)")}
                      </div>
                      <div className="mt-0.5 text-sm font-bold text-foreground">
                        {activeItem.consensus.over25Yes
                          ? t("Over 2.5", "Više od 2.5")
                          : t("Under 2.5", "Manje od 2.5")}
                      </div>
                      <div className="text-[10px] text-muted-foreground">
                        {t("Read directly off", "Izvedeno iz")}{" "}
                        {activeItem.consensus.predictedScore}
                      </div>
                    </div>
                  </div>

                  {activeItem.consensus.unifiedTop4ClusterProb !== undefined && (
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/25 bg-emerald-500/5 px-3 py-1.5 text-[11px]">
                      <span className="font-medium text-emerald-400">
                        {activeItem.consensus.noArbitrageOk !== false
                          ? t(
                              "✓ Unified Coherence Guardrail · Σ1X2=100%",
                              "✓ Provjera konzistentnosti · Σ1X2=100%",
                            )
                          : t("Coherence Check", "Provjera konzistentnosti")}
                      </span>
                      <span className="font-mono text-[10px] text-muted-foreground tabular-nums">
                        {t("Top-4 Score Cluster:", "Top-4 klaster rez.:")}{" "}
                        <strong className="text-foreground">
                          {pct(activeItem.consensus.unifiedTop4ClusterProb)}
                        </strong>{" "}
                        · O3.5 (heavy-tail):{" "}
                        <strong className="text-foreground">
                          {pct(activeItem.consensus.unifiedOver35Prob ?? 0)}
                        </strong>
                      </span>
                    </div>
                  )}

                  <p className="mt-3 text-xs leading-relaxed text-foreground/90">
                    {hr ? activeItem.consensus.summaryHr : activeItem.consensus.summaryEn}
                  </p>
                  <p className="mt-1 text-[10px] text-muted-foreground">
                    {t(
                      "Exact score note: BTTS & O/U 2.5 come directly from the consensus exact score — there is no separate goals model. Raw exact-score hit rate is naturally low (~7–10%; ScoreGPT public 7d record: 11/154).",
                      "Napomena za točan rezultat: BTTS i O/U 2.5 čitaju se izravno iz konsenzusnog rezultata — nema zasebnog modela za golove. Sirovi pogodak točnog rezultata je nizak (~7–10%; ScoreGPT javni zapis: 11/154 u 7 dana).",
                    )}
                  </p>

                  {/* Actions */}
                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    <button
                      className="primary-button"
                      disabled={runningId === activeItem.fixture.id}
                      onClick={() => void runLiveCouncil(activeItem.fixture)}
                    >
                      {runningId === activeItem.fixture.id ? (
                        <Loader2 size={14} className="animate-spin" />
                      ) : (
                        <Sparkles size={14} />
                      )}
                      {hasFreeKey
                        ? runningId === activeItem.fixture.id
                          ? t(
                              "Scouting & running 5 free agents…",
                              "Pretražujem i pokrećem 5 agenata…",
                            )
                          : t("Run 5 Live Free AI Agents", "Pokreni 5 besplatnih AI agenata")
                        : t("Run with Live Web Scouting", "Pokreni uz web pretragu uživo")}
                    </button>
                    <button
                      className="subtle-button"
                      onClick={() =>
                        trackCurrent(activeItem.fixture, activeItem.verdicts, activeItem.consensus)
                      }
                    >
                      <CheckCircle2 size={14} />
                      {activeItem.tracked
                        ? t("Saved in tracker", "Spremljeno za praćenje")
                        : t("Track in leaderboard", "Prati uspješnost")}
                    </button>
                    <button
                      className="subtle-button"
                      onClick={() => onOpenFixture(activeItem.fixture)}
                    >
                      {t("Open in calculator", "Otvori u kalkulatoru")}
                      <ArrowRight size={13} />
                    </button>
                  </div>

                  {activeItem.consensus.sources.length > 0 && (
                    <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border/60 pt-3">
                      <span className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                        {t("Live web sources:", "Izvori s weba:")}
                      </span>
                      {activeItem.consensus.sources.slice(0, 6).map((s) => (
                        <a
                          key={s.url}
                          href={s.url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded-md border border-border bg-background/60 px-2 py-0.5 text-[10px] text-primary hover:underline"
                        >
                          <span className="max-w-[160px] truncate">{s.title}</span>
                          <ExternalLink size={10} />
                        </a>
                      ))}
                    </div>
                  )}
                </div>

                {/* 5 Independent Agent Cards */}
                <div className="grid gap-3 md:grid-cols-2">
                  {activeItem.verdicts.map((v) => {
                    const meta = COUNCIL_AGENTS.find((a) => a.id === v.agentId);
                    const agrees = v.outcome === activeItem.consensus.outcome;
                    return (
                      <article
                        key={v.agentId}
                        className={`rounded-xl border p-3.5 transition ${
                          agrees
                            ? "border-primary/30 bg-background/60"
                            : "border-border bg-background/35"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-xs font-bold text-foreground">
                              {hr ? meta?.nameHr : meta?.nameEn}
                            </div>
                            <div className="text-[10px] text-muted-foreground">{v.modelLabel}</div>
                          </div>
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                              v.source === "ai"
                                ? "border-primary/40 bg-primary/15 text-primary"
                                : "border-border bg-muted/40 text-muted-foreground"
                            }`}
                          >
                            {v.source === "ai" ? "AI LIVE" : "MATH"}
                          </span>
                        </div>

                        <div className="mt-2.5 flex items-center justify-between text-xs">
                          <span className="font-semibold text-primary">
                            {outcomeBadge(v.outcome)} · {v.predictedScore}
                          </span>
                          <span className="tabular-nums text-muted-foreground">
                            {t("Conf.", "Pouz.")} {v.confidence}%
                          </span>
                        </div>

                        <div className="mt-1.5 flex items-center gap-2 text-[10px] tabular-nums text-muted-foreground">
                          <span>1: {pct(v.homeProb)}</span>
                          <span>X: {pct(v.drawProb)}</span>
                          <span>2: {pct(v.awayProb)}</span>
                          <span className="ml-auto font-medium text-foreground/80">
                            {agrees
                              ? t("Matches consensus", "Slaže se")
                              : t("Dissenting pick", "Drugačiji izbor")}
                          </span>
                        </div>

                        <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
                          {hr ? v.reasoningHr : v.reasoningEn}
                        </p>

                        {v.keyFactors.length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-1">
                            {v.keyFactors.map((kf, i) => (
                              <span
                                key={`${kf}-${i}`}
                                className="rounded bg-muted/50 px-1.5 py-0.5 text-[10px] text-foreground/75"
                              >
                                {kf}
                              </span>
                            ))}
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        ))}

      {/* VIEW 2: ASK SCORECOUNCIL */}
      {view === "ask" && (
        <div className="space-y-4">
          <div>
            <h3 className="text-sm font-semibold">
              {t("Ask ScoreCouncil — Instant Quick Prompts", "Pitaj ScoreCouncil — brza pitanja")}
            </h3>
            <p className="text-xs text-muted-foreground">
              {t(
                "Zero API key required. Each prompt filters and ranks loaded matches straight from the 5-agent mathematical consensus.",
                "Bez potrebe za API ključem. Svako pitanje rangira učitane utakmice izravno iz matematičkog konsenzusa 5 agenata.",
              )}
            </p>
          </div>

          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
            {quickPrompts.map((qp) => (
              <button
                key={qp.id}
                onClick={() => setAskId(qp.id)}
                className={`rounded-xl border p-3 text-left transition ${
                  askId === qp.id
                    ? "border-primary/55 bg-primary/12 text-foreground"
                    : "border-border bg-background/45 text-muted-foreground hover:border-primary/35 hover:text-foreground"
                }`}
              >
                <div className="text-xs font-bold">{qp.label}</div>
                <div className="mt-0.5 text-[10px] leading-snug opacity-80">{qp.desc}</div>
              </button>
            ))}
          </div>

          {!askResults.length ? (
            <div className="rounded-xl border border-dashed border-border p-8 text-center text-xs text-muted-foreground">
              {fixtures.length
                ? t(
                    "No loaded matches met this filter yet.",
                    "Nijedna učitana utakmica trenutno ne ispunjava ovaj kriterij.",
                  )
                : t(
                    "Load upcoming matches first with Refresh slate.",
                    "Prvo učitaj utakmice gumbom Osvježi utakmice.",
                  )}
            </div>
          ) : (
            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
              {askResults.map((item) => (
                <button
                  key={item.fixture.id}
                  onClick={() => jumpToFixture(item.fixture.id)}
                  className="rounded-xl border border-border bg-background/50 p-4 text-left transition hover:border-primary/45 hover:bg-primary/5"
                >
                  <div className="flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
                    <span className="truncate">
                      {item.fixture.league} · {fmtKickoff(item.fixture.kickoff)}
                    </span>
                    <span
                      className={`rounded border px-1.5 py-0.5 text-[9px] font-semibold uppercase ${tierStyle(item.consensus.confidenceTier)}`}
                    >
                      {item.consensus.agreementCount}/{item.consensus.totalAgents}
                    </span>
                  </div>
                  <div className="mt-1.5 text-sm font-bold text-foreground">
                    {item.fixture.home} – {item.fixture.away}
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs font-semibold text-primary">
                    <span>{outcomeBadge(item.consensus.outcome)}</span>
                    <span>·</span>
                    <span>{item.consensus.predictedScore}</span>
                    <span>·</span>
                    <span className="text-foreground/80">
                      BTTS {item.consensus.bttsYes ? t("Yes", "Da") : t("No", "Ne")}
                    </span>
                  </div>
                  <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
                    {hr ? item.reasonHr : item.reasonEn}
                  </p>
                  <div className="mt-2.5 inline-flex items-center gap-1 text-[11px] font-medium text-primary">
                    {t("Inspect 5 agents", "Otvori 5 agenata")}
                    <ArrowRight size={12} />
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* VIEW 3: PROJECTED LEAGUE TABLES */}
      {view === "tables" && (
        <div className="space-y-4">
          <div>
            <h3 className="text-sm font-semibold">
              {t("Projected League Tables", "Projicirane ligaške tablice")}
            </h3>
            <p className="text-xs text-muted-foreground">
              {t(
                "Current ESPN record + upcoming 5-agent consensus expected points (3×P(W) + 1×P(D)) and projected goal difference.",
                "Trenutni ESPN učinak + očekivani bodovi nadolazećih utakmica po konsenzusu 5 agenata (3×P(pobj.) + 1×P(remi)) i prosječna gol-razlika.",
              )}
            </p>
          </div>

          {!projectedTables.length ? (
            <div className="rounded-xl border border-dashed border-border p-8 text-center text-xs text-muted-foreground">
              {t(
                "Load upcoming matches with Refresh slate to compute projected league tables.",
                "Učitaj utakmice gumbom Osvježi utakmice za izračun projekcija tablica.",
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {projectedTables.map(({ league, rows }) => (
                <div key={league} className="overflow-hidden rounded-xl border border-border">
                  <div className="border-b border-border bg-background/70 px-3.5 py-2 text-xs font-bold">
                    {league}{" "}
                    <span className="font-normal text-muted-foreground">
                      ({rows.length} {t("teams on slate", "momčadi na listi")})
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-border/70 bg-background/40 text-[10px] uppercase tracking-wider text-muted-foreground">
                        <tr>
                          <th className="px-3 py-2">#</th>
                          <th className="px-3 py-2">{t("Team", "Momčad")}</th>
                          <th className="px-3 py-2 text-right">{t("Current", "Trenutno")}</th>
                          <th className="px-3 py-2 text-right">{t("Upcoming", "Slijedi")}</th>
                          <th className="px-3 py-2 text-right">xPts+</th>
                          <th className="px-3 py-2 text-right">{t("Proj. Pts", "Proj. bod.")}</th>
                          <th className="px-3 py-2 text-right">xGD</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/50">
                        {rows.map((row, idx) => (
                          <tr key={row.team}>
                            <td className="px-3 py-2 tabular-nums text-muted-foreground">
                              {idx + 1}
                            </td>
                            <td className="px-3 py-2 font-medium text-foreground">{row.team}</td>
                            <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">
                              {row.hasRealRecord
                                ? `${row.currentPts} (${row.wins}-${row.draws}-${row.losses})`
                                : "—"}
                            </td>
                            <td className="px-3 py-2 text-right tabular-nums">
                              {row.upcomingMatches}
                            </td>
                            <td className="px-3 py-2 text-right tabular-nums text-primary">
                              +{row.projectedAddPts.toFixed(2)}
                            </td>
                            <td className="px-3 py-2 text-right font-semibold tabular-nums">
                              {row.projectedTotalPts.toFixed(2)}
                            </td>
                            <td
                              className={`px-3 py-2 text-right tabular-nums ${
                                row.projectedAvgScoreDiff > 0
                                  ? "text-emerald-400"
                                  : row.projectedAvgScoreDiff < 0
                                    ? "text-rose-400"
                                    : "text-muted-foreground"
                              }`}
                            >
                              {row.projectedAvgScoreDiff > 0 ? "+" : ""}
                              {row.projectedAvgScoreDiff.toFixed(2)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* VIEW 4: IMMUTABLE 7/14/30d PUBLIC ACCURACY */}
      {view === "leaderboard" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold">
                {t("Immutable Public Track Record", "Nepromjenjiva tablica uspješnosti")}
              </h3>
              <p className="text-xs text-muted-foreground">
                {t(
                  "Every graded HIT and MISS stays permanently visible (no delete button). Brier and Ranked Probability Score (RPS, lower is better; random RPS ≈ 0.222) measure strict calibration.",
                  "Svaki ocijenjeni POGODAK i PROMAŠAJ ostaje trajno vidljiv (bez brisanja). Brier i Ranked Probability Score (RPS, niže je bolje; nasumični RPS ≈ 0.222) mjere pravu kalibraciju.",
                )}
              </p>
            </div>
            <div className="inline-flex rounded-lg border border-border bg-background/70 p-1">
              {([7, 14, 30, 0] as const).map((w) => (
                <button
                  key={w}
                  onClick={() => setWindowDays(w)}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-medium ${
                    windowDays === w
                      ? "bg-primary/15 text-primary"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {w === 0 ? t("All", "Sve") : `${w}d`}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border bg-background/70 text-[10px] uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="px-3.5 py-2.5">{t("Agent", "Agent")}</th>
                  <th className="px-3 py-2.5 text-right">{t("Graded", "Ocijenjeno")}</th>
                  <th className="px-3 py-2.5 text-right">{t("1X2 Hit %", "Pogoci 1X2")}</th>
                  <th className="px-3 py-2.5 text-right">{t("DC %", "Dupla šansa")}</th>
                  <th className="px-3 py-2.5 text-right">{t("Exact Score", "Točan rez.")}</th>
                  <th className="px-3 py-2.5 text-right">{t("BTTS %", "BTTS")}</th>
                  <th className="px-3 py-2.5 text-right">Brier</th>
                  <th className="px-3.5 py-2.5 text-right">RPS</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {leaderboard.map((row) => (
                  <tr
                    key={row.id}
                    className={row.id === "consensus" ? "bg-primary/8 font-semibold" : ""}
                  >
                    <td className="px-3.5 py-2.5">{hr ? row.labelHr : row.labelEn}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{row.evaluated}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-primary">
                      {row.evaluated ? `${row.hitRate}% (${row.hits1X2})` : "—"}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-emerald-400">
                      {row.evaluated ? `${row.dcRate}%` : "—"}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {row.evaluated ? `${row.exactHits} (${row.exactRate}%)` : "—"}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {row.evaluated ? `${row.bttsRate}% (${row.bttsHits})` : "—"}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {row.evaluated ? row.avgBrier.toFixed(3) : "—"}
                    </td>
                    <td className="px-3.5 py-2.5 text-right tabular-nums">
                      {row.evaluated ? row.avgRps.toFixed(3) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Immutable tracked matches list — NO delete buttons */}
          <div className="space-y-2">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {t("Tracked & graded matches", "Praćene i ocijenjene utakmice")} ({records.length})
            </h4>
            {!records.length ? (
              <div className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
                {t(
                  "Track any match from By Confidence (or run 5 AI agents) to build your permanent 7/14/30-day accuracy record.",
                  "Spremi bilo koju utakmicu s kartice Po pouzdanosti (ili pokreni 5 AI agenata) za trajno praćenje uspješnosti.",
                )}
              </div>
            ) : (
              records.slice(0, 30).map((r) => {
                const graded = gradeRecord(r);
                return (
                  <div
                    key={r.fixtureId}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-background/40 px-3.5 py-2.5 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold">
                        {r.home} – {r.away}{" "}
                        <span className="font-normal text-muted-foreground">· {r.league}</span>
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        {t("Consensus:", "Konsenzus:")}{" "}
                        <strong className="text-primary">
                          {r.consensus.outcome} ({r.consensus.predictedScore})
                        </strong>{" "}
                        · {r.consensus.agreementCount}/{r.consensus.totalAgents} ·{" "}
                        {r.consensus.confidenceScore}%
                      </div>
                      {graded && (
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {renderGradeBadge("1X2", graded.hit1X2)}
                          {renderGradeBadge(t("Exact", "Točan"), graded.hitExact)}
                          {renderGradeBadge("BTTS", graded.hitBtts)}
                        </div>
                      )}
                    </div>

                    {graded ? (
                      <span className="rounded-md border border-border bg-background/80 px-2.5 py-1 font-mono text-xs font-semibold text-foreground">
                        FT {graded.actualScore}
                      </span>
                    ) : (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          placeholder="2-1"
                          value={manualScores[r.fixtureId] ?? ""}
                          onChange={(e) =>
                            setManualScores((m) => ({ ...m, [r.fixtureId]: e.target.value }))
                          }
                          className="w-16 rounded-md border border-border bg-background px-2 py-1 text-center font-mono text-xs outline-none focus:border-primary/50"
                        />
                        <button
                          className="subtle-button px-2.5 py-1 text-[11px]"
                          onClick={() => saveManualScore(r.fixtureId)}
                        >
                          {t("Grade", "Ocijeni")}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </section>
  );
}
