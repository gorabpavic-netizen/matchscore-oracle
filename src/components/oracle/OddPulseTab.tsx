import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  BookmarkCheck,
  Check,
  Filter,
  Flame,
  Gauge,
  Plus,
  Radar,
  RefreshCw,
  Scale,
  Search,
  ShieldCheck,
  Sparkles,
  Target,
  Trash2,
  TrendingDown,
  Waves,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import type { Entry, Fixture } from "@/lib/appData";
import type { LiveMatchDetail, LiveMatchSummary } from "@/lib/goalpulse";
import type { Odds } from "@/lib/calculationEngine";
import {
  BUILT_IN_FILTERS,
  assessMoneywaySignal,
  buildEvTrapTable,
  buildGoalsDailyBoard,
  computeOddsDropRows,
  computeOddPulseStats,
  evaluateFilterMatch,
  evaluateManualSharpVsSoft,
  gradeOddPulseRecord,
  runMonteCarloMatch,
  scanBookmakerAnomalies,
  summarizeGoalsVerdict,
  type FilterMarket,
  type GoalsBoardFilter,
  type GoalsMarketDecision,
  type MonteCarloSummary,
  type OddsDropSnapshot,
  type OddPulseLogRecord,
  type SavedFilterPreset,
  type SimMarketKey,
} from "@/lib/oddpulse";
import { computeQuarterKelly } from "@/lib/unifiedEngine";

type SubView = "goals" | "sim" | "filters" | "sharp" | "log";

const LOG_KEY = "scoreoracle-oddpulse-log-v1";
const FILTERS_KEY = "scoreoracle-oddpulse-filters-v1";
const SNAPSHOTS_KEY = "scoreoracle-oddpulse-snapshots-v1";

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

