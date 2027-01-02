import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Award,
  BookmarkCheck,
  BookmarkPlus,
  Bot,
  Calculator,
  Camera,
  CheckCircle2,
  Cpu,
  Flame,
  Info,
  Loader2,
  Radio,
  RefreshCw,
  Sparkles,
  Trash2,
  Trophy,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import type { Fixture } from "@/lib/appData";
import {
  buildGgDailyPicks,
  computeGgStats,
  evaluateGgCore,
  gradeGgTip,
  type GgCorePrediction,
  type GgLangCode,
  type GgTrackedTip,
} from "@/lib/ggPredictEngine";
import { getGgBasketballLive, runGgConsensus, scanGgBetSlip } from "@/lib/ggPredict.functions";
import type { GgAiModelReport, GgBasketballGame, GgSlipScanResponse } from "@/lib/ggPredict.server";
import { getGoalPulseDetail, getGoalPulseLive } from "@/lib/goalpulse.functions";
import type { LiveMatchDetail, LiveMatchSummary } from "@/lib/goalpulse";
import { formatShortKickoff } from "@/lib/exactScoreSchedule";
import { GgProCalculators } from "./GgProCalculators";

type Props = {
  lang: "en" | "hr";
  fixtures: Fixture[];
  loadingFixtures: boolean;
  geminiKey?: string | undefined;
  onOpenSettings?: (() => void) | undefined;
  onRefreshFixtures: () => void;
  onOpenFixture: (f: Fixture) => void;
};

type SubTab = "daily" | "consensus" | "studio" | "live" | "pro" | "tracker";

const TRACKER_KEY = "ggpredict-tracker-v1";
const fmtPct = (p: number) => `${(p * 100).toFixed(1)}%`;

