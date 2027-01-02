import { useEffect, useMemo, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Bot,
  Activity,
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  Bookmark,
  Flag,
  Cpu,
  Calculator,
  Check,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Clock3,
  Copy,
  Download,
  FileText,
  Globe2,
  Goal,
  History,
  Layers,
  Layers3,
  Loader2,
  Minus,
  Moon,
  Plus,
  Radar,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Sun,
  Target,
  Trophy,
  Users,
  Volume2,
  VolumeX,
  WifiOff,
  X,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import { Toaster } from "@/components/ui/sonner";
import {
  calculatePrediction,
  valueBet,
  parseH2H,
  adjustedLambdas,
  WARNINGS,
  type Odds,
  type Prediction,
  type AdvancedStats,
  type MatchContext,
  type ModelOptions,
} from "@/lib/calculationEngine";
import { registerOffline } from "@/lib/offline";
import { useOracleStorage } from "@/lib/useOracleStorage";
import { usePreKickoffRefresh } from "@/lib/usePreKickoffRefresh";
import { type Entry, type Fixture } from "@/lib/appData";
import { WorkspaceTabs } from "@/components/oracle/WorkspaceTabs";
import { ResultsExtras } from "@/components/oracle/ResultsExtras";
import { MarketValidationBanner } from "@/components/oracle/MarketValidationBanner";
import { fairHints } from "@/lib/marketHints";
import { completeMatchOdds, canLoadMatchOdds } from "@/lib/automaticOdds";
import { shareImage } from "@/lib/downloads";
import { LEAGUE_PROFILES } from "@/lib/leagueProfiles";
import { fitCalibrationProfile } from "@/lib/calibration";

const KEY_STORAGE = "scoreoracle-api-key";
const KEY_REMEMBER_STORAGE = "scoreoracle-api-key-remember";
const DEFAULTS: Odds = {
  home: 2.1,
  draw: 3.4,
  away: 3.25,
  bttsYes: 1.75,
  bttsNo: 2.05,
  over25: 1.8,
  under25: 2.0,
};
const PRESETS = [
  { name: "Balanced match", hr: "Izjednačeno", odds: DEFAULTS },
  {
    name: "Home favorite",
    hr: "Domaćin favorit",
    odds: {
      home: 1.55,
      draw: 4.1,
      away: 5.8,
      bttsYes: 1.95,
      bttsNo: 1.85,
      over25: 1.75,
      under25: 2.05,
    },
  },
  {
    name: "Low-scoring",
    hr: "Malo golova",
    odds: { home: 2.5, draw: 2.9, away: 3.1, bttsYes: 2.3, bttsNo: 1.6, over25: 2.5, under25: 1.5 },
  },
];
type InstallEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: string }>;
};
const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
export default function ScoreOracle() {
  const [searchTab, setSearchTab] = useState<string>(() => {
    if (typeof window === "undefined") return "";
    return new URLSearchParams(window.location.search).get("tab") ?? "";
  });
  useEffect(() => {
    const onPop = () => {
      setSearchTab(new URLSearchParams(window.location.search).get("tab") ?? "");
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const navigate = ({ search: next }: { search: { tab?: string } }) => {
    const nextTab = next.tab ?? "";
    setSearchTab(nextTab);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      if (nextTab) url.searchParams.set("tab", nextTab);
      else url.searchParams.delete("tab");
      window.history.pushState({}, "", url.toString());
    }
  };
  const search = { tab: searchTab || undefined };
  const storage = useOracleStorage();
  const { entries: history, setEntries: setHistory, prefs, setPrefs } = storage;
  const lang = prefs.lang;
  const setLang = (fn: (v: "en" | "hr") => "en" | "hr") =>
    setPrefs((p) => ({ ...p, lang: fn(p.lang) }));
  const t = (en: string, hr: string) => (lang === "en" ? en : hr);
  const light = prefs.light;
  const setLight = (v: boolean) => setPrefs((p) => ({ ...p, light: v }));
  const sound = prefs.sound;
  const setSound = (v: boolean) => setPrefs((p) => ({ ...p, sound: v }));
  const [online, setOnline] = useState(true);
  const [inputs, setInputs] = useState<Record<string, string>>(
    Object.fromEntries(Object.entries(DEFAULTS).map(([k, v]) => [k, v.toFixed(2)])),
  );
  const initial = useMemo(() => calculatePrediction(DEFAULTS), []);
  const [result, setResult] = useState<Prediction>(initial);
  const [example, setExample] = useState(true);
  // Fair prices for empty optional markets, shown as hints only (see marketHints.ts).
  const hints: Record<string, string> = useMemo(
    () => (example ? {} : fairHints(result)),
    [example, result],
  );
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [extra, setExtra] = useState(false);
  const [methods, setMethods] = useState(false);
  const [ready, setReady] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [statsInputs, setStatsInputs] = useState<Record<string, string>>({});
  const [h2hText, setH2hText] = useState("");
  const [context, setContext] = useState<MatchContext>({});
  const h2hPreview = useMemo(() => {
    try {
      const parsed = parseH2H(h2hText);
      return parsed
        ? {
            home: parsed.home.toFixed(2),
            away: parsed.away.toFixed(2),
            count: parsed.count,
            error: "",
          }
        : null;
    } catch (e) {
      return {
        home: "",
        away: "",
        count: 0,
        error: e instanceof Error ? e.message : "Invalid H2H",
      };
    }
  }, [h2hText]);
  const [install, setInstall] = useState<InstallEvent | null>(null);
  const [valueProbability, setValueProbability] = useState("");
  const [valueOdds, setValueOdds] = useState("");
  const tab = [
    "matches",
    "council",
    "goalpulse",
    "marketdesk",
    "halftimeiq",
    "oddpulse",
    "exactscore",
    "goalmatrix",
    "ggpredict",
    "htft",
    "ticketbuilder",
    "courthandball",
    "mathpred",
    "xgcore",
    "hoopstotals",
    "corners",
    "totalix",
    "ai",
    "history",
    "settings",
  ].includes(search.tab ?? "")
    ? search.tab!
    : "calculator";
  const historyTab = tab !== "calculator";
  const [homeTeam, setHomeTeam] = useState("");
  const [awayTeam, setAwayTeam] = useState("");
  const [matchLeague, setMatchLeague] = useState("");
  const [matchId, setMatchId] = useState("");
  const [kickoff, setKickoff] = useState("");
  const [estimated, setEstimated] = useState(false);
  const [estimatedMarkets, setEstimatedMarkets] = useState<(keyof Odds)[]>([]);
  const [estimateBasis, setEstimateBasis] = useState<Fixture["estimateBasis"]>();
  const [activeBooks, setActiveBooks] = useState<Fixture["books"]>(undefined);
  const [scoreMode, setScoreMode] = useState<"aligned" | "pure">("aligned");
  const [useAutoCalibration, setUseAutoCalibration] = useState(true);
  const calibrationProfile = useMemo(() => fitCalibrationProfile(history), [history]);
  const [homeForm, setHomeForm] = useState("");
  const [awayForm, setAwayForm] = useState("");
  const [homeRecord, setHomeRecord] = useState("");
  const [awayRecord, setAwayRecord] = useState("");
  const [apiKey, setApiKey] = useState("");
  // Reloads odds of saved predictions 1–2 hours before kick-off and recalculates them.
  usePreKickoffRefresh(apiKey, history, setHistory, lang);
  function rememberKey(value: string, persist?: boolean) {
    const clean = value.trim();
    setApiKey(clean);
    try {
      const shouldPersist = persist ?? localStorage.getItem(KEY_REMEMBER_STORAGE) !== "0";
      if (persist !== undefined) {
        localStorage.setItem(KEY_REMEMBER_STORAGE, persist ? "1" : "0");
      }
      localStorage.removeItem(KEY_STORAGE);
      sessionStorage.removeItem(KEY_STORAGE);
      if (clean) {
        (shouldPersist ? localStorage : sessionStorage).setItem(KEY_STORAGE, clean);
      }
    } catch {
      // Blocked storage: the key then lasts until the page reloads.
    }
  }
  const [resultOdds, setResultOdds] = useState<Odds>(DEFAULTS);
  const [fab, setFab] = useState(false);
  function openEntry(e: Entry) {
    setEstimatedMarkets(e.options.estimatedMarkets ?? []);
    setEstimateBasis(undefined);
    setInputs(Object.fromEntries(Object.entries(e.odds).map(([k, v]) => [k, String(v)])));
    setStatsInputs(
      Object.fromEntries(
        Object.entries(e.options.stats ?? {})
          .filter(([k]) => k !== "h2h")
          .map(([k, v]) => [k, String(v)]),
      ),
    );
    setH2hText(e.options.stats?.h2h ?? "");
    setContext(e.options.context ?? {});
    setResult(e.result);
    setResultOdds(e.odds);
    setExample(false);
    setSelected(e.id);
    setHomeTeam(e.homeTeam ?? "");
    setAwayTeam(e.awayTeam ?? "");
    setMatchLeague(e.league ?? "");
    setMatchId(e.matchId ?? "");
    setKickoff(e.kickoff ?? "");
    setEstimated(Boolean(e.options.estimated));
    void navigate({ search: {} });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  function openFixture(f: Fixture) {
    if (!canLoadMatchOdds(f)) return;
    f = completeMatchOdds(f);
    setEstimatedMarkets(f.estimatedMarkets ?? []);
    setEstimateBasis(f.estimateBasis);
    setHomeTeam(f.home);
    setAwayTeam(f.away);
    setMatchLeague(f.league);
    setMatchId(f.id);
    setInputs(
      f.odds ? Object.fromEntries(Object.entries(f.odds).map(([k, v]) => [k, String(v)])) : {},
    );
    setStatsInputs({});
    let validH2h = "";
    if (f.h2h) {
      try {
        if (parseH2H(f.h2h)) validH2h = f.h2h;
      } catch {
        validH2h = "";
      }
    }
    setH2hText(validH2h);
    setActiveBooks(f.books);
    setHomeForm(f.homeForm ?? "");
    setAwayForm(f.awayForm ?? "");
    setHomeRecord(f.homeRecord ?? "");
    setAwayRecord(f.awayRecord ?? "");
    setContext({});
    setKickoff(f.kickoff);
    setEstimated(Boolean(f.estimated));
    setSelected(null);
    if (f.odds) {
      setResult(
        calculatePrediction(f.odds, {
          estimated: Boolean(f.estimated),
          estimatedMarkets: f.estimatedMarkets ?? [],
          ...(f.league ? { league: f.league } : {}),
          ...(validH2h ? { stats: { h2h: validH2h } } : {}),
        }),
      );
      setResultOdds(f.odds);
      setExample(false);
    } else setExample(true);
    void navigate({ search: {} });
    window.scrollTo({ top: 0 });
    toast.info(
      f.odds
        ? t(
            "Prediction ready. Add details and calculate again to save it.",
            "Prognoza je spremna. Dodajte podatke i izračunajte ponovno za spremanje.",
          )
        : t(
            "Enter the odds for this match, then calculate.",
            "Unesite kvote za ovu utakmicu pa izračunajte.",
          ),
    );
  }
  useEffect(() => {
    const onScroll = () => setFab(window.scrollY > 550);
    window.addEventListener("scroll", onScroll);
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  useEffect(() => {
    setReady(true);
    setOnline(navigator.onLine);
    try {
      setApiKey(localStorage.getItem(KEY_STORAGE) ?? sessionStorage.getItem(KEY_STORAGE) ?? "");
    } catch {
      // Blocked storage: start without a key.
    }
    void registerOffline();
    const onOnline = () => setOnline(true),
      onOffline = () => setOnline(false);
    const onInstall = (e: Event) => {
      e.preventDefault();
      setInstall(e as InstallEvent);
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    window.addEventListener("beforeinstallprompt", onInstall);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("beforeinstallprompt", onInstall);
    };
  }, []);
  function getOdds(): Odds {
    const values: Record<string, number> = {};
    for (const key of Object.keys(DEFAULTS)) {
      if (!["home", "draw", "away"].includes(key) && !inputs[key]?.trim()) continue;
      const v = Number(inputs[key]);
      if (!Number.isFinite(v) || v < 1.01 || v > 100)
        throw new Error(
          t(
            "Enter 1X2 odds between 1.01 and 100. Optional markets can stay blank.",
            "Unesite kvote 1, X i 2 od 1.01 do 100. Ostala polja mogu biti prazna.",
          ),
        );
      values[key] = v;
    }
    for (const key of ["over15", "under15", "over35", "under35", "homeScores", "awayScores"])
      if (inputs[key]?.trim()) {
        const v = Number(inputs[key]);
        if (!Number.isFinite(v) || v < 1.01 || v > 100)
          throw new Error(
            t(
              "Optional odds must be between 1.01 and 100.",
              "Dodatne kvote moraju biti od 1.01 do 100.",
            ),
          );
        values[key] = v;
      }
    return values as Odds;
  }
  function getOptions(): ModelOptions {
    const stats: AdvancedStats = {};
    for (const key of ["homeXg", "awayXg", "homeXga", "awayXga", "homeShots", "awayShots"] as const)
      if (statsInputs[key]?.trim()) stats[key] = Number(statsInputs[key]);
    if (h2hText.trim()) stats.h2h = h2hText;
    const options: ModelOptions = {
      stats,
      context,
      ...(estimated ? { estimated } : {}),
      ...(matchLeague ? { league: matchLeague } : {}),
      ...(activeBooks?.length ? { books: activeBooks } : {}),
      scoreMode,
      ...(useAutoCalibration && calibrationProfile.active
        ? { calibration: calibrationProfile }
        : {}),
      estimatedMarkets,
    };
    adjustedLambdas(1, 1, options);
    return options;
  }
  async function calculate() {
    let odds: Odds, options: ModelOptions;
    try {
      odds = getOdds();
      options = getOptions();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Invalid odds");
      return;
    }
    setBusy(true);
    navigator.vibrate?.(20);
    // Presentation-only pause, not a durable workflow; prediction is calculated entirely in this tab.
    await new Promise((resolve) => requestAnimationFrame(resolve));
    try {
      const next = calculatePrediction(odds, options);
      const id = crypto.randomUUID();
      setResult(next);
      setResultOdds(odds);
      setExample(false);
      setSelected(id);
      setHistory((prev) => [
        {
          id,
          time: new Date().toISOString(),
          odds,
          result: next,
          favorite: false,
          options,
          homeTeam: homeTeam || t("Home", "Domaćin"),
          awayTeam: awayTeam || t("Away", "Gost"),
          league: matchLeague,
          matchId,
          ...(kickoff ? { kickoff } : {}),
        },
        ...prev,
      ]);
      if (sound) {
        try {
          const ctx = new AudioContext();
          const oscillator = ctx.createOscillator(),
            gain = ctx.createGain();
          oscillator.connect(gain);
          gain.connect(ctx.destination);
          oscillator.frequency.value = 660;
          gain.gain.setValueAtTime(0.06, ctx.currentTime);
          gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
          oscillator.start();
          oscillator.stop(ctx.currentTime + 0.25);
          oscillator.onended = () => void ctx.close();
        } catch {
          /* Sound is optional. */
        }
      }
      document
        .getElementById("prediction-result")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
      toast.success(t("Your score analysis is ready.", "Analiza rezultata je spremna."));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Calculation failed");
    } finally {
      setBusy(false);
    }
  }
  function predictionText() {
    if (!prefs.details)
      return `⚽ ScoreOracle${example ? t(" · Example", " · Primjer") : ""}\n${homeTeam || t("Home", "Domaćin")} ${top.home}–${top.away} ${awayTeam || t("Away", "Gost")}\n${t("Statistical estimate, not a guarantee.", "Statistička procjena, ne jamstvo.")}`;
    return `⚽ ScoreOracle${example ? " · Example analysis" : ""}\n${`${result.predictedScore?.home}–${result.predictedScore?.away} — ${pct(result.predictedScore?.probability ?? 0)}`}\nExpected goals: ${result.expectedHome.toFixed(2)} – ${result.expectedAway.toFixed(2)}\nBTTS: ${pct(result.btts)} | Over 2.5: ${pct(result.over25)}\nStatistical estimates, not guarantees. No betting advice.`;
  }
  async function share() {
    try {
      if (navigator.share)
        await navigator.share({ title: "ScoreOracle prediction", text: predictionText() });
      else {
        await navigator.clipboard.writeText(predictionText());
        toast.success(t("Prediction copied to clipboard.", "Prognoza je kopirana."));
      }
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError"))
        toast.error(
          t(
            "Sharing is unavailable. Try the copy button.",
            "Dijeljenje nije dostupno. Pokušajte kopirati.",
          ),
        );
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(predictionText());
      toast.success(t("Prediction copied.", "Prognoza kopirana."));
    } catch {
      toast.error(t("Clipboard unavailable in this browser.", "Međuspremnik nije dostupan."));
    }
  }
  function favorite() {
    if (!selected) {
      toast.info(t("Calculate a prediction to bookmark it.", "Izračunajte prognozu za spremanje."));
      return;
    }
    setHistory((prev) =>
      prev.map((e) => (e.id === selected ? { ...e, favorite: !e.favorite } : e)),
    );
  }
  const top = result.predictedScore!;
  const outcome = [
    { name: t("Home win", "Domaćin"), p: result.homeWin },
    { name: t("Draw", "Neriješeno"), p: result.draw },
    { name: t("Away win", "Gost"), p: result.awayWin },
  ].sort((a, b) => b.p - a.p)[0]!;
  const confidenceLabel =
    result.confidence >= 75
      ? t("High", "Visoka")
      : result.confidence >= 50
        ? t("Medium", "Srednja")
        : t("Low", "Niska");
  const isFavorite = history.some((e) => e.id === selected && e.favorite);
  /** Prices typed by hand are real market odds again. */
  function changeOdds(next: (p: Record<string, string>) => Record<string, string>, key?: string) {
    setInputs(next);
    const remaining = key ? estimatedMarkets.filter((k) => k !== key) : [];
    setEstimatedMarkets(remaining);
    setEstimated(remaining.some((k) => k === "home" || k === "draw" || k === "away"));
    if (!key) setEstimateBasis(undefined);
  }
  /** Typing other teams detaches the form from the match picked earlier. */
  function renameTeam(set: (v: string) => void, value: string) {
    set(value);
    setMatchId("");
    setKickoff("");
    setMatchLeague("");
  }
  function field(key: string, label: string, desc?: string) {
    return (
      <label className="odds-field" key={key}>
        <span className="field-label">{label}</span>
        {estimatedMarkets.includes(key as keyof Odds) && (
          <span className="field-desc">
            {t("Model estimate · not bookmaker odds", "Procjena modela · nije kvota kladionice")}
          </span>
        )}
        {desc && <span className="field-desc">{desc}</span>}
        <span className="number-wrap">
          <button
            type="button"
            aria-label={`${t("Decrease", "Smanji")} ${label}`}
            onClick={() =>
              changeOdds(
                (p) => ({
                  ...p,
                  [key]: Math.max(1.01, Number(p[key] || 2) - 0.1).toFixed(2),
                }),
                key,
              )
            }
          >
            <Minus size={12} />
          </button>
          <input
            aria-label={label}
            type="number"
            inputMode="decimal"
            min="1.01"
            max="100"
            step="0.01"
            placeholder={hints[key] ? `≈ ${hints[key]}` : "2.00"}
            value={inputs[key] ?? ""}
            onChange={(e) => changeOdds((p) => ({ ...p, [key]: e.target.value }), key)}
            className={
              inputs[key] && (Number(inputs[key]) < 1.01 || Number(inputs[key]) > 100)
                ? "invalid"
                : ""
            }
          />
          <button
            type="button"
            aria-label={`${t("Increase", "Povećaj")} ${label}`}
            onClick={() =>
              changeOdds(
                (p) => ({
                  ...p,
                  [key]: Math.min(100, Number(p[key] || 2) + 0.1).toFixed(2),
                }),
                key,
              )
            }
          >
            <Plus size={12} />
          </button>
        </span>
      </label>
    );
  }
  return (
    <div className={`app-shell ${light ? "light" : ""}`}>
      <Toaster position="bottom-right" />
      <header className="site-header">
        <div className="header-inner">
          <button
            className="brand"
            onClick={() => void navigate({ search: {} })}
            aria-label="ScoreOracle home"
          >
            <span className="brand-mark">
              <Goal size={25} />
            </span>
            <span>
              Score<span className="text-primary">Oracle</span>
              <small>THE NUMBERS KNOW MORE.</small>
            </span>
          </button>
          <nav className="header-nav" aria-label={t("Main navigation", "Glavna navigacija")}>
            {[
              { id: "calculator", en: "Calculator", hr: "Kalkulator", icon: <Zap size={16} /> },
              { id: "matches", en: "Matches", hr: "Utakmice", icon: <Globe2 size={16} /> },
              { id: "council", en: "AI Council", hr: "AI vijeće", icon: <Users size={16} /> },
              { id: "goalpulse", en: "GoalPulse", hr: "GoalPulse", icon: <Target size={16} /> },
              {
                id: "marketdesk",
                en: "MarketDesk",
                hr: "MarketDesk",
                icon: <FileText size={16} />,
              },
              { id: "halftimeiq", en: "HalfTimeIQ", hr: "HalfTimeIQ", icon: <Layers size={16} /> },
              { id: "oddpulse", en: "OddPulse", hr: "OddPulse", icon: <Radar size={16} /> },
              {
                id: "exactscore",
                en: "Exact Score",
                hr: "Točan rezultat",
                icon: <Target size={16} />,
              },
              {
                id: "goalmatrix",
                en: "GoalMatrix",
                hr: "GoalMatrix",
                icon: <BarChart3 size={16} />,
              },
              { id: "ggpredict", en: "GG Predict", hr: "GG Predict", icon: <Sparkles size={16} /> },
              { id: "htft", en: "HT FT Predikt", hr: "HT FT Predikt", icon: <Layers size={16} /> },
              {
                id: "ticketbuilder",
                en: "Ticket Builder",
                hr: "Tiket Bilder",
                icon: <Trophy size={16} />,
              },
              {
                id: "courthandball",
                en: "Basket & Handball",
                hr: "Košarka & Rukomet",
                icon: <Activity size={16} />,
              },
              {
                id: "mathpred",
                en: "Math Predictions",
                hr: "Math Predikcije",
                icon: <BarChart3 size={16} />,
              },
              { id: "xgcore", en: "xG Core", hr: "xG Core", icon: <Target size={16} /> },
              {
                id: "hoopstotals",
                en: "Hoops Totals (OT)",
                hr: "Košarka Totals (OT)",
                icon: <Calculator size={16} />,
              },
              { id: "corners", en: "Corners (O/U)", hr: "Korneri (O/U)", icon: <Flag size={16} /> },
              { id: "totalix", en: "Totalix AI", hr: "Totalix AI", icon: <Cpu size={16} /> },
              { id: "ai", en: "AI analyst", hr: "AI analitičar", icon: <Bot size={16} /> },
              { id: "history", en: "History", hr: "Povijest", icon: <History size={16} /> },
              { id: "settings", en: "Settings", hr: "Postavke", icon: <Layers3 size={16} /> },
            ].map((item) => (
              <button
                key={item.id}
                className={tab === item.id ? "active" : ""}
                aria-current={tab === item.id ? "page" : undefined}
                onClick={() =>
                  void navigate({ search: item.id === "calculator" ? {} : { tab: item.id } })
                }
              >
                {item.icon}
                {t(item.en, item.hr)}
                {item.id === "history" && history.length > 0 && (
                  <span className="nav-count">{history.length}</span>
                )}
              </button>
            ))}
          </nav>
          <div className="header-tools">
            <span className="offline-pill">
              <span className="status-dot" />
              {online
                ? t("Offline-ready engine", "Izračun bez interneta")
                : t("You’re offline", "Bez interneta")}
            </span>
            <a
              href="/matchscore-oracle-lovable-updated.zip"
              download="matchscore-oracle-lovable-updated.zip"
              className="rounded-lg px-2.5 py-1 text-xs font-bold bg-primary/20 text-primary border border-primary/30 hover:bg-primary/30 transition flex items-center gap-1.5 shadow-sm"
              title={t("Download Lovable Project ZIP", "Preuzmi Lovable Projekt ZIP")}
            >
              <Download size={13} />
              <span>{t("ZIP", "Preuzmi ZIP")}</span>
            </a>
            <button
              className="language-button"
              onClick={() => setLang((l) => (l === "en" ? "hr" : "en"))}
              aria-label="Change language"
            >
              <Globe2 size={15} />
              {lang.toUpperCase()}
            </button>
            <button
              className="icon-button"
              aria-label={light ? "Switch to dark mode" : "Switch to light mode"}
              onClick={() => setLight(!light)}
            >
              {light ? <Moon size={18} /> : <Sun size={18} />}
            </button>
          </div>
        </div>
      </header>
      <main className="main-container">
        <section className="intro">
          <div className="eyebrow">
            <span className="mini-line" />
            <Sparkles size={13} />
            {t("STATISTICAL SCORE INTELLIGENCE", "STATISTIČKA ANALIZA REZULTATA")}
            <span className="mini-line" />
          </div>
          <h1>
            {t("Read the odds.", "Pročitaj kvote.")}{" "}
            <span>{t("Find the score.", "Otkrij rezultat.")}</span>
          </h1>
          <p>
            {t(
              "Turn market odds into smarter predictions. Multiple statistical models.",
              "Pretvorite tržišne kvote u pametnije prognoze. Više statističkih modela.",
            )}
            <br className="desktop-break" />
            {t("One complete picture of the match.", "Jedna potpuna slika utakmice.")}
          </p>
          <div className="intro-features">
            <span>
              <Layers3 size={13} />
              {t("Multi-model ensemble", "Više modela")}
            </span>
            <i />
            <span>
              <ShieldCheck size={13} />
              {t("100% private calculations", "Privatni izračuni")}
            </span>
            <i />
            <span>
              <WifiOff size={13} />
              {t("No internet needed", "Bez interneta")}
            </span>
          </div>
        </section>
        {historyTab ? (
          <WorkspaceTabs
            tab={tab}
            entries={history}
            setEntries={setHistory}
            prefs={prefs}
            setPrefs={setPrefs}
            favorites={storage.favorites}
            setFavorites={storage.setFavorites}
            apiKey={apiKey}
            setApiKey={rememberKey}
            onTab={(next) => void navigate({ search: { tab: next } })}
            sync={storage.sync}
            remove={storage.remove}
            onFixture={openFixture}
            onEntry={openEntry}
            activeCalc={
              result && !example
                ? {
                    homeTeam,
                    awayTeam,
                    ...(matchLeague ? { league: matchLeague } : {}),
                    ...(kickoff ? { kickoff } : {}),
                    odds: resultOdds,
                    prediction: result,
                    estimated,
                    ...(homeForm ? { homeForm } : {}),
                    ...(awayForm ? { awayForm } : {}),
                    ...(h2hText ? { h2h: h2hText } : {}),
                    ...(activeBooks?.length ? { books: activeBooks } : {}),
                  }
                : null
            }
          />
        ) : (
          <div className="workspace-grid">
            <div className="input-column">
              <motion.section
                className="panel input-panel"
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
              >
                <div className="panel-heading">
                  <div>
                    <h2>
                      <span className="heading-icon">
                        <SlidersIcon />
                      </span>
                      {t("Match odds", "Kvote utakmice")}
                    </h2>
                    <p>
                      {t(
                        "Enter decimal odds from your bookmaker.",
                        "Unesite decimalne kvote kladionice.",
                      )}
                    </p>
                  </div>
                  <span className="step-badge">01</span>
                </div>
                <div className="quick-fill">
                  <span>
                    <Zap size={12} />
                    {t("QUICK FILL", "BRZI UNOS")}
                  </span>
                  <div>
                    {PRESETS.map((p, i) => (
                      <button
                        className={
                          Object.keys(DEFAULTS).every(
                            (k) => Number(inputs[k]) === p.odds[k as keyof typeof p.odds],
                          )
                            ? "selected"
                            : ""
                        }
                        key={i}
                        onClick={() =>
                          changeOdds(() =>
                            Object.fromEntries(
                              Object.entries(p.odds).map(([k, v]) => [k, v.toFixed(2)]),
                            ),
                          )
                        }
                      >
                        {lang === "en" ? p.name : p.hr}
                      </button>
                    ))}
                  </div>
                </div>
                {estimatedMarkets.length > 0 && (
                  <p className="notice" role="status">
                    {estimateBasis === "baseline"
                      ? t(
                          "No bookmaker odds or team statistics were found. This is a basic estimate, not a team-specific prediction.",
                          "Nisu pronađene kvote kladionica ni statistika timova. Ovo je osnovna procjena, ne prognoza temeljena na timovima.",
                        )
                      : estimated
                        ? t(
                            "Odds are estimated from team statistics, not bookmaker prices.",
                            "Kvote su procijenjene iz statistike timova, nisu cijene kladionica.",
                          )
                        : t(
                            "Available bookmaker prices were preserved. Missing markets were filled with model estimates.",
                            "Dostupne kvote kladionica su sačuvane. Nedostajuća tržišta dopunjena su procjenom modela.",
                          )}{" "}
                    {t(
                      "Estimated markets do not count as extra evidence or increase confidence.",
                      "Procijenjena tržišta ne računaju se kao dodatni podaci i ne povećavaju pouzdanost.",
                    )}
                  </p>
                )}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void calculate();
                  }}
                  noValidate
                >
                  <div className="match-name-fields">
                    <label>
                      {t("Home team", "Domaćin")}
                      <input
                        aria-label={t("Home team", "Domaćin")}
                        placeholder={t("Team name", "Naziv tima")}
                        value={homeTeam}
                        maxLength={100}
                        onChange={(e) => renameTeam(setHomeTeam, e.target.value)}
                      />
                    </label>
                    <label>
                      {t("Away team", "Gost")}
                      <input
                        aria-label={t("Away team", "Gost")}
                        placeholder={t("Team name", "Naziv tima")}
                        value={awayTeam}
                        maxLength={100}
                        onChange={(e) => renameTeam(setAwayTeam, e.target.value)}
                      />
                    </label>
                  </div>
                  <div className="mb-3 grid gap-2 sm:grid-cols-2">
                    <label className="text-xs font-medium text-muted-foreground flex flex-col gap-1">
                      {t("League profile (goal avg & rho)", "Profil lige (prosjek golova i rho)")}
                      <select
                        aria-label={t("League profile", "Profil lige")}
                        value={
                          LEAGUE_PROFILES.some(
                            (p) =>
                              p.label.toLowerCase() === matchLeague.toLowerCase() ||
                              p.id === matchLeague.toLowerCase(),
                          )
                            ? matchLeague
                            : ""
                        }
                        onChange={(e) => setMatchLeague(e.target.value)}
                        className="rounded-lg border border-border bg-background px-2.5 py-2 text-xs text-foreground outline-none focus:border-primary"
                      >
                        <option value="">
                          {matchLeague
                            ? `${matchLeague} (${t("loaded", "učitano")})`
                            : t("Default Football (2.70 avg)", "Opći prosjek (2,70 golova)")}
                        </option>
                        {LEAGUE_PROFILES.map((p) => (
                          <option key={p.id} value={p.label}>
                            {p.label} ({(p.avgHomeGoals + p.avgAwayGoals).toFixed(2)})
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="text-xs font-medium text-muted-foreground flex flex-col gap-1">
                      {t("Score pick mode", "Način odabira rezultata")}
                      <div className="inline-flex rounded-lg border border-border bg-background p-0.5 text-[11px]">
                        <button
                          type="button"
                          onClick={() => setScoreMode("aligned")}
                          className={`flex-1 rounded-md px-2 py-1.5 font-semibold transition-colors ${
                            scoreMode === "aligned"
                              ? "bg-primary text-primary-foreground"
                              : "text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          {t("1X2-aligned", "Usklađen s 1X2")}
                        </button>
                        <button
                          type="button"
                          onClick={() => setScoreMode("pure")}
                          className={`flex-1 rounded-md px-2 py-1.5 font-semibold transition-colors ${
                            scoreMode === "pure"
                              ? "bg-primary text-primary-foreground"
                              : "text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          {t("Pure max %", "Čisti max %")}
                        </button>
                      </div>
                    </div>
                  </div>
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={useAutoCalibration}
                        onChange={(e) => setUseAutoCalibration(e.target.checked)}
                      />
                      <span>
                        {calibrationProfile.active
                          ? t(
                              `Auto-calibration ON (T=${calibrationProfile.temperature.toFixed(2)}, n=${calibrationProfile.sampleSize})`,
                              `Samokalibracija AKTIVNA (T=${calibrationProfile.temperature.toFixed(2)}, n=${calibrationProfile.sampleSize})`,
                            )
                          : t(
                              `Auto-calibration (${calibrationProfile.sampleSize}/15 settled matches)`,
                              `Samokalibracija (${calibrationProfile.sampleSize}/15 završenih utakmica)`,
                            )}
                      </span>
                    </label>
                    {activeBooks && activeBooks.length >= 2 && (
                      <span className="rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-emerald-400 font-semibold">
                        {t(
                          `Sharp consensus (${activeBooks.length} books)`,
                          `Konsenzus (${activeBooks.length} kladionice)`,
                        )}
                      </span>
                    )}
                  </div>
                  <div className="market-group">
                    <div className="market-heading">
                      <span>
                        <Goal size={16} />
                        {t("Match result", "Ishod utakmice")}
                      </span>
                      <span className="market-code">1X2</span>
                    </div>
                    <div className="fields-three">
                      {field("home", "1", t("Home win", "Domaćin"))}
                      {field("draw", "X", t("Draw", "Neriješeno"))}
                      {field("away", "2", t("Away win", "Gost"))}
                    </div>
                  </div>
                  <p
                    className="margin-indicator"
                    style={{
                      color:
                        1 / Number(inputs["home"]) +
                          1 / Number(inputs["draw"]) +
                          1 / Number(inputs["away"]) -
                          1 <
                        0.08
                          ? "var(--primary)"
                          : 1 / Number(inputs["home"]) +
                                1 / Number(inputs["draw"]) +
                                1 / Number(inputs["away"]) -
                                1 <
                              0.12
                            ? "var(--gold)"
                            : "var(--destructive)",
                    }}
                  >
                    {t("Bookmaker margin", "Marža kladionice")}:{" "}
                    {["home", "draw", "away"].every((k) => Number(inputs[k]) >= 1.01)
                      ? (
                          (1 / Number(inputs["home"]) +
                            1 / Number(inputs["draw"]) +
                            1 / Number(inputs["away"]) -
                            1) *
                          100
                        ).toFixed(1) + "%"
                      : "—"}
                  </p>
                  <div className="market-group">
                    <div className="market-heading">
                      <span>
                        <Target size={16} />
                        {t("Both teams to score", "Oba tima daju gol")}
                      </span>
                      <span className="market-code">BTTS</span>
                    </div>
                    <div className="fields-two">
                      {field("bttsYes", t("Yes", "Da"))}
                      {field("bttsNo", t("No", "Ne"))}
                    </div>
                  </div>
                  <div className="market-group">
                    <div className="market-heading">
                      <span>
                        <BarChart3 size={16} />
                        {t("Total goals", "Ukupno golova")}
                      </span>
                      <span className="market-code">O/U 2.5</span>
                    </div>
                    <div className="fields-two">
                      {field("over25", t("Over 2.5", "Više 2.5"))}
                      {field("under25", t("Under 2.5", "Manje 2.5"))}
                    </div>
                  </div>
                  <button
                    type="button"
                    className={`extra-toggle ${extra ? "expanded" : ""}`}
                    onClick={() => setExtra(!extra)}
                    aria-expanded={extra}
                  >
                    <span>
                      <Plus size={15} />
                      {t("Additional markets", "Dodatna tržišta")}
                      <small>{t("optional", "opcionalno")}</small>
                    </span>
                    <ChevronDown size={15} />
                  </button>
                  <AnimatePresence>
                    {extra && (
                      <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        className="extra-fields"
                      >
                        <div className="fields-two">
                          {field("over15", t("Over 1.5", "Više 1.5"))}
                          {field("under15", t("Under 1.5", "Manje 1.5"))}
                          {field("over35", t("Over 3.5", "Više 3.5"))}
                          {field("under35", t("Under 3.5", "Manje 3.5"))}
                          {field("homeScores", t("Home to score", "Domaćin daje gol"))}
                          {field("awayScores", t("Away to score", "Gost daje gol"))}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                  <button
                    type="button"
                    className={`extra-toggle ${advancedOpen ? "expanded" : ""}`}
                    onClick={() => setAdvancedOpen(!advancedOpen)}
                    aria-expanded={advancedOpen}
                  >
                    <span>
                      <Layers3 size={15} />
                      {t("Advanced Stats", "Napredna statistika")}
                      <small>{t("optional", "opcionalno")}</small>
                    </span>
                    <ChevronDown size={15} />
                  </button>
                  {advancedOpen && (
                    <div className="advanced-section">
                      <p>
                        {t(
                          "Add season averages. They form a separate xG model with about 17% of the final say, because odds proved more accurate. Leave blank to use odds only.",
                          "Dodajte sezonske prosjeke. Oni čine zaseban xG model s oko 17% utjecaja, jer su se kvote pokazale točnijima. Prazna polja koriste samo kvote.",
                        )}
                      </p>
                      <div className="fields-two">
                        {[
                          {
                            key: "homeXg",
                            en: "Home xG per game",
                            hr: "Domaćin xG po utakmici",
                            example: "1.85",
                          },
                          {
                            key: "awayXg",
                            en: "Away xG per game",
                            hr: "Gost xG po utakmici",
                            example: "1.42",
                          },
                          {
                            key: "homeXga",
                            en: "Home xGA per game",
                            hr: "Domaćin xGA po utakmici",
                            example: "0.95",
                          },
                          {
                            key: "awayXga",
                            en: "Away xGA per game",
                            hr: "Gost xGA po utakmici",
                            example: "1.18",
                          },
                          {
                            key: "homeShots",
                            en: "Home shots on target avg",
                            hr: "Domaćin udarci u okvir",
                            example: "5.0",
                          },
                          {
                            key: "awayShots",
                            en: "Away shots on target avg",
                            hr: "Gost udarci u okvir",
                            example: "4.0",
                          },
                        ].map((f) => (
                          <label key={f.key}>
                            {t(f.en, f.hr)}
                            <input
                              aria-label={f.en}
                              type="number"
                              inputMode="decimal"
                              min="0"
                              max={f.key.includes("Shots") ? "40" : "10"}
                              step="0.01"
                              placeholder={f.example}
                              value={statsInputs[f.key] ?? ""}
                              onChange={(e) =>
                                setStatsInputs((p) => ({ ...p, [f.key]: e.target.value }))
                              }
                            />
                          </label>
                        ))}
                      </div>
                      <small>
                        {t(
                          "xGA blends with attacking xG; shots remain supporting data only.",
                          "xGA se kombinira s xG napada; udarci su pomoćni podaci.",
                        )}
                      </small>
                      <div className="advanced-subheading">
                        <Clock3 size={14} />
                        {t("Head-to-head", "Međusobni susreti")}
                      </div>
                      <label>
                        {t("Last 5 H2H results", "Zadnjih 5 H2H rezultata")}
                        <input
                          aria-label="Last 5 H2H results"
                          type="text"
                          placeholder="2-1, 1-1, 3-0"
                          value={h2hText}
                          onChange={(e) => setH2hText(e.target.value)}
                        />
                      </label>
                      <small>
                        {t(
                          "Current home team first in every score. Up to 5 results. Blend: 20% H2H / 80% season.",
                          "Aktualni domaćin prvi u svakom rezultatu. Do 5 susreta. Omjer: 20% H2H / 80% sezona.",
                        )}
                      </small>
                      {h2hPreview && (
                        <div className={h2hPreview.error ? "warning-note" : "h2h-preview"}>
                          {h2hPreview.error
                            ? t(
                                h2hPreview.error,
                                "Neispravan H2H format. Unesite do 5 rezultata poput 2-1, 1-1.",
                              )
                            : `${t("H2H average goals", "H2H prosjek golova")}: ${h2hPreview.home} – ${h2hPreview.away} · ${h2hPreview.count} ${t("matches", "utakmice")}`}
                        </div>
                      )}
                      <div className="advanced-subheading">
                        <Activity size={14} />
                        {t("Match context", "Kontekst utakmice")}
                      </div>
                      <div className="context-toggles">
                        {[
                          {
                            key: "homeMissing",
                            en: "Key player missing · Home",
                            hr: "Ključni igrač nedostaje · Domaćin",
                            effect: "−15%",
                          },
                          {
                            key: "awayMissing",
                            en: "Key player missing · Away",
                            hr: "Ključni igrač nedostaje · Gost",
                            effect: "−15%",
                          },
                          { key: "derby", en: "Derby match", hr: "Derbi utakmica", effect: "−6%" },
                          {
                            key: "final",
                            en: "Cup final / high stakes",
                            hr: "Finale kupa / visoki ulog",
                            effect: "−10%",
                          },
                          {
                            key: "homeManager",
                            en: "New manager bounce · Home",
                            hr: "Novi trener · Domaćin",
                            effect: "+5%",
                          },
                          {
                            key: "awayManager",
                            en: "New manager bounce · Away",
                            hr: "Novi trener · Gost",
                            effect: "+5%",
                          },
                          {
                            key: "fatigue",
                            en: "Fatigue / midweek · Both teams",
                            hr: "Umor / sredina tjedna · Oba tima",
                            effect: "−8%",
                          },
                          {
                            key: "homeFatigue",
                            en: "European fatigue · Home",
                            hr: "Europski umor · Domaćin",
                            effect: "−8%",
                          },
                          {
                            key: "awayFatigue",
                            en: "European fatigue · Away",
                            hr: "Europski umor · Gost",
                            effect: "−8%",
                          },
                          { key: "weather", en: "Bad weather", hr: "Loše vrijeme", effect: "−8%" },
                        ].map((c) => (
                          <label key={c.key}>
                            <input
                              type="checkbox"
                              aria-label={c.en}
                              checked={Boolean(context[c.key as keyof MatchContext])}
                              onChange={(e) =>
                                setContext((p) => ({ ...p, [c.key]: e.target.checked }))
                              }
                            />
                            <span>{t(c.en, c.hr)}</span>
                            <small>{c.effect}</small>
                          </label>
                        ))}
                      </div>
                      <small>
                        {t(
                          "Context percentages combine multiplicatively after xG and H2H. They are scenario assumptions, not learned effects.",
                          "Postoci se množe nakon xG i H2H. To su pretpostavke scenarija, ne naučeni učinci.",
                        )}
                      </small>
                    </div>
                  )}
                  <button
                    className="primary-button calculate-button"
                    type="submit"
                    disabled={busy || !ready}
                  >
                    {busy ? (
                      <Loader2 size={19} className="spin" />
                    ) : (
                      <Zap size={19} fill="currentColor" />
                    )}
                    {busy
                      ? t("Analyzing the match…", "Analiziram utakmicu…")
                      : t("Calculate prediction", "IZRAČUNAJ")}
                    <ArrowRight size={18} />
                  </button>
                  <p className="input-note">
                    <ShieldCheck size={12} />
                    {t(
                      "Calculations and history stay on your device.",
                      "Izračun i povijest ostaju na vašem uređaju.",
                    )}
                  </p>
                </form>
              </motion.section>
              <section className="model-note">
                <div className="model-note-icon">
                  <Layers3 size={21} />
                </div>
                <div>
                  <h3>{t("More than a simple Poisson model.", "Više od Poissonova modela.")}</h3>
                  <p>
                    {t(
                      "Several score models are matched to the odds, then combined. Checked on 21,199 real matches.",
                      "Više modela usklađuje se s kvotama i zatim spaja. Provjereno na 21.199 stvarnih utakmica.",
                    )}
                  </p>
                  <button onClick={() => setMethods(!methods)}>
                    {t("Explore the methodology", "Kako računamo")}
                    <ArrowUpRight size={13} />
                  </button>
                </div>
              </section>
            </div>
            <div className="results-column">
              <motion.section
                id="prediction-result"
                className={`panel results-panel ${prefs.details ? "" : "clean"}`}
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.1 }}
              >
                <div className="panel-heading">
                  <div>
                    <h2>
                      <span className="heading-icon">
                        <Activity size={18} />
                      </span>
                      {t("Your predicted score", "Prognozirani rezultat")}
                    </h2>
                    {prefs.details && (
                      <p>
                        {t(
                          "One concrete score, weighed together with the likeliest outcome.",
                          "Jedan konkretan rezultat, usklađen s vjerojatnim ishodom.",
                        )}
                      </p>
                    )}
                  </div>
                  {(prefs.details || example) && (
                    <span className={`analysis-badge ${example ? "" : "live"}`}>
                      <span />
                      {example
                        ? t("EXAMPLE ANALYSIS", "PRIMJER ANALIZE")
                        : t("ANALYSIS READY", "ANALIZA SPREMNA")}
                    </span>
                  )}
                </div>
                <div className="results-content" aria-live="polite" aria-busy={busy}>
                  {busy ? (
                    <div className="calculation-skeleton">
                      <Loader2 size={30} className="spin text-primary" />
                      <h3>{t("Finding the full picture…", "Tražimo potpunu sliku…")}</h3>
                      <p>
                        {t(
                          "Fitting goals · Correcting low scores · Fusing models",
                          "Procjena golova · Korekcija · Fuzija metoda",
                        )}
                      </p>
                      {[0, 1, 2, 3].map((n) => (
                        <div className="skeleton-line" key={n} />
                      ))}
                    </div>
                  ) : !prefs.details ? (
                    <div className="clean-score" data-testid="predicted-score">
                      <div>
                        <strong>{top.home}</strong>
                        <span>{homeTeam || t("Home", "Domaćin")}</span>
                      </div>
                      <i aria-hidden="true">–</i>
                      <div>
                        <strong>{top.away}</strong>
                        <span>{awayTeam || t("Away", "Gost")}</span>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="winning-score">
                        <div className="winning-left">
                          <span className="top-pick">
                            <Trophy size={12} />
                            {t("PREDICTED SCORE", "PREDVIĐENI REZULTAT")}
                          </span>
                          <div className="big-score">
                            {top.home}
                            <span>–</span>
                            {top.away}
                          </div>
                          <div className="team-labels">
                            {homeTeam || t("HOME", "DOMAĆIN")}
                            <span>{awayTeam || t("AWAY", "GOST")}</span>
                          </div>
                          <div className="score-tags">
                            <span>
                              {top.home > 0 && top.away > 0 ? "BTTS" : t("No BTTS", "Bez BTTS")}
                            </span>
                            <span>
                              {top.home + top.away > 2
                                ? t("Over 2.5", "Više 2.5")
                                : t("Under 2.5", "Manje 2.5")}
                            </span>
                            {result.consensusApplied && (
                              <span>
                                {t(
                                  `Consensus (${result.consensusBookCount})`,
                                  `Konsenzus (${result.consensusBookCount})`,
                                )}
                              </span>
                            )}
                            {result.calibrationApplied && (
                              <span>{t("Calibrated", "Kalibrirano")}</span>
                            )}
                            {result.pureBestScore &&
                              (result.pureBestScore.home !== top.home ||
                                result.pureBestScore.away !== top.away) && (
                                <span>
                                  {t("Pure max", "Čisti max")}: {result.pureBestScore.home}–
                                  {result.pureBestScore.away} (
                                  {pct(result.pureBestScore.probability)})
                                </span>
                              )}
                          </div>
                        </div>
                        <div className="winner-probability">
                          <Ring value={Number((top.probability * 100).toFixed(6))} />
                          <span>{t("probability", "vjerojatnost")}</span>
                        </div>
                      </div>
                      <div className="result-summary">
                        <div>
                          <span>
                            <Goal size={13} />
                            {t("EXPECTED GOALS", "OČEKIVANI GOLOVI")}
                          </span>
                          <strong>
                            {result.expectedHome.toFixed(2)}
                            <small> – </small>
                            {result.expectedAway.toFixed(2)}
                          </strong>
                          <small>{t("Home / Away", "Domaćin / Gost")}</small>
                        </div>
                        <div>
                          <span>
                            <Target size={13} />
                            {t("MATCH OUTCOME", "ISHOD UTAKMICE")}
                          </span>
                          <strong>{outcome.name}</strong>
                          <small>
                            {pct(outcome.p)} {t("probability", "vjerojatnost")}
                          </small>
                        </div>
                        <div>
                          <span>
                            <Activity size={13} />
                            {t("DATA QUALITY", "KVALITETA PODATAKA")}
                          </span>
                          <strong className="text-primary">
                            {confidenceLabel}
                            <span className="tiny-dot" />
                          </strong>
                          <small>
                            {Math.round(result.confidence)} / 100 ·{" "}
                            {t("not win certainty", "nije sigurnost dobitka")}
                          </small>
                        </div>
                      </div>
                      <div className="confidence-section">
                        <div>
                          <span>
                            <ShieldCheck size={13} />
                            {t("DATA CONFIDENCE", "POUZDANOST PODATAKA")}
                          </span>
                          <strong>
                            {Math.round(result.confidence)}
                            <small> / 100</small>
                          </strong>
                        </div>
                        <div
                          className="confidence-track"
                          role="meter"
                          aria-label="Data confidence"
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-valuenow={Math.round(result.confidence)}
                        >
                          <span style={{ width: `${Math.round(result.confidence)}%` }} />
                        </div>
                        <div className="confidence-factors">
                          <span>
                            {t("1X2 overround", "1X2 marža")}
                            <b>{pct(result.confidenceDetails.overround)}</b>
                            <small>{t("Target ≈ 105%", "Cilj ≈ 105%")}</small>
                          </span>
                          <span>
                            {t("Market consistency", "Usklađenost kvota")}
                            <b>{pct(result.confidenceDetails.consistency)}</b>
                            <small>{t("Fit across all markets", "Prilagodba tržištima")}</small>
                          </span>
                          <span>
                            {t("Data completeness", "Potpunost podataka")}
                            <b>{pct(result.confidenceDetails.completeness)}</b>
                            <small>
                              {t("More context, less guesswork", "Više podataka, manje nagađanja")}
                            </small>
                          </span>
                        </div>
                        <p>
                          {t(
                            "A heuristic quality score, not the probability of winning a bet.",
                            "Heuristička ocjena kvalitete, ne vjerojatnost dobitka oklade.",
                          )}
                        </p>
                        {result.h2h && (
                          <p className="h2h-preview">
                            {t("H2H blended", "Uključen H2H")}: {result.h2h.home.toFixed(2)} –{" "}
                            {result.h2h.away.toFixed(2)} · {result.h2h.count}{" "}
                            {t("matches", "utakmice")}
                          </p>
                        )}
                      </div>
                      {result.warnings.map((w) => (
                        <p className="warning-note" key={w}>
                          <CircleHelp size={14} />
                          {t(w, Object.values(WARNINGS).find((x) => x.en === w)?.hr ?? w)}
                        </p>
                      ))}
                      <MarketValidationBanner odds={resultOdds} lang={lang} />
                    </>
                  )}
                </div>
                <div className="results-toolbar">
                  <span>
                    <Clock3 size={12} />
                    {example
                      ? t("Sample odds · Try your own", "Primjer kvota · Unesite svoje")
                      : t("Just calculated · Saved privately", "Izračunato · Privatno spremljeno")}
                  </span>
                  <div>
                    <button
                      className={`icon-button ${isFavorite ? "text-gold" : ""}`}
                      onClick={favorite}
                      aria-label="Bookmark current prediction"
                    >
                      <Bookmark size={16} fill={isFavorite ? "currentColor" : "none"} />
                    </button>
                    <button
                      className="icon-button"
                      onClick={() => void copy()}
                      aria-label="Copy prediction"
                    >
                      <Copy size={16} />
                    </button>
                    <button
                      className="icon-button"
                      aria-label={t("Share prediction image", "Podijeli sliku prognoze")}
                      onClick={() =>
                        void shareImage(
                          result,
                          homeTeam || t("Home", "Domaćin"),
                          awayTeam || t("Away", "Gost"),
                          lang === "hr",
                          prefs.details,
                        ).catch(() =>
                          toast.error(t("Image sharing failed.", "Dijeljenje slike nije uspjelo.")),
                        )
                      }
                    >
                      <Download size={16} />
                    </button>
                    <button className="share-button" onClick={() => void share()}>
                      {t("Share", "Podijeli")}
                      <ArrowUpRight size={14} />
                    </button>
                  </div>
                </div>
              </motion.section>
              {prefs.details && (
                <section className="verdict-grid">
                  <div className="panel verdict-card">
                    <span className="verdict-icon">
                      <Target size={18} />
                    </span>
                    <div>
                      <small>{t("BOTH TEAMS TO SCORE", "OBA TIMA DAJU GOL")}</small>
                      <h3>
                        {result.btts >= 0.5
                          ? t("Yes, both score", "Da, oba daju gol")
                          : t("No, not both", "Ne, ne oba")}
                        <span>{pct(Math.max(result.btts, 1 - result.btts))}</span>
                      </h3>
                      <div className="verdict-bar">
                        <span
                          style={{
                            width: `${(Math.max(result.btts, 1 - result.btts) * 100).toFixed(3)}%`,
                          }}
                        />
                      </div>
                    </div>
                  </div>
                  <div className="panel verdict-card">
                    <span className="verdict-icon gold">
                      <BarChart3 size={18} />
                    </span>
                    <div>
                      <small>{t("TOTAL MATCH GOALS", "UKUPNO GOLOVA")}</small>
                      <h3>
                        {result.over25 >= 0.5
                          ? t("Over 2.5 goals", "Više 2.5 gola")
                          : t("Under 2.5 goals", "Manje 2.5 gola")}
                        <span>{pct(Math.max(result.over25, 1 - result.over25))}</span>
                      </h3>
                      <div className="verdict-bar gold">
                        <span
                          style={{
                            width: `${(Math.max(result.over25, 1 - result.over25) * 100).toFixed(3)}%`,
                          }}
                        />
                      </div>
                    </div>
                  </div>
                </section>
              )}
            </div>
            {(!example || prefs.details) && (
              <ResultsExtras
                result={result}
                odds={resultOdds}
                prefs={prefs}
                books={activeBooks}
                homeTeam={homeTeam || undefined}
                awayTeam={awayTeam || undefined}
                homeForm={homeForm || undefined}
                awayForm={awayForm || undefined}
                homeRecord={homeRecord || undefined}
                awayRecord={awayRecord || undefined}
              />
            )}
          </div>
        )}
        {!historyTab && prefs.details && (
          <div className="detail-grid">
            <section className="panel heatmap-panel" hidden={!prefs.heatmap}>
              <div className="panel-heading">
                <div>
                  <h2>
                    <span className="heading-icon">
                      <BarChart3 size={18} />
                    </span>
                    {t("The score landscape", "Raspored rezultata")}
                  </h2>
                  <p>{t("Every score. Every possibility.", "Svaki rezultat. Svaka mogućnost.")}</p>
                </div>
                <span className="heatmap-label">{t("SCORE HEATMAP", "KARTA REZULTATA")}</span>
              </div>
              <div className="heatmap-container">
                <span className="heatmap-axis home-axis">{t("HOME GOALS", "GOLOVI DOMAĆINA")}</span>
                <div className="heatmap-grid">
                  <span />
                  {Array.from({ length: 7 }, (_, i) => (
                    <span className="heatmap-number" key={`a${i}`}>
                      {i}
                    </span>
                  ))}
                  {Array.from({ length: 7 }, (_, h) => (
                    <div className="heatmap-row" key={h}>
                      <span className="heatmap-number">{h}</span>
                      {Array.from({ length: 7 }, (_, a) => {
                        const c = result.matrix.find((c) => c.home === h && c.away === a)!;
                        const rank = result.topScores.findIndex(
                          (c) => c.home === h && c.away === a,
                        );
                        return (
                          <button
                            key={a}
                            title={`${h}–${a}: ${pct(c.probability)}`}
                            aria-label={`${h}-${a}: ${pct(c.probability)}`}
                            className={`heatmap-cell ${rank >= 0 && rank < 3 ? "top-cell" : ""}`}
                            style={
                              {
                                "--intensity": Math.max(
                                  0.035,
                                  (c.probability / top.probability) * 0.62,
                                ).toFixed(6),
                              } as React.CSSProperties
                            }
                            onClick={() => toast.info(`${h}–${a} · ${pct(c.probability)}`)}
                          >
                            {(c.probability * 100).toFixed(1)}
                            <small>%</small>
                          </button>
                        );
                      })}
                    </div>
                  ))}
                </div>
                <span className="heatmap-axis away-axis">{t("AWAY GOALS", "GOLOVI GOSTA")}</span>
              </div>
              <div className="heatmap-legend">
                <span>{t("Less likely", "Manje vjerojatno")}</span>
                <div />
                <span>{t("More likely", "Vjerojatnije")}</span>
                <span className="legend-top">
                  <i />
                  {t("Predicted score", "Prognoza")}
                </span>
              </div>
              {result.tailMass > 0.001 && (
                <p className="tail-note">
                  {pct(result.tailMass)}{" "}
                  {t("in scores beyond this grid.", "u rezultatima izvan ove mreže.")}
                </p>
              )}
            </section>
            <div className="alternative-column">
              <section className="panel alternative-panel">
                <div className="panel-heading">
                  <div>
                    <h2>
                      <span className="heading-icon">
                        <ArrowUpRight size={18} />
                      </span>
                      {t("Beyond the score", "Dodatna tržišta")}
                    </h2>
                    <p>
                      {t(
                        "A little more perspective on the match.",
                        "Još malo perspektive o utakmici.",
                      )}
                    </p>
                  </div>
                </div>
                <div className="alternative-list">
                  {[
                    { label: t("Over 1.5 goals", "Više 1.5 gola"), p: result.over15 },
                    { label: t("Under 1.5 goals", "Manje 1.5 gola"), p: 1 - result.over15 },
                    { label: t("Over 3.5 goals", "Više 3.5 gola"), p: result.over35 },
                    { label: t("Under 3.5 goals", "Manje 3.5 gola"), p: 1 - result.over35 },
                    {
                      label: t("Home clean sheet", "Domaćin bez primljenog gola"),
                      p: result.homeCleanSheet,
                    },
                    {
                      label: t("Away clean sheet", "Gost bez primljenog gola"),
                      p: result.awayCleanSheet,
                    },
                  ].map((m, i) => (
                    <div key={i}>
                      <span>{m.label}</span>
                      <div className="alternative-bar">
                        <span style={{ width: `${(m.p * 100).toFixed(3)}%` }} />
                      </div>
                      <b
                        className={
                          m.p >= 0.6
                            ? "text-primary"
                            : m.p >= 0.35
                              ? "text-gold"
                              : "text-muted-foreground"
                        }
                      >
                        {pct(m.p)}
                      </b>
                    </div>
                  ))}
                </div>
              </section>
              <section className="value-card">
                <div>
                  <h3>
                    <Sparkles size={15} />
                    {t("Spot the value", "Pronađi vrijednost")}
                  </h3>
                  <span>{t("OPTIONAL", "OPCIONALNO")}</span>
                </div>
                <p>
                  {t(
                    "Compare your own probability with the offered odds.",
                    "Usporedite svoju vjerojatnost s ponuđenom kvotom.",
                  )}
                </p>
                <div className="value-inputs">
                  <label>
                    {t("Your probability (%)", "Vaša vjerojatnost (%)")}
                    <input
                      aria-label="Your probability (%)"
                      type="number"
                      min="0"
                      max="100"
                      placeholder="e.g. 15"
                      value={valueProbability}
                      onChange={(e) => setValueProbability(e.target.value)}
                    />
                  </label>
                  <label>
                    {t("Correct score odds", "Kvota točnog rezultata")}
                    <input
                      aria-label="Correct score odds"
                      type="number"
                      min="1.01"
                      max="100"
                      placeholder="e.g. 8.00"
                      value={valueOdds}
                      onChange={(e) => setValueOdds(e.target.value)}
                    />
                  </label>
                </div>
                {valueProbability &&
                  valueOdds &&
                  (Number(valueProbability) >= 0 &&
                  Number(valueProbability) <= 100 &&
                  Number(valueOdds) >= 1.01 &&
                  Number(valueOdds) <= 100 ? (
                    <p className="value-result">
                      {t("Expected return:", "Očekivani povrat:")}{" "}
                      <strong>
                        {(
                          valueBet(Number(valueProbability) / 100, Number(valueOdds)) * 100
                        ).toFixed(1)}
                        %
                      </strong>{" "}
                      {valueBet(Number(valueProbability) / 100, Number(valueOdds)) > 0 ? (
                        <Check size={14} />
                      ) : (
                        <Minus size={14} />
                      )}
                    </p>
                  ) : (
                    <p className="warning-note">
                      {t(
                        "Use probability 0–100% and odds 1.01–100.",
                        "Vjerojatnost 0–100%, kvota 1.01–100.",
                      )}
                    </p>
                  ))}
              </section>
            </div>
          </div>
        )}
        <AnimatePresence>
          {methods && (
            <motion.section
              className="panel methods-panel"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
            >
              <div className="panel-heading">
                <div>
                  <h2>
                    <Layers3 size={18} />
                    {t("Inside the ensemble", "Metode izračuna")}
                  </h2>
                  <p>
                    {t(
                      "Transparent statistics. No mysterious predictions.",
                      "Transparentna statistika. Bez tajnih prognoza.",
                    )}
                  </p>
                </div>
                <button
                  className="icon-button"
                  aria-label="Close methodology"
                  onClick={() => setMethods(false)}
                >
                  <X size={18} />
                </button>
              </div>
              <div className="method-grid">
                {result.models
                  .map((m) => ({
                    title: m.name,
                    weight: pct(m.weight),
                    text:
                      lang === "hr"
                        ? "Normalizirana distribucija rezultata, spojena ponderiranim prosjekom."
                        : "Normalized score distribution, combined by weighted average.",
                  }))
                  .map((m, i) => (
                    <article key={i}>
                      <span>0{i + 1}</span>
                      <h3>
                        {m.title}
                        <small>{m.weight}</small>
                      </h3>
                      <p>{m.text}</p>
                    </article>
                  ))}
              </div>
              <p className="method-disclaimer">
                {t(
                  "Model agreement is an internal fit indicator, not a calibrated chance of winning. Inconsistent markets cannot all be matched exactly.",
                  "Slaganje modela je pokazatelj prilagodbe, a ne šansa za dobitak. Neusklađena tržišta ne mogu se savršeno uskladiti.",
                )}
              </p>
            </motion.section>
          )}
        </AnimatePresence>
        <section className="bottom-strip">
          <span>
            <ShieldCheck size={16} />
            <span>
              {t("Built for insight. Not for guarantees.", "Za uvid. Ne za jamstva.")}
              <small>
                {t(
                  "Football is unpredictable. Bet responsibly, only if you’re 18+.",
                  "Nogomet je nepredvidiv. Kladite se odgovorno, samo ako imate 18+.",
                )}
              </small>
            </span>
          </span>
          <button onClick={() => setMethods(!methods)}>
            <CircleHelp size={14} />
            {t("How it works", "Kako radi")}
            <ArrowUpRight size={13} />
          </button>
        </section>
        {fab && !historyTab && (
          <button
            className="quick-fab"
            aria-label={t("Quick calculate", "Brzi izračun")}
            disabled={busy}
            onClick={() => void calculate()}
          >
            <Zap size={19} />
            {t("Calculate", "Izračunaj")}
          </button>
        )}
      </main>
      <footer>
        <div className="footer-inner">
          <span>
            Score<span className="text-primary">Oracle</span>
            <small>© 2026</small>
          </span>
          <p>{t("Less guesswork. More perspective.", "Manje nagađanja. Više perspektive.")}</p>
          <div>
            <button
              className="icon-button"
              aria-label="Toggle calculation sound"
              onClick={() => setSound(!sound)}
            >
              {sound ? <Volume2 size={15} /> : <VolumeX size={15} />}
            </button>
            <button
              className="footer-install"
              onClick={async () => {
                if (install) {
                  await install.prompt();
                  const choice = await install.userChoice;
                  if (choice.outcome === "accepted") setInstall(null);
                } else
                  toast.info(
                    t(
                      "Publish and open ScoreOracle in Chrome, then choose Install app. Offline caching is disabled in previews.",
                      "Objavite i otvorite ScoreOracle u Chromeu, zatim odaberite Instaliraj aplikaciju. Offline predmemorija nije aktivna u pregledu.",
                    ),
                  );
              }}
            >
              <Download size={14} />
              {t("Install app", "Instaliraj")}
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
function Ring({ value }: { value: number }) {
  return (
    <div className="probability-ring">
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle className="ring-track" cx="50" cy="50" r="43" />
        <motion.circle
          className="ring-fill"
          cx="50"
          cy="50"
          r="43"
          strokeDasharray="270.18"
          initial={{ strokeDashoffset: 270.18 }}
          animate={{ strokeDashoffset: 270.18 * (1 - value / 100) }}
          transition={{ duration: 1 }}
        />
      </svg>
      <strong>
        {value.toFixed(1)}
        <small>%</small>
      </strong>
    </div>
  );
}
function SlidersIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
    >
      <path d="M4 7h16M4 17h16" />
      <circle cx="9" cy="7" r="3" fill="var(--card)" />
      <circle cx="15" cy="17" r="3" fill="var(--card)" />
    </svg>
  );
}
