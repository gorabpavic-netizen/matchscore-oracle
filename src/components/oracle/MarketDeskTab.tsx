import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  Download,
  FileText,
  Grid3X3,
  RefreshCw,
  Search,
  ShieldCheck,
  Trophy,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import type { Entry, Fixture } from "@/lib/appData";
import {
  buildMarketDeskCsv,
  computeDeskHub,
  computeEvPct,
  evaluateMarketDesk,
  gradeDeskRecord,
  type AnalystContextFlags,
  type DeskMarketId,
  type DeskRecord,
  type DeskRiskLevel,
  type HtFtCode,
} from "@/lib/marketDesk";
import { computeQuarterKelly } from "@/lib/unifiedEngine";

const RECORDS_KEY = "scoreoracle-marketdesk-v1";
const CONTEXT_KEY = "scoreoracle-marketdesk-ctx-v1";
const pct = (n: number) => `${Math.round(n * 100)}%`;

type SubView = "match" | "htft" | "results" | "guide";

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function saveJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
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

const DEFAULT_CTX: AnalystContextFlags = {
  congestion: false,
  highStakes: false,
  keyInjury: false,
  rotationRisk: false,
  note: "",
};

type Props = {
  lang: "en" | "hr";
  fixtures: Fixture[];
  entries: Entry[];
  loadingFixtures: boolean;
  onRefreshFixtures: () => void;
  onOpenFixture: (f: Fixture) => void;
};