export function GgPredictTab({
  lang,
  fixtures,
  loadingFixtures,
  geminiKey,
  onOpenSettings,
  onRefreshFixtures,
  onOpenFixture,
}: Props) {
  const hr = lang === "hr";
  const t = (en: string, h: string) => (hr ? h : en);

  const [subTab, setSubTab] = useState<SubTab>("daily");
  const [aiLang, setAiLang] = useState<GgLangCode>(lang);
  const [selectedId, setSelectedId] = useState<string>("");

  // Sync AI language with global toggle when user switches language
  useEffect(() => {
    setAiLang(lang);
  }, [lang]);

  // Consensus state
  const [consensusLoading, setConsensusLoading] = useState(false);
  const [consensusFixtureId, setConsensusFixtureId] = useState<string>("");
  const [consensusReports, setConsensusReports] = useState<GgAiModelReport[]>([]);
  const [consensusMissingKey, setConsensusMissingKey] = useState(false);

  // AI Bet Studio (image slip scanner)
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [slipPreview, setSlipPreview] = useState<string | null>(null);
  const [slipMime, setSlipMime] = useState<"image/png" | "image/jpeg" | "image/webp">("image/png");
  const [slipLoading, setSlipLoading] = useState(false);
  const [slipResult, setSlipResult] = useState<GgSlipScanResponse | null>(null);

  // Live Intelligence (Football + NBA)
  const [liveSport, setLiveSport] = useState<"football" | "nba">("football");
  const [liveFootball, setLiveFootball] = useState<LiveMatchSummary[]>([]);
  const [liveFootballLoading, setLiveFootballLoading] = useState(false);
  const [selectedLiveMatch, setSelectedLiveMatch] = useState<LiveMatchSummary | null>(null);
  const [liveDetail, setLiveDetail] = useState<LiveMatchDetail | null>(null);
  const [liveDetailLoading, setLiveDetailLoading] = useState(false);
  const [nbaGames, setNbaGames] = useState<GgBasketballGame[]>([]);
  const [nbaLoading, setNbaLoading] = useState(false);
  const [nbaError, setNbaError] = useState<string | null>(null);

  // Tracker state (persisted in localStorage)
  const [tracked, setTracked] = useState<GgTrackedTip[]>(() => {
    try {
      const raw = localStorage.getItem(TRACKER_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed as GgTrackedTip[];
      }
    } catch {
      // ignore
    }
    return [];
  });
  const [confirmClear, setConfirmClear] = useState(false);
  const [manualId, setManualId] = useState<string | null>(null);
  const [manualScore, setManualScore] = useState("");

  useEffect(() => {
    try {
      localStorage.setItem(TRACKER_KEY, JSON.stringify(tracked));
    } catch {
      // ignore
    }
  }, [tracked]);

  // Auto-grade tracked tips from live ESPN fixtures carrying actual scores
  useEffect(() => {
    if (!fixtures.length) return;
    const map = new Map<string, string>();
    for (const f of fixtures) {
      if (f.actual) map.set(String(f.id), f.actual);
    }
    if (!map.size) return;
    setTracked((prev) => {
      let changed = false;
      const next = prev.map((tip) => {
        if (tip.status !== "pending") return tip;
        const sc = map.get(tip.fixtureId);
        if (!sc) return tip;
        const graded = gradeGgTip(tip, sc);
        if (graded.status !== tip.status) changed = true;
        return graded;
      });
      return changed ? next : prev;
    });
  }, [fixtures]);

  // Deterministic GG AI Core evaluations across all loaded fixtures
  const coreEvals = useMemo(() => fixtures.map((f) => evaluateGgCore(f)), [fixtures]);
  const coreById = useMemo(() => {
    const m = new Map<string, GgCorePrediction>();
    for (const e of coreEvals) m.set(e.fixtureId, e);
    return m;
  }, [coreEvals]);
  const fixtureById = useMemo(() => {
    const m = new Map<string, Fixture>();
    for (const f of fixtures) m.set(String(f.id), f);
    return m;
  }, [fixtures]);

  const daily = useMemo(() => buildGgDailyPicks(coreEvals), [coreEvals]);
  const activeCore = useMemo(() => {
    if (selectedId && coreById.has(selectedId)) return coreById.get(selectedId)!;
    return daily.matchOfTheDay ?? coreEvals[0] ?? null;
  }, [selectedId, coreById, daily, coreEvals]);

  const stats = useMemo(() => computeGgStats(tracked), [tracked]);

  // Run 3 free-tier Gemini models + GG AI Core consensus
  const handleRunConsensus = async (ev: GgCorePrediction) => {
    setSelectedId(ev.fixtureId);
    setSubTab("consensus");
    setConsensusLoading(true);
    setConsensusFixtureId(ev.fixtureId);
    setConsensusMissingKey(false);
    setConsensusReports([]);

    const fx = fixtureById.get(ev.fixtureId);
    try {
      const res = await runGgConsensus({
        data: {
          home: ev.home,
          away: ev.away,
          league: ev.league,
          kickoff: ev.kickoff,
          lang: aiLang,
          lambdaHome: ev.goalMatrix.lambdaHome,
          lambdaAway: ev.goalMatrix.lambdaAway,
          probHome: ev.probHome,
          probDraw: ev.probDraw,
          probAway: ev.probAway,
          bttsYes: ev.goalMatrix.bttsYes,
          over25: ev.goalMatrix.over25,
          homeForm: fx?.homeForm,
          awayForm: fx?.awayForm,
          homeRecord: fx?.homeRecord,
          awayRecord: fx?.awayRecord,
          h2h: fx?.h2h,
          bookOdds:
            ev.hasRealOdds && fx?.odds
              ? {
                  home: fx.odds.home,
                  draw: fx.odds.draw,
                  away: fx.odds.away,
                  over25: fx.odds.over25,
                  bttsYes: fx.odds.bttsYes,
                }
              : undefined,
          ...(geminiKey ? { userApiKey: geminiKey } : {}),
        },
      });
      setConsensusMissingKey(Boolean(res.missingKey));
      setConsensusReports(res.models);
      if (res.ok) {
        toast.success(t("4-model consensus complete.", "Konsenzus 4 modela je spreman."));
      } else if (res.missingKey) {
        toast.error(
          t(
            "No Gemini API key found. Set GEMINI_API_KEY in server Secrets or add it in Settings > AI.",
            "Nema Gemini API ključa. Postavite GEMINI_API_KEY u server Secrets ili u Postavke > AI analitičar.",
          ),
        );
      } else {
        toast.error(t("AI models returned an error.", "AI modeli su vratili grešku."));
      }
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : t("Consensus request failed.", "Greška pri pozivu AI modela."),
      );
    } finally {
      setConsensusLoading(false);
    }
  };

  // Image slip upload handler
  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      toast.error(t("Upload PNG, JPEG, or WEBP image.", "Učitajte PNG, JPEG ili WEBP sliku."));
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      toast.error(t("Maximum image size is 4 MB.", "Maksimalna veličina slike je 4 MB."));
      return;
    }
    setSlipMime(file.type as "image/png" | "image/jpeg" | "image/webp");
    setSlipResult(null);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") setSlipPreview(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const handleScanSlip = async () => {
    if (!slipPreview) return;
    setSlipLoading(true);
    setSlipResult(null);
    try {
      const res = await scanGgBetSlip({
        data: {
          imageBase64: slipPreview,
          mimeType: slipMime,
          lang: aiLang,
          ...(geminiKey ? { userApiKey: geminiKey } : {}),
        },
      });
      setSlipResult(res);
      if (res.ok) {
        toast.success(
          t(
            `Scanned ${res.matches.length} selection(s).`,
            `Pronađeno parova na slici: ${res.matches.length}`,
          ),
        );
      } else {
        toast.error(res.error || t("Could not analyze image.", "Nije moguće analizirati sliku."));
      }
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : t("Image scan failed.", "Skeniranje nije uspjelo."),
      );
    } finally {
      setSlipLoading(false);
    }
  };

  // Live Intelligence fetchers
  const loadLiveFootball = async () => {
    setLiveFootballLoading(true);
    try {
      const res = await getGoalPulseLive({ data: {} });
      setLiveFootball(res.matches ?? []);
    } catch {
      toast.error(t("Failed to load live football feed.", "Neuspjelo učitavanje utakmica uživo."));
    } finally {
      setLiveFootballLoading(false);
    }
  };

  const loadLiveDetail = async (m: LiveMatchSummary) => {
    setSelectedLiveMatch(m);
    setLiveDetailLoading(true);
    try {
      const detail = await getGoalPulseDetail({
        data: { leagueId: m.leagueId, eventId: m.eventId },
      });
      setLiveDetail(detail);
    } catch {
      toast.error(t("Could not load match stats.", "Statistika susreta nije dostupna."));
    } finally {
      setLiveDetailLoading(false);
    }
  };

  const loadNba = async () => {
    setNbaLoading(true);
    setNbaError(null);
    try {
      const res = await getGgBasketballLive();
      if (res.ok) setNbaGames(res.games);
      else setNbaError(res.error ?? "Unavailable");
    } catch {
      setNbaError(t("Failed to load NBA scoreboard.", "Neuspjelo učitavanje NBA rasporeda."));
    } finally {
      setNbaLoading(false);
    }
  };

  useEffect(() => {
    if (subTab === "live") {
      if (liveSport === "football" && !liveFootball.length && !liveFootballLoading) {
        void loadLiveFootball();
      }
      if (liveSport === "nba" && !nbaGames.length && !nbaLoading) {
        void loadNba();
      }
    }
  }, [subTab, liveSport]);

  const isSaved = (id: string) => tracked.some((x) => x.id === id);

  const handleSaveBestPick = (ev: GgCorePrediction) => {
    const id = `${ev.fixtureId}-${ev.bestPick.market}`;
    if (isSaved(id)) {
      toast.info(t("Already tracked.", "Tip je već spremljen."));
      return;
    }
    const tip: GgTrackedTip = {
      id,
      fixtureId: ev.fixtureId,
      home: ev.home,
      away: ev.away,
      league: ev.league,
      kickoff: ev.kickoff,
      market: ev.bestPick.market,
      selectionLabel: hr ? ev.bestPick.labelHr : ev.bestPick.labelEn,
      probability: ev.bestPick.probability,
      fairOdd: ev.bestPick.fairOdd,
      bookOdd: ev.bestPick.bookOdd,
      status: "pending",
      source: "gg_core",
      savedAt: new Date().toISOString(),
    };
    const finalTip = ev.actual ? gradeGgTip(tip, ev.actual) : tip;
    setTracked((prev) => [finalTip, ...prev]);
    toast.success(t(`Tracked ${ev.home} vs ${ev.away}`, `Spremljeno: ${ev.home} – ${ev.away}`));
  };

  const handleManualGrade = (id: string) => {
    const s = manualScore.trim();
    const parts = s.split(/[-:]/).map((x) => parseInt(x.trim(), 10));
    if (parts.length !== 2 || Number.isNaN(parts[0]) || Number.isNaN(parts[1])) {
      toast.error(t("Enter score like 2-1.", "Unesite rezultat u obliku 2-1."));
      return;
    }
    setTracked((prev) => prev.map((x) => (x.id === id ? gradeGgTip(x, s) : x)));
    setManualId(null);
    setManualScore("");
  };

  // Compute live 4-model agreement vote summary when consensus reports exist
  const consensusVote = useMemo(() => {
    if (!consensusReports.length || !activeCore || consensusFixtureId !== activeCore.fixtureId) {
      return null;
    }
    const okModels = consensusReports.filter((m) => m.status === "ok");
    const winners = [activeCore.winnerPick, ...okModels.map((m) => m.winnerPick).filter(Boolean)];
    const btts = [
      activeCore.goalMatrix.bttsConsensus,
      ...okModels.map((m) => m.bttsPick).filter(Boolean),
    ];
    const ou = [
      activeCore.goalMatrix.ou25Consensus,
      ...okModels.map((m) => m.ou25Pick).filter(Boolean),
    ];
    const countTop = (arr: (string | undefined)[]) => {
      const m = new Map<string, number>();
      for (const v of arr) {
        if (!v) continue;
        m.set(v, (m.get(v) ?? 0) + 1);
      }
      let best = ["—", 0] as [string, number];
      for (const entry of m.entries()) {
        if (entry[1] > best[1]) best = entry;
      }
      return { pick: best[0], count: best[1], total: arr.length };
    };
    return {
      winner: countTop(winners),
      btts: countTop(btts),
      ou: countTop(ou),
    };
  }, [consensusReports, activeCore, consensusFixtureId]);

  const dailyCards: { badge: string; accent: string; item: GgCorePrediction | null }[] = [
    {
      badge: t("Match of the Day", "Utakmica dana"),
      accent: "border-primary/40 bg-primary/10 text-primary",
      item: daily.matchOfTheDay,
    },
    {
      badge: t("Pick of the Day", "Najsigurniji par"),
      accent: "border-gold/40 bg-gold/10 text-gold",
      item: daily.pickOfTheDay,
    },
    {
      badge: t("High-Odd Value", "Veći koeficijent"),
      accent: "border-border bg-secondary/70 text-foreground",
      item: daily.highOddPick,
    },
  ];

  return (
    <section className="panel tab-panel space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 border-b border-border pb-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="flex items-center gap-2 text-xl font-bold tracking-tight text-foreground sm:text-2xl">
              <Cpu size={22} className="text-primary" />
              GG Predict
            </h2>
            <span className="rounded-md border border-primary/30 bg-primary/15 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider text-primary">
              {t("4 AI Systems · Free", "4 AI sustava · Besplatno")}
            </span>
            <span className="rounded-md border border-border bg-secondary px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
              {t("Football + NBA", "Nogomet + Košarka")}
            </span>
          </div>
          <p className="max-w-3xl text-xs leading-relaxed text-muted-foreground sm:text-sm">
            {t(
              "Multi-model hub combining GG AI Core (1X2, DC, O/U 2.5, BTTS, exact score, first goal, corners, cards, Asian handicaps) with 3 free latest Gemini models, AI Bet Studio screenshot scanner, Live Match Intelligence (Football & NBA), Pro calculators, and auto-graded history.",
              "Višemodelni centar koji spaja GG AI Core (1X2, DŠ, O/U 2.5, BTTS, točan rezultat, prvi gol, korneri, kartoni, hendikepi) s 3 najnovija besplatna Gemini modela (Helium, 4 Hydrogen, 3.5 Flash Lite), AI skenerom listića sa slike, praćenjem uživo (nogomet i NBA), Pro kalkulatorima i automatskim praćenjem uspješnosti.",
            )}
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 rounded-lg border border-border bg-secondary/60 px-2.5 py-1.5 text-xs">
            <span className="text-muted-foreground">{t("AI lang", "AI jezik")}</span>
            <select
              value={aiLang}
              onChange={(e) => setAiLang(e.target.value as GgLangCode)}
              aria-label={t("AI response language", "Jezik AI odgovora")}
              className="bg-transparent font-bold text-foreground outline-none"
            >
              <option value="hr">HR</option>
              <option value="en">EN</option>
              <option value="de">DE</option>
              <option value="es">ES</option>
              <option value="fr">FR</option>
              <option value="it">IT</option>
            </select>
          </label>
          <button
            type="button"
            onClick={onRefreshFixtures}
            disabled={loadingFixtures}
            className="flex items-center gap-1.5 rounded-lg border border-primary/40 bg-primary/15 px-3 py-1.5 text-xs font-semibold text-primary hover:bg-primary/25 disabled:opacity-60"
          >
            <RefreshCw size={13} className={loadingFixtures ? "animate-spin" : ""} />
            {t("Refresh ESPN", "Osvježi ESPN")}
          </button>
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="GG Predict sections">
        {[
          { id: "daily" as const, icon: Flame, label: t("Daily Picks", "Dnevni izbori") },
          { id: "consensus" as const, icon: Bot, label: t("4 AI Models", "4 AI modela") },
          { id: "studio" as const, icon: Camera, label: "AI Bet Studio" },
          { id: "live" as const, icon: Radio, label: t("Live Intel", "Uživo (Nogomet + NBA)") },
          { id: "pro" as const, icon: Calculator, label: t("Pro Calculators", "Pro kalkulatori") },
          {
            id: "tracker" as const,
            icon: Award,
            label: t(`Tracker (${tracked.length})`, `Uspješnost (${tracked.length})`),
          },
        ].map((item) => {
          const Icon = item.icon;
          const active = subTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setSubTab(item.id)}
              className={`flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                active
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-secondary/50 text-foreground hover:bg-secondary"
              }`}
            >
              <Icon size={14} />
              {item.label}
            </button>
          );
        })}
      </div>

      {loadingFixtures && subTab !== "pro" && subTab !== "studio" && (
        <div className="flex items-center gap-2 rounded-xl border border-primary/30 bg-primary/10 px-4 py-2.5 text-xs font-medium text-primary">
          <Loader2 size={14} className="animate-spin" />
          {t("Loading 7-day ESPN schedule…", "Učitavam 7-dnevni raspored s ESPN API-ja…")}
        </div>
      )}

      {/* ==================== DAILY PICKS ==================== */}
      {subTab === "daily" && (
        <div className="space-y-5">
          {/* Top 3 Daily Cards */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            {dailyCards.map(({ badge, accent, item }) => (
              <div
                key={badge}
                className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-card p-4"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`rounded-md border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${accent}`}
                    >
                      {badge}
                    </span>
                    {item && (
                      <span className="text-[11px] font-semibold tabular-nums text-muted-foreground">
                        {t("Conf", "Pouzd.")} {item.confidence}/100
                      </span>
                    )}
                  </div>
                  {item ? (
                    <>
                      <div className="text-xs text-muted-foreground">
                        {item.league} · {formatShortKickoff(item.kickoff, hr)}
                      </div>
                      <div className="text-base font-extrabold text-foreground">
                        {item.home} – {item.away}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border/80 bg-secondary/40 px-3 py-2 text-xs tabular-nums">
                        <span className="font-bold text-primary">
                          {hr ? item.bestPick.labelHr : item.bestPick.labelEn}
                        </span>
                        <span className="font-extrabold text-foreground">
                          {fmtPct(item.bestPick.probability)}
                        </span>
                        <span className="text-muted-foreground">
                          {t("Fair", "Fer")} {item.bestPick.fairOdd.toFixed(2)}
                          {item.bestPick.bookOdd !== null
                            ? ` · ${item.bestPick.bookOdd.toFixed(2)}`
                            : ""}
                        </span>
                      </div>
                    </>
                  ) : (
                    <div className="py-4 text-xs text-muted-foreground">
                      {t("No upcoming match available.", "Nema nadolazeće utakmice.")}
                    </div>
                  )}
                </div>

                {item && (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void handleRunConsensus(item)}
                      className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-primary px-2.5 py-1.5 text-xs font-bold text-primary-foreground"
                    >
                      <Sparkles size={12} />
                      {t("Run 4 AI", "4 AI analiza")}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSaveBestPick(item)}
                      disabled={isSaved(`${item.fixtureId}-${item.bestPick.market}`)}
                      className="flex items-center gap-1 rounded-lg border border-border bg-secondary px-2.5 py-1.5 text-xs font-semibold text-foreground disabled:opacity-60"
                    >
                      {isSaved(`${item.fixtureId}-${item.bestPick.market}`) ? (
                        <BookmarkCheck size={13} />
                      ) : (
                        <BookmarkPlus size={13} />
                      )}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Best Double & Best Treble */}
          {(daily.bestDouble || daily.bestTreble) && (
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              {[
                {
                  title: t("Best Double Combo", "Najbolja dvostruka kombinacija"),
                  combo: daily.bestDouble,
                },
                {
                  title: t("Best Treble Combo", "Najbolja trostruka kombinacija"),
                  combo: daily.bestTreble,
                },
              ].map(({ title, combo }) =>
                combo ? (
                  <div
                    key={title}
                    className="space-y-2.5 rounded-xl border border-border bg-secondary/25 p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="flex items-center gap-1.5 text-sm font-bold text-foreground">
                        <Trophy size={15} className="text-gold" />
                        {title}
                      </h3>
                      <div className="text-xs font-bold tabular-nums text-primary">
                        {t("Combined", "Ukupno")}: {combo.combinedOdd.toFixed(2)} (
                        {fmtPct(combo.combinedProbability)})
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      {combo.legs.map((leg) => (
                        <div
                          key={leg.fixtureId}
                          className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-card px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="truncate font-bold text-foreground">
                              {leg.home} – {leg.away}
                            </div>
                            <div className="text-[11px] text-muted-foreground">
                              {leg.league} · {hr ? leg.labelHr : leg.labelEn}
                            </div>
                          </div>
                          <div className="shrink-0 text-right tabular-nums">
                            <div className="font-bold text-primary">{leg.oddUsed.toFixed(2)}</div>
                            <div className="text-[10px] text-muted-foreground">
                              {leg.isRealOdd ? t("book", "kvota") : t("fair", "fer")} ·{" "}
                              {fmtPct(leg.probability)}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null,
              )}
            </div>
          )}

          {/* Full 9-Market Inspector for Selected Match */}
          {activeCore && (
            <div className="space-y-4 rounded-xl border border-border bg-card p-4 sm:p-5">
              <div className="flex flex-col gap-3 border-b border-border pb-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span className="font-semibold text-foreground">{activeCore.league}</span>
                    <span>· {formatShortKickoff(activeCore.kickoff, hr)}</span>
                  </div>
                  <select
                    value={activeCore.fixtureId}
                    onChange={(e) => setSelectedId(e.target.value)}
                    aria-label={t("Select match", "Odaberi utakmicu")}
                    className="max-w-full rounded-lg border border-border bg-input-background px-2.5 py-1.5 text-sm font-bold text-foreground"
                  >
                    {coreEvals.map((e) => (
                      <option key={e.fixtureId} value={e.fixtureId}>
                        {e.home} – {e.away} ({e.league})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void handleRunConsensus(activeCore)}
                    className="flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-bold text-primary-foreground"
                  >
                    <Bot size={14} />
                    {t("Run 4 AI Models", "Pokreni 4 AI modela")}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const fx = fixtureById.get(activeCore.fixtureId);
                      if (fx) onOpenFixture(fx);
                    }}
                    className="flex items-center gap-1.5 rounded-lg border border-border bg-secondary px-3 py-1.5 text-xs font-semibold text-foreground"
                  >
                    {t("Calculator", "Kalkulator")}
                    <ArrowRight size={13} />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-3 lg:grid-cols-5">
                <div className="rounded-lg border border-border bg-secondary/35 p-3 tabular-nums">
                  <div className="text-[10px] font-semibold uppercase text-muted-foreground">
                    1X2
                  </div>
                  <div className="mt-1 font-extrabold text-primary">
                    {activeCore.winnerPick} ·{" "}
                    {fmtPct(
                      Math.max(activeCore.probHome, activeCore.probDraw, activeCore.probAway),
                    )}
                  </div>
                  <div className="mt-0.5 text-[10px] text-muted-foreground">
                    1:{fmtPct(activeCore.probHome)} X:{fmtPct(activeCore.probDraw)} 2:
                    {fmtPct(activeCore.probAway)}
                  </div>
                </div>
                <div className="rounded-lg border border-border bg-secondary/35 p-3 tabular-nums">
                  <div className="text-[10px] font-semibold uppercase text-muted-foreground">
                    {t("Double Chance", "Dvostruka šansa")}
                  </div>
                  <div className="mt-1 font-extrabold text-foreground">{activeCore.dcPick}</div>
                  <div className="mt-0.5 text-[10px] text-muted-foreground">
                    1X:{fmtPct(activeCore.dc1x)} X2:{fmtPct(activeCore.dcx2)}
                  </div>
                </div>
                <div className="rounded-lg border border-border bg-secondary/35 p-3 tabular-nums">
                  <div className="text-[10px] font-semibold uppercase text-muted-foreground">
                    O/U 2.5 · BTTS
                  </div>
                  <div className="mt-1 font-extrabold text-foreground">
                    {activeCore.goalMatrix.over25 >= 0.5
                      ? `Over ${fmtPct(activeCore.goalMatrix.over25)}`
                      : `Under ${fmtPct(activeCore.goalMatrix.under25)}`}
                  </div>
                  <div className="mt-0.5 text-[10px] text-muted-foreground">
                    BTTS {t("Yes", "DA")}: {fmtPct(activeCore.goalMatrix.bttsYes)}
                  </div>
                </div>
                <div className="rounded-lg border border-border bg-secondary/35 p-3 tabular-nums">
                  <div className="text-[10px] font-semibold uppercase text-muted-foreground">
                    {t("Exact / 1st Goal", "Točan / 1. gol")}
                  </div>
                  <div className="mt-1 font-extrabold text-foreground">
                    {activeCore.goalMatrix.topExactScore.home}:
                    {activeCore.goalMatrix.topExactScore.away} (
                    {fmtPct(activeCore.goalMatrix.topExactScore.probability)})
                  </div>
                  <div className="mt-0.5 text-[10px] text-muted-foreground">
                    {t("1st", "1. gol")}:{" "}
                    {activeCore.firstGoalPick === "home"
                      ? `${activeCore.home.split(" ")[0]} (${fmtPct(activeCore.firstGoalHomeProb)})`
                      : activeCore.firstGoalPick === "away"
                        ? `${activeCore.away.split(" ")[0]} (${fmtPct(activeCore.firstGoalAwayProb)})`
                        : `0:0 (${fmtPct(activeCore.noGoalProb)})`}
                  </div>
                </div>
                <div className="rounded-lg border border-border bg-secondary/35 p-3 tabular-nums">
                  <div className="text-[10px] font-semibold uppercase text-muted-foreground">
                    {t("Corners & Cards (est.)", "Korneri i kartoni (proc.)")}
                  </div>
                  <div className="mt-1 font-extrabold text-foreground">
                    {activeCore.expectedCorners} {t("crn", "kor")} · {activeCore.expectedCards}{" "}
                    {t("yc", "žk")}
                  </div>
                  <div className="mt-0.5 text-[10px] text-muted-foreground">
                    O8.5: {fmtPct(activeCore.over85CornersProb)} · O3.5ŽK:{" "}
                    {fmtPct(activeCore.over35CardsProb)}
                  </div>
                </div>
              </div>

              {/* Asian Handicaps */}
              <div className="overflow-x-auto rounded-lg border border-border bg-secondary/20 p-3">
                <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                  {t(
                    "Asian Handicap (derived from 11×11 matrix)",
                    "Azijski hendikep (iz 11×11 matrice)",
                  )}
                </div>
                <table className="w-full min-w-[420px] text-left text-xs tabular-nums">
                  <thead>
                    <tr className="border-b border-border text-muted-foreground">
                      <th className="pb-1 pr-2">{t("Line", "Linija")}</th>
                      <th className="pb-1 pr-2">{activeCore.home} %</th>
                      <th className="pb-1 pr-2">{t("Push", "Povrat")}</th>
                      <th className="pb-1 pr-2">{activeCore.away} %</th>
                      <th className="pb-1">{t("Fair odds (H / A)", "Fer tečajevi (D / G)")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeCore.handicaps.map((h) => (
                      <tr key={h.label} className="border-b border-border/40 last:border-0">
                        <td className="py-1.5 pr-2 font-bold text-foreground">{h.label}</td>
                        <td className="py-1.5 pr-2 font-semibold text-primary">
                          {fmtPct(h.homeProb)}
                        </td>
                        <td className="py-1.5 pr-2 text-muted-foreground">{fmtPct(h.pushProb)}</td>
                        <td className="py-1.5 pr-2 text-foreground">{fmtPct(h.awayProb)}</td>
                        <td className="py-1.5 text-muted-foreground">
                          {h.fairHome.toFixed(2)} / {h.fairAway.toFixed(2)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================== 4 AI MODELS CONSENSUS ==================== */}
      {subTab === "consensus" && (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 rounded-xl border border-border bg-secondary/30 p-4 sm:flex-row sm:items-center sm:justify-between">
            <select
              value={activeCore?.fixtureId ?? ""}
              onChange={(e) => {
                setSelectedId(e.target.value);
                setConsensusReports([]);
              }}
              aria-label={t("Select fixture for 4 AI analysis", "Odaberi utakmicu za 4 AI analizu")}
              className="w-full rounded-lg border border-border bg-input-background px-3 py-2 text-sm font-bold text-foreground sm:max-w-md"
            >
              {coreEvals.map((e) => (
                <option key={e.fixtureId} value={e.fixtureId}>
                  {e.home} – {e.away} ({e.league})
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!activeCore || consensusLoading}
              onClick={() => activeCore && void handleRunConsensus(activeCore)}
              className="flex items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2 text-xs font-bold text-primary-foreground disabled:opacity-60"
            >
              {consensusLoading ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Sparkles size={14} />
              )}
              {consensusLoading
                ? t("Querying 3 free Gemini models…", "Analiziraju 3 besplatna Gemini modela…")
                : t("Run 4-Model Consensus", "Pokreni konsenzus 4 modela")}
            </button>
          </div>

          {consensusMissingKey && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gold/40 bg-gold/10 p-3.5 text-xs text-gold">
              <div className="flex items-start gap-2 min-w-0 flex-1">
                <AlertTriangle size={15} className="mt-0.5 shrink-0" />
                <span>
                  {t(
                    "No Gemini API key is active yet, so only the deterministic GG AI Core is running. Set GEMINI_API_KEY in server Secrets (AI Studio / Lovable) or add your free Gemini key in Settings > AI analyst to unlock Gemini Helium, 4 Hydrogen, and 3.5 Flash Lite.",
                    "Gemini API ključ još nije aktivan, pa radi samo deterministički GG AI Core. Postavite GEMINI_API_KEY u server Secrets (AI Studio / Lovable) ili unesite svoj besplatni Gemini ključ u Postavke > AI analitičar za uključivanje Gemini Helium, 4 Hydrogen i 3.5 Flash Lite.",
                  )}
                </span>
              </div>
              {onOpenSettings && (
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="shrink-0 rounded-lg border border-gold/50 bg-background/60 px-3 py-1.5 text-xs font-bold text-foreground transition hover:bg-background"
                >
                  {t("Open Settings", "Otvori Postavke")}
                </button>
              )}
            </div>
          )}

          {consensusVote && (
            <div className="grid grid-cols-3 gap-2.5 rounded-xl border border-primary/35 bg-primary/10 p-3.5 text-center tabular-nums">
              <div>
                <div className="text-[10px] font-bold uppercase text-primary">
                  1X2 {t("Consensus", "Konsenzus")}
                </div>
                <div className="text-lg font-extrabold text-foreground">
                  {consensusVote.winner.pick} ({consensusVote.winner.count}/
                  {consensusVote.winner.total})
                </div>
              </div>
              <div>
                <div className="text-[10px] font-bold uppercase text-primary">BTTS</div>
                <div className="text-lg font-extrabold text-foreground">
                  {consensusVote.btts.pick} ({consensusVote.btts.count}/{consensusVote.btts.total})
                </div>
              </div>
              <div>
                <div className="text-[10px] font-bold uppercase text-primary">O/U 2.5</div>
                <div className="text-lg font-extrabold text-foreground">
                  {consensusVote.ou.pick} ({consensusVote.ou.count}/{consensusVote.ou.total})
                </div>
              </div>
            </div>
          )}

          {activeCore && (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {/* System 1: GG AI Core (always available, instant) */}
              <div className="space-y-2.5 rounded-xl border border-primary/35 bg-card p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5 font-bold text-foreground">
                      <Cpu size={15} className="text-primary" />
                      GG AI Core
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {t("Poisson + Dixon–Coles + Shin + Elo", "Deterministički statistički model")}
                    </div>
                  </div>
                  <span className="rounded bg-primary/15 px-2 py-0.5 text-xs font-extrabold tabular-nums text-primary">
                    {activeCore.confidence}/100
                  </span>
                </div>
                <div className="flex flex-wrap gap-2 text-xs tabular-nums">
                  <span className="rounded border border-border bg-secondary/50 px-2 py-0.5 font-bold">
                    1X2: {activeCore.winnerPick}
                  </span>
                  <span className="rounded border border-border bg-secondary/50 px-2 py-0.5 font-bold">
                    BTTS: {activeCore.goalMatrix.bttsConsensus}
                  </span>
                  <span className="rounded border border-border bg-secondary/50 px-2 py-0.5 font-bold">
                    O/U 2.5: {activeCore.goalMatrix.ou25Consensus}
                  </span>
                  <span className="rounded border border-border bg-secondary/50 px-2 py-0.5 font-bold">
                    {activeCore.goalMatrix.topExactScore.home}:
                    {activeCore.goalMatrix.topExactScore.away}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground">
                  λ {activeCore.goalMatrix.lambdaHome.toFixed(2)} :{" "}
                  {activeCore.goalMatrix.lambdaAway.toFixed(2)} ·{" "}
                  {t("Corners est.", "Proc. kornera")} {activeCore.expectedCorners} ·{" "}
                  {t("Cards est.", "Proc. žutih kartona")} {activeCore.expectedCards}
                </p>
              </div>

              {/* Systems 2-4: Free latest Gemini models */}
              {(consensusReports.length
                ? consensusReports
                : ([
                    {
                      id: "gemini-helium",
                      label: "Gemini Helium",
                      roleHr: "Statistika, forma i kontekst",
                      roleEn: "Stats, form & context",
                      status: "error",
                    },
                    {
                      id: "gemini-4-hydrogen",
                      label: "Gemini 4 Hydrogen",
                      roleHr: "Duboka taktička i rizik analiza",
                      roleEn: "Tactical & risk critique",
                      status: "error",
                    },
                    {
                      id: "gemini-3.5-flash-lite",
                      label: "Gemini 3.5 Flash Lite",
                      roleHr: "Brzi tržišni konsenzus",
                      roleEn: "Fast market consensus",
                      status: "error",
                    },
                  ] as GgAiModelReport[])
              ).map((m) => {
                const pending =
                  !consensusReports.length || consensusFixtureId !== activeCore.fixtureId;
                return (
                  <div
                    key={m.id}
                    className="space-y-2.5 rounded-xl border border-border bg-card p-4"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-1.5 font-bold text-foreground">
                          <Bot size={15} className="text-gold" />
                          {m.label}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          {hr ? m.roleHr : m.roleEn}
                        </div>
                      </div>
                      {!pending && m.status === "ok" && m.confidence !== undefined && (
                        <span className="rounded bg-gold/15 px-2 py-0.5 text-xs font-extrabold tabular-nums text-gold">
                          {m.confidence}/100
                        </span>
                      )}
                    </div>

                    {consensusLoading ? (
                      <div className="flex items-center gap-2 py-3 text-xs text-muted-foreground">
                        <Loader2 size={14} className="animate-spin" />
                        {t("Thinking…", "Analiziram…")}
                      </div>
                    ) : pending ? (
                      <p className="text-xs text-muted-foreground">
                        {t(
                          "Click 'Run 4-Model Consensus' to query this free Gemini model.",
                          "Kliknite 'Pokreni konsenzus 4 modela' za neovisnu AI procjenu.",
                        )}
                      </p>
                    ) : m.status === "error" ? (
                      <p className="text-xs text-destructive">{m.error}</p>
                    ) : (
                      <>
                        <div className="flex flex-wrap gap-2 text-xs tabular-nums">
                          <span className="rounded border border-border bg-secondary/50 px-2 py-0.5 font-bold">
                            1X2: {m.winnerPick}
                          </span>
                          <span className="rounded border border-border bg-secondary/50 px-2 py-0.5 font-bold">
                            BTTS: {m.bttsPick}
                          </span>
                          <span className="rounded border border-border bg-secondary/50 px-2 py-0.5 font-bold">
                            O/U 2.5: {m.ou25Pick}
                          </span>
                          <span className="rounded border border-border bg-secondary/50 px-2 py-0.5 font-bold">
                            {m.exactScore}
                          </span>
                        </div>
                        <p className="text-xs leading-relaxed text-foreground">{m.reasoning}</p>
                        {m.keyRisk && (
                          <p className="text-[11px] text-gold">
                            <strong>{t("Key risk", "Glavni rizik")}:</strong> {m.keyRisk}
                          </p>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ==================== AI BET STUDIO (SLIP SCANNER) ==================== */}
      {subTab === "studio" && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="space-y-4 rounded-xl border border-border bg-card p-5">
            <div>
              <h3 className="flex items-center gap-2 text-base font-bold text-foreground">
                <Camera size={18} className="text-primary" />
                {t(
                  "AI Bet Studio — Screenshot Slip Scanner",
                  "AI Bet Studio — Skeniranje listića sa slike",
                )}
              </h3>
              <p className="mt-1 text-xs text-muted-foreground">
                {t(
                  "Upload a screenshot of any match list or betting slip (PNG, JPEG, WEBP · max 4 MB). Gemini Helium extracts every match, odd, and risk critique in seconds.",
                  "Učitajte snimku zaslona bilo kojeg listića ili popisa parova (PNG, JPEG, WEBP · max 4 MB). Besplatni Gemini Helium izdvaja sve parove, kvote i procjenu rizika.",
                )}
              </p>
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={handleFileChange}
              className="hidden"
              aria-label={t("Upload betting slip screenshot", "Učitaj sliku listića")}
            />

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex w-full flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-border bg-secondary/25 px-4 py-8 text-center transition hover:border-primary/50 hover:bg-secondary/40"
            >
              <Upload size={26} className="text-primary" />
              <span className="text-sm font-semibold text-foreground">
                {slipPreview
                  ? t("Change screenshot", "Zamijeni sliku")
                  : t("Choose screenshot image", "Odaberi sliku listića")}
              </span>
              <span className="text-[11px] text-muted-foreground">
                PNG · JPEG · WEBP (max 4 MB)
              </span>
            </button>

            {slipPreview && (
              <div className="space-y-3">
                <img
                  src={slipPreview}
                  alt={t("Uploaded slip preview", "Pregled učitanog listića")}
                  className="max-h-72 w-full rounded-lg border border-border object-contain bg-background"
                />
                <button
                  type="button"
                  disabled={slipLoading}
                  onClick={() => void handleScanSlip()}
                  className="flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-bold text-primary-foreground disabled:opacity-60"
                >
                  {slipLoading ? (
                    <Loader2 size={15} className="animate-spin" />
                  ) : (
                    <Sparkles size={15} />
                  )}
                  {slipLoading
                    ? t(
                        "Analyzing screenshot with Gemini Helium…",
                        "Analiziram sliku pomoću Gemini Helium…",
                      )
                    : t("Analyze Slip with AI", "Analiziraj listić s AI")}
                </button>
              </div>
            )}
          </div>

          <div className="space-y-3 rounded-xl border border-border bg-card p-5">
            <h3 className="text-sm font-bold text-foreground">
              {t("Extracted Selections & Risk Analysis", "Izdvojeni parovi i procjena rizika")}
            </h3>
            {!slipResult ? (
              <div className="rounded-lg border border-dashed border-border bg-secondary/20 p-8 text-center text-xs text-muted-foreground">
                {t(
                  "Upload a screenshot on the left and click Analyze Slip to see extracted fixtures, combined odds, and risk warnings.",
                  "Učitajte sliku s lijeve strane i kliknite Analiziraj listić za pregled parova, ukupne kvote i procjene rizika.",
                )}
              </div>
            ) : !slipResult.ok ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-xs text-destructive">
                <span className="flex-1 min-w-0">
                  {slipResult.missingKey
                    ? t(
                        "No Gemini API key is active yet. Set GEMINI_API_KEY in server Secrets (AI Studio / Lovable) or add your free Gemini key in Settings > AI analyst.",
                        "Gemini API ključ još nije aktivan. Postavite GEMINI_API_KEY u server Secrets (AI Studio / Lovable) ili unesite svoj besplatni Gemini ključ u Postavke > AI analitičar.",
                      )
                    : slipResult.error}
                </span>
                {slipResult.missingKey && onOpenSettings && (
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    className="shrink-0 rounded-lg border border-destructive/40 bg-background/70 px-3 py-1.5 text-xs font-bold text-foreground transition hover:bg-background"
                  >
                    {t("Open Settings", "Otvori Postavke")}
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-secondary/35 p-3 text-xs">
                  <span>
                    {t("Overall risk", "Ukupni rizik")}:{" "}
                    <strong
                      className={
                        slipResult.overallRisk === "low"
                          ? "text-primary"
                          : slipResult.overallRisk === "medium"
                            ? "text-gold"
                            : "text-destructive"
                      }
                    >
                      {slipResult.overallRisk.toUpperCase()}
                    </strong>
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    {slipResult.modelUsed && (
                      <span className="rounded border border-primary/35 bg-primary/10 px-2 py-0.5 text-[11px] font-bold text-primary">
                        {slipResult.modelUsed}
                      </span>
                    )}
                    {slipResult.combinedOdd !== null && (
                      <span className="font-extrabold tabular-nums text-foreground">
                        {t("Combined odd", "Ukupna kvota")}: {slipResult.combinedOdd.toFixed(2)}
                      </span>
                    )}
                  </div>
                </div>
                {slipResult.summary && (
                  <p className="text-xs leading-relaxed text-foreground">{slipResult.summary}</p>
                )}
                {slipResult.warning && (
                  <div className="flex items-start gap-2 rounded-lg border border-gold/30 bg-gold/10 p-2.5 text-xs text-gold">
                    <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                    <span>{slipResult.warning}</span>
                  </div>
                )}
                <div className="space-y-2">
                  {slipResult.matches.map((m, i) => (
                    <div
                      key={`${m.home}-${m.away}-${i}`}
                      className="rounded-lg border border-border bg-secondary/20 p-3 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-foreground">
                          {m.home} – {m.away}
                        </span>
                        <span className="font-extrabold tabular-nums text-primary">
                          {m.odd !== null ? m.odd.toFixed(2) : "—"}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-muted-foreground">
                        {m.league} · {m.market}:{" "}
                        <strong className="text-foreground">{m.selection}</strong>
                      </div>
                      <div className="mt-1 text-[11px] text-muted-foreground">{m.modelNote}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== LIVE MATCH INTELLIGENCE ==================== */}
      {subTab === "live" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex rounded-lg border border-border bg-secondary/60 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setLiveSport("football")}
                className={`rounded-md px-3 py-1.5 font-semibold ${
                  liveSport === "football"
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground"
                }`}
              >
                {t("Football Live", "Nogomet uživo")}
              </button>
              <button
                type="button"
                onClick={() => setLiveSport("nba")}
                className={`rounded-md px-3 py-1.5 font-semibold ${
                  liveSport === "nba"
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground"
                }`}
              >
                {t("Basketball (NBA)", "Košarka (NBA)")}
              </button>
            </div>
            <button
              type="button"
              onClick={() => (liveSport === "football" ? void loadLiveFootball() : void loadNba())}
              className="flex items-center gap-1.5 rounded-lg border border-border bg-secondary px-3 py-1.5 text-xs font-semibold text-foreground"
            >
              <RefreshCw
                size={13}
                className={liveFootballLoading || nbaLoading ? "animate-spin" : ""}
              />
              {t("Refresh live", "Osvježi uživo")}
            </button>
          </div>

          {liveSport === "football" ? (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <div className="space-y-2">
                {liveFootballLoading ? (
                  <div className="flex items-center gap-2 rounded-xl border border-border bg-card p-6 text-xs text-muted-foreground">
                    <Loader2 size={14} className="animate-spin" />
                    {t("Loading live ESPN football…", "Učitavam nogometne utakmice uživo…")}
                  </div>
                ) : liveFootball.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-border bg-secondary/20 p-6 text-center text-xs text-muted-foreground">
                    {t(
                      "No football matches returned for today's live board.",
                      "Trenutno nema aktivnih utakmica na ESPN live listi.",
                    )}
                  </div>
                ) : (
                  liveFootball.slice(0, 16).map((m) => (
                    <button
                      key={m.eventId}
                      type="button"
                      onClick={() => void loadLiveDetail(m)}
                      className="flex w-full items-center justify-between gap-3 rounded-xl border border-border bg-card p-3.5 text-left transition hover:border-primary/40"
                    >
                      <div className="min-w-0">
                        <div className="text-[11px] text-muted-foreground">
                          {m.league} ·{" "}
                          <span className="font-bold text-primary">
                            {m.statusText || m.clock || m.status}
                          </span>
                        </div>
                        <div className="truncate text-sm font-bold text-foreground">
                          {m.home} – {m.away}
                        </div>
                      </div>
                      <div className="shrink-0 text-base font-extrabold tabular-nums text-foreground">
                        {m.homeScore} : {m.awayScore}
                      </div>
                    </button>
                  ))
                )}
              </div>

              <div className="rounded-xl border border-border bg-card p-4">
                {liveDetailLoading ? (
                  <div className="flex items-center gap-2 py-8 text-xs text-muted-foreground">
                    <Loader2 size={14} className="animate-spin" />
                    {t("Loading live stats…", "Učitavam statistiku susreta…")}
                  </div>
                ) : !liveDetail ? (
                  <div className="py-8 text-center text-xs text-muted-foreground">
                    {t(
                      "Select a match to view live possession, shots, corners, cards, and key events.",
                      "Odaberite utakmicu za pregled posjeda lopte, udaraca, kornera, kartona i ključnih događaja.",
                    )}
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="border-b border-border pb-2">
                      <div className="text-xs text-muted-foreground">
                        {selectedLiveMatch?.league ?? ""}
                        {selectedLiveMatch?.clock || selectedLiveMatch?.statusText
                          ? ` · ${selectedLiveMatch.clock || selectedLiveMatch.statusText}`
                          : ""}
                      </div>
                      <div className="text-lg font-extrabold text-foreground">
                        {selectedLiveMatch
                          ? `${selectedLiveMatch.home} ${selectedLiveMatch.homeScore} : ${selectedLiveMatch.awayScore} ${selectedLiveMatch.away}`
                          : `${liveDetail.homeStats?.team ?? t("Home", "Domaćin")} vs ${liveDetail.awayStats?.team ?? t("Away", "Gost")}`}
                      </div>
                    </div>
                    {(liveDetail.homeStats || liveDetail.awayStats) && (
                      <div className="space-y-1.5 text-xs tabular-nums">
                        {[
                          [
                            t("Possession %", "Posjed %"),
                            liveDetail.homeStats?.possessionPct,
                            liveDetail.awayStats?.possessionPct,
                          ],
                          [
                            t("Shots (Total)", "Udarci"),
                            liveDetail.homeStats?.totalShots,
                            liveDetail.awayStats?.totalShots,
                          ],
                          [
                            t("Shots on target", "U okvir"),
                            liveDetail.homeStats?.shotsOnTarget,
                            liveDetail.awayStats?.shotsOnTarget,
                          ],
                          [
                            t("Corners", "Korneri"),
                            liveDetail.homeStats?.wonCorners,
                            liveDetail.awayStats?.wonCorners,
                          ],
                          [
                            t("Yellow cards", "Žuti kartoni"),
                            liveDetail.homeStats?.yellowCards,
                            liveDetail.awayStats?.yellowCards,
                          ],
                        ].map(([lbl, h, a]) => (
                          <div
                            key={String(lbl)}
                            className="grid grid-cols-3 items-center rounded bg-secondary/40 px-2.5 py-1.5 text-center"
                          >
                            <span className="text-left font-bold text-foreground">{h ?? "—"}</span>
                            <span className="text-[11px] text-muted-foreground">{lbl}</span>
                            <span className="text-right font-bold text-foreground">{a ?? "—"}</span>
                          </div>
                        ))}
                      </div>
                    )}
                    {liveDetail.events.length > 0 && (
                      <div className="max-h-56 space-y-1 overflow-y-auto pt-1 text-[11px]">
                        {liveDetail.events
                          .slice(-8)
                          .reverse()
                          .map((ev, i) => (
                            <div
                              key={`${ev.minute}-${i}`}
                              className="flex items-center gap-2 rounded bg-secondary/25 px-2 py-1"
                            >
                              <span className="font-bold tabular-nums text-primary">
                                {ev.minute}
                              </span>
                              <span className="text-foreground">{ev.text}</span>
                            </div>
                          ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          ) : nbaLoading ? (
            <div className="flex items-center gap-2 rounded-xl border border-border bg-card p-6 text-xs text-muted-foreground">
              <Loader2 size={14} className="animate-spin" />
              {t("Loading live ESPN NBA scoreboard…", "Učitavam besplatni ESPN NBA pregled…")}
            </div>
          ) : nbaError ? (
            <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-xs text-destructive">
              {nbaError}
            </div>
          ) : nbaGames.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-secondary/20 p-6 text-center text-xs text-muted-foreground">
              {t("No NBA games scheduled right now.", "Trenutno nema NBA utakmica na rasporedu.")}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {nbaGames.map((g) => (
                <div key={g.id} className="space-y-2 rounded-xl border border-border bg-card p-4">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-muted-foreground">NBA</span>
                    <span
                      className={`rounded px-1.5 py-0.5 font-bold ${
                        g.status === "live"
                          ? "bg-primary/20 text-primary"
                          : g.status === "final"
                            ? "bg-secondary text-muted-foreground"
                            : "bg-gold/15 text-gold"
                      }`}
                    >
                      {g.detail || g.clock || g.status.toUpperCase()}
                    </span>
                  </div>
                  <div className="space-y-1 text-sm font-bold tabular-nums">
                    <div className="flex items-center justify-between">
                      <span className="truncate text-foreground">
                        {g.away}{" "}
                        {g.awayRecord && (
                          <small className="font-normal text-muted-foreground">
                            ({g.awayRecord})
                          </small>
                        )}
                      </span>
                      <span className="text-foreground">
                        {g.status === "scheduled" ? "—" : g.awayScore}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="truncate text-foreground">
                        {g.home}{" "}
                        {g.homeRecord && (
                          <small className="font-normal text-muted-foreground">
                            ({g.homeRecord})
                          </small>
                        )}
                      </span>
                      <span className="text-foreground">
                        {g.status === "scheduled" ? "—" : g.homeScore}
                      </span>
                    </div>
                  </div>
                  {(g.spread || g.totalLine) && (
                    <div className="flex items-center gap-2 border-t border-border/60 pt-2 text-[11px] tabular-nums text-muted-foreground">
                      {g.spread && <span>{g.spread}</span>}
                      {g.totalLine && <span>· {g.totalLine}</span>}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ==================== PRO CALCULATORS ==================== */}
      {subTab === "pro" && <GgProCalculators lang={lang} />}

      {/* ==================== TRACKER ==================== */}
      {subTab === "tracker" && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-border bg-secondary/40 p-3">
              <div className="text-[11px] text-muted-foreground">{t("Hit rate", "Uspješnost")}</div>
              <div className="mt-1 text-xl font-bold tabular-nums text-primary">
                {stats.settled ? `${stats.hitRatePct.toFixed(1)}%` : "—"}
              </div>
              <div className="text-[11px] tabular-nums text-muted-foreground">
                {stats.won}W / {stats.lost}L ({stats.pending} {t("open", "otv.")})
              </div>
            </div>
            <div className="rounded-xl border border-border bg-secondary/40 p-3">
              <div className="text-[11px] text-muted-foreground">Brier</div>
              <div className="mt-1 text-xl font-bold tabular-nums text-foreground">
                {stats.settled ? stats.avgBrier.toFixed(3) : "—"}
              </div>
            </div>
            <div className="rounded-xl border border-border bg-secondary/40 p-3">
              <div className="text-[11px] text-muted-foreground">
                {t("Saved tips", "Spremljeno tipova")}
              </div>
              <div className="mt-1 text-xl font-bold tabular-nums text-foreground">
                {stats.total}
              </div>
            </div>
            <div className="flex items-center justify-center rounded-xl border border-border bg-secondary/40 p-3">
              {confirmClear ? (
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setTracked([]);
                      setConfirmClear(false);
                    }}
                    className="rounded bg-destructive px-2.5 py-1 text-xs font-bold text-white"
                  >
                    {t("Confirm", "Potvrdi")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClear(false)}
                    className="rounded border border-border px-2 py-1 text-xs"
                  >
                    {t("Cancel", "Odustani")}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={!tracked.length}
                  onClick={() => setConfirmClear(true)}
                  className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-muted-foreground hover:text-destructive disabled:opacity-40"
                >
                  <Trash2 size={13} />
                  {t("Clear history", "Obriši sve")}
                </button>
              )}
            </div>
          </div>

          {tracked.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-secondary/20 p-8 text-center text-xs text-muted-foreground">
              {t(
                "No saved GG Predict tips yet. Track selections from Daily Picks to auto-compare them with final ESPN results.",
                "Još nema spremljenih tipova. Spremite parove iz Dnevnih izbora za automatsku provjeru s konačnim ESPN rezultatima.",
              )}
            </div>
          ) : (
            <div className="space-y-2">
              {tracked.map((tip) => (
                <div
                  key={tip.id}
                  className="flex flex-col gap-2 rounded-xl border border-border bg-card p-3.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-foreground">
                        {tip.home} – {tip.away}
                      </span>
                      <span className="rounded bg-secondary px-1.5 py-0.5 text-[10px] text-muted-foreground">
                        {tip.league}
                      </span>
                      {tip.status === "won" && (
                        <span className="inline-flex items-center gap-1 rounded bg-primary/20 px-2 py-0.5 text-[10px] font-bold text-primary">
                          <CheckCircle2 size={11} />
                          {t("WON", "POGOĐENO")} {tip.actualScore}
                        </span>
                      )}
                      {tip.status === "lost" && (
                        <span className="rounded bg-destructive/20 px-2 py-0.5 text-[10px] font-bold text-destructive">
                          {t("LOST", "PROMAŠENO")} {tip.actualScore}
                        </span>
                      )}
                      {tip.status === "pending" && (
                        <span className="rounded bg-gold/15 px-2 py-0.5 text-[10px] font-bold text-gold">
                          {t("PENDING", "ČEKA REZULTAT")}
                        </span>
                      )}
                    </div>
                    <div className="text-xs tabular-nums text-muted-foreground">
                      <strong className="text-foreground">{tip.selectionLabel}</strong> ·{" "}
                      {fmtPct(tip.probability)} · {t("Fair", "Fer")} {tip.fairOdd.toFixed(2)}
                      {tip.bookOdd !== null
                        ? ` · ${t("Book", "Kvota")} ${tip.bookOdd.toFixed(2)}`
                        : ""}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {manualId === tip.id ? (
                      <div className="flex items-center gap-1">
                        <input
                          type="text"
                          value={manualScore}
                          onChange={(e) => setManualScore(e.target.value)}
                          placeholder="2-1"
                          className="w-16 rounded border border-border bg-input-background px-2 py-1 text-xs tabular-nums text-foreground"
                        />
                        <button
                          type="button"
                          onClick={() => handleManualGrade(tip.id)}
                          className="rounded bg-primary px-2 py-1 text-xs font-bold text-primary-foreground"
                        >
                          OK
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setManualId(tip.id);
                          setManualScore(tip.actualScore ?? "");
                        }}
                        className="rounded border border-border bg-secondary/60 px-2.5 py-1 text-xs font-medium text-foreground"
                      >
                        {t("Enter score", "Unesi rezultat")}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setTracked((prev) => prev.filter((x) => x.id !== tip.id))}
                      aria-label={t("Delete tip", "Ukloni tip")}
                      className="rounded border border-border p-1.5 text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {stats.byLeague.length > 0 && (
            <div className="rounded-xl border border-border bg-card p-4">
              <h3 className="mb-2 text-sm font-bold text-foreground">
                {t("Hit rate by league", "Uspješnost po ligama")}
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs tabular-nums">
                  <thead>
                    <tr className="border-b border-border text-muted-foreground">
                      <th className="pb-1.5 pr-3">{t("League", "Liga")}</th>
                      <th className="pb-1.5 pr-3">{t("Settled", "Obračun.")}</th>
                      <th className="pb-1.5">{t("Hit rate", "Postotak")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stats.byLeague.map((l) => (
                      <tr key={l.league} className="border-b border-border/40 last:border-0">
                        <td className="py-1.5 pr-3 font-medium text-foreground">{l.league}</td>
                        <td className="py-1.5 pr-3 text-muted-foreground">
                          {l.won}/{l.settled}
                        </td>
                        <td className="py-1.5 font-bold text-primary">
                          {l.hitRatePct.toFixed(1)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Honest Disclaimer */}
      <div className="flex items-start gap-2 rounded-lg border border-border/70 bg-background/40 px-3 py-2 text-[11px] text-muted-foreground">
        <Info size={14} className="mt-0.5 shrink-0 text-primary" />
        <span>
          {t(
            "Informational statistical tool only — GG Predict accepts no wagers and guarantees no profit. Corners and yellow cards are model-derived estimates. Football and basketball are unpredictable; bet responsibly (18+).",
            "Isključivo informativni statistički alat — ne prima uplate i ne jamči dobitak. Korneri i žuti kartoni su modelske procjene. Sport je nepredvidiv; kladite se odgovorno (18+).",
          )}
        </span>
      </div>
    </section>
  );
}