const pct = (p: number) => `${(p * 100).toFixed(1)}%`;
const eur = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(2)} €`;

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

export function OddPulseTab({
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

  const [view, setView] = useState<SubView>("goals");
  const [goalsFilter, setGoalsFilter] = useState<GoalsBoardFilter>("all");
  const [goalsSearch, setGoalsSearch] = useState("");
  const [selectedFixtureId, setSelectedFixtureId] = useState<string>("");
  const [fullSimCache, setFullSimCache] = useState<Record<string, MonteCarloSummary>>({});
  const [runningSim, setRunningSim] = useState(false);
  const [manualOdds, setManualOdds] = useState<Record<string, string>>({});
  const [marketGroup, setMarketGroup] = useState<
    "ALL" | "1X2" | "BTTS" | "Goals" | "Double" | "Special"
  >("ALL");

  // Filters & EV Trap table state
  const [customFilters, setCustomFilters] = useState<SavedFilterPreset[]>(() =>
    loadJson<SavedFilterPreset[]>(FILTERS_KEY, []),
  );
  const [activeFilterId, setActiveFilterId] = useState<string>(BUILT_IN_FILTERS[0]!.id);
  const [showBuilder, setShowBuilder] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [draftMarket, setDraftMarket] = useState<FilterMarket>("bttsYes");
  const [draftMinTotalXg, setDraftMinTotalXg] = useState("2.8");
  const [draftMinTeamXg, setDraftMinTeamXg] = useState("1.2");
  const [draftMinProb, setDraftMinProb] = useState("65");
  const [draftMinOdd, setDraftMinOdd] = useState("1.75");
  const [draftMaxOdd, setDraftMaxOdd] = useState("2.50");
  const [trapProbPct, setTrapProbPct] = useState(50);
  const [trapStake, setTrapStake] = useState(10);
  const [snapshots, setSnapshots] = useState<OddsDropSnapshot[]>(() =>
    loadJson<OddsDropSnapshot[]>(SNAPSHOTS_KEY, []),
  );

  // Sharp Scanner & Moneyway state
  const [sharpMode, setSharpMode] = useState<"2way" | "3way">("2way");
  const [sharpOddsA, setSharpOddsA] = useState("1.90");
  const [sharpOddsB, setSharpOddsB] = useState("1.90");
  const [sharpOddsC, setSharpOddsC] = useState("3.45");
  const [sharpTargetIdx, setSharpTargetIdx] = useState(0);
  const [softOddInput, setSoftOddInput] = useState("2.10");
  const [mwVolume, setMwVolume] = useState("6500");
  const [mwShare, setMwShare] = useState("72");
  const [mwOpen, setMwOpen] = useState("2.40");
  const [mwCurr, setMwCurr] = useState("1.95");

  // Live & Immutable Public Log state
  const [logRecords, setLogRecords] = useState<OddPulseLogRecord[]>(() =>
    loadJson<OddPulseLogRecord[]>(LOG_KEY, []),
  );
  const [gradeInputs, setGradeInputs] = useState<Record<string, string>>({});
  const [liveMatches, setLiveMatches] = useState<LiveMatchSummary[]>([]);
  const [liveLoading, setLiveLoading] = useState(false);
  const [liveUpdatedAt, setLiveUpdatedAt] = useState<string>("");
  const [liveError, setLiveError] = useState<string>("");
  const [expandedLiveId, setExpandedLiveId] = useState<string | null>(null);
  const [liveDetails, setLiveDetails] = useState<Record<string, LiveMatchDetail>>({});

  useEffect(() => saveJson(LOG_KEY, logRecords), [logRecords]);
  useEffect(() => saveJson(FILTERS_KEY, customFilters), [customFilters]);
  useEffect(() => saveJson(SNAPSHOTS_KEY, snapshots), [snapshots]);

  // Keep selected fixture valid
  useEffect(() => {
    if (!fixtures.length) return;
    if (!selectedFixtureId || !fixtures.some((f) => f.id === selectedFixtureId)) {
      setSelectedFixtureId(fixtures[0]!.id);
    }
  }, [fixtures, selectedFixtureId]);

  // Auto-sync FT results from main app entries
  useEffect(() => {
    const byMatch = new Map<string, string>();
    for (const e of entries) {
      if (e.matchId && e.actual) byMatch.set(e.matchId, e.actual);
    }
    if (!byMatch.size) return;
    setLogRecords((prev) => {
      let changed = false;
      const next = prev.map((r) => {
        if (r.status !== "pending") return r;
        const ft = byMatch.get(r.fixtureId);
        if (!ft) return r;
        const graded = gradeOddPulseRecord(r, ft);
        if (graded.status !== r.status || graded.actualFT !== r.actualFT) {
          changed = true;
          return graded;
        }
        return r;
      });
      return changed ? next : prev;
    });
  }, [entries]);

  const activeFixture = useMemo(
    () => fixtures.find((f) => f.id === selectedFixtureId) ?? fixtures[0] ?? null,
    [fixtures, selectedFixtureId],
  );

  // Instant 10k preview across slate enriched with any manually typed bookmaker odds
  const slateSims = useMemo(() => {
    const map = new Map<string, MonteCarloSummary>();
    for (const f of fixtures) {
      const base = fullSimCache[f.id] ?? runMonteCarloMatch(f, 10_000);
      const prefix = `${f.id}:`;
      let hasManual = false;
      for (const k of Object.keys(manualOdds)) {
        if (k.startsWith(prefix) && manualOdds[k]?.trim()) {
          hasManual = true;
          break;
        }
      }
      if (!hasManual) {
        map.set(f.id, base);
        continue;
      }
      map.set(f.id, {
        ...base,
        markets: base.markets.map((m) => {
          const raw = manualOdds[`${prefix}${m.key}`];
          const parsed = raw ? Number(raw.replace(",", ".")) : NaN;
          const bookOdd =
            Number.isFinite(parsed) && parsed > 1.01 && parsed <= 100 ? parsed : m.bookOdd;
          if (bookOdd === null) return m;
          const ev = m.probability * bookOdd - 1;
          const edgePct = Math.round(ev * 1000) / 10;
          const kelly = computeQuarterKelly(m.probability, bookOdd);
          return {
            ...m,
            bookOdd,
            edgePct,
            evPer10: Math.round(ev * 10 * 100) / 100,
            kellyQuarterPct: kelly.quarterKellyPct,
            isValue: edgePct >= 2.0,
          };
        }),
      });
    }
    return map;
  }, [fixtures, fullSimCache, manualOdds]);

  const activeCustomOdds = useMemo(() => {
    if (!activeFixture) return {};
    const out: Partial<Record<SimMarketKey, number>> = {};
    for (const [k, v] of Object.entries(manualOdds)) {
      if (!k.startsWith(`${activeFixture.id}:`)) continue;
      const mKey = k.slice(activeFixture.id.length + 1) as SimMarketKey;
      const num = Number(v.replace(",", "."));
      if (Number.isFinite(num) && num > 1.01 && num <= 100) out[mKey] = num;
    }
    return out;
  }, [activeFixture, manualOdds]);

  const activeSim = useMemo(() => {
    if (!activeFixture) return null;
    return (
      slateSims.get(activeFixture.id) ?? runMonteCarloMatch(activeFixture, 10_000, activeCustomOdds)
    );
  }, [activeFixture, slateSims, activeCustomOdds]);

  const activeGoalsVerdict = useMemo(() => {
    if (!activeFixture || !activeSim) return null;
    return summarizeGoalsVerdict(activeFixture, activeSim);
  }, [activeFixture, activeSim]);

  const goalsBoard = useMemo(() => {
    const q = goalsSearch.trim().toLowerCase();
    const rows = buildGoalsDailyBoard(fixtures, slateSims, goalsFilter);
    if (!q) return rows;
    return rows.filter(
      (r) =>
        r.fixture.home.toLowerCase().includes(q) ||
        r.fixture.away.toLowerCase().includes(q) ||
        r.fixture.league.toLowerCase().includes(q),
    );
  }, [fixtures, slateSims, goalsFilter, goalsSearch]);

  function handleRun100k() {
    if (!activeFixture) return;
    setRunningSim(true);
    setTimeout(() => {
      const sim = runMonteCarloMatch(activeFixture, 100_000, activeCustomOdds);
      setFullSimCache((prev) => ({ ...prev, [activeFixture.id]: sim }));
      setRunningSim(false);
      toast.success(
        t(
          `100,000 minute-weighted simulations finished in ${sim.elapsedMs} ms.`,
          `100.000 simulacija po minutnim intervalima završeno za ${sim.elapsedMs} ms.`,
        ),
      );
    }, 16);
  }

  function trackPick(record: Omit<OddPulseLogRecord, "id" | "lockedAt" | "status">) {
    const id = `${record.fixtureId}-${record.market}-${Date.now()}`;
    const existing = logRecords.some(
      (r) =>
        r.fixtureId === record.fixtureId && r.market === record.market && r.status === "pending",
    );
    if (existing) {
      toast.info(
        t("Already tracked in the public log.", "Ovaj tip je već zapisan u javnom dnevniku."),
      );
      return;
    }
    setLogRecords((prev) => [
      { ...record, id, lockedAt: new Date().toISOString(), status: "pending" },
      ...prev,
    ]);
    toast.success(
      t("Pick locked in immutable Results Log.", "Tip je zaključan u javni dnevnik rezultata."),
    );
  }

  // Filters
  const allFilters = useMemo(() => [...BUILT_IN_FILTERS, ...customFilters], [customFilters]);
  const activeFilter = allFilters.find((f) => f.id === activeFilterId) ?? BUILT_IN_FILTERS[0]!;

  const filteredMatches = useMemo(() => {
    return fixtures
      .map((f) => {
        const sim = slateSims.get(f.id)!;
        const evalRes = evaluateFilterMatch(f, sim, activeFilter);
        return { fixture: f, sim, evalRes };
      })
      .sort(
        (a, b) =>
          Number(b.evalRes.matches) - Number(a.evalRes.matches) ||
          b.evalRes.probPct - a.evalRes.probPct,
      );
  }, [fixtures, slateSims, activeFilter]);

  function saveCustomFilter() {
    const name = draftName.trim() || `${draftMarket.toUpperCase()} Custom`;
    const preset: SavedFilterPreset = {
      id: `custom-${Date.now()}`,
      nameEn: name,
      nameHr: name,
      market: draftMarket,
      minTotalXg: Number(draftMinTotalXg) || 0,
      maxTotalXg: draftMarket === "under25" || draftMarket === "bttsNo" ? 3.2 : 7,
      minTeamXg: Number(draftMinTeamXg) || 0,
      minProbPct: Number(draftMinProb) || 40,
      minOdd: Number(draftMinOdd) || 1.2,
      maxOdd: Number(draftMaxOdd) || 5,
    };
    setCustomFilters((prev) => [...prev, preset]);
    setActiveFilterId(preset.id);
    setDraftName("");
    setShowBuilder(false);
    toast.success(t("Custom filter saved.", "Vlastiti filtar je spremljen."));
  }

  function snapshotOpening(f: Fixture, market: keyof Odds) {
    const price = f.odds?.[market];
    if (!price || price <= 1.01) {
      toast.error(
        t("No bookmaker odd available for snapshot.", "Nema kvote za spremanje početne cijene."),
      );
      return;
    }
    const now = new Date().toISOString();
    setSnapshots((prev) => {
      const idx = prev.findIndex((s) => s.fixtureId === f.id && s.market === market);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx]!, currentOdd: price, updatedAt: now };
        return next;
      }
      return [
        {
          fixtureId: f.id,
          market,
          openingOdd: price,
          currentOdd: price,
          recordedAt: now,
          updatedAt: now,
        },
        ...prev,
      ];
    });
    toast.success(
      t(
        `Opening snapshot saved (${price.toFixed(2)}).`,
        `Početna kvota spremljena (${price.toFixed(2)}).`,
      ),
    );
  }

  const evTrapRows = useMemo(
    () => buildEvTrapTable(trapProbPct / 100, trapStake),
    [trapProbPct, trapStake],
  );

  const dropRows = useMemo(() => {
    const entryMoves = entries.map((e) => ({
      ...(e.matchId ? { matchId: e.matchId } : {}),
      ...(e.homeTeam ? { homeTeam: e.homeTeam } : {}),
      ...(e.awayTeam ? { awayTeam: e.awayTeam } : {}),
      ...(e.league ? { league: e.league } : {}),
      ...(e.kickoff ? { kickoff: e.kickoff } : {}),
      odds: e.odds,
      ...(e.openingOdds ? { openingOdds: e.openingOdds } : {}),
      bttsProb: e.result.btts,
      over25Prob: e.result.over25,
      homeProb: e.result.homeWin,
      drawProb: e.result.draw,
      awayProb: e.result.awayWin,
    }));
    return computeOddsDropRows(fixtures, snapshots, entryMoves);
  }, [fixtures, snapshots, entries]);

  // Sharp Scanner
  const anomalies = useMemo(() => scanBookmakerAnomalies(fixtures, 1.0), [fixtures]);
  const manualSharpResult = useMemo(() => {
    const sharpOdds =
      sharpMode === "3way"
        ? [Number(sharpOddsA), Number(sharpOddsB), Number(sharpOddsC)]
        : [Number(sharpOddsA), Number(sharpOddsB)];
    return evaluateManualSharpVsSoft({
      mode: sharpMode,
      sharpOdds,
      targetIndex: sharpMode === "2way" ? Math.min(1, sharpTargetIdx) : sharpTargetIdx,
      softOdd: Number(softOddInput),
    });
  }, [sharpMode, sharpOddsA, sharpOddsB, sharpOddsC, sharpTargetIdx, softOddInput]);

  const mwResult = useMemo(
    () =>
      assessMoneywaySignal({
        marketVolumeEur: Number(mwVolume) || 0,
        sideSharePct: Number(mwShare) || 0,
        openingOdd: Number(mwOpen) || 2,
        currentOdd: Number(mwCurr) || 2,
      }),
    [mwVolume, mwShare, mwOpen, mwCurr],
  );

  const logStats = useMemo(() => computeOddPulseStats(logRecords), [logRecords]);

  async function loadLiveScores() {
    setLiveLoading(true);
    setLiveError("");
    try {
      const res = await onFetchLive({});
      setLiveMatches(res.matches);
      setLiveUpdatedAt(res.updatedAt);
    } catch {
      setLiveError(
        t(
          "Live scoreboard could not be reached right now.",
          "Rezultati uživo trenutačno nisu dostupni.",
        ),
      );
    } finally {
      setLiveLoading(false);
    }
  }

  async function toggleLiveDetail(m: LiveMatchSummary) {
    if (expandedLiveId === m.id) {
      setExpandedLiveId(null);
      return;
    }
    setExpandedLiveId(m.id);
    if (liveDetails[m.id] || !m.leagueId) return;
    try {
      const eventId = m.id.startsWith("espn-") ? m.id.slice(5) : m.id;
      const d = await onFetchDetail({ data: { leagueId: m.leagueId, eventId } });
      setLiveDetails((prev) => ({ ...prev, [m.id]: d }));
    } catch {
      // Leave compact summary visible
    }
  }

  const visibleMarkets = useMemo(() => {
    if (!activeSim) return [];
    return activeSim.markets.filter((m) => marketGroup === "ALL" || m.group === marketGroup);
  }, [activeSim, marketGroup]);

  return (
    <section className="panel tab-panel" aria-label="OddPulse">
      {/* Header */}
      <div className="panel-heading flex-wrap gap-3">
        <div className="min-w-[220px] flex-1">
          <h2 className="flex-wrap">
            <Radar size={20} className="text-primary" />
            OddPulse
            <span className="ml-1 whitespace-nowrap rounded border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-400">
              {t("PRO FREE · NO ADS", "PRO BESPLATNO · BEZ REKLAMA")}
            </span>
          </h2>
          <p>
            {t(
              "100,000 minute-weighted simulations, BTTS/O2.5 filters, dropping odds, sharp-vs-soft de-vig anomalies, and Moneyway liquidity checks — 100% free, zero credits, zero betting links.",
              "100.000 simulacija, BTTS/O2.5 filtri, padovi kvota, anomalije oštrih i sporih kladionica te Moneyway provjera prometa — 100% besplatno, bez kredita i bez linkova na kladionice.",
            )}
          </p>
        </div>
        <button
          type="button"
          className="subtle-button shrink-0 whitespace-nowrap"
          onClick={onRefreshFixtures}
          disabled={loadingFixtures}
        >
          <RefreshCw size={14} className={loadingFixtures ? "spin" : ""} />
          {t("Refresh slate", "Osvježi parove")}
        </button>
      </div>

      {/* Honest reality-check banner */}
      <div className="mx-5 mb-4 flex items-start gap-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-foreground/90">
        <AlertTriangle size={15} className="mt-0.5 shrink-0 text-amber-400" />
        <p className="leading-relaxed">
          <strong className="text-amber-300">{t("Reality check:", "Realna napomena:")}</strong>{" "}
          {t(
            "No tool exposes secret 'rigged traps' or guarantees a winning pick. Serious software only measures mispriced odds vs calculated probability and checks whether market moves are backed by real liquidity.",
            "Nijedan alat ne otkriva tajne 'namještene zamke' niti jamči dobitak. Ozbiljan softver mjeri pogrešno postavljenu kvotu u odnosu na izračunatu vjerojatnost i provjerava stoji li iza pada stvarni promet.",
          )}
        </p>
      </div>

      {/* 5 Sub-views */}
      <div
        className="mx-5 mb-4 grid grid-cols-2 gap-1.5 rounded-xl border border-border bg-secondary/40 p-1 sm:flex"
        role="tablist"
        aria-label={t("OddPulse views", "OddPulse sekcije")}
      >
        {[
          {
            id: "goals" as const,
            en: "BTTS & 2.5 Picks",
            hr: "BTTS & 2.5 Tipovi",
            icon: <Target size={14} />,
          },
          {
            id: "sim" as const,
            en: "100k Sim & Value",
            hr: "100k Sim & Value",
            icon: <BarChart3 size={14} />,
          },
          {
            id: "filters" as const,
            en: "Filters & Drops",
            hr: "Filtri & Padovi",
            icon: <Filter size={14} />,
          },
          {
            id: "sharp" as const,
            en: "Sharp & Moneyway",
            hr: "Oštre & Moneyway",
            icon: <Scale size={14} />,
          },
          {
            id: "log" as const,
            en: "Live & Log",
            hr: "Uživo & Dnevnik",
            icon: <Activity size={14} />,
          },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={view === item.id}
            onClick={() => setView(item.id)}
            className={`${item.id === "goals" ? "col-span-2 sm:col-span-1 " : ""}flex sm:flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-lg px-1.5 py-2 text-[10.5px] sm:gap-1.5 sm:px-2.5 sm:text-xs font-semibold transition ${
              view === item.id
                ? "bg-primary text-primary-foreground shadow-sm"
                : "text-muted-foreground hover:bg-card/80 hover:text-foreground"
            }`}
          >
            {item.icon}
            <span>{t(item.en, item.hr)}</span>
            {item.id === "log" && logRecords.length > 0 && (
              <span className="rounded bg-background/25 px-1.5 py-0.5 text-[10px] tabular-nums">
                {logRecords.length}
              </span>
            )}
          </button>
        ))}
      </div>

      <div className="tab-body space-y-5">
        {/* ================= VIEW 0: PRACTICAL BTTS & 2.5 PICKS BOARD ================= */}
        {view === "goals" && (
          <div className="space-y-4">
            {/* 3-step How-to Mini Guide */}
            <div className="grid gap-2.5 sm:grid-cols-3">
              {[
                {
                  step: "1",
                  titleEn: "Read ≥ 56% Clear Side",
                  titleHr: "1. Traži jasan smjer (≥ 56%)",
                  bodyEn:
                    "We highlight BTTS Yes/No & Over/Under 2.5 only when simulations show clear separation. Close 50/50 fixtures show Skip.",
                  bodyHr:
                    "Ističemo BTTS Da/Ne i Više/Manje 2.5 samo kad model vidi odvajanje. Parove blizu 50/50 označavamo s Preskoči.",
                },
                {
                  step: "2",
                  titleEn: "Check Min. +EV Odd",
                  titleHr: "2. Gledaj min. +EV kvotu",
                  bodyEn:
                    "Every pick prints the lowest bookmaker odd worth taking. Below that threshold, long-term EV turns negative.",
                  bodyHr:
                    "Uz svaki par piše najniža kvota koju vrijedi uzeti. Ispod te granice dugoročno ulaziš u minus.",
                },
                {
                  step: "3",
                  titleEn: "Paste Your Bookie Odd",
                  titleHr: "3. Upiši kvotu kladionice",
                  bodyEn:
                    "Type the odd from your bookmaker into the match card to see instant Edge % and €10 Expected Value.",
                  bodyHr:
                    "Upiši kvotu svoje kladionice na kartici para da odmah vidiš stvarni Edge % i EV na ulog od 10 €.",
                },
              ].map((tip) => (
                <div key={tip.step} className="rounded-xl border border-border bg-secondary/30 p-3">
                  <div className="text-xs font-semibold text-primary">
                    {t(tip.titleEn, tip.titleHr)}
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                    {t(tip.bodyEn, tip.bodyHr)}
                  </p>
                </div>
              ))}
            </div>

            {!fixtures.length ? (
              <div className="empty-history">
                <Target size={30} />
                <h3>{t("No fixtures loaded yet.", "Još nema učitanih utakmica.")}</h3>
                <p>
                  {t(
                    "Refresh the slate to automatically scan all matches for BTTS (Yes/No) and Over/Under 2.5 Goals.",
                    "Osvježi parove da automatski dobiješ prijedloge za BTTS (Da/Ne) i Više/Manje 2.5 gola.",
                  )}
                </p>
                <button type="button" className="primary-button" onClick={onRefreshFixtures}>
                  <RefreshCw size={15} />
                  {t("Load live matches", "Učitaj utakmice uživo")}
                </button>
              </div>
            ) : (
              <>
                {/* Filter Bar & Search */}
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        { id: "all", en: "All Matches", hr: "Svi parovi" },
                        { id: "bttsYes", en: "BTTS Yes", hr: "BTTS Da" },
                        { id: "bttsNo", en: "BTTS No", hr: "BTTS Ne" },
                        { id: "over25", en: "Over 2.5", hr: "Više 2.5" },
                        { id: "under25", en: "Under 2.5", hr: "Manje 2.5" },
                        { id: "value", en: "+EV Value", hr: "+EV Prilike" },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setGoalsFilter(f.id)}
                        className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                          goalsFilter === f.id
                            ? "border-primary bg-primary/15 text-primary"
                            : "border-border bg-secondary/40 text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {t(f.en, f.hr)}
                      </button>
                    ))}
                  </div>
                  <div className="relative w-full sm:w-[220px]">
                    <Search
                      size={13}
                      className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
                    />
                    <input
                      type="search"
                      value={goalsSearch}
                      onChange={(e) => setGoalsSearch(e.target.value)}
                      placeholder={t("Search team or league…", "Pretraži tim ili ligu…")}
                      aria-label={t(
                        "Search matches for BTTS and 2.5",
                        "Pretraži utakmice za BTTS i 2.5",
                      )}
                      className="w-full rounded-lg border border-border bg-[var(--input-background)] py-1.5 pl-8 pr-2.5 text-xs text-foreground"
                    />
                  </div>
                </div>

                {/* Daily BTTS & O/U 2.5 Match Cards */}
                {!goalsBoard.length ? (
                  <div className="rounded-xl border border-border bg-card/50 p-6 text-center text-xs text-muted-foreground">
                    {t(
                      "No matches currently satisfy this goals filter. Switch to 'All Matches' or refresh the slate.",
                      "Nijedna utakmica trenutačno ne prolazi ovaj filtar. Odaberi 'Svi parovi' ili osvježi ponudu.",
                    )}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {goalsBoard.map(
                      ({
                        fixture,
                        summary,
                        btts,
                        ou25,
                        over35Prob,
                        chaosAlertEn,
                        chaosAlertHr,
                      }) => {
                        const renderGoalBox = (
                          kind: "btts" | "ou25",
                          call: typeof btts,
                          defaultMarketKey: Exclude<GoalsMarketDecision, "skip">,
                        ) => {
                          const marketKey: SimMarketKey =
                            call.decision === "skip" ? defaultMarketKey : call.decision;
                          const inputKey = `${fixture.id}:${marketKey}`;
                          const inputVal =
                            manualOdds[inputKey] ??
                            (call.bookOdd !== null ? call.bookOdd.toFixed(2) : "");
                          const badgeCls =
                            call.decision === "skip"
                              ? "border-border bg-secondary/60 text-muted-foreground"
                              : (call.edgePct ?? 0) >= 2
                                ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-400"
                                : "border-primary/45 bg-primary/15 text-primary";

                          return (
                            <div className="rounded-lg border border-border/80 bg-secondary/25 p-3 space-y-2">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span
                                  className={`rounded border px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide ${badgeCls}`}
                                >
                                  {t(call.labelEn, call.labelHr)}
                                </span>
                                <span className="text-xs font-bold tabular-nums text-foreground">
                                  {pct(call.probability)} · {t("Fair", "Fer")}{" "}
                                  {call.fairOdd.toFixed(2)}
                                </span>
                              </div>

                              <p className="text-[11px] leading-relaxed text-muted-foreground">
                                {t(call.reasonEn, call.reasonHr)}
                              </p>

                              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-border/50">
                                <div className="text-[11px] tabular-nums">
                                  <span className="text-muted-foreground">
                                    {t("Min +EV odd", "Min. +EV kvota")}:{" "}
                                  </span>
                                  <strong className="text-foreground">
                                    ≥ {call.minValueOdd.toFixed(2)}
                                  </strong>
                                  {call.edgePct !== null && (
                                    <span
                                      className={`ml-2 font-semibold ${
                                        call.edgePct >= 2
                                          ? "text-emerald-400"
                                          : call.edgePct < 0
                                            ? "text-rose-400"
                                            : "text-muted-foreground"
                                      }`}
                                    >
                                      ({call.edgePct > 0 ? "+" : ""}
                                      {call.edgePct.toFixed(1)}% · {eur(call.evPer10 ?? 0)}
                                      {(() => {
                                        const k = computeQuarterKelly(
                                          call.probability,
                                          call.bookOdd,
                                        );
                                        return k.worthPlaying
                                          ? ` · ¼K ${k.quarterKellyPct.toFixed(1)}%`
                                          : "";
                                      })()}
                                      )
                                    </span>
                                  )}
                                </div>

                                <div className="flex items-center gap-1.5">
                                  <input
                                    type="number"
                                    step="0.01"
                                    min="1.01"
                                    max="100"
                                    aria-label={`${fixture.home} ${fixture.away} ${kind === "btts" ? "BTTS" : "2.5"} odd`}
                                    placeholder={t("Odd", "Kvota")}
                                    value={inputVal}
                                    onChange={(e) =>
                                      setManualOdds((p) => ({ ...p, [inputKey]: e.target.value }))
                                    }
                                    className="w-[68px] rounded border border-border bg-[var(--input-background)] px-2 py-1 text-right text-xs tabular-nums text-foreground"
                                  />
                                  {call.decision !== "skip" && (
                                    <button
                                      type="button"
                                      className="inline-flex items-center gap-1 rounded border border-primary/40 bg-primary/15 px-2 py-1 text-[11px] font-semibold text-primary hover:bg-primary/25"
                                      onClick={() =>
                                        trackPick({
                                          fixtureId: fixture.id,
                                          match: `${fixture.home} – ${fixture.away}`,
                                          league: fixture.league,
                                          kickoff: fixture.kickoff,
                                          source: "sim",
                                          market: marketKey,
                                          label: t(call.labelEn, call.labelHr),
                                          modelProb: call.probability,
                                          fairOdd: call.fairOdd,
                                          takenOdd: call.bookOdd ?? call.fairOdd,
                                          evAtLockPct: call.edgePct ?? 0,
                                        })
                                      }
                                    >
                                      <BookmarkCheck size={12} />
                                      {t("Track", "Prati")}
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        };

                        return (
                          <article
                            key={fixture.id}
                            className="rounded-xl border border-border bg-card/70 p-3.5 space-y-3"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <div className="text-[10px] text-muted-foreground tabular-nums">
                                  {fixture.league} · xG {summary.expectedHome.toFixed(2)} –{" "}
                                  {summary.expectedAway.toFixed(2)} ({t("Total", "Ukupno")}{" "}
                                  {summary.expectedTotal.toFixed(2)}) · O3.5 {pct(over35Prob)}
                                </div>
                                <h3 className="text-sm font-bold text-foreground">
                                  {fixture.home} – {fixture.away}
                                </h3>
                              </div>
                              <button
                                type="button"
                                className="subtle-button"
                                onClick={() => {
                                  setSelectedFixtureId(fixture.id);
                                  setView("sim");
                                }}
                              >
                                <Sparkles size={13} />
                                {t("Open 100k Sim", "Otvori 100k sim")}
                              </button>
                            </div>

                            {(chaosAlertEn || chaosAlertHr) && (
                              <div className="flex items-center gap-1.5 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200/95">
                                <Flame size={12} className="shrink-0 text-amber-400" />
                                <span>{t(chaosAlertEn ?? "", chaosAlertHr ?? "")}</span>
                              </div>
                            )}

                            <div className="grid gap-2.5 md:grid-cols-2">
                              {renderGoalBox("btts", btts, "bttsYes")}
                              {renderGoalBox("ou25", ou25, "over25")}
                            </div>
                          </article>
                        );
                      },
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* ================= VIEW 1: 100k SIM & VALUE ================= */}
        {view === "sim" && (
          <div className="space-y-4">
            {!fixtures.length ? (
              <div className="empty-history">
                <Radar size={30} />
                <h3>{t("No fixtures loaded yet.", "Još nema učitanih utakmica.")}</h3>
                <p>
                  {t(
                    "Refresh the slate to pull upcoming matches and run 100,000 simulations per match.",
                    "Osvježi parove za učitavanje nadolazećih utakmica i pokretanje 100.000 simulacija.",
                  )}
                </p>
                <button type="button" className="primary-button" onClick={onRefreshFixtures}>
                  <RefreshCw size={15} />
                  {t("Load live matches", "Učitaj utakmice uživo")}
                </button>
              </div>
            ) : (
              <>
                <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto_auto] items-end">
                  <label className="setting-field">
                    {t("Select match to simulate", "Odaberi utakmicu za simulaciju")}
                    <select
                      aria-label={t("Select match to simulate", "Odaberi utakmicu za simulaciju")}
                      className="w-full rounded-lg border border-border bg-[var(--input-background)] px-3 py-2.5 text-xs text-foreground"
                      value={activeFixture?.id ?? ""}
                      onChange={(e) => setSelectedFixtureId(e.target.value)}
                    >
                      {fixtures.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.league} · {f.home} – {f.away}
                          {f.estimated ? ` (${t("est.", "procj.")})` : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    className="primary-button"
                    onClick={handleRun100k}
                    disabled={runningSim || !activeFixture}
                  >
                    <Sparkles size={15} className={runningSim ? "spin" : ""} />
                    {runningSim
                      ? t("Simulating 100,000…", "Simuliram 100.000…")
                      : activeSim?.iterations === 100_000
                        ? t("Re-run 100,000 Sims", "Ponovi 100.000 simulacija")
                        : t("Run 100,000 Sims", "Pokreni 100.000 simulacija")}
                  </button>
                  {activeFixture && (
                    <button
                      type="button"
                      className="subtle-button h-[42px]"
                      onClick={() => onOpenFixture(activeFixture)}
                    >
                      {t("Calculator", "Kalkulator")}
                      <ArrowRight size={14} />
                    </button>
                  )}
                </div>

                {activeFixture && activeSim && (
                  <>
                    {/* Summary KPI Row */}
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      <div className="rounded-xl border border-border bg-card/70 p-3.5">
                        <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                          {t("Simulations run", "Broj simulacija")}
                        </div>
                        <div className="mt-1 flex items-baseline gap-2">
                          <strong className="text-xl font-bold tabular-nums text-primary">
                            {activeSim.iterations.toLocaleString()}
                          </strong>
                          <span className="text-[11px] text-muted-foreground">
                            {activeSim.elapsedMs} ms
                          </span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-muted-foreground">
                          {activeSim.iterations === 100_000
                            ? t("Full precision run", "Puna preciznost")
                            : t("Fast 10k preview · click Run 100k", "Brzi pregled · klikni 100k")}
                        </div>
                      </div>
                      <div className="rounded-xl border border-border bg-card/70 p-3.5">
                        <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                          {t("Simulated xG", "Simulirani xG")}
                        </div>
                        <div className="mt-1 text-xl font-bold tabular-nums text-foreground">
                          {activeSim.expectedHome.toFixed(2)} – {activeSim.expectedAway.toFixed(2)}
                        </div>
                        <div className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
                          {t("Total", "Ukupno")}: {activeSim.expectedTotal.toFixed(2)}{" "}
                          {t("goals", "golova")}
                          {activeGoalsVerdict
                            ? ` · O3.5 ${pct(activeGoalsVerdict.over35Prob)}`
                            : ""}
                          {activeSim.stoppageMinutes2H !== undefined
                            ? ` · 2H +${activeSim.stoppageMinutes2H.toFixed(1)}' · Red ${((activeSim.redCardShockRate ?? 0.038) * 100).toFixed(1)}%`
                            : ""}
                        </div>
                      </div>
                      <div className="rounded-xl border border-border bg-card/70 p-3.5">
                        <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                          {t("Top scores", "Najčešći rezultati")}
                        </div>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {activeSim.topScores.slice(0, 3).map((s) => (
                            <span
                              key={s.score}
                              className="rounded border border-gold/40 bg-gold/10 px-2 py-0.5 text-xs font-semibold tabular-nums text-gold"
                            >
                              {s.score} ({pct(s.probability)})
                            </span>
                          ))}
                        </div>
                      </div>
                      <div className="rounded-xl border border-border bg-card/70 p-3.5">
                        <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                          {t("Value bets (+2% edge)", "Value tipovi (+2% edge)")}
                        </div>
                        <div className="mt-1 text-xl font-bold tabular-nums text-foreground">
                          {activeSim.markets.filter((m) => m.isValue).length} /{" "}
                          {activeSim.markets.length}
                        </div>
                        <div className="mt-0.5 text-[11px] text-muted-foreground">
                          {activeFixture.estimated
                            ? t(
                                "Enter bookie odds below to check EV",
                                "Unesi kvote kladionice dolje za EV",
                              )
                            : t("Compared vs live fixture odds", "Uspoređeno s dostupnim kvotama")}
                        </div>
                      </div>
                    </div>

                    {/* Practical BTTS & O/U 2.5 Decision Spotlight */}
                    {activeGoalsVerdict && (
                      <div className="grid gap-3 md:grid-cols-2">
                        {[
                          {
                            title: t("BTTS Quick Verdict", "BTTS Brza odluka"),
                            call: activeGoalsVerdict.btts,
                          },
                          {
                            title: t("Over / Under 2.5 Verdict", "Više / Manje 2.5 Odluka"),
                            call: activeGoalsVerdict.ou25,
                          },
                        ].map(({ title, call }) => (
                          <div
                            key={title}
                            className={`rounded-xl border p-3.5 space-y-1.5 ${
                              call.decision === "skip"
                                ? "border-border bg-card/60"
                                : (call.edgePct ?? 0) >= 2
                                  ? "border-emerald-500/45 bg-emerald-500/10"
                                  : "border-primary/40 bg-primary/10"
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                                {title}
                              </span>
                              <span className="text-xs font-bold tabular-nums text-foreground">
                                {pct(call.probability)} · {t("Min +EV", "Min. +EV")} ≥{" "}
                                {call.minValueOdd.toFixed(2)}
                              </span>
                            </div>
                            <div className="text-sm font-bold text-foreground">
                              {t(call.labelEn, call.labelHr)}
                            </div>
                            <p className="text-[11px] leading-relaxed text-muted-foreground">
                              {t(call.reasonEn, call.reasonHr)}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* 6 x 15-min Goal Distribution */}
                    <div className="rounded-xl border border-border bg-card/60 p-4">
                      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-foreground">
                          {t(
                            "Minute-by-Minute Goal Window Intensity",
                            "Raspored golova po 15-minutnim intervalima",
                          )}
                        </h3>
                        <span className="text-[11px] text-muted-foreground">
                          {t("Chance of ≥ 1 goal per window", "Šansa za ≥ 1 gol u intervalu")}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                        {activeSim.intervals.map((band) => {
                          const barH = Math.min(
                            100,
                            Math.max(12, Math.round(band.anyGoalPct * 1.9)),
                          );
                          return (
                            <div
                              key={band.label}
                              className="flex flex-col items-center rounded-lg border border-border/70 bg-secondary/30 p-2"
                            >
                              <div className="text-[10px] font-medium text-muted-foreground tabular-nums">
                                {band.label}
                              </div>
                              <div className="my-2 flex h-14 w-full items-end justify-center">
                                <div
                                  className="w-7 rounded-t bg-gradient-to-t from-primary/60 to-primary transition-all"
                                  style={{ height: `${barH}%` }}
                                />
                              </div>
                              <div className="text-xs font-bold tabular-nums text-foreground">
                                {band.anyGoalPct.toFixed(1)}%
                              </div>
                              <div className="text-[10px] text-muted-foreground tabular-nums">
                                H {band.homeSharePct.toFixed(0)}% · A {band.awaySharePct.toFixed(0)}
                                %
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* 18-Market Value Table */}
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-foreground">
                          {t(
                            "18 Markets · Probability vs Bookmaker Odd",
                            "18 tržišta · Vjerojatnost vs Kvota kladionice",
                          )}
                        </h3>
                        <div className="flex flex-wrap gap-1">
                          {(["ALL", "1X2", "BTTS", "Goals", "Double", "Special"] as const).map(
                            (g) => (
                              <button
                                key={g}
                                type="button"
                                onClick={() => setMarketGroup(g)}
                                className={`rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                                  marketGroup === g
                                    ? "border-primary bg-primary/15 text-primary"
                                    : "border-border text-muted-foreground hover:text-foreground"
                                }`}
                              >
                                {g === "ALL" ? t("All (18)", "Sva (18)") : g}
                              </button>
                            ),
                          )}
                        </div>
                      </div>

                      <div className="overflow-x-auto rounded-xl border border-border">
                        <table className="w-full min-w-[660px] text-left text-xs">
                          <thead className="border-b border-border bg-secondary/50 text-[10px] uppercase tracking-wider text-muted-foreground">
                            <tr>
                              <th className="px-3 py-2.5">{t("Market", "Tržište")}</th>
                              <th className="px-3 py-2.5 text-right">
                                {t("Sim Prob", "Sim vjeroj.")}
                              </th>
                              <th className="px-3 py-2.5 text-right">
                                {t("Fair Odd", "Fer kvota")}
                              </th>
                              <th className="px-3 py-2.5 text-right">
                                {t("Book Odd", "Kvota klad.")}
                              </th>
                              <th className="px-3 py-2.5 text-right">{t("Edge %", "Edge %")}</th>
                              <th className="px-3 py-2.5 text-right">
                                {t("EV / 10 €", "EV / 10 €")}
                              </th>
                              <th className="px-3 py-2.5 text-right">{t("Action", "Akcija")}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border/60 bg-card/60">
                            {visibleMarkets.map((m) => {
                              const inputKey = `${activeFixture.id}:${m.key}`;
                              const inputVal =
                                manualOdds[inputKey] ??
                                (m.bookOdd !== null ? m.bookOdd.toFixed(2) : "");
                              return (
                                <tr key={m.key} className={m.isValue ? "bg-emerald-500/5" : ""}>
                                  <td className="px-3 py-2 font-medium text-foreground">
                                    <span className="inline-flex items-center gap-2">
                                      {t(m.labelEn, m.labelHr)}
                                      {m.isValue && (
                                        <span className="rounded border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-400">
                                          +EV
                                          {m.kellyQuarterPct && m.kellyQuarterPct > 0
                                            ? ` · ¼K ${m.kellyQuarterPct.toFixed(1)}%`
                                            : ""}
                                        </span>
                                      )}
                                    </span>
                                  </td>
                                  <td className="px-3 py-2 text-right font-semibold tabular-nums">
                                    {pct(m.probability)}
                                  </td>
                                  <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">
                                    {m.fairOdd.toFixed(2)}
                                  </td>
                                  <td className="px-3 py-2 text-right">
                                    <input
                                      type="number"
                                      step="0.01"
                                      min="1.01"
                                      max="100"
                                      aria-label={`${t("Bookmaker odd for", "Kvota za")} ${t(m.labelEn, m.labelHr)}`}
                                      placeholder={t("Odd", "Kvota")}
                                      value={inputVal}
                                      onChange={(e) =>
                                        setManualOdds((p) => ({
                                          ...p,
                                          [inputKey]: e.target.value,
                                        }))
                                      }
                                      className="w-[72px] rounded border border-border bg-[var(--input-background)] px-2 py-1 text-right text-xs tabular-nums text-foreground"
                                    />
                                  </td>
                                  <td
                                    className={`px-3 py-2 text-right font-semibold tabular-nums ${
                                      m.edgePct === null
                                        ? "text-muted-foreground"
                                        : m.edgePct >= 2
                                          ? "text-emerald-400"
                                          : m.edgePct < 0
                                            ? "text-rose-400"
                                            : "text-foreground"
                                    }`}
                                  >
                                    {m.edgePct === null
                                      ? "—"
                                      : `${m.edgePct > 0 ? "+" : ""}${m.edgePct.toFixed(1)}%`}
                                  </td>
                                  <td
                                    className={`px-3 py-2 text-right font-semibold tabular-nums ${
                                      m.evPer10 === null
                                        ? "text-muted-foreground"
                                        : m.evPer10 > 0
                                          ? "text-emerald-400"
                                          : m.evPer10 < 0
                                            ? "text-rose-400"
                                            : "text-foreground"
                                    }`}
                                  >
                                    {m.evPer10 === null ? "—" : eur(m.evPer10)}
                                  </td>
                                  <td className="px-3 py-2 text-right">
                                    <button
                                      type="button"
                                      className="inline-flex items-center gap-1 rounded border border-border bg-secondary/70 px-2 py-1 text-[11px] font-medium hover:border-primary/50 hover:text-primary"
                                      onClick={() =>
                                        trackPick({
                                          fixtureId: activeFixture.id,
                                          match: `${activeFixture.home} – ${activeFixture.away}`,
                                          league: activeFixture.league,
                                          kickoff: activeFixture.kickoff,
                                          source: "sim",
                                          market: m.key,
                                          label: t(m.labelEn, m.labelHr),
                                          modelProb: m.probability,
                                          fairOdd: m.fairOdd,
                                          takenOdd: m.bookOdd ?? m.fairOdd,
                                          evAtLockPct: m.edgePct ?? 0,
                                        })
                                      }
                                    >
                                      <BookmarkCheck size={12} />
                                      {t("Track", "Prati")}
                                    </button>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </>
                )}
              </>
            )}
          </div>
        )}

        {/* ================= VIEW 2: FILTERS & DROPPING ODDS ================= */}
        {view === "filters" && (
          <div className="space-y-5">
            {/* Preset Filters Bar */}
            <div className="rounded-xl border border-border bg-card/60 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-foreground">
                    {t("Smart BTTS & O/U 2.5 Filters", "Pametni filtri za BTTS i Više/Manje 2.5")}
                  </h3>
                  <p className="text-[11px] text-muted-foreground">
                    {t(
                      "Combine expected goals, odd range, and model probability into reusable watchlists.",
                      "Spoji očekivane golove (xG), raspon kvota i vjerojatnost u spremljene liste.",
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  className="subtle-button"
                  onClick={() => setShowBuilder((s) => !s)}
                >
                  <Plus size={14} />
                  {t("New custom filter", "Novi vlastiti filtar")}
                </button>
              </div>

              <div className="flex flex-wrap gap-2">
                {allFilters.map((fp) => {
                  const active = fp.id === activeFilter.id;
                  return (
                    <div key={fp.id} className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setActiveFilterId(fp.id)}
                        className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                          active
                            ? "border-primary bg-primary/15 text-primary"
                            : "border-border bg-secondary/40 text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {t(fp.nameEn, fp.nameHr)}
                      </button>
                      {!fp.builtIn && (
                        <button
                          type="button"
                          aria-label={t(`Delete filter ${fp.nameEn}`, `Obriši filtar ${fp.nameHr}`)}
                          onClick={() => {
                            setCustomFilters((prev) => prev.filter((x) => x.id !== fp.id));
                            if (active) setActiveFilterId(BUILT_IN_FILTERS[0]!.id);
                          }}
                          className="rounded p-1 text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-wrap gap-x-4 gap-y-1 rounded-lg border border-border/60 bg-secondary/30 px-3 py-2 text-[11px] text-muted-foreground tabular-nums">
                <span>
                  {t("Market", "Tržište")}:{" "}
                  <strong className="text-foreground">{activeFilter.market}</strong>
                </span>
                <span>
                  xG:{" "}
                  <strong className="text-foreground">
                    {activeFilter.minTotalXg.toFixed(2)}–{activeFilter.maxTotalXg.toFixed(2)}
                  </strong>
                </span>
                <span>
                  {t("Min Prob", "Min vjeroj.")}:{" "}
                  <strong className="text-foreground">{activeFilter.minProbPct}%+</strong>
                </span>
                <span>
                  {t("Odd range", "Raspon kvote")}:{" "}
                  <strong className="text-foreground">
                    {activeFilter.minOdd.toFixed(2)}–{activeFilter.maxOdd.toFixed(2)}
                  </strong>
                </span>
              </div>

              {showBuilder && (
                <div className="grid gap-2.5 rounded-lg border border-primary/35 bg-primary/5 p-3 sm:grid-cols-3 lg:grid-cols-7 items-end">
                  <label className="setting-field lg:col-span-2">
                    {t("Filter name", "Naziv filtra")}
                    <input
                      value={draftName}
                      onChange={(e) => setDraftName(e.target.value)}
                      placeholder={t("e.g. High BTTS 70%+", "npr. Jaki BTTS 70%+")}
                    />
                  </label>
                  <label className="setting-field">
                    {t("Market", "Tržište")}
                    <select
                      className="w-full rounded-md border border-border bg-[var(--input-background)] px-2 py-2 text-xs"
                      value={draftMarket}
                      onChange={(e) => setDraftMarket(e.target.value as FilterMarket)}
                    >
                      <option value="bttsYes">BTTS Yes</option>
                      <option value="bttsNo">BTTS No</option>
                      <option value="over25">Over 2.5</option>
                      <option value="under25">Under 2.5</option>
                    </select>
                  </label>
                  <label className="setting-field">
                    {t("Min xG", "Min xG")}
                    <input
                      type="number"
                      step="0.05"
                      value={draftMinTotalXg}
                      onChange={(e) => setDraftMinTotalXg(e.target.value)}
                    />
                  </label>
                  <label className="setting-field">
                    {t("Min Prob %", "Min %")}
                    <input
                      type="number"
                      value={draftMinProb}
                      onChange={(e) => setDraftMinProb(e.target.value)}
                    />
                  </label>
                  <label className="setting-field">
                    {t("Odd min–max", "Kvota min")}
                    <div className="flex gap-1">
                      <input
                        type="number"
                        step="0.05"
                        value={draftMinOdd}
                        onChange={(e) => setDraftMinOdd(e.target.value)}
                        className="w-1/2"
                      />
                      <input
                        type="number"
                        step="0.05"
                        value={draftMaxOdd}
                        onChange={(e) => setDraftMaxOdd(e.target.value)}
                        className="w-1/2"
                      />
                    </div>
                  </label>
                  <button
                    type="button"
                    className="primary-button h-[38px]"
                    onClick={saveCustomFilter}
                  >
                    <Check size={14} />
                    {t("Save", "Spremi")}
                  </button>
                </div>
              )}

              {/* Matching fixtures */}
              <div className="space-y-2">
                <div className="text-[11px] font-medium text-muted-foreground">
                  {t(
                    `${filteredMatches.filter((x) => x.evalRes.matches).length} matching of ${filteredMatches.length} fixtures`,
                    `${filteredMatches.filter((x) => x.evalRes.matches).length} prolazi filtar od ${filteredMatches.length} utakmica`,
                  )}
                </div>
                <div className="grid gap-2 md:grid-cols-2">
                  {filteredMatches.slice(0, 8).map(({ fixture, sim, evalRes }) => (
                    <div
                      key={fixture.id}
                      className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 ${
                        evalRes.matches
                          ? "border-emerald-500/40 bg-emerald-500/10"
                          : "border-border bg-card/50 opacity-75"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-[10px] text-muted-foreground truncate">
                          {fixture.league} · xG {sim.expectedTotal.toFixed(2)}
                        </div>
                        <div className="text-xs font-semibold text-foreground truncate">
                          {fixture.home} – {fixture.away}
                        </div>
                        <div className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
                          {activeFilter.market}:{" "}
                          <strong className="text-foreground">{evalRes.probPct.toFixed(1)}%</strong>{" "}
                          · {t("Fair", "Fer")} {evalRes.fairOdd.toFixed(2)}
                          {evalRes.bookOdd ? ` · @${evalRes.bookOdd.toFixed(2)}` : ""}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          className="rounded border border-border bg-secondary/70 px-2 py-1 text-[10px] font-medium hover:border-primary/50"
                          onClick={() => snapshotOpening(fixture, activeFilter.market)}
                        >
                          {t("Snapshot", "Spremi kvotu")}
                        </button>
                        {evalRes.matches && (
                          <button
                            type="button"
                            className="rounded border border-emerald-500/40 bg-emerald-500/20 px-2 py-1 text-[10px] font-semibold text-emerald-300"
                            onClick={() =>
                              trackPick({
                                fixtureId: fixture.id,
                                match: `${fixture.home} – ${fixture.away}`,
                                league: fixture.league,
                                kickoff: fixture.kickoff,
                                source: "filter",
                                market: activeFilter.market,
                                label: t(activeFilter.nameEn, activeFilter.nameHr),
                                modelProb: evalRes.probPct / 100,
                                fairOdd: evalRes.fairOdd,
                                takenOdd: evalRes.bookOdd ?? evalRes.fairOdd,
                                evAtLockPct: evalRes.edgePct ?? 0,
                              })
                            }
                          >
                            {t("Track", "Prati")}
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Interactive EV Trap Table */}
            <div className="rounded-xl border border-border bg-card/60 p-4 space-y-3">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                    <TrendingDown size={16} className="text-gold" />
                    {t(
                      "Why Traps & Odds Drops Often Fool You",
                      "Zašto 'zamke' i padovi kvota često prevare",
                    )}
                  </h3>
                  <p className="text-[11px] text-muted-foreground">
                    {t(
                      "Once an odd drops sharply, the information is usually already priced in. Late entry turns +EV into a long-term loss.",
                      "Kad kvota naglo padne, informacija je obično već ugrađena u cijenu. Kasni ulaz pretvara +EV u dugoročni gubitak.",
                    )}
                  </p>
                </div>
                <div className="flex items-end gap-2">
                  <label className="setting-field w-[105px]">
                    {t("True prob %", "Stvarna šansa %")}
                    <input
                      type="number"
                      min="10"
                      max="90"
                      value={trapProbPct}
                      onChange={(e) =>
                        setTrapProbPct(Math.min(90, Math.max(10, Number(e.target.value) || 50)))
                      }
                    />
                  </label>
                  <label className="setting-field w-[88px]">
                    {t("Stake (€)", "Ulog (€)")}
                    <input
                      type="number"
                      min="1"
                      max="1000"
                      value={trapStake}
                      onChange={(e) => setTrapStake(Math.max(1, Number(e.target.value) || 10))}
                    />
                  </label>
                </div>
              </div>

              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full min-w-[460px] text-left text-xs">
                  <thead className="border-b border-border bg-secondary/50 text-[10px] uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2">{t("Odd captured", "Uhvaćena kvota")}</th>
                      <th className="px-3 py-2 text-right">
                        {t(
                          `Expected value (${trapStake} €)`,
                          `Očekivana vrijednost (${trapStake} €)`,
                        )}
                      </th>
                      <th className="px-3 py-2 text-right">{t("Edge %", "Edge %")}</th>
                      <th className="px-3 py-2">{t("Assessment", "Procjena")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {evTrapRows.map((row) => (
                      <tr key={row.id}>
                        <td className="px-3 py-2 font-semibold tabular-nums">
                          {row.odd.toFixed(2)}{" "}
                          <span className="font-normal text-muted-foreground">
                            — {t(row.labelEn, row.labelHr)}
                          </span>
                        </td>
                        <td
                          className={`px-3 py-2 text-right font-bold tabular-nums ${
                            row.verdict === "positive"
                              ? "text-emerald-400"
                              : row.verdict === "breakeven"
                                ? "text-muted-foreground"
                                : "text-rose-400"
                          }`}
                        >
                          {eur(row.evAmount)}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">
                          {row.evPct > 0 ? "+" : ""}
                          {row.evPct.toFixed(1)}%
                        </td>
                        <td className="px-3 py-2 font-medium">
                          {row.verdict === "positive" && (
                            <span className="text-emerald-400">
                              {t("Positive value", "Pozitivna vrijednost")}
                            </span>
                          )}
                          {row.verdict === "breakeven" && (
                            <span className="text-muted-foreground">
                              {t("Break-even", "Na nuli")}
                            </span>
                          )}
                          {row.verdict === "negative" && (
                            <span className="text-amber-400">
                              {t("No value", "Nema vrijednosti")}
                            </span>
                          )}
                          {row.verdict === "loss" && (
                            <span className="text-rose-400">
                              {t("Long-term loss", "Dugoročni gubitak")}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Real Dropping Odds Tracker */}
            <div className="rounded-xl border border-border bg-card/60 p-4 space-y-3">
              <h3 className="text-sm font-semibold text-foreground">
                {t(
                  "Tracked Dropping Odds (Opening → Current)",
                  "Praćenje pada kvota (Početna → Trenutna)",
                )}
              </h3>
              {!dropRows.length ? (
                <p className="text-xs text-muted-foreground">
                  {t(
                    "No opening→current moves recorded yet. Click 'Snapshot' on any match above or use pre-kickoff refresh in History — we never invent fake opening odds.",
                    "Još nema zabilježenih promjena početna→trenutna kvota. Klikni 'Spremi kvotu' na paru iznad ili koristi osvježavanje prije utakmice u Povijesti — nikada ne izmišljamo lažne početne kvote.",
                  )}
                </p>
              ) : (
                <div className="overflow-x-auto rounded-lg border border-border">
                  <table className="w-full min-w-[540px] text-left text-xs">
                    <thead className="border-b border-border bg-secondary/50 text-[10px] uppercase tracking-wider text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2">{t("Match", "Utakmica")}</th>
                        <th className="px-3 py-2">{t("Market", "Tržište")}</th>
                        <th className="px-3 py-2 text-right">{t("Open → Curr", "Poč. → Tren.")}</th>
                        <th className="px-3 py-2 text-right">{t("Move", "Pomak")}</th>
                        <th className="px-3 py-2 text-right">
                          {t("EV now / 10 €", "EV sada / 10 €")}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                      {dropRows.map((d, idx) => (
                        <tr key={`${d.fixtureId}-${d.market}-${idx}`}>
                          <td className="px-3 py-2 font-medium text-foreground">{d.match}</td>
                          <td className="px-3 py-2">{d.label}</td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {d.openingOdd.toFixed(2)} → <strong>{d.currentOdd.toFixed(2)}</strong>
                          </td>
                          <td
                            className={`px-3 py-2 text-right font-semibold tabular-nums ${
                              d.direction === "drop"
                                ? "text-amber-400"
                                : d.direction === "drift"
                                  ? "text-emerald-400"
                                  : "text-muted-foreground"
                            }`}
                          >
                            <span className="inline-flex items-center gap-0.5">
                              {d.direction === "drop" && <ArrowDownRight size={13} />}
                              {d.direction === "drift" && <ArrowUpRight size={13} />}
                              {d.dropPct > 0
                                ? `−${d.dropPct.toFixed(1)}%`
                                : `+${Math.abs(d.dropPct).toFixed(1)}%`}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {d.evCurrentPer10 === null ? "—" : eur(d.evCurrentPer10)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ================= VIEW 3: SHARP SCANNER & MONEYWAY ================= */}
        {view === "sharp" && (
          <div className="space-y-5">
            {/* Automated Multi-Book Scanner */}
            <div className="rounded-xl border border-border bg-card/60 p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                    <Scale size={16} className="text-primary" />
                    {t(
                      "Sharp vs Soft Anomaly Scanner (RebelBetting Style)",
                      "Skener anomalija: Oštre vs Spore kladionice",
                    )}
                  </h3>
                  <p className="text-[11px] text-muted-foreground">
                    {t(
                      "Removes sharp bookmaker margin (Shin de-vig for 1X2, proportional for BTTS & O/U 2.5) to spot slower soft books lagging behind.",
                      "Uklanja maržu oštrih kladionica (Shin de-vig za 1X2, proporcionalno za BTTS i O/U 2.5) kako bi izdvojio sporije kladionice.",
                    )}
                  </p>
                </div>
                <span className="rounded border border-border bg-secondary/50 px-2 py-1 text-[10px] font-medium text-muted-foreground">
                  {t("Free · No paid 120-book subscription", "Besplatno · Bez plaćene pretplate")}
                </span>
              </div>

              {anomalies.length > 0 ? (
                <div className="overflow-x-auto rounded-lg border border-border">
                  <table className="w-full min-w-[600px] text-left text-xs">
                    <thead className="border-b border-border bg-secondary/50 text-[10px] uppercase tracking-wider text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2">{t("Match", "Utakmica")}</th>
                        <th className="px-3 py-2">{t("Market", "Tržište")}</th>
                        <th className="px-3 py-2">{t("Sharp → Soft", "Oštra → Spora")}</th>
                        <th className="px-3 py-2 text-right">{t("Fair Odd", "Fer kvota")}</th>
                        <th className="px-3 py-2 text-right">{t("Edge %", "Edge %")}</th>
                        <th className="px-3 py-2 text-right">{t("EV / 10 €", "EV / 10 €")}</th>
                        <th className="px-3 py-2 text-right">{t("¼ Kelly", "¼ Kelly")}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                      {anomalies.slice(0, 12).map((row) => (
                        <tr key={row.id} className="bg-emerald-500/5">
                          <td className="px-3 py-2 font-medium text-foreground">{row.match}</td>
                          <td className="px-3 py-2">{row.market}</td>
                          <td className="px-3 py-2 text-[11px] tabular-nums">
                            {row.sharpBook} {row.sharpOdd.toFixed(2)} →{" "}
                            <strong className="text-primary">
                              {row.softBook} {row.softOdd.toFixed(2)}
                            </strong>
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {row.fairOdd.toFixed(2)}
                          </td>
                          <td className="px-3 py-2 text-right font-bold tabular-nums text-emerald-400">
                            +{row.edgePct.toFixed(1)}%
                          </td>
                          <td className="px-3 py-2 text-right font-bold tabular-nums text-emerald-400">
                            {eur(row.evPer10)}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">
                            {row.quarterKellyPct.toFixed(1)}%
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="rounded-lg border border-border/70 bg-secondary/25 px-3 py-2.5 text-xs text-muted-foreground">
                  {t(
                    "The loaded ESPN feed only provides a single consensus line per match. Switch Matches to API-Football (if you have a key) to scan multiple books automatically, or paste any Pinnacle/Betfair price vs a local bookmaker below.",
                    "Učitani ESPN izvor daje samo jednu referentnu liniju po utakmici. Za automatsko skeniranje više kladionica koristi API-Football u Utakmicama ili dolje usporedi bilo koju Pinnacle/Betfair kvotu s lokalnom kladionicom.",
                  )}
                </div>
              )}

              {/* Manual Sharp vs Soft De-Vig Calculator */}
              <div className="rounded-lg border border-primary/30 bg-primary/5 p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className="text-xs text-foreground">
                    {t(
                      "Instant Sharp vs Soft De-Vig Calculator",
                      "Brzi kalkulator: Oštra (de-vig) vs Spora kladionica",
                    )}
                  </strong>
                  <div className="flex gap-1">
                    {(["2way", "3way"] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => {
                          setSharpMode(m);
                          setSharpTargetIdx(0);
                        }}
                        className={`rounded px-2.5 py-1 text-[11px] font-semibold ${
                          sharpMode === m
                            ? "bg-primary text-primary-foreground"
                            : "bg-secondary text-muted-foreground"
                        }`}
                      >
                        {m === "2way" ? "BTTS / O/U (2-way)" : "1X2 (Shin 3-way)"}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5 items-end">
                  <label className="setting-field">
                    {sharpMode === "2way"
                      ? t("Sharp Side A", "Oštra strana A")
                      : t("Sharp 1", "Oštra 1")}
                    <input
                      className="h-[40px]"
                      type="number"
                      step="0.01"
                      value={sharpOddsA}
                      onChange={(e) => setSharpOddsA(e.target.value)}
                    />
                  </label>
                  <label className="setting-field">
                    {sharpMode === "2way"
                      ? t("Sharp Side B", "Oštra strana B")
                      : t("Sharp X", "Oštra X")}
                    <input
                      className="h-[40px]"
                      type="number"
                      step="0.01"
                      value={sharpOddsB}
                      onChange={(e) => setSharpOddsB(e.target.value)}
                    />
                  </label>
                  {sharpMode === "3way" && (
                    <label className="setting-field">
                      {t("Sharp 2", "Oštra 2")}
                      <input
                        className="h-[40px]"
                        type="number"
                        step="0.01"
                        value={sharpOddsC}
                        onChange={(e) => setSharpOddsC(e.target.value)}
                      />
                    </label>
                  )}
                  <label className="setting-field">
                    {t("Pick side", "Odaberi stranu")}
                    <select
                      className="mt-[6px] h-[40px] w-full rounded-[6px] border border-border bg-[var(--input-background)] px-2.5 text-xs text-foreground"
                      value={sharpTargetIdx}
                      onChange={(e) => setSharpTargetIdx(Number(e.target.value))}
                    >
                      {sharpMode === "2way" ? (
                        <>
                          <option value={0}>{t("Side A", "Strana A")}</option>
                          <option value={1}>{t("Side B", "Strana B")}</option>
                        </>
                      ) : (
                        <>
                          <option value={0}>1 (Home)</option>
                          <option value={1}>X (Draw)</option>
                          <option value={2}>2 (Away)</option>
                        </>
                      )}
                    </select>
                  </label>
                  <label className="setting-field">
                    {t("Soft book odd", "Kvota spore klad.")}
                    <input
                      className="h-[40px]"
                      type="number"
                      step="0.01"
                      value={softOddInput}
                      onChange={(e) => setSoftOddInput(e.target.value)}
                    />
                  </label>
                </div>

                {manualSharpResult && (
                  <div className="grid gap-2 sm:grid-cols-5 rounded-lg border border-border bg-card/80 p-3 text-center text-xs tabular-nums">
                    <div>
                      <div className="text-[10px] text-muted-foreground">
                        {t("True Prob", "Prava šansa")}
                      </div>
                      <div className="font-bold">{pct(manualSharpResult.trueProb)}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-muted-foreground">
                        {t("Fair Odd", "Fer kvota")}
                      </div>
                      <div className="font-bold">{manualSharpResult.fairOdd.toFixed(2)}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-muted-foreground">
                        {t("Sharp Margin", "Marža oštre")}
                      </div>
                      <div className="font-bold">
                        {manualSharpResult.sharpMarginPct.toFixed(1)}%
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-muted-foreground">
                        {t("Edge / EV 10€", "Edge / EV 10€")}
                      </div>
                      <div
                        className={`font-bold ${
                          manualSharpResult.edgePct > 0 ? "text-emerald-400" : "text-rose-400"
                        }`}
                      >
                        {manualSharpResult.edgePct > 0 ? "+" : ""}
                        {manualSharpResult.edgePct.toFixed(1)}% ({eur(manualSharpResult.evPer10)})
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-muted-foreground">
                        {t("Info ¼ Kelly", "Info ¼ Kelly")}
                      </div>
                      <div className="font-bold text-primary">
                        {manualSharpResult.quarterKellyPct.toFixed(1)}%
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Arbworld Moneyway Signal Analyzer & Guide */}
            <div className="rounded-xl border border-border bg-card/60 p-4 space-y-4">
              <div>
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                  <Waves size={16} className="text-gold" />
                  {t(
                    "Arbworld Moneyway Signal Analyzer (Real Money vs Fake Drop)",
                    "Arbworld Moneyway analizator (Stvarni novac vs Lažni pad)",
                  )}
                </h3>
                <p className="text-[11px] text-muted-foreground">
                  {t(
                    "Paste exchange volume (€), % share on one side, and opening → current odd to tell real liquidity-backed steam apart from thin-market noise.",
                    "Unesi promet na burzi (€), udio novca na jednoj strani (%) te početnu i trenutnu kvotu kako bi razlikovao stvarni ulaz velikog novca od lažnog pada na malom prometu.",
                  )}
                </p>
              </div>

              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                <label className="setting-field">
                  {t("Market volume (€)", "Promet tržišta (€)")}
                  <input
                    type="number"
                    step="500"
                    value={mwVolume}
                    onChange={(e) => setMwVolume(e.target.value)}
                  />
                </label>
                <label className="setting-field">
                  {t("Moneyway share (%)", "Udio novca (%)")}
                  <input
                    type="number"
                    min="0"
                    max="100"
                    value={mwShare}
                    onChange={(e) => setMwShare(e.target.value)}
                  />
                </label>
                <label className="setting-field">
                  {t("Opening odd", "Početna kvota")}
                  <input
                    type="number"
                    step="0.01"
                    value={mwOpen}
                    onChange={(e) => setMwOpen(e.target.value)}
                  />
                </label>
                <label className="setting-field">
                  {t("Current odd", "Trenutna kvota")}
                  <input
                    type="number"
                    step="0.01"
                    value={mwCurr}
                    onChange={(e) => setMwCurr(e.target.value)}
                  />
                </label>
              </div>

              <div
                className={`rounded-xl border p-4 ${
                  mwResult.verdict === "smart-money"
                    ? "border-emerald-500/45 bg-emerald-500/10"
                    : mwResult.verdict === "fake-drop"
                      ? "border-rose-500/45 bg-rose-500/10"
                      : mwResult.verdict === "public-crowd"
                        ? "border-amber-500/45 bg-amber-500/10"
                        : "border-border bg-secondary/40"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className="text-sm font-bold text-foreground">
                    {t(mwResult.labelEn, mwResult.labelHr)}
                  </strong>
                  <span className="rounded border border-border/60 bg-background/40 px-2 py-0.5 text-[11px] font-semibold tabular-nums">
                    {t("Drop", "Pad")}:{" "}
                    {mwResult.dropPct > 0
                      ? `−${mwResult.dropPct.toFixed(1)}%`
                      : `+${Math.abs(mwResult.dropPct).toFixed(1)}%`}{" "}
                    · {t("Est. heuristic interest", "Procijenjeni interes (heuristika)")}: ~
                    {mwResult.estimatedStakeOnSide.toLocaleString()} €
                  </span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-foreground/90">
                  {t(mwResult.reasonEn, mwResult.reasonHr)}
                </p>
              </div>

              {/* 4 Golden Rules Guide */}
              <div className="grid gap-2.5 sm:grid-cols-2">
                {[
                  {
                    icon: <Flame size={14} className="text-rose-400" />,
                    titleEn: "1. Watch thin liquidity (< €15k)",
                    titleHr: "1. Pazi na mali promet (< 15.000 €)",
                    bodyEn:
                      "A big drop from 2.40 → 1.95 on €6k matched volume can be caused by one or two regular bets, not insider info.",
                    bodyHr:
                      "Velik pad s 2.40 → 1.95 na 6.000 € prometa može izazvati jedna ili dvije obične uplate, a ne pametni novac.",
                  },
                  {
                    icon: <ShieldCheck size={14} className="text-emerald-400" />,
                    titleEn: "2. Require volume + drop together",
                    titleHr: "2. Traži spoj visokog prometa i pada",
                    bodyEn:
                      "Real steam shows €40k+ matched, 60%+ share on one outcome, AND a clear drop in the price.",
                    bodyHr:
                      "Stvarni signal traži 40.000+ € prometa, 60%+ udjela na ishodu I potvrđeni pad kvote.",
                  },
                  {
                    icon: <Gauge size={14} className="text-amber-400" />,
                    titleEn: "3. Public share ≠ smart money",
                    titleHr: "3. Udio javnosti ≠ pametni novac",
                    bodyEn:
                      "On popular derby favorites, 75% share with zero price drop means big syndicates are happily laying the other side.",
                    bodyHr:
                      "Kod popularnih favorita 75% udjela bez pada kvote često znači da veliki igrači mirno prihvaćaju suprotnu stranu.",
                  },
                  {
                    icon: <AlertTriangle size={14} className="text-primary" />,
                    titleEn: "4. Check EV after the move",
                    titleHr: "4. Provjeri EV nakon pada",
                    bodyEn:
                      "Even on real steam, chasing a dead price (e.g. 1.85 on a 2.00 fair odd) loses money long term.",
                    bodyHr:
                      "Čak i kod stvarnog signala, hvatanje potrošene kvote (npr. 1.85 na fer 2.00) dugoročno donosi gubitak.",
                  },
                ].map((card) => (
                  <div
                    key={card.titleEn}
                    className="rounded-lg border border-border/70 bg-secondary/25 p-3"
                  >
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                      {card.icon}
                      {t(card.titleEn, card.titleHr)}
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                      {t(card.bodyEn, card.bodyHr)}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* ================= VIEW 4: LIVE & IMMUTABLE PUBLIC LOG ================= */}
        {view === "log" && (
          <div className="space-y-5">
            {/* Live xG / Momentum Tracker */}
            <div className="rounded-xl border border-border bg-card/60 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                    <Activity size={16} className="text-primary" />
                    {t("Live Match Stats & Momentum", "Rezultati uživo, xG i zamah igre")}
                  </h3>
                  <p className="text-[11px] text-muted-foreground">
                    {liveUpdatedAt
                      ? `${t("Updated", "Osvježeno")}: ${new Date(liveUpdatedAt).toLocaleTimeString(hr ? "hr-HR" : "en-GB", { hour: "2-digit", minute: "2-digit" })}`
                      : t(
                          "Load live matches to inspect in-play scores, shots, and corners.",
                          "Učitaj utakmice uživo za praćenje rezultata, udaraca i kornera.",
                        )}
                  </p>
                </div>
                <button
                  type="button"
                  className="subtle-button"
                  onClick={() => void loadLiveScores()}
                  disabled={liveLoading}
                >
                  <RefreshCw size={14} className={liveLoading ? "spin" : ""} />
                  {t("Refresh live", "Osvježi uživo")}
                </button>
              </div>
              {liveError && <p className="text-xs text-rose-400">{liveError}</p>}
              {liveMatches.length > 0 && (
                <div className="grid gap-2 md:grid-cols-2">
                  {liveMatches.slice(0, 8).map((m) => {
                    const detail = liveDetails[m.id];
                    const expanded = expandedLiveId === m.id;
                    return (
                      <div key={m.id} className="rounded-lg border border-border bg-card/70 p-3">
                        <button
                          type="button"
                          className="flex w-full items-center justify-between gap-2 text-left"
                          onClick={() => void toggleLiveDetail(m)}
                        >
                          <div className="min-w-0">
                            <div className="text-[10px] text-muted-foreground truncate">
                              {m.league} · {m.clock || m.statusText || m.status}
                            </div>
                            <div className="text-xs font-semibold text-foreground truncate">
                              {m.home} {m.homeScore} – {m.awayScore} {m.away}
                            </div>
                          </div>
                          <span className="rounded border border-primary/35 bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">
                            {expanded ? t("Hide", "Sakrij") : t("Stats", "Statistika")}
                          </span>
                        </button>
                        {expanded && detail && (
                          <div className="mt-2.5 grid grid-cols-2 gap-1.5 border-t border-border/60 pt-2 text-[11px] text-muted-foreground tabular-nums">
                            {[
                              {
                                label: t("Possession", "Posjed"),
                                home:
                                  detail.homeStats?.possessionPct !== null &&
                                  detail.homeStats?.possessionPct !== undefined
                                    ? `${detail.homeStats.possessionPct}%`
                                    : "—",
                                away:
                                  detail.awayStats?.possessionPct !== null &&
                                  detail.awayStats?.possessionPct !== undefined
                                    ? `${detail.awayStats.possessionPct}%`
                                    : "—",
                              },
                              {
                                label: t("Shots", "Udarci"),
                                home: detail.homeStats?.totalShots ?? "—",
                                away: detail.awayStats?.totalShots ?? "—",
                              },
                              {
                                label: t("On Target", "U okvir"),
                                home: detail.homeStats?.shotsOnTarget ?? "—",
                                away: detail.awayStats?.shotsOnTarget ?? "—",
                              },
                              {
                                label: t("Corners", "Korneri"),
                                home: detail.homeStats?.wonCorners ?? "—",
                                away: detail.awayStats?.wonCorners ?? "—",
                              },
                            ].map((st) => (
                              <div
                                key={st.label}
                                className="flex justify-between gap-2 rounded bg-secondary/40 px-2 py-1"
                              >
                                <span className="truncate">{st.label}</span>
                                <strong className="text-foreground shrink-0">
                                  {st.home}–{st.away}
                                </strong>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Public Immutable Results Log */}
            <div className="rounded-xl border border-border bg-card/60 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                    <ShieldCheck size={16} className="text-emerald-400" />
                    {t(
                      "Immutable Public Results Log (No Deletes)",
                      "Javni dnevnik rezultata (bez brisanja)",
                    )}
                  </h3>
                  <p className="text-[11px] text-muted-foreground">
                    {t(
                      "Every tracked pick stays permanently logged — both hits and misses count honestly.",
                      "Svaki praćeni tip ostaje trajno zapisan — jednako se računaju i pogoci i promašaji.",
                    )}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
                {[
                  { label: t("Tracked", "Praćeno"), value: `${logStats.total}` },
                  {
                    label: t("Hit Rate", "Pogođenost"),
                    value:
                      logStats.hitRatePct === null ? "—" : `${logStats.hitRatePct.toFixed(1)}%`,
                  },
                  {
                    label: t("Flat €10 P&L", "Fiksno 10€ P&L"),
                    value: logStats.settled ? eur(logStats.flatPnlEur) : "—",
                  },
                  {
                    label: t("Avg CLV", "Prosj. CLV"),
                    value:
                      logStats.avgClvPct === null
                        ? "—"
                        : `${logStats.avgClvPct > 0 ? "+" : ""}${logStats.avgClvPct.toFixed(1)}%`,
                  },
                  {
                    label: "Brier Score",
                    value: logStats.brierScore === null ? "—" : logStats.brierScore.toFixed(3),
                  },
                ].map((k) => (
                  <div
                    key={k.label}
                    className="rounded-lg border border-border bg-secondary/35 p-2.5 text-center"
                  >
                    <div className="text-[10px] text-muted-foreground">{k.label}</div>
                    <div className="mt-0.5 text-base font-bold tabular-nums text-foreground">
                      {k.value}
                    </div>
                  </div>
                ))}
              </div>

              {!logRecords.length ? (
                <p className="py-4 text-center text-xs text-muted-foreground">
                  {t(
                    "No picks logged yet. Click 'Track' on any market in 100k Sim & Value or Filters & Drops.",
                    "Još nema zapisanih tipova. Klikni 'Prati' na bilo kojem tržištu u Simulaciji ili Filtrima.",
                  )}
                </p>
              ) : (
                <div className="space-y-2">
                  {logRecords.map((r) => (
                    <div
                      key={r.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card/75 p-3 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="text-[10px] text-muted-foreground">
                          {r.league} · {r.source.toUpperCase()} ·{" "}
                          {new Date(r.lockedAt).toLocaleString(hr ? "hr-HR" : "en-GB", {
                            day: "2-digit",
                            month: "2-digit",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </div>
                        <div className="font-semibold text-foreground">{r.match}</div>
                        <div className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
                          <strong className="text-primary">{r.label}</strong> · {t("Prob", "Šansa")}{" "}
                          {pct(r.modelProb)} · {t("Fair", "Fer")} {r.fairOdd.toFixed(2)} ·{" "}
                          {t("Taken", "Uzeto")} <strong>{r.takenOdd.toFixed(2)}</strong>
                          {r.actualFT ? ` · FT ${r.actualFT}` : ""}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        {r.status === "hit" && (
                          <span className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/15 px-2 py-1 text-[11px] font-bold text-emerald-400">
                            <Check size={12} /> HIT
                          </span>
                        )}
                        {r.status === "miss" && (
                          <span className="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-rose-500/15 px-2 py-1 text-[11px] font-bold text-rose-400">
                            <XCircle size={12} /> MISS
                          </span>
                        )}
                        {r.status === "pending" && (
                          <div className="flex items-center gap-1">
                            <input
                              type="text"
                              placeholder="2-1"
                              aria-label={t(
                                `Final score for ${r.match}`,
                                `Konačni rezultat za ${r.match}`,
                              )}
                              value={gradeInputs[r.id] ?? ""}
                              onChange={(e) =>
                                setGradeInputs((p) => ({ ...p, [r.id]: e.target.value }))
                              }
                              className="w-[58px] rounded border border-border bg-[var(--input-background)] px-2 py-1 text-center text-xs tabular-nums"
                            />
                            <button
                              type="button"
                              className="rounded border border-primary/40 bg-primary/15 px-2.5 py-1 text-[11px] font-semibold text-primary"
                              onClick={() => {
                                const raw = gradeInputs[r.id] ?? "";
                                const next = gradeOddPulseRecord(r, raw);
                                if (next.actualFT) {
                                  setLogRecords((prev) =>
                                    prev.map((x) => (x.id === r.id ? next : x)),
                                  );
                                  toast.success(
                                    next.status === "pending"
                                      ? t(
                                          "Saved FT score (1H market requires manual HT check).",
                                          "Rezultat spremljen (1. pol. zahtijeva HT provjeru).",
                                        )
                                      : `${next.match}: ${next.status.toUpperCase()}`,
                                  );
                                } else {
                                  toast.error(
                                    t("Enter score like 2-1.", "Unesi rezultat npr. 2-1."),
                                  );
                                }
                              }}
                            >
                              {t("Grade", "Ocijeni")}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