export function MarketDeskTab({
  lang,
  fixtures,
  entries,
  loadingFixtures,
  onRefreshFixtures,
  onOpenFixture,
}: Props) {
  const hr = lang === "hr";
  const t = (en: string, h: string) => (hr ? h : en);

  const [view, setView] = useState<SubView>("match");
  const [search, setSearch] = useState("");
  const [marketFilter, setMarketFilter] = useState<"all" | DeskMarketId | "over25" | "under25">(
    "all",
  );
  const [minProb, setMinProb] = useState(0);
  const [selectedId, setSelectedId] = useState("");
  const [evOddInputs, setEvOddInputs] = useState<Partial<Record<HtFtCode, string>>>({});
  const [manualFT, setManualFT] = useState<Record<string, string>>({});
  const [manualHT, setManualHT] = useState<Record<string, string>>({});
  const [records, setRecords] = useState<DeskRecord[]>(() =>
    typeof window === "undefined" ? [] : loadJson<DeskRecord[]>(RECORDS_KEY, []),
  );
  const [contextMap, setContextMap] = useState<Record<string, AnalystContextFlags>>(() =>
    typeof window === "undefined"
      ? {}
      : loadJson<Record<string, AnalystContextFlags>>(CONTEXT_KEY, {}),
  );

  // Sync verified final scores automatically from History entries.
  useEffect(() => {
    const byMatch = new Map<string, string>();
    for (const e of entries) {
      if (e.matchId && e.actual) byMatch.set(e.matchId, e.actual);
    }
    if (!byMatch.size) return;
    setRecords((prev) => {
      let changed = false;
      const next = prev.map((r) => {
        const found = byMatch.get(r.fixtureId);
        if (found && r.actualFT !== found) {
          changed = true;
          return { ...r, actualFT: found };
        }
        return r;
      });
      if (changed) saveJson(RECORDS_KEY, next);
      return changed ? next : prev;
    });
  }, [entries]);

  const evaluations = useMemo(() => fixtures.map((f) => evaluateMarketDesk(f)), [fixtures]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return evaluations.filter((ev) => {
      if (q && !`${ev.home} ${ev.away} ${ev.league}`.toLowerCase().includes(q)) return false;
      if (marketFilter === "over25") {
        const m = ev.markets.find((x) => x.id === "ou25");
        if (!m || m.pick !== "Over 2.5" || m.probability * 100 < minProb) return false;
      } else if (marketFilter === "under25") {
        const m = ev.markets.find((x) => x.id === "ou25");
        if (!m || m.pick !== "Under 2.5" || m.probability * 100 < minProb) return false;
      } else if (marketFilter !== "all") {
        const m = ev.markets.find((x) => x.id === marketFilter);
        if (!m || m.probability * 100 < minProb) return false;
      } else if (minProb > 0) {
        const maxP = Math.max(...ev.markets.map((x) => x.probability * 100));
        if (maxP < minProb) return false;
      }
      return true;
    });
  }, [evaluations, marketFilter, minProb, search]);

  const activeEval = useMemo(() => {
    return (
      filtered.find((x) => x.fixtureId === selectedId) ??
      evaluations.find((x) => x.fixtureId === selectedId) ??
      filtered[0] ??
      evaluations[0] ??
      null
    );
  }, [evaluations, filtered, selectedId]);

  const activeFixture = useMemo(
    () => fixtures.find((f) => f.id === activeEval?.fixtureId) ?? null,
    [activeEval, fixtures],
  );

  const activeCtx: AnalystContextFlags = activeEval
    ? (contextMap[activeEval.fixtureId] ?? DEFAULT_CTX)
    : DEFAULT_CTX;

  const updateCtx = (patch: Partial<AnalystContextFlags>) => {
    if (!activeEval) return;
    setContextMap((prev) => {
      const next = {
        ...prev,
        [activeEval.fixtureId]: { ...(prev[activeEval.fixtureId] ?? DEFAULT_CTX), ...patch },
      };
      saveJson(CONTEXT_KEY, next);
      return next;
    });
  };

  const hubRows = useMemo(() => computeDeskHub(records), [records]);

  const trackCurrent = () => {
    if (!activeEval) return;
    const picks = Object.fromEntries(
      activeEval.markets.map((m) => [
        m.id,
        { pick: m.pick, prob: m.probability, fairOdd: m.fairOdd },
      ]),
    ) as DeskRecord["picks"];
    const rec: DeskRecord = {
      id: `${activeEval.fixtureId}-${Date.now()}`,
      fixtureId: activeEval.fixtureId,
      home: activeEval.home,
      away: activeEval.away,
      league: activeEval.league,
      kickoff: activeEval.kickoff,
      trackedAt: new Date().toISOString(),
      picks,
    };
    setRecords((prev) => {
      const next = [rec, ...prev.filter((r) => r.fixtureId !== activeEval.fixtureId)].slice(0, 150);
      saveJson(RECORDS_KEY, next);
      return next;
    });
    toast.success(
      t(
        "All 5 market picks locked into your permanent Public Results Log.",
        "Svih 5 tržišta zaključano u javnu evidenciju rezultata.",
      ),
    );
  };

  const exportCsv = () => {
    if (!filtered.length) {
      toast.error(t("No matches to export.", "Nema utakmica za izvoz."));
      return;
    }
    const csv = buildMarketDeskCsv(filtered);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `marketdesk-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(t("Filtered slate exported as CSV.", "Filtrirana lista izvezena u CSV."));
  };

  const gradeManual = (fixtureId: string) => {
    const ft = (manualFT[fixtureId] ?? "").trim();
    const ht = (manualHT[fixtureId] ?? "").trim();
    if (!/^\d+\s*[-–:]\s*\d+$/.test(ft)) {
      toast.error(t("Enter FT score like 2-1.", "Unesite FT rezultat npr. 2-1."));
      return;
    }
    if (ht && !/^\d+\s*[-–:]\s*\d+$/.test(ht)) {
      toast.error(t("Enter HT score like 1-0 (or leave blank).", "Unesite HT rezultat npr. 1-0."));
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
      saveJson(RECORDS_KEY, next);
      return next;
    });
    setManualFT((m) => ({ ...m, [fixtureId]: "" }));
    setManualHT((m) => ({ ...m, [fixtureId]: "" }));
    toast.success(t("Results graded permanently.", "Rezultati trajno ocijenjeni."));
  };

  const riskBadge = (risk: DeskRiskLevel) => {
    const map: Record<DeskRiskLevel, { cls: string; en: string; hr: string }> = {
      low: {
        cls: "border-emerald-500/45 bg-emerald-500/15 text-emerald-400",
        en: "Low risk",
        hr: "Niži rizik",
      },
      medium: {
        cls: "border-sky-400/45 bg-sky-400/15 text-sky-300",
        en: "Medium risk",
        hr: "Srednji rizik",
      },
      "medium-high": {
        cls: "border-amber-400/45 bg-amber-400/15 text-amber-300",
        en: "Med–High risk",
        hr: "Srednje–viši rizik",
      },
      high: {
        cls: "border-rose-500/45 bg-rose-500/15 text-rose-400",
        en: "High risk (9 combos)",
        hr: "Visoki rizik (9 komb.)",
      },
    };
    const info = map[risk];
    return (
      <span
        className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${info.cls}`}
      >
        {hr ? info.hr : info.en}
      </span>
    );
  };

  const renderGradeBadge = (label: string, hit: boolean | undefined) => {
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

  const isTracked = (id: string) => records.some((r) => r.fixtureId === id);

  return (
    <section className="panel tab-panel space-y-5 p-4 sm:p-6" data-testid="marketdesk-panel">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="flex items-center gap-2 text-lg font-bold tracking-tight">
              <span className="heading-icon">
                <FileText size={18} />
              </span>
              MarketDesk
            </h2>
            <span className="rounded-md border border-emerald-500/40 bg-emerald-500/12 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-400">
              {t(
                "Full VIP Unlocked · No Ads · 100% Free",
                "Puni VIP otključan · Bez reklama · 100% besplatno",
              )}
            </span>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
            {t(
              "Market-by-market football analysis ('one match, one page'). Every market — BTTS, Over/Under 2.5, Double Chance, 1X2, and 9-combo HT/FT — receives its own odds, risk badge, Case FOR, Case AGAINST, and 2-step analyst context check.",
              "Analiza tržište po tržište („jedna utakmica, jedna stranica”). Svako tržište — BTTS, Više/Manje 2,5, Dupla šansa, 1X2 i HT/FT (9 kombinacija) — dobiva vlastitu kvotu, razinu rizika, argument ZA, argument PROTIV i provjeru konteksta u 2 koraka.",
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start shrink-0">
          <button className="subtle-button" onClick={exportCsv} disabled={!filtered.length}>
            <Download size={14} />
            CSV
          </button>
          <button className="subtle-button" onClick={onRefreshFixtures} disabled={loadingFixtures}>
            <RefreshCw size={14} className={loadingFixtures ? "animate-spin" : ""} />
            {loadingFixtures ? t("Loading…", "Učitavam…") : t("Refresh slate", "Osvježi utakmice")}
          </button>
        </div>
      </div>

      {/* Transparency banner */}
      <div className="flex items-start gap-2.5 rounded-xl border border-border bg-background/50 p-3.5 text-xs text-muted-foreground">
        <ShieldCheck size={16} className="mt-0.5 shrink-0 text-primary" />
        <p className="leading-relaxed">
          {t(
            "No ads, no credits, no subscriptions, and no real-money betting. Informational analysis only: two-outcome markets (Double Chance, BTTS, O/U 2.5) carry far lower variance than 9-combination HT/FT. Both hits and misses are logged openly.",
            "Bez reklama, bez kredita, bez pretplata i bez pravih uplata. Isključivo za informacije i zabavu: tržišta s 2 ishoda (Dupla šansa, BTTS, O/U 2,5) znatno su stabilnija od HT/FT-a (9 kombinacija). Bilježe se i pogoci i promašaji.",
          )}
        </p>
      </div>

      {/* 4 Sub-views Navigation */}
      <div className="flex flex-wrap items-center gap-1 rounded-lg border border-border bg-background/70 p-1">
        {(
          [
            {
              id: "match",
              icon: FileText,
              label: t(
                `One Match, One Page (${filtered.length})`,
                `Jedna utakmica (${filtered.length})`,
              ),
            },
            {
              id: "htft",
              icon: Grid3X3,
              label: t("HT/FT Lab & EV (9 Combos)", "HT/FT Lab i EV (9 komb.)"),
            },
            {
              id: "results",
              icon: Trophy,
              label: t(
                `Public Results Log (${records.length})`,
                `Javni rezultati (${records.length})`,
              ),
            },
            {
              id: "guide",
              icon: BookOpen,
              label: t("Compare & Risk Guide", "Usporedba i rizik"),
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

      {/* VIEW 1: ONE MATCH, ONE PAGE */}
      {view === "match" &&
        (!evaluations.length ? (
          <div className="rounded-xl border border-dashed border-border p-8 text-center">
            <FileText size={26} className="mx-auto mb-2 text-muted-foreground" />
            <h3 className="text-sm font-semibold">
              {loadingFixtures
                ? t("Loading upcoming ESPN matches…", "Učitavam nadolazeće ESPN utakmice…")
                : t("No matches loaded yet.", "Još nema učitanih utakmica.")}
            </h3>
            <p className="mt-1 text-xs text-muted-foreground">
              {t(
                "Click Refresh slate to generate independent market-by-market dossiers.",
                "Klikni Osvježi utakmice za generiranje analiza tržište po tržište.",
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
          <div className="space-y-4">
            {/* Free Screener Filters */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[200px] flex-1">
                <Search
                  size={14}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
                />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t("Search team or league…", "Traži klub ili ligu…")}
                  className="w-full rounded-lg border border-border bg-background/70 py-1.5 pl-9 pr-3 text-xs outline-none focus:border-primary/50"
                />
              </div>
              <select
                value={marketFilter}
                onChange={(e) => setMarketFilter(e.target.value as typeof marketFilter)}
                aria-label={t("Filter market", "Filtriraj tržište")}
                className="rounded-lg border border-border bg-background/70 px-2.5 py-1.5 text-xs outline-none focus:border-primary/50"
              >
                <option value="all">{t("All 5 markets", "Svih 5 tržišta")}</option>
                <option value="dc">{t("Double Chance", "Dupla šansa")}</option>
                <option value="btts">BTTS</option>
                <option value="over25">{t("Over 2.5", "Više od 2,5")}</option>
                <option value="under25">{t("Under 2.5", "Manje od 2,5")}</option>
                <option value="result1x2">1X2</option>
                <option value="htft">HT/FT</option>
              </select>
              <select
                value={String(minProb)}
                onChange={(e) => setMinProb(Number(e.target.value))}
                aria-label={t("Minimum probability", "Minimalna vjerojatnost")}
                className="rounded-lg border border-border bg-background/70 px-2.5 py-1.5 text-xs outline-none focus:border-primary/50"
              >
                <option value="0">{t("Any prob %", "Svi postoci")}</option>
                <option value="55">55%+</option>
                <option value="65">65%+</option>
                <option value="75">75%+</option>
              </select>
            </div>

            <div className="grid gap-5 lg:grid-cols-[310px_1fr]">
              {/* Left fixture list */}
              <div className="max-h-[760px] space-y-2 overflow-y-auto pr-1">
                {filtered.map((ev) => {
                  const active = activeEval?.fixtureId === ev.fixtureId;
                  const dc = ev.markets.find((m) => m.id === "dc");
                  const btts = ev.markets.find((m) => m.id === "btts");
                  const ou = ev.markets.find((m) => m.id === "ou25");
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
                        <span className="font-mono text-primary">HT/FT {ev.topHtFt.code}</span>
                      </div>
                      <div className="mt-1 text-xs font-semibold text-foreground">
                        {ev.home} – {ev.away}
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-1 text-[10px] tabular-nums">
                        {dc && (
                          <span className="rounded border border-emerald-500/35 bg-emerald-500/10 px-1.5 py-0.5 text-emerald-400">
                            {dc.pick} {pct(dc.probability)}
                          </span>
                        )}
                        {btts && (
                          <span className="rounded border border-border bg-background/60 px-1.5 py-0.5 text-muted-foreground">
                            BTTS {btts.pick}
                          </span>
                        )}
                        {ou && (
                          <span className="rounded border border-border bg-background/60 px-1.5 py-0.5 text-muted-foreground">
                            {ou.pick === "Over 2.5" ? "O2.5" : "U2.5"}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
                {!filtered.length && (
                  <div className="rounded-lg border border-dashed border-border p-5 text-center text-xs text-muted-foreground">
                    {t("No fixtures match these filters.", "Nema utakmica za zadane filtre.")}
                  </div>
                )}
              </div>

              {/* Right: Complete One-Match-One-Page Dossier */}
              {activeEval && (
                <div className="space-y-4">
                  {/* Match Header */}
                  <div className="rounded-xl border border-primary/30 bg-gradient-to-br from-primary/10 via-background to-background p-4 sm:p-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                          <span>{activeEval.league}</span>
                          <span>·</span>
                          <span>{fmtKickoff(activeEval.kickoff)}</span>
                          <span className="rounded border border-border bg-background/70 px-1.5 py-0.5 font-mono text-[10px] text-foreground">
                            xG {activeEval.lambdaHome.toFixed(2)} –{" "}
                            {activeEval.lambdaAway.toFixed(2)}
                          </span>
                          {activeEval.over35Prob !== undefined && (
                            <span className="rounded border border-emerald-500/35 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] text-emerald-400">
                              {activeEval.noArbitrageOk !== false ? "✓ " : ""}O3.5{" "}
                              {pct(activeEval.over35Prob)} · Top-4{" "}
                              {pct(activeEval.top4ClusterProb ?? 0)}
                            </span>
                          )}
                        </div>
                        <h3 className="mt-1 text-lg font-bold tracking-tight">
                          {activeEval.home}{" "}
                          <span className="font-normal text-muted-foreground">vs</span>{" "}
                          {activeEval.away}
                        </h3>
                        <div className="mt-1.5 flex flex-wrap gap-2 text-[11px] text-muted-foreground">
                          {activeEval.homeForm && (
                            <span className="rounded bg-muted/50 px-1.5 py-0.5">
                              {activeEval.home}: {activeEval.homeForm}
                            </span>
                          )}
                          {activeEval.awayForm && (
                            <span className="rounded bg-muted/50 px-1.5 py-0.5">
                              {activeEval.away}: {activeEval.awayForm}
                            </span>
                          )}
                          {activeEval.h2h && (
                            <span className="rounded bg-muted/50 px-1.5 py-0.5">
                              H2H: {activeEval.h2h}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button className="primary-button text-xs" onClick={trackCurrent}>
                          <CheckCircle2 size={13} />
                          {isTracked(activeEval.fixtureId)
                            ? t("Tracked in Results Log", "U evidenciji")
                            : t("Track all 5 markets", "Prati svih 5 tržišta")}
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

                    {/* Step 2: Human Analyst Context Overlay */}
                    <div className="mt-4 rounded-xl border border-border bg-background/60 p-3">
                      <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold text-foreground">
                        <ClipboardCheck size={14} className="text-primary" />
                        {t(
                          "Step 2 — Analyst Context Check (saved locally on your device)",
                          "Korak 2 — Analitička provjera konteksta (sprema se lokalno)",
                        )}
                      </div>
                      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5 text-[11px] text-muted-foreground">
                        {(
                          [
                            {
                              key: "congestion",
                              en: "Fixture congestion / fatigue",
                              hr: "Zgusnut raspored / umor",
                            },
                            {
                              key: "highStakes",
                              en: "High stakes / derby",
                              hr: "Visoki ulog / derbi",
                            },
                            {
                              key: "keyInjury",
                              en: "Key injury / absence",
                              hr: "Ključna ozljeda / izostanak",
                            },
                            {
                              key: "rotationRisk",
                              en: "Rotation / cup priority",
                              hr: "Rotacija / prioritet kupa",
                            },
                          ] as const
                        ).map((flag) => (
                          <label
                            key={flag.key}
                            className="inline-flex cursor-pointer items-center gap-1.5"
                          >
                            <input
                              type="checkbox"
                              checked={activeCtx[flag.key]}
                              onChange={(e) => updateCtx({ [flag.key]: e.target.checked })}
                              className="accent-emerald-500"
                            />
                            <span
                              className={activeCtx[flag.key] ? "font-medium text-amber-300" : ""}
                            >
                              {hr ? flag.hr : flag.en}
                            </span>
                          </label>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* 5 Independent Market-by-Market Cards (Case FOR + Case AGAINST) */}
                  <div className="space-y-3">
                    {activeEval.markets.map((m) => (
                      <article
                        key={m.id}
                        className="rounded-xl border border-border bg-background/55 p-4 space-y-3"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <h4 className="text-sm font-bold text-foreground">
                                {hr ? m.titleHr : m.titleEn}
                              </h4>
                              {riskBadge(m.risk)}
                              <span className="text-[10px] text-muted-foreground">
                                {m.outcomesCount} {t("outcomes", "ishoda")}
                              </span>
                            </div>
                            <div className="mt-1 text-base font-bold text-primary">
                              {hr ? m.pickLabelHr : m.pickLabelEn}
                            </div>
                          </div>

                          <div className="flex flex-wrap gap-2 text-right font-mono text-xs tabular-nums">
                            <div className="rounded-lg border border-border bg-background/80 px-2.5 py-1">
                              <div className="text-[9px] uppercase text-muted-foreground">
                                {t("Prob.", "Vjeroj.")}
                              </div>
                              <div className="font-bold text-foreground">{pct(m.probability)}</div>
                            </div>
                            <div className="rounded-lg border border-border bg-background/80 px-2.5 py-1">
                              <div className="text-[9px] uppercase text-muted-foreground">
                                {t("Fair odd", "Fer kvota")}
                              </div>
                              <div className="font-bold text-foreground">
                                {m.fairOdd.toFixed(2)}
                              </div>
                            </div>
                            {m.bookOdd !== null && (
                              <div className="rounded-lg border border-primary/35 bg-primary/10 px-2.5 py-1">
                                <div className="text-[9px] uppercase text-primary/80">
                                  {t("Market", "Kvota")}
                                </div>
                                <div className="font-bold text-primary">{m.bookOdd.toFixed(2)}</div>
                              </div>
                            )}
                            {m.edgePct !== null && (
                              <div
                                className={`rounded-lg border px-2.5 py-1 ${
                                  m.edgePct > 0
                                    ? "border-emerald-500/45 bg-emerald-500/12 text-emerald-400"
                                    : "border-border bg-background/70 text-muted-foreground"
                                }`}
                              >
                                <div className="text-[9px] uppercase">EV</div>
                                <div className="font-bold">
                                  {m.edgePct > 0 ? "+" : ""}
                                  {m.edgePct.toFixed(1)}%
                                  {m.quarterKellyPct && m.quarterKellyPct > 0
                                    ? ` · ¼K ${m.quarterKellyPct.toFixed(1)}%`
                                    : ""}
                                </div>
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="grid gap-3 md:grid-cols-2 text-xs">
                          <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-3">
                            <div className="mb-1.5 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-emerald-400">
                              <CheckCircle2 size={12} />
                              {t("Case FOR (Supports pick)", "Što ide u prilog")}
                            </div>
                            <ul className="space-y-1 text-[11px] leading-relaxed text-foreground/85">
                              {(hr ? m.prosHr : m.prosEn).map((line, i) => (
                                <li key={i}>• {line}</li>
                              ))}
                            </ul>
                          </div>
                          <div className="rounded-lg border border-rose-500/25 bg-rose-500/5 p-3">
                            <div className="mb-1.5 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-rose-400">
                              <AlertTriangle size={12} />
                              {t("Case AGAINST (What can go wrong)", "Što može poći po zlu")}
                            </div>
                            <ul className="space-y-1 text-[11px] leading-relaxed text-foreground/85">
                              {(hr ? m.consHr : m.consEn).map((line, i) => (
                                <li key={i}>• {line}</li>
                              ))}
                            </ul>
                          </div>
                        </div>

                        {m.id === "htft" && (
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px] tabular-nums">
                              {activeEval.top3HtFt.map((cell, idx) => (
                                <span
                                  key={cell.code}
                                  className={`rounded border px-2 py-0.5 font-mono ${
                                    idx === 0
                                      ? "border-primary/45 bg-primary/12 text-primary font-semibold"
                                      : "border-border bg-background/60 text-muted-foreground"
                                  }`}
                                >
                                  {cell.code} {pct(cell.probability)}
                                </span>
                              ))}
                              <span className="rounded border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 font-mono text-emerald-400">
                                Top-3 = {pct(activeEval.top3Coverage)}
                              </span>
                              <span className="rounded border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 font-mono text-amber-300">
                                1/X+2/X {pct(activeEval.equalizerProb)}
                              </span>
                            </div>
                            <button
                              onClick={() => setView("htft")}
                              className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-primary hover:underline"
                            >
                              {t(
                                "Inspect all 9 HT/FT combinations & EV Checker →",
                                "Otvori svih 9 HT/FT kombinacija i EV kalkulator →",
                              )}
                            </button>
                          </div>
                        )}
                      </article>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        ))}

      {/* VIEW 2: HT/FT 9-COMBINATION LAB & EV CALCULATOR */}
      {view === "htft" &&
        (!activeEval ? (
          <div className="rounded-xl border border-dashed border-border p-8 text-center text-xs text-muted-foreground">
            {t(
              "Load matches first with Refresh slate.",
              "Prvo učitaj utakmice gumbom Osvježi utakmice.",
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-foreground">
                    {activeEval.home} – {activeEval.away}{" "}
                    <span className="font-normal text-muted-foreground">· {activeEval.league}</span>
                  </h3>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    {t(
                      `6-segment Markov HT/FT + Bayesian reversal shrinkage: 1H λ=${activeEval.lambda1H.toFixed(2)} (45%) · 2H λ=${activeEval.lambda2H.toFixed(2)} (55%) · Top-3=${pct(activeEval.top3Coverage)} · 1/X+2/X=${pct(activeEval.equalizerProb)} · Reversal 1/2+2/1=${pct(activeEval.reversalProb)}.`,
                      `6-segmentni Markov HT/FT + Bayesova korekcija preokreta: 1H λ=${activeEval.lambda1H.toFixed(2)} (45%) · 2H λ=${activeEval.lambda2H.toFixed(2)} (55%) · Top-3=${pct(activeEval.top3Coverage)} · 1/X+2/X=${pct(activeEval.equalizerProb)} · Preokret 1/2+2/1=${pct(activeEval.reversalProb)}.`,
                    )}
                  </p>
                </div>
                {riskBadge("high")}
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {activeEval.htftMatrix.map((cell) => {
                const rawOdd = Number(evOddInputs[cell.code] ?? "");
                const validOdd = Number.isFinite(rawOdd) && rawOdd > 1.01;
                const evPct = validOdd ? computeEvPct(cell.probability, rawOdd) : null;
                const kelly = validOdd
                  ? computeQuarterKelly(cell.probability, rawOdd, { isLongshot9Way: true })
                  : null;
                const isTop = cell.code === activeEval.topHtFt.code;
                return (
                  <div
                    key={cell.code}
                    className={`rounded-xl border p-3.5 space-y-2 ${
                      isTop ? "border-primary/55 bg-primary/10" : "border-border bg-background/50"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-mono text-lg font-bold text-foreground">
                          {cell.code}
                          {isTop && (
                            <span className="ml-2 rounded bg-primary/20 px-1.5 py-0.5 text-[9px] font-sans uppercase text-primary">
                              Top
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          {hr ? cell.labelHr : cell.labelEn}
                        </div>
                      </div>
                      <div className="text-right font-mono tabular-nums">
                        <div className="text-sm font-bold text-primary">
                          {pct(cell.probability)}
                        </div>
                        <div className="text-[10px] text-muted-foreground">
                          {t("Fair", "Fer")} {cell.fairOdd.toFixed(2)}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <input
                        type="number"
                        step="0.05"
                        min="1.05"
                        max="200"
                        placeholder={t("Book odd", "Kvota")}
                        value={evOddInputs[cell.code] ?? ""}
                        onChange={(e) =>
                          setEvOddInputs((prev) => ({ ...prev, [cell.code]: e.target.value }))
                        }
                        className="w-24 rounded-md border border-border bg-background px-2 py-1 font-mono text-xs outline-none focus:border-primary/50"
                      />
                      <span
                        className={`text-xs font-mono font-bold tabular-nums ${
                          evPct === null
                            ? "text-muted-foreground"
                            : evPct > 0
                              ? "text-emerald-400"
                              : "text-rose-400"
                        }`}
                      >
                        {evPct === null
                          ? t("Enter odd → EV", "Upiši kvotu → EV")
                          : `EV ${evPct > 0 ? "+" : ""}${evPct.toFixed(1)}%`}
                      </span>
                      {kelly?.worthPlaying && (
                        <span className="rounded border border-emerald-500/40 bg-emerald-500/12 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-400">
                          0.25× Kelly {kelly.quarterKellyPct.toFixed(1)}%
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}

      {/* VIEW 3: IMMUTABLE PUBLIC RESULTS LOG */}
      {view === "results" && (
        <div className="space-y-4">
          <div>
            <h3 className="text-sm font-semibold">
              {t(
                "Public Results Log (Open Free · No Deletes)",
                "Javna evidencija rezultata (otvoreno svima · bez brisanja)",
              )}
            </h3>
            <p className="text-xs text-muted-foreground">
              {t(
                "Both winning and losing predictions remain permanently recorded across all 5 markets. Enter FT score (+ optional HT score to grade HT/FT).",
                "Svi pogoci i svi promašaji trajno su vidljivi kroz svih 5 tržišta. Unesi FT rezultat (+ HT rezultat za ocjenu HT/FT).",
              )}
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {hubRows.map((row) => (
              <div key={row.id} className="rounded-xl border border-border bg-background/55 p-3">
                <div className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                  {hr ? row.labelHr : row.labelEn}
                </div>
                <div className="mt-1 text-2xl font-bold tabular-nums text-primary">
                  {row.graded ? `${row.hitRate}%` : "—"}
                </div>
                <div className="text-[10px] text-muted-foreground tabular-nums">
                  {row.hits}/{row.graded} {t("hits", "pog.")}
                  {row.graded ? ` · Brier ${row.avgBrier.toFixed(3)}` : ""}
                </div>
              </div>
            ))}
          </div>

          {!records.length ? (
            <div className="rounded-xl border border-dashed border-border p-8 text-center text-xs text-muted-foreground">
              {t(
                "Click Track all 5 markets on any match to start your permanent transparent log.",
                "Klikni Prati svih 5 tržišta na bilo kojoj utakmici za početak trajne evidencije.",
              )}
            </div>
          ) : (
            <div className="space-y-2">
              {records.map((r) => {
                const g = gradeDeskRecord(r);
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
                        DC {r.picks.dc.pick} · BTTS {r.picks.btts.pick} · {r.picks.ou25.pick} · 1X2{" "}
                        {r.picks.result1x2.pick} · HT/FT {r.picks.htft.pick}
                      </div>
                      {(r.actualFT || r.actualHT) && (
                        <div className="flex flex-wrap gap-1.5 pt-0.5">
                          {renderGradeBadge("DC", g.dc)}
                          {renderGradeBadge("BTTS", g.btts)}
                          {renderGradeBadge("O/U 2.5", g.ou25)}
                          {renderGradeBadge("1X2", g.result1x2)}
                          {renderGradeBadge("HT/FT", g.htft)}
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

      {/* VIEW 4: COMPARE & RISK GUIDE */}
      {view === "guide" && (
        <div className="space-y-4 text-xs">
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border bg-background/70 text-[10px] uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="px-3.5 py-2.5">{t("Platform", "Platforma")}</th>
                  <th className="px-3 py-2.5">{t("Price", "Cijena")}</th>
                  <th className="px-3 py-2.5">{t("Ads", "Reklame")}</th>
                  <th className="px-3.5 py-2.5">{t("Main Strength", "Glavna prednost")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                <tr className="bg-primary/8 font-semibold">
                  <td className="px-3.5 py-2.5 text-primary">MarketDesk (this tab)</td>
                  <td className="px-3 py-2.5 text-emerald-400">
                    {t("100% Free", "100% besplatno")}
                  </td>
                  <td className="px-3 py-2.5 text-emerald-400">{t("None", "Nema")}</td>
                  <td className="px-3.5 py-2.5 font-normal text-muted-foreground">
                    {t(
                      "5 independent markets, Case FOR & AGAINST, 9-way HT/FT EV Lab, CSV export & permanent log",
                      "5 zasebnih tržišta, ZA i PROTIV argumenti, 9-komb. HT/FT EV kalkulator, CSV izvoz i trajni zapis",
                    )}
                  </td>
                </tr>
                <tr>
                  <td className="px-3.5 py-2.5 font-medium">FootyStats Premium</td>
                  <td className="px-3 py-2.5">£19.99–£26.99/mo</td>
                  <td className="px-3 py-2.5">{t("Paid ad-free", "Plaćeno")}</td>
                  <td className="px-3.5 py-2.5 text-muted-foreground">
                    {t(
                      "1,500+ leagues, huge historical DB, custom filters & CSV export",
                      "1.500+ natjecanja, ogromna baza, filtriranje i CSV izvoz",
                    )}
                  </td>
                </tr>
                <tr>
                  <td className="px-3.5 py-2.5 font-medium">Forebet</td>
                  <td className="px-3 py-2.5">{t("Free", "Besplatno")}</td>
                  <td className="px-3 py-2.5">{t("Yes (ads)", "Da (reklame)")}</td>
                  <td className="px-3.5 py-2.5 text-muted-foreground">
                    {t(
                      "1,200+ leagues with classic Poisson probabilities",
                      "1.200+ liga s klasičnim Poisson vjerojatnostima",
                    )}
                  </td>
                </tr>
                <tr>
                  <td className="px-3.5 py-2.5 font-medium">Predixa AI (concept ref.)</td>
                  <td className="px-3 py-2.5">{t("Credits + VIP", "Krediti + VIP")}</td>
                  <td className="px-3 py-2.5">{t("Yes (ads)", "Da (reklame)")}</td>
                  <td className="px-3.5 py-2.5 text-muted-foreground">
                    {t(
                      "2-step AI + human analyst commentary per market",
                      "Dva koraka: AI + ljudski kontekst po tržištu",
                    )}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="rounded-xl border border-border bg-background/50 p-4 space-y-2 text-[11px] leading-relaxed text-muted-foreground">
            <h4 className="text-xs font-bold text-foreground">
              {t(
                "Why HT/FT Is Much Harder Than BTTS / Over 2.5",
                "Zašto je HT/FT znatno teži od BTTS-a i Over 2,5",
              )}
            </h4>
            <p>
              {t(
                "BTTS, Over/Under 2.5, and Double Chance are 2-outcome markets with much steadier variance. HT/FT has 9 combinations (1/1, 1/X, 1/2, X/1, X/X, X/2, 2/1, 2/X, 2/2). A single early goal, missed penalty, or red card destroys the half-time leg even when the team still wins at full time.",
                "BTTS, Više/Manje 2,5 i Dupla šansa tržišta su s 2 ishoda i puno manjom varijancom. HT/FT ima 9 kombinacija (1/1, 1/X, 1/2, X/1, X/X, X/2, 2/1, 2/X, 2/2). Jedan rani gol, promašeni penal ili crveni karton ruše poluvrijeme čak i kad momčad pobijedi na kraju.",
              )}
            </p>
            <p>
              {t(
                "Honesty note: MarketDesk does not publish an independently audited multi-year track record and never accepts bets. Treat every probability as an analytical estimate, never a guarantee.",
                "Iskrena napomena: MarketDesk nema neovisno revidiranu dugoročnu stopu pogodaka i ne prima uplate. Svaku vjerojatnost shvati isključivo kao analitičku procjenu, nikako kao jamstvo.",
              )}
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
